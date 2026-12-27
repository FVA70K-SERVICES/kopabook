import { useEffect, useState } from "react";

// Sign in with FVA Connect button + Settings sign-in methods.
// The button renders ONLY when the server says provider discovery is
// answering (fail closed, same parked-keys pattern as other providers):
// a dead button is worse than no button, and the password form below
// is always intact. Redirect flow, never a popup, so iOS Safari/PWA
// and Android behave the same. Logo is the official Connect mark,
// inline so it never depends on a hotlink.

export function ConnectLogo({ size = 24 }) {
  return (
    <svg width={size} height={size} viewBox="0 0 64 64" role="img" aria-label="FVA Connect" style={{ flex: "0 0 auto" }}>
      <defs>
        <linearGradient id="kbFvaTile" x1="0" y1="0" x2="0" y2="64" gradientUnits="userSpaceOnUse">
          <stop offset="0" stopColor="#0C4F44" />
          <stop offset="1" stopColor="#003A34" />
        </linearGradient>
        <linearGradient id="kbFvaRibbon" x1="14" y1="10" x2="52" y2="56" gradientUnits="userSpaceOnUse">
          <stop offset="0" stopColor="#A7F3D0" />
          <stop offset="0.38" stopColor="#059669" />
          <stop offset="0.72" stopColor="#047857" />
          <stop offset="1" stopColor="#C9A06B" />
        </linearGradient>
      </defs>
      <rect width="64" height="64" rx="14" fill="url(#kbFvaTile)" />
      <g fill="none" strokeLinecap="round" strokeLinejoin="round">
        <path stroke="#C9A06B" strokeWidth="8.6" d="M47 16C28 5 9 16 13 32c3.2 15 16 25 34 14" />
        <path stroke="#C9A06B" strokeWidth="7.6" d="M41 22C27 15 19 24 23 33c3.4 8 1 14 12 13" />
        <path stroke="url(#kbFvaRibbon)" strokeWidth="6.6" d="M47 16C28 5 9 16 13 32c3.2 15 16 25 34 14" />
        <path stroke="url(#kbFvaRibbon)" strokeWidth="5.8" d="M41 22C27 15 19 24 23 33c3.4 8 1 14 12 13" />
      </g>
    </svg>
  );
}

function startUrl(returnTo, link) {
  let dest = returnTo || "/app/dashboard";
  try {
    const pending = localStorage.getItem("kb_pending_invite");
    if (pending && !link) dest = "/app/projects/join/" + encodeURIComponent(pending);
  } catch { /* storage unavailable: default destination stands */ }
  const q = new URLSearchParams({ returnTo: dest });
  if (link) q.set("link", "1");
  return "/auth/fva-connect/start?" + q.toString();
}

export function ConnectButton({ returnTo }) {
  const [configured, setConfigured] = useState(false);
  const [opening, setOpening] = useState(false);
  useEffect(() => {
    let active = true;
    fetch("/api/auth/connect/status", { credentials: "same-origin" })
      .then((r) => r.json())
      .then((d) => { if (active) setConfigured(!!(d && d.configured)); })
      .catch(() => { if (active) setConfigured(false); });
    return () => { active = false; };
  }, []);
  if (!configured) return null;
  return (
    <div className="kb-connect-wrap">
      <button
        type="button"
        className="kb-connect-btn"
        disabled={opening}
        aria-label="Continue with FVA Connect"
        onClick={() => {
          setOpening(true);
          window.location.href = startUrl(returnTo, false);
        }}
      >
        <ConnectLogo size={24} />
        <span>{opening ? "Opening FVA Connect…" : "Continue with FVA Connect"}</span>
      </button>
      <p className="kb-connect-note">
        Use your FVA Connect account. We will never post or message as you.
      </p>
      <div className="kb-connect-divider" aria-hidden="true"><span>or</span></div>
    </div>
  );
}

// Settings → Sign-in methods: link state, link, unlink.
export function ConnectSettings() {
  const [state, setState] = useState({ loading: true, configured: false, linked: false, emailAtLink: "", hasPassword: false });
  const [msg, setMsg] = useState({ error: "", ok: "" });
  const [busy, setBusy] = useState(false);

  async function load() {
    try {
      const r = await fetch("/api/auth/connect/status", { credentials: "same-origin" });
      const d = await r.json();
      setState({ loading: false, configured: !!d.configured, linked: !!d.linked, emailAtLink: d.emailAtLink || "", hasPassword: !!d.hasPassword });
    } catch {
      setState((s) => ({ ...s, loading: false }));
    }
  }
  useEffect(() => {
    load();
    const err = new URLSearchParams(window.location.search).get("connect_error");
    if (err === "already-linked") setMsg({ error: "This account already has an FVA Connect account linked.", ok: "" });
    else if (err) setMsg({ error: "FVA Connect linking did not finish. Please try again.", ok: "" });
  }, []);

  async function unlink() {
    if (!window.confirm("Unlink FVA Connect from this KopaBook account? Your account and records stay exactly as they are.")) return;
    setBusy(true);
    setMsg({ error: "", ok: "" });
    try {
      const r = await fetch("/api/auth/connect/unlink", {
        method: "POST", credentials: "same-origin",
        headers: { "Content-Type": "application/json" }, body: "{}",
      });
      const d = await r.json().catch(() => ({}));
      if (!r.ok || d.ok === false) throw new Error(d.message || "Could not unlink.");
      setMsg({ error: "", ok: "FVA Connect unlinked." });
      await load();
    } catch (e) {
      setMsg({ error: e.message, ok: "" });
    } finally { setBusy(false); }
  }

  if (state.loading) return <p className="hint">Checking sign-in methods…</p>;
  if (!state.configured && !state.linked) {
    return <p className="hint">Sign in with FVA Connect is not available right now. Your password sign-in is unaffected.</p>;
  }
  return (
    <div>
      {msg.error && <div className="alert alert-error">{msg.error}</div>}
      {msg.ok && <div className="alert alert-ok">{msg.ok}</div>}
      {state.linked ? (
        <>
          <p className="hint" style={{ marginBottom: 12 }}>
            <ConnectLogo size={20} /> FVA Connect is linked{state.emailAtLink ? ` (${state.emailAtLink})` : ""}.
            You can sign in with either method.
          </p>
          <button type="button" className="btn btn-secondary" disabled={busy} onClick={unlink} style={{ minHeight: 48 }}>
            {busy ? "Unlinking…" : "Unlink FVA Connect"}
          </button>
          {!state.hasPassword && (
            <p className="hint" style={{ marginTop: 10 }}>
              FVA Connect is your only sign-in method right now. Set a password
              (Forgot password on the sign-in page) before unlinking.
            </p>
          )}
        </>
      ) : (
        <>
          <p className="hint" style={{ marginBottom: 12 }}>
            Link your FVA Connect account and sign in with one tap next time.
            Your books stay in KopaBook only.
          </p>
          <button
            type="button"
            className="kb-connect-btn"
            disabled={busy}
            aria-label="Link FVA Connect"
            onClick={() => { setBusy(true); window.location.href = startUrl("/app/settings", true); }}
          >
            <ConnectLogo size={24} />
            <span>{busy ? "Opening FVA Connect…" : "Link FVA Connect"}</span>
          </button>
        </>
      )}
    </div>
  );
}
