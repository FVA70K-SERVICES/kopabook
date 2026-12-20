import { useEffect, useState } from "react";
import { api } from "../lib/api";

// Kopa Support inbox, platform-admin side. Reads and writes only through
// /api/chat/admin/cases, which authorises the signed-in platform admin
// (no key ever lives in this client: the same endpoint also accepts the
// FVA70K team key, but only the Chat Center server flow uses that).
// Actions are the ones the endpoint already offers: reply, internal note,
// resolve, close, reopen, assign, priority. Category is shown, not changed
// here, so a case's history stays as the business reported it.
const PRIORITIES = ["normal", "high", "urgent"];
function showAdminError(e) {
  try {
    window.dispatchEvent(new CustomEvent("kb-admin-error", {
      detail: { message: (e && e.message) || "Something went wrong.", trace: (e && e.trace) || "", path: (e && e.path) || "", retry: null },
    }));
  } catch {}
}

function fmtTime(v) {
  if (v === null || v === undefined || v === "") return "-";
  const n = Number(v);
  const d = Number.isFinite(n) && n > 0 ? new Date(n > 1e12 ? n : n * 1000) : new Date(v);
  if (Number.isNaN(d.getTime())) return String(v);
  return d.toLocaleString("en-GB", { dateStyle: "medium", timeStyle: "short" });
}

