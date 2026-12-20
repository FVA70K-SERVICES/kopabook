// KopaBook platform admin - HIDDEN ROUTE ONLY.
//
// This page lives at one unlinked address (see App.jsx: the /app/ops-*
// route). It is NOT in the menu, NOT in the sitemap, and nothing in the app
// links to it. That address is obscurity only: every control on this page
// calls a server endpoint that re-checks users.is_platform_admin on every
// request (functions/api/admin/overview.js requirePlatformAdmin), and the
// page itself only renders after /api/admin/overview succeeds. A signed-in
// non-admin gets a plain "not available" view with no hint of what lives
// here; a signed-out visitor never reaches this page at all (App.jsx sends
// them to sign-in first). The AppLock PIN gate still wraps this page
// exactly as it wraps every /app page.
//
// What this page does NOT do: it never touches the AI engine, the prompts,
// the training data or functions/api/ai/ - the AI oversight tab only READS
// the daily briefing numbers. It never changes billing behaviour: plan
// prices and tier changes use the admin endpoints the code already had,
// and nothing here invents a new charge, refund or payout.
import { useEffect, useState } from "react";
import { api, nav } from "../lib/api";
import SupportInbox from "../components/SupportInbox";

// Diagnosable error toast: message, trace id, failed path, Retry, dismiss.
function showAdminError(e, retry) {
  try {
    window.dispatchEvent(new CustomEvent("kb-admin-error", {
      detail: {
        message: (e && e.message) || "Something went wrong. Try again.",
        trace: (e && e.trace) || "",
        path: (e && e.path) || "",
        retry: typeof retry === "function" ? retry : null,
      },
    }));
  } catch {}
}

function AdminToastHost() {
  const [toast, setToast] = useState(null);
  useEffect(() => {
    const onError = (ev) => setToast(ev.detail);
    window.addEventListener("kb-admin-error", onError);
    return () => window.removeEventListener("kb-admin-error", onError);
  }, []);
  if (!toast) return null;
  return (
    <div className="kb-admin-toast" role="alert">
      <strong>{toast.message}</strong>
      {toast.path && <small>Failed path: {toast.path}</small>}
      {toast.trace && <small>Trace: {toast.trace}</small>}
      <div className="kb-admin-toast-row">
        {toast.retry && (
          <button type="button" className="btn btn-primary btn-sm"
            onClick={() => { const r = toast.retry; setToast(null); r(); }}>Retry</button>
        )}
        <button type="button" className="btn btn-secondary btn-sm"
          onClick={() => setToast(null)}>Dismiss</button>
      </div>
    </div>
  );
}

function askReason(label) {
  if (!window.confirm(label)) return null;
  const reason = window.prompt("Reason (recorded in the audit log):");
  if (!reason || reason.trim().length < 3) {
    showAdminError(new Error("A reason is required for this action."));
    return null;
  }
  return reason.trim();
}

function Tab({ id, label, active, set }) {
  return (
    <button
      type="button"
      className={"kb-padmin-tab " + (active === id ? "kb-padmin-tab-active" : "")}
      aria-selected={active === id}
      onClick={() => set(id)}
    >
      {label}
    </button>
  );
}

function Overview({ initial }) {
  const [d, setD] = useState(initial || null);
  useEffect(() => {
    if (initial) return;
    api.get("/api/admin/overview").then(setD).catch(() => {});
  }, [initial]);
  if (!d) return <p className="hint">Loading...</p>;
  const t = d.totals;
  return (
    <>
      <div className="metric-grid">
        <div className="metric-card"><span>Accounts</span><strong>{t.users}</strong></div>
        <div className="metric-card"><span>Paying</span><strong>{t.paying}</strong></div>
        <div className="metric-card"><span>Revenue</span><strong>NGN {Number(t.revenue).toLocaleString()}</strong></div>
        <div className="metric-card"><span>Businesses</span><strong>{t.activeBusinesses}</strong></div>
        <div className="metric-card"><span>Total sales recorded</span><strong>{t.sales}</strong></div>
        <div className="metric-card"><span>Suspended</span><strong>{t.suspended}</strong></div>
        <div className="metric-card"><span>Guest migrations</span><strong>{t.guestMigrations === null || t.guestMigrations === undefined ? "Not connected" : t.guestMigrations}</strong></div>
        <div className="metric-card"><span>Support open cases</span><strong>{t.supportOpen === null || t.supportOpen === undefined ? "Not connected" : t.supportOpen}</strong></div>
        <div className="metric-card"><span>Manual payments pending</span><strong>{t.manualPending === null || t.manualPending === undefined ? "Not connected" : t.manualPending}</strong></div>
        <div className="metric-card"><span>Contracts</span><strong>{t.contractsByStatus ? Object.values(t.contractsByStatus).reduce((a, b) => a + b, 0) : "Not connected"}</strong>
          {t.contractsByStatus && <small className="hint">{Object.entries(t.contractsByStatus).map(([k, v]) => k + " " + v).join(", ") || "none yet"}</small>}</div>
      </div>
      <div className="card" style={{ marginTop: 18 }}>
        <h3 style={{ marginTop: 0 }}>Accounts by tier</h3>
        <ul style={{ listStyle: "none", padding: 0, margin: 0 }}>
          {d.byTier.map((r) => (
            <li key={r.tier} style={{ display: "flex", justifyContent: "space-between", padding: "6px 0", borderBottom: "1px solid var(--border)" }}>
              <span style={{ textTransform: "capitalize" }}>{r.tier}</span><strong>{r.n}</strong>
            </li>
          ))}
        </ul>
      </div>
      <div className="card" style={{ marginTop: 18 }}>
        <h3 style={{ marginTop: 0 }}>Newest accounts</h3>
        <p style={{ margin: "0 0 8px", fontSize: 13, color: "var(--muted)" }}>Scroll sideways to see all columns.</p>
        <div style={{ overflowX: "auto", WebkitOverflowScrolling: "touch" }}>
        <table style={{ width: "100%", minWidth: 560 }}><thead><tr><th>Email</th><th>Tier</th><th>Joined</th></tr></thead>
        <tbody>{d.recentUsers.map((u) => (
          <tr key={u.id}><td title={u.email}><small>{u.email}</small></td><td style={{ textTransform: "capitalize", whiteSpace: "nowrap" }}>{u.tier}</td><td style={{ whiteSpace: "nowrap" }}><small>{String(u.created_at || "").slice(0, 10)}</small></td></tr>
        ))}</tbody></table>
        </div>
      </div>
      <div className="card" style={{ marginTop: 18 }}>
        <h3 style={{ marginTop: 0 }}>Latest payments</h3>
        <p style={{ margin: "0 0 8px", fontSize: 13, color: "var(--muted)" }}>Scroll sideways to see all columns.</p>
        <div style={{ overflowX: "auto", WebkitOverflowScrolling: "touch" }}>
        <table style={{ width: "100%", minWidth: 560 }}><thead><tr><th>Account</th><th>Plan</th><th>Amount</th><th>Status</th></tr></thead>
        <tbody>{d.recentPayments.map((p) => (
          <tr key={p.id}><td title={p.email}><small>{p.email}</small></td><td style={{ textTransform: "capitalize", whiteSpace: "nowrap" }}>{p.tier}</td><td className="money">NGN {(Number(p.amount_kobo) / 100).toLocaleString()}</td><td style={{ whiteSpace: "nowrap" }}>{p.status}</td></tr>
        ))}</tbody></table>
        </div>
      </div>
    </>
  );
}

