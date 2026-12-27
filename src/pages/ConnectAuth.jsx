import { useEffect, useState } from "react";
import { nav } from "../lib/api";
import { NIGERIAN_STATES } from "../lib/nigeria";
import { ORG_TYPES, WORLD_CURRENCIES, COUNTRIES } from "../lib/businessTypes";
import Logo from "../components/Logo";
import { ConnectLogo } from "../components/ConnectButton.jsx";

// Landing screens after the FVA Connect callback:
// - /connect-onboarding: new Connect identity, collect business
//   details (same onboarding shape as email registration), then the
//   account + link + session are created server-side. Guest records
//   on the phone migrate through the existing prompt after landing
//   in the app, exactly like email signup.
// - /connect-link: signed-in account confirming a link, naming both
//   accounts. Cancel writes nothing.

function clearAskChat() {
  try {
    const sid = localStorage.getItem("fva_chat_session_kopabook");
    if (sid) localStorage.removeItem("fva_chat_session_kopabook");
    window.dispatchEvent(new CustomEvent("kopabook:login-clear", { detail: { sessionId: sid || null } }));
  } catch { /* never blocks sign-in */ }
}

function usePending() {
  const [pending, setPending] = useState(null);
  const [error, setError] = useState("");
  useEffect(() => {
    fetch("/api/auth/connect/pending", { credentials: "same-origin" })
      .then(async (r) => {
        const d = await r.json().catch(() => ({}));
        if (!r.ok || d.ok === false) throw new Error(d.message || "This sign-in step has expired.");
        setPending(d);
      })
      .catch((e) => setError(e.message));
  }, []);
  return { pending, error };
}

function Shell({ children }) {
  return (
    <div className="page" style={{ background: "var(--bg)" }}>
      <div className="wrap">
        <div style={{ textAlign: "center", marginTop: 40 }}>
          <a href="/" className="brand" aria-label="KopaBook home"><Logo /></a>
        </div>
        <div className="form-card">{children}</div>
      </div>
    </div>
  );
}

