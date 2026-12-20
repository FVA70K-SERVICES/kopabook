import { useEffect, useState } from "react";
import { api } from "../lib/api";

// Platform announcement banner for signed-in users. Dismissal is per
// announcement on this device only. No announcement means no banner.
export default function AnnouncementBanner() {
  const [items, setItems] = useState([]);
  useEffect(() => {
    let active = true;
    api.get("/api/announcements")
      .then((d) => { if (active) setItems(d.announcements || []); })
      .catch(() => {});
    return () => { active = false; };
  }, []);
  const visible = items.filter((a) => {
    try { return localStorage.getItem("kb-announce-" + a.id) !== "dismissed"; }
    catch { return true; }
  });
  if (!visible.length) return null;
  return (
    <div>
      {visible.map((a) => (
        <div key={a.id} className="kb-announce" role="status">
          <div>
            <strong>{a.title}</strong>
            <div>{a.body}</div>
          </div>
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            aria-label={"Dismiss announcement: " + a.title}
            onClick={() => {
              try { localStorage.setItem("kb-announce-" + a.id, "dismissed"); } catch {}
              setItems((cur) => cur.filter((x) => x.id !== a.id));
            }}
          >
            Dismiss
          </button>
        </div>
      ))}
    </div>
  );
}