function AccountDetail({ userId, onClose }) {
  const [d, setD] = useState(null);
  const [error, setError] = useState("");
  useEffect(() => {
    api.get("/api/admin/accounts?userId=" + userId).then(setD).catch((e) => { setError(e.message); showAdminError(e); });
  }, [userId]);
  if (error) return <div className="card"><div className="alert alert-error">{error}</div><button type="button" className="btn btn-secondary btn-sm" onClick={onClose}>Close</button></div>;
  if (!d) return <div className="card"><p className="hint">Loading account...</p></div>;
  const u = d.user;
  const s = d.subscription;
  return (
    <div className="card kb-padmin-detail">
      <h3 style={{ marginTop: 0 }}>
        {u.full_name || u.email}
        <button type="button" className="btn btn-secondary btn-sm" style={{ float: "right" }} onClick={onClose}>Close</button>
      </h3>
      <ul className="kb-padmin-kv">
        <li><span>Email</span><strong>{u.email}</strong></li>
        <li><span>Phone</span><strong>{u.phone || "-"}</strong></li>
        <li><span>Account role</span><strong>{u.role}</strong></li>
        <li><span>Status</span><strong>{u.status}</strong></li>
        <li><span>Platform admin</span><strong>{u.is_platform_admin ? "Yes" : "No"}</strong></li>
        <li><span>Joined</span><strong>{String(u.created_at || "").slice(0, 10)}</strong></li>
        <li><span>Subscription</span><strong>{s ? `${s.tier} (${s.status}, ${s.billing_cycle || "no cycle"})` : "None (free)"}</strong></li>
        {s && s.current_period_end && <li><span>Current period ends</span><strong>{String(s.current_period_end).slice(0, 10)}</strong></li>}
      </ul>
      <h4>Businesses and roles</h4>
      {(d.businesses || []).length === 0 ? (
        <p className="hint">No business memberships.</p>
      ) : (
        <div style={{ overflowX: "auto" }}>
          <table>
            <thead><tr><th>Business</th><th>Type</th><th>Role</th><th>Business status</th><th>Member suspended</th></tr></thead>
            <tbody>
              {(d.businesses || []).map((b) => (
                <tr key={b.business_id}>
                  <td><strong>{b.name || "-"}</strong></td>
                  <td>{b.business_type || "-"}</td>
                  <td style={{ textTransform: "capitalize" }}>{b.role}</td>
                  <td>{b.status || "active"}</td>
                  <td>{Number(b.suspended || 0) === 1 ? "Yes" : "No"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <p className="hint">Roles are shown here, not changed here. Business roles are managed by each business owner on the Staff page, and the platform-admin flag is a database-level grant, not a button.</p>
      <h4>Recent subscription payments</h4>
      {(d.payments || []).length === 0 ? (
        <p className="hint">No subscription payments.</p>
      ) : (
        <div style={{ overflowX: "auto" }}>
          <table>
            <thead><tr><th>Plan</th><th>Cycle</th><th>Amount</th><th>Method</th><th>Status</th><th>Paid at</th></tr></thead>
            <tbody>
              {(d.payments || []).map((p) => (
                <tr key={p.id}>
                  <td style={{ textTransform: "capitalize" }}>{p.tier}</td>
                  <td>{p.billing_cycle || "-"}</td>
                  <td className="money">{p.currency || "NGN"} {(Number(p.amount_kobo) / 100).toLocaleString()}</td>
                  <td>{p.payment_method || "-"}</td>
                  <td>{p.status}</td>
                  <td><small>{p.paid_at ? String(p.paid_at).slice(0, 16) : "-"}</small></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

function Accounts({ role }) {
  const [list, setList] = useState([]);
  const [q, setQ] = useState("");
  const [msg, setMsg] = useState("");
  const [busy, setBusy] = useState(null);
  const [inspectId, setInspectId] = useState(null);

  async function load(query) {
    try {
      const d = await api.get("/api/admin/accounts" + (query ? "?q=" + encodeURIComponent(query) : ""));
      setList(d.accounts || []);
    } catch (e) { setMsg(e.message); showAdminError(e); }
  }
  useEffect(() => { load(""); }, []);

  async function act(userId, action, extra) {
    if (action === "suspend" || action === "unsuspend") {
      const reason = askReason(action === "suspend" ? "Suspend this account?" : "Reactivate this account?");
      if (!reason) return;
      extra = { ...(extra || {}), reason };
    }
    setBusy(userId + action);
    setMsg("");
    try {
      const d = await api.post("/api/admin/accounts", { userId, action, ...(extra || {}) });
      setMsg(d.message);
      load(q);
    } catch (e) { setMsg(e.message); showAdminError(e); }
    setBusy(null);
  }

  return (
    <div>
      <div className="card">
        <h3 style={{ marginTop: 0 }}>Accounts</h3>
        {msg && <div className="alert alert-ok">{msg}</div>}
        <div className="field" style={{ maxWidth: 320 }}>
          <input placeholder="Search email or name" value={q} onChange={(e) => setQ(e.target.value)}
            onKeyDown={(e) => { if (e.key === "Enter") load(q); }} />
        </div>
        <div style={{ overflowX: "auto" }}>
          <table>
            <thead><tr><th>Account</th><th>Tier</th><th>Paid total</th><th>Businesses</th><th>Status</th><th>Actions</th></tr></thead>
            <tbody>
              {list.map((a) => (
                <tr key={a.id}>
                  <td><small>{a.email}</small><br /><small className="hint">{a.full_name || ""}</small></td>
                  <td><strong style={{ textTransform: "capitalize" }}>{a.tier}</strong><br /><small className="hint">{a.billing_cycle || ""}</small></td>
                  <td className="money">NGN {(Number(a.paid_kobo) / 100).toLocaleString()}</td>
                  <td>{a.businesses}</td>
                  <td>{a.status}</td>
                  <td style={{ whiteSpace: "nowrap" }}>
                    <button className="btn btn-secondary btn-sm" disabled={busy} onClick={() => setInspectId(a.id)}>Inspect</button>{" "}
                    <button className="btn btn-secondary btn-sm" disabled={busy} onClick={() => act(a.id, "set_tier", { tier: "starter", cycle: "manual" })}>Starter</button>{" "}
                    <button className="btn btn-secondary btn-sm" disabled={busy} onClick={() => act(a.id, "set_tier", { tier: "pro", cycle: "manual" })}>Pro</button>{" "}
                    <button className="btn btn-secondary btn-sm" disabled={busy} onClick={() => act(a.id, "set_tier", { tier: "solo", cycle: "manual" })}>Solo</button>{" "}
                    <button className="btn btn-secondary btn-sm" disabled={busy} onClick={() => act(a.id, "set_tier", { tier: "free", cycle: "manual" })}>Free</button>{" "}
                    {role === "founder" && (a.status === "suspended"
                      ? <button className="btn btn-secondary btn-sm" disabled={busy} onClick={() => act(a.id, "unsuspend")}>Unsuspend</button>
                      : <button className="btn btn-secondary btn-sm" disabled={busy} onClick={() => act(a.id, "suspend")}>Suspend</button>)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
      {inspectId && <AccountDetail userId={inspectId} onClose={() => setInspectId(null)} />}
    </div>
  );
}

function BusinessDetail({ businessId, onClose, onChanged, role }) {
  const [d, setD] = useState(null);
  const [error, setError] = useState("");
  const [msg, setMsg] = useState("");
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    api.get("/api/admin/businesses?businessId=" + businessId).then(setD).catch((e) => { setError(e.message); showAdminError(e); });
  }, [businessId]);
  async function act(action) {
    const label = action === "suspend" ? "Suspend this business? Its owner and staff will not be able to trade in it until it is restored." : "Restore this business to active?";
    const reason = askReason(label);
    if (!reason) return;
    setBusy(true);
    setMsg("");
    try {
      const r = await api.post("/api/admin/businesses", { businessId, action, reason });
      setMsg(r.message);
      const nd = await api.get("/api/admin/businesses?businessId=" + businessId);
      setD(nd);
      if (onChanged) onChanged();
    } catch (e) { setMsg(e.message); showAdminError(e); }
    setBusy(false);
  }
  if (error) return <div className="card"><div className="alert alert-error">{error}</div><button type="button" className="btn btn-secondary btn-sm" onClick={onClose}>Close</button></div>;
  if (!d) return <div className="card"><p className="hint">Loading business...</p></div>;
  const b = d.business;
  return (
    <div className="card kb-padmin-detail">
      <h3 style={{ marginTop: 0 }}>
        {b.name}
        <button type="button" className="btn btn-secondary btn-sm" style={{ float: "right" }} onClick={onClose}>Close</button>
      </h3>
      {msg && <div className="alert alert-ok">{msg}</div>}
      <ul className="kb-padmin-kv">
        <li><span>Type</span><strong>{b.business_type || "-"}</strong></li>
        <li><span>Country</span><strong>{b.country || "-"}</strong></li>
        <li><span>Currency</span><strong>{b.currency || "-"}</strong></li>
        <li><span>Status</span><strong>{b.status || "active"}</strong></li>
        <li><span>Created</span><strong>{String(b.created_at || "").slice(0, 10)}</strong></li>
        <li><span>Owner</span><strong>{b.owner_name || ""} ({b.owner_email || "-"})</strong></li>
        <li><span>Owner tier</span><strong style={{ textTransform: "capitalize" }}>{b.owner_tier}</strong></li>
        <li><span>Sales</span><strong>{b.sales}</strong></li>
        <li><span>Products</span><strong>{b.products}</strong></li>
        <li><span>Staff</span><strong>{b.staff}</strong></li>
      </ul>
      {role === "founder" && (<div className="kb-padmin-case-row">
        {b.status === "suspended" ? (
          <button type="button" className="btn btn-primary" disabled={busy} onClick={() => act("restore")}>
            {busy ? "..." : "Restore to active"}
          </button>
        ) : (
          <button type="button" className="btn btn-secondary" disabled={busy} onClick={() => act("suspend")}>
            {busy ? "..." : "Suspend business"}
          </button>
        )}
      </div>)}
      <p className="hint">Suspending stops the owner and staff trading in this business until it is restored. A suspended business cannot be closed or reopened by its owner to get around it. Your own business can never be suspended from here.</p>
      <h4>Members</h4>
      {(d.members || []).length === 0 ? (
        <p className="hint">No members.</p>
      ) : (
        <div style={{ overflowX: "auto" }}>
          <table>
            <thead><tr><th>Member</th><th>Role</th><th>Suspended</th></tr></thead>
            <tbody>
              {(d.members || []).map((m) => (
                <tr key={m.user_id}>
                  <td><small>{m.email || ""}</small><br /><small className="hint">{m.full_name || ""}</small></td>
                  <td style={{ textTransform: "capitalize" }}>{m.role}</td>
                  <td>{Number(m.suspended || 0) === 1 ? "Yes" : "No"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <h4>Latest sales</h4>
      {(d.recentSales || []).length === 0 ? (
        <p className="hint">No sales recorded yet.</p>
      ) : (
        <div style={{ overflowX: "auto" }}>
          <table>
            <thead><tr><th>Sale</th><th>Amount</th><th>Recorded</th></tr></thead>
            <tbody>
              {(d.recentSales || []).map((s) => (
                <tr key={s.id}>
                  <td>#{s.id}</td>
                  <td className="money">{b.currency || "NGN"} {Number(s.total_amount).toLocaleString()}</td>
                  <td><small>{String(s.created_at || "").slice(0, 16)}</small></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

function Businesses({ role }) {
  const [list, setList] = useState([]);
  const [inspectId, setInspectId] = useState(null);
  async function load() {
    try {
      const d = await api.get("/api/admin/businesses");
      setList(d.businesses || []);
    } catch (e) { showAdminError(e, load); }
  }
  useEffect(() => { load(); }, []);
  return (
    <div>
      <div className="card">
        <h3 style={{ marginTop: 0 }}>All businesses</h3>
        <div style={{ overflowX: "auto" }}>
          <table>
            <thead><tr><th>Business</th><th>Owner</th><th>Owner tier</th><th>Sales</th><th>Products</th><th>Staff</th><th>Status</th><th></th></tr></thead>
            <tbody>
              {list.map((b) => (
                <tr key={b.id}>
                  <td><strong>{b.name}</strong><br /><small className="hint">{b.country} · {b.currency}</small></td>
                  <td><small>{b.owner_email}</small></td>
                  <td style={{ textTransform: "capitalize" }}>{b.owner_tier}</td>
                  <td>{b.sales}</td>
                  <td>{b.products}</td>
                  <td>{b.staff}</td>
                  <td>{b.status || "active"}</td>
                  <td style={{ whiteSpace: "nowrap" }}>
                    <button className="btn btn-secondary btn-sm" onClick={() => setInspectId(b.id)}>Inspect</button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
      {inspectId && <BusinessDetail businessId={inspectId} onClose={() => setInspectId(null)} onChanged={load} role={role} />}
    </div>
  );
}

function Plans() {
  const [plans, setPlans] = useState([]);
  const [msg, setMsg] = useState("");
  const [edits, setEdits] = useState({});
  const [busy, setBusy] = useState("");

  async function load() {
    try {
      const d = await api.get("/api/admin/plans");
      setPlans(d.plans || []);
      const e = {};
      for (const p of d.plans || []) e[p.tier + "|" + p.billing_cycle] = Number(p.amount_kobo) / 100;
      setEdits(e);
    } catch (e) { setMsg(e.message); showAdminError(e); }
  }
  useEffect(() => { load(); }, []);

  async function save(tier, cycle) {
    const key = tier + "|" + cycle;
    setBusy(key);
    setMsg("");
    try {
      const d = await api.post("/api/admin/plans", { tier, cycle, amount_ngn: Number(edits[key]) });
      setMsg(d.message);
      load();
    } catch (e) { setMsg(e.message); showAdminError(e); }
    setBusy("");
  }

  return (
    <div className="card">
      <h3 style={{ marginTop: 0 }}>Subscription fees (Nigeria base prices)</h3>
      <p className="hint">
        Nigeria home prices in NGN. International prices are auto-calculated using fair PPP tiers
        (low: $1/2/4, lower-middle: $2/4/7, upper-middle: $4/8/12, high: $6/12/18 monthly USD
        for Starter/Pro/Solo). Changes apply immediately to new checkouts.
      </p>
      {msg && <div className="alert alert-ok">{msg}</div>}
      <table>
        <thead><tr><th>Plan</th><th>Cycle</th><th>Price (NGN)</th><th></th></tr></thead>
        <tbody>
          {plans.map((p) => {
            const key = p.tier + "|" + p.billing_cycle;
            return (
              <tr key={key}>
                <td style={{ textTransform: "capitalize" }}><strong>{p.tier}</strong></td>
                <td style={{ textTransform: "capitalize" }}>{p.billing_cycle}</td>
                <td>
                  <input
                    type="number" min="1" step="1" style={{ maxWidth: 140 }}
                    value={edits[key] ?? ""}
                    onChange={(e) => setEdits({ ...edits, [key]: e.target.value })}
                  />
                </td>
                <td>
                  <button className="btn btn-primary btn-sm" disabled={busy === key} onClick={() => save(p.tier, p.billing_cycle)}>
                    {busy === key ? "Saving..." : "Save"}
                  </button>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
      <p className="hint">Yearly is usually set to 10x the monthly price (2 months free).</p>
    </div>
  );
}

function Payments() {
  const [d, setD] = useState(null);
  useEffect(() => { api.get("/api/admin/overview").then(setD).catch(() => {}); }, []);
  if (!d) return <p className="hint">Loading...</p>;
  return (
    <div className="card">
      <h3 style={{ marginTop: 0 }}>Payments</h3>
      <div style={{ overflowX: "auto" }}>
        <table>
          <thead><tr><th>Account</th><th>Plan</th><th>Cycle</th><th>Amount</th><th>Method</th><th>Country</th><th>Status</th><th>Paid at</th></tr></thead>
          <tbody>
            {d.recentPayments.map((p) => (
              <tr key={p.id}>
                <td><small>{p.email}</small></td>
                <td style={{ textTransform: "capitalize" }}>{p.tier}</td>
                <td>{p.billing_cycle}</td>
                <td className="money">{p.currency || "NGN"} {(Number(p.amount_kobo) / 100).toLocaleString()}</td>
                <td>{p.payment_method || "paystack"}</td>
                <td><small>{p.country || "-"}</small></td>
                <td>{p.status}</td>
                <td><small>{p.paid_at ? String(p.paid_at).slice(0, 16) : "-"}</small></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function Promotion() {
  const [d, setD] = useState(null);
  const [failed, setFailed] = useState(false);
  const [msg, setMsg] = useState("");
  const [busy, setBusy] = useState("");

  async function load() {
    try {
      const data = await api.get("/api/admin/promo");
      setD(data);
      setFailed(false);
    } catch (e) { setFailed(true); }
  }
  useEffect(() => { load(); }, []);

  async function toggle() {
    if (!d || !d.promo) return;
    const next = d.promo.is_active ? 0 : 1;
    setBusy("toggle");
    setMsg("");
    try {
      const res = await api.post("/api/admin/promo", { action: "toggle", is_active: next });
      if (res && res.message) setMsg(res.message);
      await load();
    } catch (e) { setMsg(e.message); showAdminError(e); }
    setBusy("");
  }

  async function revoke(claim) {
    if (!window.confirm("Revoke this free Pro month claim? The account will return to its previous plan.")) return;
    setBusy("revoke-" + claim.id);
    setMsg("");
    try {
      const res = await api.post("/api/admin/promo", { action: "revoke", claim_id: claim.id });
      if (res && res.message) setMsg(res.message);
      await load();
    } catch (e) { setMsg(e.message); showAdminError(e); }
    setBusy("");
  }

  if (failed) return null;
  if (!d) return <p className="hint">Loading...</p>;
  if (!d.promo) return null;
  const promo = d.promo;
  const counts = d.counts || {};
  const claims = d.claims || [];
  const isActive = !!promo.is_active;
  return (
    <div className="card">
      <h3 style={{ marginTop: 0 }}>Promotion</h3>
      {msg && <div className="alert alert-ok">{msg}</div>}
      <ul style={{ listStyle: "none", padding: 0, margin: "0 0 12px" }}>
        <li style={{ display: "flex", justifyContent: "space-between", padding: "6px 0", borderBottom: "1px solid var(--border)" }}>
          <span>{promo.name}</span><strong>{isActive ? "On" : "Off"}</strong>
        </li>
        <li style={{ display: "flex", justifyContent: "space-between", padding: "6px 0", borderBottom: "1px solid var(--border)" }}>
          <span>Total claims</span><strong>{counts.total ?? 0}</strong>
        </li>
        <li style={{ display: "flex", justifyContent: "space-between", padding: "6px 0", borderBottom: "1px solid var(--border)" }}>
          <span>Active claims</span><strong>{counts.active ?? 0}</strong>
        </li>
      </ul>
      <button type="button" className="btn btn-primary btn-sm" disabled={busy === "toggle"} onClick={toggle}>
        {busy === "toggle" ? "Saving..." : isActive ? "Turn promotion off" : "Turn promotion on"}
      </button>
      {claims.length === 0 ? (
        <p className="hint" style={{ marginBottom: 0, marginTop: 12 }}>No claims yet.</p>
      ) : (
        <div style={{ overflowX: "auto", marginTop: 12 }}>
          <table>
            <thead><tr><th>Email</th><th>Name</th><th>Claimed</th><th>Expires</th><th>Prior tier</th><th>Status</th><th></th></tr></thead>
            <tbody>
              {claims.map((c) => (
                <tr key={c.id}>
                  <td><small>{c.email}</small></td>
                  <td><small>{c.full_name || ""}</small></td>
                  <td><small>{c.claimed_at ? String(c.claimed_at).slice(0, 10) : ""}</small></td>
                  <td><small>{c.expires_at ? String(c.expires_at).slice(0, 10) : ""}</small></td>
                  <td style={{ textTransform: "capitalize" }}>{c.prior_tier}</td>
                  <td>{c.status}</td>
                  <td style={{ whiteSpace: "nowrap" }}>
                    {c.status === "active" && (
                      <button type="button" className="btn btn-secondary btn-sm" disabled={busy === "revoke-" + c.id} onClick={() => revoke(c)}>
                        {busy === "revoke-" + c.id ? "..." : "Revoke"}
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

function ApiKeys() {
  const [d, setD] = useState(null);
  const [error, setError] = useState("");
  useEffect(() => {
    api.get("/api/admin/api-keys").then(setD).catch((e) => { setError(e.message); showAdminError(e); });
  }, []);
  async function revoke(id) {
    const reason = askReason("Revoke this API key? The developer's app will stop working immediately.");
    if (!reason) return;
    try {
      await api.del("/api/admin/api-keys?id=" + id + "&reason=" + encodeURIComponent(reason));
      const nd = await api.get("/api/admin/api-keys");
      setD(nd);
    } catch (e) { setError(e.message); showAdminError(e); }
  }
  if (error) return <div className="alert alert-error">{error}</div>;
  if (!d) return <p className="hint">Loading...</p>;
  return (
    <div className="card">
      <h3 style={{ marginTop: 0 }}>Developer API keys</h3>
      <p className="hint">{d.activeCount} active keys across the platform. Full control: revoke any key here.</p>
      <div style={{ overflowX: "auto" }}>
        <table>
          <thead><tr><th>Business</th><th>Key</th><th>Prefix</th><th>Status</th><th>Hits/hr</th><th>Last used</th><th>Created</th><th></th></tr></thead>
          <tbody>
            {(d.keys || []).map((k) => (
              <tr key={k.id}>
                <td><small>{k.business_name}<br />{k.owner_email}</small></td>
                <td>{k.name}</td>
                <td><code style={{ fontSize: 12 }}>{k.key_prefix}...</code></td>
                <td>{k.status === "active"
                  ? <span style={{ color: "#1a6b3c" }}>active</span>
                  : <span style={{ color: "#b3261e" }}>revoked</span>}</td>
                <td>{k.hits_last_hour ?? "-"}</td>
                <td><small>{k.last_used_at ? String(k.last_used_at).slice(0, 16) : "never"}</small></td>
                <td><small>{String(k.created_at).slice(0, 10)}</small></td>
                <td>{k.status === "active" && (
                  <button className="btn btn-secondary btn-sm" onClick={() => revoke(k.id)}>Revoke</button>
                )}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function CryptoPayments() {
  const [list, setList] = useState([]);
  const [msg, setMsg] = useState("");
  const [busy, setBusy] = useState(null);
  const [adminHash, setAdminHash] = useState({});

  async function load() {
    try {
      const d = await api.get("/api/crypto/admin");
      setList(d.payments || []);
    } catch (e) { setMsg(e.message); showAdminError(e); }
  }
  useEffect(() => { load(); }, []);

  async function approve(reference) {
    const hash = (adminHash[reference] || "").trim();
    if (!confirm(`Approve payment ${reference}? The transaction will be verified on the blockchain first.`)) return;
    setBusy(reference);
    setMsg("");
    try {
      const d = await api.post("/api/crypto/admin", { reference, action: "approve", tx_hash: hash || undefined });
      setMsg(d.message);
      load();
    } catch (e) { setMsg(e.message); showAdminError(e); }
    setBusy(null);
  }

  async function reject(reference) {
    const reason = window.prompt("Rejection reason (required, the user will see this):");
    if (!reason || reason.trim().length < 3) { setMsg("A reason is required to reject."); return; }
    if (!confirm(`Reject payment ${reference}?`)) return;
    setBusy(reference);
    setMsg("");
    try {
      const d = await api.post("/api/crypto/admin", { reference, action: "reject", reason: reason.trim() });
      setMsg(d.message);
      load();
    } catch (e) { setMsg(e.message); showAdminError(e); }
    setBusy(null);
  }

  function verification(p) {
    if (!p.verification_json) return null;
    try { return JSON.parse(p.verification_json); } catch { return null; }
  }

  return (
    <div className="card">
      <h3 style={{ marginTop: 0 }}>Crypto payments pending</h3>
      <p className="hint">Approval verifies the transaction on the blockchain automatically (right wallet, right token, right amount, confirmed). Never approve without a passing verification.</p>
      {msg && <div className="alert alert-ok">{msg}</div>}
      {list.length === 0 ? (
        <p className="hint">No pending crypto payments.</p>
      ) : (
        <div style={{ overflowX: "auto" }}>
          <table>
            <thead><tr><th>Account</th><th>Plan</th><th>Amount</th><th>TX hash</th><th>Status</th><th>Verification</th><th>Actions</th></tr></thead>
            <tbody>
              {list.map((p) => {
                const v = verification(p);
                return (
                  <tr key={p.reference}>
                    <td><small>{p.email}</small><br /><small className="hint">{p.full_name || ""} · {p.country || ""}</small></td>
                    <td><strong style={{ textTransform: "capitalize" }}>{p.tier}</strong><br /><small className="hint">{p.billing_cycle}</small></td>
                    <td className="money">${(Number(p.amount_usd_cents) / 100).toFixed(2)}<br /><small className="hint">{p.crypto_amount} {p.crypto_currency} · {p.crypto_currency === "BTC" ? "Bitcoin" : "Tron"}</small></td>
                    <td>
                      {p.tx_hash ? (
                        <a href={p.explorer_url} target="_blank" rel="noreferrer">
                          <small style={{ wordBreak: "break-all", maxWidth: 120, display: "inline-block" }}>{p.tx_hash.slice(0, 16)}...</small>
                        </a>
                      ) : (
                        <input className="input" style={{ width: 150 }} placeholder="Paste TX hash to approve"
                          value={adminHash[p.reference] || ""}
                          onChange={(e) => setAdminHash({ ...adminHash, [p.reference]: e.target.value })} />
                      )}
                      <br /><small className="hint">{String(p.created_at || "").slice(0, 16)}</small>
                    </td>
                    <td><small>{p.status}</small>{p.expires_at && <><br /><small className="hint">expires {String(p.expires_at).slice(0, 16)}</small></>}</td>
                    <td><small className="hint">{v ? (v.ok ? `Passed: ${v.detail || ""}` : `Failed: ${v.error || ""}`) : "Not checked yet"}</small></td>
                    <td style={{ whiteSpace: "nowrap" }}>
                      <button className="btn btn-primary btn-sm" disabled={busy === p.reference}
                        onClick={() => approve(p.reference)}>
                        {busy === p.reference ? "..." : "Verify and approve"}
                      </button>{" "}
                      <button className="btn btn-secondary btn-sm" disabled={busy === p.reference}
                        onClick={() => reject(p.reference)}>Reject</button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

// AI oversight - READ ONLY. The daily briefing numbers the Admin AI itself
// reads (/api/admin/ai/briefing): today's figures, AI questions and actions
// today, and the two anomalies it watches. Nothing here sends a message to
// the AI, confirms a proposal, or changes any setting. The engine, the
// prompts and functions/api/ai/ are never touched from this page.
function AiOversight() {
  const [d, setD] = useState(null);
  const [error, setError] = useState("");
  useEffect(() => {
    api.get("/api/admin/ai/briefing").then(setD).catch((e) => { setError(e.message); showAdminError(e); });
  }, []);
  if (error) return <div className="alert alert-error">{error}</div>;
  if (!d) return <p className="hint">Loading...</p>;
  const b = d.briefing || {};
  const cards = b.cards || {};
  const ai = cards.ai_today || {};
  const all = cards.all_time || {};
  const growth = cards.growth || {};
  return (
    <div>
      <div className="card">
        <h3 style={{ marginTop: 0 }}>AI oversight - read only</h3>
        <p className="hint">What the platform AI did today, from the same briefing the Admin AI reads. This tab cannot send the AI a message, confirm an action, or change the engine.</p>
        <div className="metric-grid">
          <div className="metric-card"><span>AI questions today</span><strong>{ai.questions ?? "-"}</strong></div>
          <div className="metric-card"><span>AI actions today</span><strong>{ai.actions ?? "-"}</strong></div>
          <div className="metric-card"><span>Signups today</span><strong>{cards.signups ?? "-"}</strong></div>
          <div className="metric-card"><span>Revenue today</span><strong>NGN {Number(cards.revenue_ngn || 0).toLocaleString()}</strong></div>
          <div className="metric-card"><span>Support cases open</span><strong>{cards.support_open ?? "-"}</strong></div>
          <div className="metric-card"><span>Cases waiting for first reply</span><strong>{cards.awaiting_first_response ?? "-"}</strong></div>
          <div className="metric-card"><span>Payments pending</span><strong>{cards.pending_payments ?? "-"}</strong></div>
          <div className="metric-card"><span>Subscriptions expiring in 7 days</span><strong>{cards.expiring_7d ?? "-"}</strong></div>
          <div className="metric-card"><span>Manual payments older than 48h</span><strong>{cards.manual_pending_older_48h ?? "-"}</strong></div>
          <div className="metric-card"><span>Failed payments today</span><strong>{cards.failed_payments_today ?? "-"}</strong></div>
        </div>
      </div>
      <div className="card" style={{ marginTop: 18 }}>
        <h3 style={{ marginTop: 0 }}>All time</h3>
        <ul className="kb-padmin-kv">
          <li><span>Accounts</span><strong>{all.users ?? "-"}</strong></li>
          <li><span>Businesses</span><strong>{all.businesses ?? "-"}</strong></li>
          <li><span>Active businesses</span><strong>{all.active_businesses ?? "-"}</strong></li>
          <li><span>Paying accounts</span><strong>{all.paying ?? "-"}</strong></li>
          <li><span>Subscription revenue</span><strong>NGN {Number(all.subscription_revenue_ngn || 0).toLocaleString()}</strong></li>
          <li><span>Sales recorded</span><strong>{all.sales_recorded_count ?? "-"}</strong></li>
          <li><span>Sales volume</span><strong>NGN {Number(all.sales_recorded_volume_ngn || 0).toLocaleString()}</strong></li>
          <li><span>Paid upgrades</span><strong>{growth.paid_upgrades_total ?? "-"}</strong></li>
        </ul>
        {Array.isArray(all.tiers) && all.tiers.length > 0 && (
          <>
            <h4>Accounts by tier</h4>
            <ul className="kb-padmin-kv">
              {all.tiers.map((t) => (
                <li key={t.tier}><span style={{ textTransform: "capitalize" }}>{t.tier}</span><strong>{t.count ?? t.n ?? "-"}</strong></li>
              ))}
            </ul>
          </>
        )}
        {Array.isArray(growth.signups_by_month) && growth.signups_by_month.length > 0 && (
          <>
            <h4>Signups by month</h4>
            <ul className="kb-padmin-kv">
              {growth.signups_by_month.map((m) => (
                <li key={m.month}><span>{m.month}</span><strong>{m.count ?? m.n ?? "-"} new accounts</strong></li>
              ))}
            </ul>
          </>
        )}
      </div>
      {b.message && (
        <div className="card" style={{ marginTop: 18 }}>
          <h3 style={{ marginTop: 0 }}>Briefing text</h3>
          <p style={{ whiteSpace: "pre-wrap", margin: 0 }}>{b.message}</p>
          <p className="hint" style={{ marginBottom: 0 }}>Generated {b.generated_at ? String(b.generated_at).slice(0, 16) : ""}. Deterministic figures, no model involved in the numbers.</p>
        </div>
      )}
    </div>
  );
}

const AI_VOICES = ["ng_female", "ng_male", "default"];
const AI_VOICE_LABELS = { ng_female: "Nigerian female", ng_male: "Nigerian male", default: "Default" };
const AI_LANGUAGES = ["en", "pcm", "ha", "yo", "ig"];
const AI_LANGUAGE_LABELS = { en: "English", pcm: "Pidgin", ha: "Hausa", yo: "Yoruba", ig: "Igbo" };

// Platform settings - the settings the code already exposes. The Admin AI
// door's own voice, language and auto-speak
// (/api/admin/ai/settings, stored per owner account). These are completely
// separate from the per-business Ask Kopa assistant settings. Plan prices
// live under Plans & fees and the promotion switch under Promotion.
function PlatformSettings() {
  const [s, setS] = useState(null);
  const [msg, setMsg] = useState("");
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    api.get("/api/admin/ai/settings").then((d) => setS(d.settings)).catch((e) => { setMsg(e.message); showAdminError(e); });
  }, []);
  async function save(patch) {
    setBusy(true);
    setMsg("");
    try {
      const d = await api.post("/api/admin/ai/settings", patch);
      setS(d.settings || { ...s, ...patch });
      setMsg("Saved.");
    } catch (e) { setMsg(e.message); showAdminError(e); }
    setBusy(false);
  }
  if (!s) return <p className="hint">Loading...</p>;
  return (
    <div className="card">
      <h3 style={{ marginTop: 0 }}>Platform settings</h3>
      {msg && <div className="alert alert-ok">{msg}</div>}
      <p className="hint">Admin AI door settings. These do not touch the per-business Ask Kopa assistant, its prompts, or its engine.</p>
      <div className="kb-padmin-settings">
        <label className="field">
          <span className="hint">Admin AI voice</span>
          <select value={s.voice} disabled={busy} onChange={(e) => save({ voice: e.target.value })}>
            {AI_VOICES.map((v) => <option key={v} value={v}>{AI_VOICE_LABELS[v]}</option>)}
          </select>
        </label>
        <label className="field">
          <span className="hint">Admin AI language</span>
          <select value={s.language} disabled={busy} onChange={(e) => save({ language: e.target.value })}>
            {AI_LANGUAGES.map((l) => <option key={l} value={l}>{AI_LANGUAGE_LABELS[l]}</option>)}
          </select>
        </label>
        <label className="field kb-padmin-check">
          <input
            type="checkbox" checked={!!s.auto_speak} disabled={busy}
            onChange={(e) => save({ auto_speak: e.target.checked ? 1 : 0 })}
          />
          <span>Read Admin AI replies aloud automatically</span>
        </label>
      </div>
      <p className="hint">Plan prices live under Plans &amp; fees. The promotion switch lives under Promotion.</p>
    </div>
  );
}

function ManualQueue() {
  const [list, setList] = useState(null);
  const [msg, setMsg] = useState("");
  const [busy, setBusy] = useState(null);
  async function load() {
    try {
      const d = await api.get("/api/admin/manual");
      setList(d.payments || []);
    } catch (e) { showAdminError(e, load); setList([]); }
  }
  useEffect(() => { load(); }, []);
  async function review(p, decision) {
    const label = decision === "approved"
      ? "Approve this transfer proof? The plan becomes active on the account."
      : "Reject this transfer proof?";
    if (!window.confirm(label)) return;
    const reason = window.prompt("Reason for this decision (recorded in the audit log):");
    if (!reason || reason.trim().length < 3) { setMsg("A reason is required."); return; }
    setBusy(p.id);
    try {
      const d = await api.post("/api/admin/manual/review", { id: p.id, decision, reason: reason.trim() });
      setMsg(d.message);
      load();
    } catch (e) { showAdminError(e, () => review(p, decision)); }
    setBusy(null);
  }
  if (!list) return <p className="hint">Loading...</p>;
  return (
    <div className="card">
      <h3 style={{ marginTop: 0 }}>Manual transfer proof queue</h3>
      {msg && <div className="alert alert-ok">{msg}</div>}
      {list.length === 0 ? <p className="hint">No pending manual payments.</p> : (
        <div style={{ overflowX: "auto" }}>
          <table>
            <thead><tr><th>Reference</th><th>Account</th><th>Plan</th><th>Amount</th><th>Proof</th><th>Sent</th><th></th></tr></thead>
            <tbody>
              {list.map((p) => (
                <tr key={p.id}>
                  <td><small>{p.reference_number || p.id}</small></td>
                  <td><small>{p.user_email || p.user_id}</small></td>
                  <td style={{ textTransform: "capitalize" }}>{p.tier} {p.billing_cycle}</td>
                  <td className="money">NGN {(Number(p.amount_kobo) / 100).toLocaleString()}</td>
                  <td>{p.proof_url ? <a href={p.proof_url} target="_blank" rel="noreferrer">View proof</a> : <small className="hint">No proof file</small>}</td>
                  <td><small>{String(p.created_at || "").slice(0, 16)}</small></td>
                  <td style={{ whiteSpace: "nowrap" }}>
                    <button className="btn btn-primary btn-sm" disabled={busy === p.id} onClick={() => review(p, "approved")}>Approve</button>{" "}
                    <button className="btn btn-secondary btn-sm" disabled={busy === p.id} onClick={() => review(p, "rejected")}>Reject</button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

function Announcements() {
  const [d, setD] = useState(null);
  const [title, setTitle] = useState("");
  const [body, setBody] = useState("");
  const [endsAt, setEndsAt] = useState("");
  const [msg, setMsg] = useState("");
  async function load() {
    try { setD(await api.get("/api/admin/announcements")); }
    catch (e) { showAdminError(e, load); }
  }
  useEffect(() => { load(); }, []);
  async function create() {
    try {
      const r = await api.post("/api/admin/announcements", {
        action: "create", title, body,
        ends_at: endsAt ? endsAt.replace("T", " ") + ":00" : undefined,
      });
      setMsg(r.message); setTitle(""); setBody(""); setEndsAt(""); load();
    } catch (e) { showAdminError(e, create); }
  }
  async function toggle(a) {
    const action = a.is_active ? "deactivate" : "activate";
    if (!window.confirm((a.is_active ? "Switch off" : "Switch on") + " this announcement?")) return;
    const reason = window.prompt("Reason (recorded in the audit log):");
    if (!reason || reason.trim().length < 3) { setMsg("A reason is required."); return; }
    try {
      const r = await api.post("/api/admin/announcements", { action, id: a.id, reason: reason.trim() });
      setMsg(r.message); load();
    } catch (e) { showAdminError(e, () => toggle(a)); }
  }
  if (!d) return <p className="hint">Loading...</p>;
  return (
    <div>
      <div className="card">
        <h3 style={{ marginTop: 0 }}>Announcements</h3>
        {msg && <div className="alert alert-ok">{msg}</div>}
        {!d.connected && <p className="hint">Not connected. {d.message || ""}</p>}
        <div className="field"><label>Title</label>
          <input value={title} onChange={(e) => setTitle(e.target.value)} maxLength={120} /></div>
        <div className="field"><label>Message</label>
          <textarea value={body} onChange={(e) => setBody(e.target.value)} maxLength={1000} rows={3} /></div>
        <div className="field"><label>Ends at (optional)</label>
          <input type="datetime-local" value={endsAt} onChange={(e) => setEndsAt(e.target.value)} /></div>
        <button type="button" className="btn btn-primary" onClick={create}>Publish announcement</button>
        <p className="hint">Signed-in users see active announcements as a banner in the app. They can dismiss it on their device.</p>
      </div>
      <div className="card" style={{ marginTop: 18 }}>
        {(d.announcements || []).length === 0 ? <p className="hint">No announcements yet.</p> : (
          <ul className="kb-padmin-kv">
            {d.announcements.map((a) => (
              <li key={a.id}>
                <span><strong>{a.title}</strong><br /><small className="hint">{a.body}</small><br />
                  <small className="hint">{a.is_active ? "Active" : "Off"} · {String(a.starts_at || "").slice(0, 16)}{a.ends_at ? " to " + String(a.ends_at).slice(0, 16) : ""}</small></span>
                <button type="button" className="btn btn-secondary btn-sm" onClick={() => toggle(a)}>
                  {a.is_active ? "Switch off" : "Switch on"}
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}

function TeamRoles() {
  const [d, setD] = useState(null);
  const [email, setEmail] = useState("");
  const [role, setRole] = useState("support");
  const [msg, setMsg] = useState("");
  async function load() {
    try { setD(await api.get("/api/admin/team")); }
    catch (e) { showAdminError(e, load); }
  }
  useEffect(() => { load(); }, []);
  async function save() {
    if (!window.confirm("Set role " + role + " for " + email + "?")) return;
    const reason = window.prompt("Reason (recorded in the audit log):");
    if (!reason || reason.trim().length < 3) { setMsg("A reason is required."); return; }
    try {
      const r = await api.post("/api/admin/team", { email, role, reason: reason.trim() });
      setMsg(r.message); setEmail(""); load();
    } catch (e) { showAdminError(e, save); }
  }
  if (!d) return <p className="hint">Loading...</p>;
  return (
    <div>
      <div className="card">
        <h3 style={{ marginTop: 0 }}>Team roles</h3>
        {msg && <div className="alert alert-ok">{msg}</div>}
        {!d.connected && <p className="hint">Not connected. {d.message || ""}</p>}
        <p className="hint">Founder has full control. Operations handles subscriptions and manual review. Support handles the support inbox and can view businesses. No team member can grant roles, change prices or suspend a business. Only the founder manages roles, here and nowhere else.</p>
        <div className="field"><label>Account email</label>
          <input value={email} onChange={(e) => setEmail(e.target.value)} inputMode="email" /></div>
        <div className="field"><label>Role</label>
          <select value={role} onChange={(e) => setRole(e.target.value)}>
            <option value="support">Support</option>
            <option value="operations">Operations</option>
            <option value="founder">Founder</option>
            <option value="none">Remove team access</option>
          </select></div>
        <button type="button" className="btn btn-primary" onClick={save}>Save role</button>
      </div>
      <div className="card" style={{ marginTop: 18 }}>
        <h3 style={{ marginTop: 0 }}>Current team</h3>
        {(d.team || []).length === 0 ? <p className="hint">No team roles recorded yet.</p> : (
          <ul className="kb-padmin-kv">
            {d.team.map((m) => (
              <li key={m.id}><span>{m.full_name || ""} <small className="hint">{m.email}</small></span>
                <strong style={{ textTransform: "capitalize" }}>{m.platform_role}</strong></li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}

function AuditLog() {
  const [entries, setEntries] = useState(null);
  const [actor, setActor] = useState("");
  const [action, setAction] = useState("");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  async function load() {
    const params = new URLSearchParams();
    if (actor) params.set("actor", actor);
    if (action) params.set("action", action);
    if (from) params.set("from", from);
    if (to) params.set("to", to);
    try {
      const d = await api.get("/api/admin/audit-log?" + params.toString());
      setEntries(d.entries || []);
    } catch (e) { showAdminError(e, load); setEntries([]); }
  }
  useEffect(() => { load(); }, []);
  return (
    <div className="card">
      <h3 style={{ marginTop: 0 }}>Audit log</h3>
      <p className="hint">Read only. Every admin write is recorded here with the actor and their role.</p>
      <div className="kb-padmin-filters">
        <div className="field"><label>Actor user id</label>
          <input value={actor} onChange={(e) => setActor(e.target.value)} inputMode="numeric" /></div>
        <div className="field"><label>Action</label>
          <input value={action} onChange={(e) => setAction(e.target.value)} placeholder="business.suspend" /></div>
        <div className="field"><label>From</label>
          <input type="date" value={from} onChange={(e) => setFrom(e.target.value)} /></div>
        <div className="field"><label>To</label>
          <input type="date" value={to} onChange={(e) => setTo(e.target.value)} /></div>
        <button type="button" className="btn btn-primary" onClick={load}>Filter</button>
      </div>
      {!entries ? <p className="hint">Loading...</p> : entries.length === 0 ? (
        <p className="hint">No audit entries match.</p>
      ) : (
        <div style={{ overflowX: "auto" }}>
          <table>
            <thead><tr><th>When</th><th>Actor</th><th>Action</th><th>Entity</th><th>Detail</th></tr></thead>
            <tbody>
              {entries.map((e) => (
                <tr key={e.id}>
                  <td><small>{String(e.created_at || "").slice(0, 16)}</small></td>
                  <td><small>{e.actor_email || e.actor_user_id || "-"}</small></td>
                  <td><small>{e.action_type}</small></td>
                  <td><small>{e.entity_type || ""} {e.entity_id || ""}</small></td>
                  <td><small className="hint">{String(e.metadata_json || "").slice(0, 160)}</small></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

function SystemHealth() {
  const [d, setD] = useState(null);
  const [cachesList, setCachesList] = useState([]);
  useEffect(() => {
    api.get("/api/admin/system").then(setD).catch((e) => showAdminError(e));
    if (window.caches && window.caches.keys) {
      window.caches.keys().then(setCachesList).catch(() => {});
    }
  }, []);
  if (!d) return <p className="hint">Loading...</p>;
  const c = d.counts || {};
  const show = (v) => (v === null || v === undefined ? "Not connected" : Number(v).toLocaleString());
  return (
    <div className="card">
      <h3 style={{ marginTop: 0 }}>System health</h3>
      <ul className="kb-padmin-kv">
        <li><span>Database</span><strong>{d.dbReachable ? "Reachable" : "Not reachable"}</strong></li>
        <li><span>Accounts</span><strong>{show(c.users)}</strong></li>
        <li><span>Businesses</span><strong>{show(c.businesses)}</strong></li>
        <li><span>Sales recorded</span><strong>{show(c.sales)}</strong></li>
        <li><span>Guest migrations</span><strong>{show(c.guestMigrations)}</strong></li>
        <li><span>Contracts</span><strong>{show(c.contracts)}</strong></li>
        <li><span>Announcements</span><strong>{show(c.announcements)}</strong></li>
        <li><span>Audit entries</span><strong>{show(c.auditLogs)}</strong></li>
        <li><span>Paystack</span><strong>{d.providers && d.providers.paystackConfigured ? "Configured (read only here)" : "Not configured"}</strong></li>
        <li><span>AI provider</span><strong>{d.providers && d.providers.aiConfigured ? "Configured (status only)" : "Not configured"}</strong></li>
        <li><span>Feature flags</span><strong>Not connected</strong></li>
        <li><span>App shell cache on this device</span><strong>{cachesList.length ? cachesList.join(", ") : "None found"}</strong></li>
      </ul>
      <p className="hint">Provider status is a yes or no only. Keys are never shown or edited here. {d.featureFlags ? d.featureFlags.note : ""}</p>
    </div>
  );
}


export default function AdminPage() {
  const [tab, setTab] = useState("overview");
  // Page gate: the admin only renders after /api/admin/overview succeeds.
  // The server re-checks is_platform_admin on that call, so this is not
  // client-side security, it is just the loading/denied view. The denied
  // view deliberately says nothing about an admin page existing.
  const [gate, setGate] = useState({ state: "loading", overview: null });

  useEffect(() => {
    // Page gate: role first, then overview only for roles that may see it.
    api.get("/api/admin/me")
      .then(async (me) => {
        let overview = null;
        if ((me.tabs || []).includes("overview")) {
          overview = await api.get("/api/admin/overview").catch(() => null);
        }
        setTab((me.tabs || ["overview"])[0]);
        setGate({ state: "ok", overview, role: me.role, tabs: me.tabs || [] });
      })
      .catch(() => setGate({ state: "denied", overview: null }));
  }, []);

  async function logout() {
    try { await api.logout(); } finally { nav("/login"); }
  }

  if (gate.state === "loading") {
    return (
      <div className="kb-padmin">
        <p className="hint" style={{ padding: 24 }}>Loading...</p>
      </div>
    );
  }

  if (gate.state === "denied") {
    return (
      <div className="kb-padmin">
        <div className="kb-padmin-top">
          <a href="/app/dashboard">Back to Dashboard</a>
        </div>
        <main className="kb-padmin-main">
          <div className="card">
            <h2>This page is not available</h2>
            <p className="hint">The address you opened does not have anything for this account.</p>
            <button type="button" className="btn btn-primary" onClick={() => nav("/app/dashboard")}>Back to Dashboard</button>
          </div>
        </main>
      </div>
    );
  }

  return (
    <div className="kb-padmin">
      <header className="kb-padmin-top">
        <a href="/app/dashboard">Back to Dashboard</a>
        <strong>Platform admin</strong>
        <button type="button" className="btn btn-secondary btn-sm" onClick={logout}>Log out</button>
      </header>
      <main className="kb-padmin-main">
        <div className="page-head"><h1>Platform admin</h1></div>
        <div className="kb-padmin-tabs" role="tablist" aria-label="Admin sections">
          {gate.tabs.includes("overview") && <Tab id="overview" label="Overview" active={tab} set={setTab} />}
          {gate.tabs.includes("accounts") && <Tab id="accounts" label="Accounts" active={tab} set={setTab} />}
          {gate.tabs.includes("businesses") && <Tab id="businesses" label="Businesses" active={tab} set={setTab} />}
          {gate.tabs.includes("support") && <Tab id="support" label="Support" active={tab} set={setTab} />}
          {gate.tabs.includes("manual") && <Tab id="manual" label="Manual queue" active={tab} set={setTab} />}
          {gate.tabs.includes("payments") && <Tab id="payments" label="Payments" active={tab} set={setTab} />}
          {gate.tabs.includes("crypto") && <Tab id="crypto" label="Crypto" active={tab} set={setTab} />}
          {gate.tabs.includes("plans") && <Tab id="plans" label="Plans & fees" active={tab} set={setTab} />}
          {gate.tabs.includes("promotion") && <Tab id="promotion" label="Promotion" active={tab} set={setTab} />}
          {gate.tabs.includes("apikeys") && <Tab id="apikeys" label="API keys" active={tab} set={setTab} />}
          {gate.tabs.includes("announcements") && <Tab id="announcements" label="Announcements" active={tab} set={setTab} />}
          {gate.tabs.includes("team") && <Tab id="team" label="Team" active={tab} set={setTab} />}
          {gate.tabs.includes("audit") && <Tab id="audit" label="Audit log" active={tab} set={setTab} />}
          {gate.tabs.includes("system") && <Tab id="system" label="System" active={tab} set={setTab} />}
          {gate.tabs.includes("ai") && <Tab id="ai" label="AI oversight" active={tab} set={setTab} />}
          {gate.tabs.includes("settings") && <Tab id="settings" label="Settings" active={tab} set={setTab} />}
        </div>
        <p className="hint">Signed in as {gate.role}. Every action here is recorded in the audit log.</p>
        {tab === "overview" && gate.tabs.includes("overview") && <Overview initial={gate.overview} />}
        {tab === "accounts" && gate.tabs.includes("accounts") && <Accounts role={gate.role} />}
        {tab === "businesses" && gate.tabs.includes("businesses") && <Businesses role={gate.role} />}
        {tab === "support" && gate.tabs.includes("support") && <SupportInbox />}
        {tab === "manual" && gate.tabs.includes("manual") && <ManualQueue />}
        {tab === "payments" && gate.tabs.includes("payments") && <Payments />}
        {tab === "crypto" && gate.tabs.includes("crypto") && <CryptoPayments />}
        {tab === "plans" && gate.tabs.includes("plans") && <Plans />}
        {tab === "promotion" && gate.tabs.includes("promotion") && <Promotion />}
        {tab === "apikeys" && gate.tabs.includes("apikeys") && <ApiKeys />}
        {tab === "announcements" && gate.tabs.includes("announcements") && <Announcements />}
        {tab === "team" && gate.tabs.includes("team") && <TeamRoles />}
        {tab === "audit" && gate.tabs.includes("audit") && <AuditLog />}
        {tab === "system" && gate.tabs.includes("system") && <SystemHealth />}
        {tab === "ai" && gate.tabs.includes("ai") && <AiOversight />}
        {tab === "settings" && gate.tabs.includes("settings") && <PlatformSettings />}
        <AdminToastHost />
      </main>
    </div>
  );
}