export function ConnectOnboardingPage() {
  const { pending, error } = usePending();
  const detectedTz = (() => {
    try { return Intl.DateTimeFormat().resolvedOptions().timeZone || "Africa/Lagos"; }
    catch { return "Africa/Lagos"; }
  })();
  const [orgKey, setOrgKey] = useState("");
  const [customType, setCustomType] = useState("");
  const [form, setForm] = useState({
    fullName: "", phone: "", username: "", businessName: "",
    state: "", city: "", country: "Nigeria", currency: "NGN", timezone: detectedTz,
  });
  const [status, setStatus] = useState({ loading: false, error: "" });
  useEffect(() => {
    if (pending && pending.name) setForm((f) => ({ ...f, fullName: f.fullName || pending.name }));
  }, [pending]);
  function set(k, v) { setForm((f) => ({ ...f, [k]: v })); }

  async function submit(e) {
    e.preventDefault();
    if (!orgKey) { setStatus({ loading: false, error: "Pick your organization type." }); return; }
    setStatus({ loading: true, error: "" });
    try {
      const res = await fetch("/api/auth/connect/complete", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "same-origin",
        body: JSON.stringify({ ...form, businessType: orgKey, customType: orgKey === "other" ? customType.trim() : undefined }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || data.ok === false) throw new Error(data.message || "Could not finish sign-up.");
      clearAskChat();
      const invite = localStorage.getItem("kb_pending_invite");
      if (invite) {
        localStorage.removeItem("kb_pending_invite");
        nav("/app/projects/join/" + encodeURIComponent(invite));
      } else {
        nav(data.returnTo || "/app/dashboard");
      }
    } catch (err) {
      setStatus({ loading: false, error: err.message });
    }
  }

  if (error) {
    return (
      <Shell>
        <h1>Sign-in step expired</h1>
        <div className="alert alert-error">{error}</div>
        <p style={{ textAlign: "center", marginTop: 18, fontSize: 14 }}>
          <a href="/login">Back to sign in</a>
        </p>
      </Shell>
    );
  }
  if (!pending) return <Shell><p className="hint">Opening your KopaBook setup…</p></Shell>;

  return (
    <Shell>
      <h1 style={{ marginTop: 0 }}>Finish setting up KopaBook</h1>
      <p className="hint">
        <ConnectLogo size={20} /> Signed in with FVA Connect as {pending.email}.
        Tell us about your business and your book is ready. Free to start.
      </p>
      {status.error && <div className="alert alert-error">{status.error}</div>}
      <form onSubmit={submit}>
        <div className="field">
          <label htmlFor="connect-org-type">Organization type *</label>
          <select id="connect-org-type" value={orgKey} onChange={(e) => setOrgKey(e.target.value)} required>
            <option value="">Select your business type...</option>
            {ORG_TYPES.map((t) => <option key={t.key} value={t.key}>{t.icon} {t.label}</option>)}
          </select>
        </div>
        <div className="field"><label htmlFor="connect-business-name">Business name *</label><input id="connect-business-name" value={form.businessName} onChange={(e) => set("businessName", e.target.value)} required placeholder="e.g. Chidi Provisions" /></div>
        {orgKey === "other" && (
          <div className="field"><label htmlFor="connect-custom-type">What kind of business is it?</label><input id="connect-custom-type" value={customType} onChange={(e) => setCustomType(e.target.value)} placeholder="e.g. Logistics company, Laundry, Farm..." /></div>
        )}
        <div className="field"><div className="row2">
          <div><label htmlFor="connect-full-name">Your full name *</label><input id="connect-full-name" value={form.fullName} onChange={(e) => set("fullName", e.target.value)} required placeholder="Your name" /></div>
          <div><label htmlFor="connect-phone">Phone</label><input id="connect-phone" value={form.phone} onChange={(e) => set("phone", e.target.value)} placeholder="080..." /></div>
        </div></div>
        <div className="field"><label htmlFor="connect-username">Username (optional)</label><input id="connect-username" value={form.username} onChange={(e) => set("username", e.target.value)} placeholder="e.g. chidi_trades" />
        <p className="hint" style={{ marginTop: 4 }}>Letters, numbers and underscore, 3 to 20 characters.</p></div>
        <div className="field"><div className="row2">
          <div><label htmlFor="connect-country">Country</label><select id="connect-country" value={form.country} onChange={(e) => set("country", e.target.value)}>
            {COUNTRIES.map((c) => <option key={c} value={c}>{c}</option>)}
          </select></div>
          <div><label htmlFor="connect-currency">Currency</label><select id="connect-currency" value={form.currency} onChange={(e) => set("currency", e.target.value)}>
            {WORLD_CURRENCIES.map(([code, name]) => <option key={code} value={code}>{code} — {name}</option>)}
          </select></div>
        </div></div>
        <div className="field"><div className="row2">
          <div><label htmlFor="connect-state">{form.country === "Nigeria" ? "State" : "State / region"}</label>
          {form.country === "Nigeria" ? (
            <select id="connect-state" value={form.state} onChange={(e) => set("state", e.target.value)}>
              <option value="">Select...</option>
              {NIGERIAN_STATES.map((s) => <option key={s} value={s}>{s}</option>)}
            </select>
          ) : (
            <input id="connect-state" value={form.state} onChange={(e) => set("state", e.target.value)} placeholder="State or region" />
          )}</div>
          <div><label htmlFor="connect-city">City</label><input id="connect-city" value={form.city} onChange={(e) => set("city", e.target.value)} placeholder={form.country === "Nigeria" ? "e.g. Asaba" : "e.g. Accra"} /></div>
        </div></div>
        <button className="btn btn-primary btn-block" disabled={status.loading} style={{ minHeight: 48 }}>
          {status.loading ? "Creating your account..." : "Create my account"}
        </button>
      </form>
      <p className="hint" style={{ textAlign: "center", marginTop: 12 }}>
        Already have a KopaBook account? <a href="/login">Sign in</a>, then link FVA Connect in Settings.
      </p>
    </Shell>
  );
}

export function ConnectLinkPage() {
  const { pending, error } = usePending();
  const [status, setStatus] = useState({ loading: false, error: "" });

  async function act(confirm) {
    setStatus({ loading: true, error: "" });
    try {
      const res = await fetch("/api/auth/connect/confirm", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "same-origin",
        body: JSON.stringify(confirm ? { confirm: true } : { cancel: true }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || data.ok === false) throw new Error(data.message || "Could not link.");
      nav(data.returnTo || "/app/settings");
    } catch (err) {
      setStatus({ loading: false, error: err.message });
    }
  }

  if (error) {
    return (
      <Shell>
        <h1>Link step expired</h1>
        <div className="alert alert-error">{error}</div>
        <p style={{ textAlign: "center", marginTop: 18, fontSize: 14 }}>
          <a href="/app/settings">Back to Settings</a>
        </p>
      </Shell>
    );
  }
  if (!pending) return <Shell><p className="hint">Opening…</p></Shell>;

  return (
    <Shell>
      <h1 style={{ marginTop: 0 }}>Link FVA Connect?</h1>
      <p className="hint">
        <ConnectLogo size={20} /> Link FVA Connect account <strong>{pending.connectEmail}</strong> to
        your KopaBook account <strong>{pending.localEmail}</strong>?
        After this you can sign in to KopaBook with either one. Your books
        stay in KopaBook only, and you can unlink anytime in Settings.
      </p>
      {status.error && <div className="alert alert-error">{status.error}</div>}
      <button className="btn btn-primary btn-block" disabled={status.loading} style={{ minHeight: 48 }} onClick={() => act(true)}>
        {status.loading ? "Linking…" : "Yes, link these accounts"}
      </button>
      <button className="btn btn-secondary btn-block" disabled={status.loading} style={{ minHeight: 48, marginTop: 10 }} onClick={() => act(false)}>
        Cancel
      </button>
    </Shell>
  );
}
