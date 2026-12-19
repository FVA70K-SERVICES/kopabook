import { useEffect, useState } from "react";
import { nav } from "../lib/api";
import {
  startGuest, guestCounts, migrateGuestBook, clearGuest,
  markPendingMigration, guestHasData,
} from "../lib/guest.js";

// Entry button for login and register screens. Same family as the
// other options, 44px target, no wall.
export function ContinueAsGuest() {
  const [busy, setBusy] = useState(false);
  async function go() {
    setBusy(true);
    try {
      await startGuest();
      nav("/app/dashboard");
    } catch {
      setBusy(false);
    }
  }
  return (
    <div style={{ marginTop: 18, textAlign: "center" }}>
      <button type="button" className="btn btn-block" onClick={go} disabled={busy}
        style={{ minHeight: 44, width: "100%" }}>
        {busy ? "Opening your book..." : "Continue as guest, no account needed"}
      </button>
      <p className="hint" style={{ marginTop: 8 }}>
        Start recording now. Your records live on this phone until you create a free account.
      </p>
    </div>
  );
}

// Calm, persistent guest banner inside the app.
export function GuestBanner() {
  return (
    <div role="status" style={{
      display: "flex", flexWrap: "wrap", gap: 8, alignItems: "center",
      justifyContent: "space-between", padding: "10px 14px", margin: "0 0 14px",
      borderRadius: 12, background: "var(--card, #f3f7f4)",
      border: "1px solid var(--border, #d8e2da)", fontSize: 14,
    }}>
      <span><strong>Guest mode.</strong> Your records live on this phone.</span>
      <a href="/register" onClick={markPendingMigration}
        style={{ minHeight: 44, display: "inline-flex", alignItems: "center", fontWeight: 600 }}>
        Create free account to back up
      </a>
    </div>
  );
}

// After sign-in or registration with guest data on the phone: ask,
// never silently merge, never silently delete.
export function GuestMergePrompt({ session }) {
  const [counts, setCounts] = useState(null);
  const [state, setState] = useState({ busy: false, error: "", done: null, progress: "" });
  const [dismissed, setDismissed] = useState(false);

  useEffect(() => {
    if (!session || session.guest) return;
    guestHasData().then((has) => { if (has) guestCounts().then(setCounts); });
  }, [session]);

  if (!counts || dismissed) return null;

  async function bring() {
    setState({ busy: true, error: "", done: null, progress: "Starting..." });
    try {
      const data = await migrateGuestBook((p) =>
        setState((s) => ({ ...s, progress: p })));
      setState({ busy: false, error: "", done: data.counts || {}, progress: "" });
    } catch (e) {
      setState({ busy: false, error: e.message, done: null, progress: "" });
    }
  }
  async function discard() {
    if (!window.confirm("Delete the guest records on this phone? This cannot be undone.")) return;
    await clearGuest();
    setDismissed(true);
  }

  return (
    <div className="card" role="dialog" aria-label="Guest records found"
      style={{ margin: "14px", padding: 18, borderRadius: 14 }}>
      <h2 style={{ marginTop: 0 }}>Your guest book is on this phone</h2>
      {state.done ? (
        <>
          <p>
            Done. Moved {state.done.sales || 0} sales, {state.done.products || 0} products,{" "}
            {state.done.customers || 0} customers, {state.done.expenses || 0} expenses and{" "}
            {state.done.projects || 0} projects into your account.
          </p>
          <button className="btn btn-primary" style={{ minHeight: 44 }}
            onClick={() => nav("/app/dashboard")}>Open my book</button>
        </>
      ) : (
        <>
          <p>
            {counts.businessName}: {counts.sales} sales, {counts.products} products,{" "}
            {counts.customers} customers, {counts.expenses} expenses, {counts.projects} projects.
            Bring them into your account, or discard them. Nothing moves until you choose.
          </p>
          {state.error && <div className="alert alert-error">{state.error}</div>}
          {state.busy && <p className="hint">{state.progress}</p>}
          <div style={{ display: "flex", flexWrap: "wrap", gap: 10 }}>
            <button className="btn btn-primary" style={{ minHeight: 44 }}
              disabled={state.busy} onClick={bring}>
              {state.busy ? "Moving..." : "Bring my guest book into my account"}
            </button>
            <button className="btn" style={{ minHeight: 44 }}
              disabled={state.busy} onClick={() => setDismissed(true)}>
              Decide later
            </button>
            <button className="btn" style={{ minHeight: 44 }}
              disabled={state.busy} onClick={discard}>
              Discard guest records
            </button>
          </div>
        </>
      )}
    </div>
  );
}