export default function SupportInbox() {
  const [cases, setCases] = useState([]);
  const [staff, setStaff] = useState([]);
  const [status, setStatus] = useState("open");
  const [q, setQ] = useState("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [selectedId, setSelectedId] = useState(null);
  const [detail, setDetail] = useState(null);
  const [detailError, setDetailError] = useState("");
  const [busy, setBusy] = useState("");
  const [msg, setMsg] = useState("");
  const [reply, setReply] = useState("");
  const [note, setNote] = useState("");

  async function loadList() {
    setLoading(true);
    setError("");
    try {
      const params = new URLSearchParams();
      if (status !== "all") params.set("status", status);
      if (q.trim()) params.set("search", q.trim());
      params.set("limit", "25");
      const d = await api.get("/api/chat/admin/cases?" + params.toString());
      setCases(d.cases || []);
      setStaff(d.staff || []);
    } catch (e) {
      setError(e.message); showAdminError(e);
    }
    setLoading(false);
  }

  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { loadList(); }, [status]);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { if (selectedId) loadDetail(selectedId); }, [selectedId]);

  async function loadDetail(caseId) {
    setDetail(null);
    setDetailError("");
    try {
      const d = await api.get("/api/chat/admin/cases?caseId=" + encodeURIComponent(caseId));
      setDetail(d);
    } catch (e) {
      setDetailError(e.message);
    }
  }

  async function act(action, extra) {
    if (!selectedId) return;
    setBusy(action);
    setMsg("");
    try {
      const d = await api.post("/api/chat/admin/cases", { caseId: selectedId, action, ...(extra || {}) });
      if (d.message) setMsg("Reply sent.");
      else if (d.note) setMsg("Note saved.");
      else setMsg("Saved.");
      await loadDetail(selectedId);
      await loadList();
      if (action === "reply") setReply("");
      if (action === "note") setNote("");
    } catch (e) {
      setMsg(e.message); showAdminError(e);
    }
    setBusy("");
  }

  const selected = cases.find((c) => String(c.id) === String(selectedId)) || (detail && detail.case) || null;

  return (
    <div className="kb-padmin-support">
      <div className="card">
        <h3 style={{ marginTop: 0 }}>Kopa Support inbox</h3>
        <p className="hint">Cases opened from the in-app support chat. Replies go back to the business in that chat; internal notes never leave this desk.</p>
        {msg && <div className="alert alert-ok">{msg}</div>}
        {error && <div className="alert alert-error">{error}</div>}
        <div className="kb-padmin-filters">
          <label className="field" style={{ maxWidth: 200 }}>
            <span className="hint">Status</span>
            <select value={status} onChange={(e) => { setStatus(e.target.value); setSelectedId(null); }}>
              <option value="open">Open</option>
              <option value="resolved">Resolved</option>
              <option value="closed">Closed</option>
              <option value="all">All</option>
            </select>
          </label>
          <label className="field" style={{ maxWidth: 320 }}>
            <span className="hint">Search business</span>
            <input
              placeholder="Business name"
              value={q}
              onChange={(e) => setQ(e.target.value)}
              onKeyDown={(e) => { if (e.key === "Enter") loadList(); }}
            />
          </label>
          <button type="button" className="btn btn-secondary" onClick={loadList}>Search</button>
        </div>
        {loading ? (
          <p className="hint">Loading...</p>
        ) : cases.length === 0 ? (
          <p className="hint">No cases with this filter.</p>
        ) : (
          <div style={{ overflowX: "auto" }}>
            <table>
              <thead><tr><th>Business</th><th>Status</th><th>Priority</th><th>Category</th><th>Assigned</th><th>Last message</th><th>Opened</th><th></th></tr></thead>
              <tbody>
                {cases.map((c) => (
                  <tr key={c.id} className={String(selectedId) === String(c.id) ? "kb-padmin-row-active" : ""}>
                    <td><strong>{c.business_name || "-"}</strong><br /><small className="hint">{c.client_name || ""}</small></td>
                    <td>{c.status}{c.awaiting_first_response ? <><br /><small className="hint">waiting for first reply</small></> : null}</td>
                    <td style={{ textTransform: "capitalize" }}>{c.priority}</td>
                    <td style={{ textTransform: "capitalize" }}>{c.category}</td>
                    <td><small>{c.assigned_name || c.assigned_to || "-"}</small></td>
                    <td><small>{c.last_message || "-"}</small></td>
                    <td><small style={{ whiteSpace: "nowrap" }}>{fmtTime(c.opened_at)}</small></td>
                    <td style={{ whiteSpace: "nowrap" }}>
                      <button type="button" className="btn btn-secondary btn-sm" onClick={() => setSelectedId(c.id)}>
                        Open
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {selected && (
        <div className="card kb-padmin-case">
          <h3 style={{ marginTop: 0 }}>
            Case #{selected.id} - {selected.business_name || "Unknown business"}
            <button type="button" className="btn btn-secondary btn-sm" style={{ float: "right" }} onClick={() => { setSelectedId(null); setDetail(null); }}>Close</button>
          </h3>
          <p className="hint">
            Status: <strong>{selected.status}</strong> · Priority: <strong style={{ textTransform: "capitalize" }}>{selected.priority}</strong> ·
            Category: <strong style={{ textTransform: "capitalize" }}>{selected.category}</strong> ·
            Assigned: <strong>{selected.assigned_name || selected.assigned_to || "nobody"}</strong> ·
            Reopened: <strong>{selected.reopen_count || 0} times</strong>
          </p>
          {detailError && <div className="alert alert-error">{detailError}</div>}
          {!detail ? (
            <p className="hint">Loading case...</p>
          ) : (
            <>
              <h4>Conversation</h4>
              {(detail.messages || []).length === 0 ? (
                <p className="hint">No messages in this case yet.</p>
              ) : (
                <ul className="kb-padmin-thread">
                  {(detail.messages || []).map((m) => (
                    <li key={m.id} className={m.sender === "agent" ? "kb-padmin-msg-agent" : "kb-padmin-msg-client"}>
                      <small className="hint">{m.sender_name || m.sender} · {fmtTime(m.created_at)}</small>
                      <div>{m.message}</div>
                    </li>
                  ))}
                </ul>
              )}
              <h4>Internal notes</h4>
              {(detail.notes || []).length === 0 ? (
                <p className="hint">No internal notes. Notes never leave this desk.</p>
              ) : (
                <ul className="kb-padmin-thread">
                  {(detail.notes || []).map((n) => (
                    <li key={n.id}>
                      <small className="hint">{n.author_name || "Team"} · {fmtTime(n.created_at)}</small>
                      <div>{n.note}</div>
                    </li>
                  ))}
                </ul>
              )}
              <h4>History</h4>
              {(detail.events || []).length === 0 ? (
                <p className="hint">No recorded events.</p>
              ) : (
                <ul className="kb-padmin-thread">
                  {(detail.events || []).map((e) => (
                    <li key={e.id}>
                      <small className="hint">{fmtTime(e.created_at)}</small>
                      <div>{e.event}{e.actor_name ? ` - ${e.actor_name}` : ""}{e.detail ? ` (${e.detail})` : ""}</div>
                    </li>
                  ))}
                </ul>
              )}
              <div className="kb-padmin-case-actions">
                <label className="field">
                  <span className="hint">Reply to the business (goes into their support chat)</span>
                  <textarea value={reply} onChange={(e) => setReply(e.target.value)} rows={3} maxLength={2000} placeholder="Write the reply..." />
                </label>
                <button type="button" className="btn btn-primary" disabled={busy === "reply" || !reply.trim()} onClick={() => act("reply", { message: reply.trim() })}>
                  {busy === "reply" ? "Sending..." : "Send reply"}
                </button>
                <label className="field">
                  <span className="hint">Internal note (team only)</span>
                  <textarea value={note} onChange={(e) => setNote(e.target.value)} rows={2} maxLength={2000} placeholder="Note for the team..." />
                </label>
                <button type="button" className="btn btn-secondary" disabled={busy === "note" || !note.trim()} onClick={() => act("note", { note: note.trim() })}>
                  {busy === "note" ? "Saving..." : "Save note"}
                </button>
                <div className="kb-padmin-case-row">
                  <label className="field" style={{ maxWidth: 200 }}>
                    <span className="hint">Priority</span>
                    <select value={selected.priority} onChange={(e) => act("priority", { priority: e.target.value })}>
                      {PRIORITIES.map((p) => <option key={p} value={p}>{p}</option>)}
                    </select>
                  </label>
                  <label className="field" style={{ maxWidth: 280 }}>
                    <span className="hint">Assign to</span>
                    <select value={selected.assigned_to || ""} onChange={(e) => act("assign", { assignedTo: e.target.value || null, assignedName: e.target.value || null })}>
                      <option value="">Unassigned</option>
                      {staff.map((s) => <option key={s.email} value={s.email}>{s.name || s.email}</option>)}
                    </select>
                  </label>
                </div>
                <div className="kb-padmin-case-row">
                  {selected.status !== "resolved" && (
                    <button type="button" className="btn btn-primary" disabled={busy === "resolve"} onClick={() => act("resolve")}>
                      {busy === "resolve" ? "..." : "Resolve"}
                    </button>
                  )}
                  {selected.status !== "closed" && (
                    <button type="button" className="btn btn-secondary" disabled={busy === "close"} onClick={() => act("close")}>
                      {busy === "close" ? "..." : "Close"}
                    </button>
                  )}
                  {selected.status !== "open" && (
                    <button type="button" className="btn btn-secondary" disabled={busy === "reopen"} onClick={() => act("reopen")}>
                      {busy === "reopen" ? "..." : "Reopen"}
                    </button>
                  )}
                </div>
              </div>
            </>
          )}
        </div>
      )}
    </div>
  );
}
