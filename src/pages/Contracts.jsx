import { useEffect, useState } from "react";
import { api, todayISO } from "../lib/api";
import { WORLD_CURRENCIES } from "../lib/businessTypes";
import { CONTRACT_TEMPLATES, STATUS_LABELS, moneyText } from "../lib/contracts";
import { ContractDocument, SignaturePad } from "./ContractPublic";

function blankForm(session, template) {
  return {
    templateKey: template ? template.key : "blank",
    title: template && template.key !== "blank" ? template.label : "",
    partyAName: session?.business?.name || "",
    partyAContact: "",
    partyBName: "",
    partyBContact: "",
    scope: template ? template.scope : "",
    terms: template ? template.terms : "",
    amount: "",
    currency: session?.business?.currency || "NGN",
    startDate: todayISO(),
    endDate: "",
    paymentDueDate: "",
    renewalDate: "",
    customerId: "",
    projectId: "",
  };
}
function formFromContract(c) {
  return {
    templateKey: c.template_key, title: c.title,
    partyAName: c.party_a_name, partyAContact: c.party_a_contact,
    partyBName: c.party_b_name, partyBContact: c.party_b_contact,
    scope: c.scope, terms: c.terms, amount: c.amount, currency: c.currency,
    startDate: c.start_date || "", endDate: c.end_date || "",
    paymentDueDate: c.payment_due_date || "", renewalDate: c.renewal_date || "",
    customerId: c.customer_id || "", projectId: c.project_id || "",
  };
}
const EVENT_LABELS = {
  created: "Created", edited: "Edited", sent: "Sent for signing",
  share_revoked: "Signing link cancelled", owner_signed: "Signed by sender",
  signed: "Signed by the other party", cancelled: "Cancelled",
  payment_linked: "Recorded payment linked",
  payment_unlinked: "Recorded payment unlinked",
};

export default function ContractsPage({ session }) {
  const [data, setData] = useState(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [form, setForm] = useState(null);
  const [editingId, setEditingId] = useState(null);
  const [detail, setDetail] = useState(null);
  const [shareUrl, setShareUrl] = useState("");
  const [busy, setBusy] = useState(false);
  const [ownerName, setOwnerName] = useState(session?.user?.fullName || "");
  const [ownerSignature, setOwnerSignature] = useState("");
  const [linkPaymentId, setLinkPaymentId] = useState("");

  async function load() {
    try {
      setData(await api.get("/api/contracts"));
    } catch (e) {
      setError(e.message);
    }
  }
  useEffect(() => { load(); }, []);

  async function openDetail(id) {
    setError("");
    try {
      setDetail(await api.get(`/api/contracts/${id}`));
      setShareUrl("");
      window.scrollTo({ top: 0 });
    } catch (e) { setError(e.message); }
  }
  async function saveForm() {
    setBusy(true);
    setError("");
    try {
      const payload = { ...form, amount: Number(form.amount || 0),
        customerId: form.customerId || null, projectId: form.projectId || null };
      if (editingId) {
        const res = await api.patch(`/api/contracts/${editingId}`, { action: "update", ...payload });
        setDetail(res);
        setNotice("Contract saved.");
      } else {
        const res = await api.post("/api/contracts", payload);
        setNotice("Contract created as a draft. Open it to sign and send.");
        await load();
        await openDetail(res.contract.id);
      }
      setForm(null);
      setEditingId(null);
      await load();
    } catch (e) { setError(e.message); } finally { setBusy(false); }
  }
  async function act(action, extra = {}) {
    if (!detail) return;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const res = await api.patch(`/api/contracts/${detail.contract.id}`, { action, ...extra });
      setDetail(res);
      if (res.shareUrl) setShareUrl(res.shareUrl);
      if (action === "send") {
        setNotice(res.emailSent
          ? "Sent by email. The signing link below also works for WhatsApp."
          : (res.emailNote || "Signing link ready. Share it by WhatsApp, email or copy it. The other party needs no account."));
      }
      if (action === "cancel") setNotice("Contract cancelled. The history stays on record.");
      if (action === "revokeShare") { setShareUrl(""); setNotice("Signing link cancelled. Send again for a fresh link."); }
      if (action === "ownerSign") setNotice("You have signed. Send it so the other party can sign too.");
      if (action === "linkPayment") setNotice("Recorded payment linked to this contract.");
      await load();
    } catch (e) { setError(e.message); } finally { setBusy(false); }
  }
  function whatsappUrl(c) {
    const text = `Hello ${c.party_b_name}, please read and sign this contract. No KopaBook account is needed: ${shareUrl}`;
    const phone = String(c.party_b_contact || "").replace(/[^0-9]/g, "");
    return phone.length >= 10
      ? `https://wa.me/${phone}?text=${encodeURIComponent(text)}`
      : `https://wa.me/?text=${encodeURIComponent(text)}`;
  }

  const usage = data?.usage;
  const c = detail?.contract;

  return (
    <div className="contracts-page">
      <div className="page-head">
        <h1>Contracts</h1>
        <div className="contract-actions" style={{ marginTop: 0 }}>
          <a className="btn btn-secondary" href="/api/contracts/export">
            Export spreadsheet
          </a>
          <a className="btn btn-secondary" href="/verify-contract">Verify a signed copy</a>
        </div>
      </div>
      <p className="contracts-note">
        Easy contracts anybody can use, in Nigeria, Africa and the world.
        Fill, send, both sides sign on the phone. The other party needs
        no KopaBook account. Every contract can leave KopaBook as PDF,
        print, share link, email or WhatsApp, and the signed copy can be
        verified outside KopaBook. General templates, not legal advice.
        KopaBook records payments linked to a contract. It never takes,
        processes or collects the contract payment.
      </p>
      {usage ? (
        <p className="contracts-note">
          {usage.limit === null
            ? `Plan: ${usage.tier}. Unlimited active contracts. You have ${usage.activeCount} active.`
            : `Free account: ${usage.activeCount} of ${usage.limit} active contracts used. Paid plans hold unlimited contracts.`}
        </p>
      ) : null}
      {error ? <div className="alert alert-error">{error}</div> : null}
      {notice ? <div className="alert alert-ok">{notice}</div> : null}

      {data?.reminders?.length ? (
        <div className="contract-reminders">
          <h3>Contract reminders</h3>
          <ul style={{ margin: 0, paddingLeft: 20 }}>
            {data.reminders.map((r, i) => (
              <li key={i}>
                <button type="button" className="btn btn-secondary btn-sm"
                  style={{ marginRight: 8 }} onClick={() => openDetail(r.contractId)}>
                  Open
                </button>
                {r.label}: {r.title} ({r.date})
              </li>
            ))}
          </ul>
        </div>
      ) : null}

      {!form && !detail ? (
        <>
          <h2 style={{ fontSize: 20 }}>Start a contract</h2>
          <div className="contract-templates">
            {CONTRACT_TEMPLATES.map((t) => (
              <button key={t.key} type="button" className="contract-template"
                onClick={() => { setForm(blankForm(session, t)); setEditingId(null); }}>
                <strong>{t.label}</strong>
                <span>{t.hint}</span>
              </button>
            ))}
          </div>
          <h2 style={{ fontSize: 20 }}>Your contracts</h2>
          {!data ? <p>Loading contracts...</p> : null}
          {data && data.contracts.length === 0 ? (
            <p className="contracts-note">No contracts yet. Pick a template above to start.</p>
          ) : null}
          <div className="contract-list">
            {(data?.contracts || []).map((row) => (
              <div className="contract-card" key={row.id}>
                <span className={`contract-status ${row.display_status}`}>
                  {STATUS_LABELS[row.display_status] || row.display_status}
                </span>
                <h3>{row.title}</h3>
                <p>{row.party_a_name} and {row.party_b_name}</p>
                <p>{moneyText(row.amount, row.currency)}
                  {row.end_date ? `, ends ${row.end_date}` : ""}
                  {row.payment_due_date ? `, payment due ${row.payment_due_date}` : ""}
                </p>
                <div className="contract-actions">
                  <button type="button" className="btn btn-primary btn-sm"
                    onClick={() => openDetail(row.id)}>Open</button>
                  <a className="btn btn-secondary btn-sm"
                    href={`/api/contracts/${row.id}?format=pdf`}>Download PDF</a>
                </div>
              </div>
            ))}
          </div>
        </>
      ) : null}

      {form ? (
        <div className="card">
          <h3>{editingId ? "Edit draft contract" : "New contract"}</h3>
          <p className="contracts-note">
            Plain language, general template, not legal advice. Currency
            starts from your business settings, change it if this contract
            uses another currency.
          </p>
          <div className="contract-form-grid">
            <div className="field wide">
              <label htmlFor="ct-title">Title</label>
              <input id="ct-title" value={form.title}
                onChange={(e) => setForm({ ...form, title: e.target.value })} />
            </div>
            <div className="field">
              <label htmlFor="ct-pa">First party name</label>
              <input id="ct-pa" value={form.partyAName}
                onChange={(e) => setForm({ ...form, partyAName: e.target.value })} />
            </div>
            <div className="field">
              <label htmlFor="ct-pac">First party phone or email</label>
              <input id="ct-pac" value={form.partyAContact}
                onChange={(e) => setForm({ ...form, partyAContact: e.target.value })} />
            </div>
            <div className="field">
              <label htmlFor="ct-pb">Other party name</label>
              <input id="ct-pb" value={form.partyBName}
                onChange={(e) => setForm({ ...form, partyBName: e.target.value })} />
            </div>
            <div className="field">
              <label htmlFor="ct-pbc">Other party phone or email</label>
              <input id="ct-pbc" value={form.partyBContact}
                placeholder="Phone for WhatsApp, or email"
                onChange={(e) => setForm({ ...form, partyBContact: e.target.value })} />
            </div>
            <div className="field wide">
              <label htmlFor="ct-scope">What this agreement covers</label>
              <textarea id="ct-scope" rows={3} value={form.scope}
                onChange={(e) => setForm({ ...form, scope: e.target.value })} />
            </div>
            <div className="field wide">
              <label htmlFor="ct-terms">Terms</label>
              <textarea id="ct-terms" rows={10} value={form.terms}
                onChange={(e) => setForm({ ...form, terms: e.target.value })} />
            </div>
            <div className="field">
              <label htmlFor="ct-amount">Amount</label>
              <input id="ct-amount" type="number" min="0" step="any" inputMode="decimal"
                value={form.amount}
                onChange={(e) => setForm({ ...form, amount: e.target.value })} />
            </div>
            <div className="field">
              <label htmlFor="ct-currency">Currency</label>
              <select id="ct-currency" value={form.currency}
                onChange={(e) => setForm({ ...form, currency: e.target.value })}>
                {WORLD_CURRENCIES.map(([code, name]) => (
                  <option key={code} value={code}>{code}, {name}</option>
                ))}
              </select>
            </div>
            <div className="field">
              <label htmlFor="ct-start">Start date</label>
              <input id="ct-start" type="date" value={form.startDate}
                onChange={(e) => setForm({ ...form, startDate: e.target.value })} />
            </div>
            <div className="field">
              <label htmlFor="ct-end">End date</label>
              <input id="ct-end" type="date" value={form.endDate}
                onChange={(e) => setForm({ ...form, endDate: e.target.value })} />
            </div>
            <div className="field">
              <label htmlFor="ct-due">Payment due date</label>
              <input id="ct-due" type="date" value={form.paymentDueDate}
                onChange={(e) => setForm({ ...form, paymentDueDate: e.target.value })} />
            </div>
            <div className="field">
              <label htmlFor="ct-renewal">Renewal date</label>
              <input id="ct-renewal" type="date" value={form.renewalDate}
                onChange={(e) => setForm({ ...form, renewalDate: e.target.value })} />
            </div>
            <div className="field">
              <label htmlFor="ct-customer">Link to customer (optional)</label>
              <select id="ct-customer" value={form.customerId}
                onChange={(e) => setForm({ ...form, customerId: e.target.value })}>
                <option value="">No customer linked</option>
                {(data?.customers || []).map((cu) => (
                  <option key={cu.id} value={cu.id}>{cu.name}</option>
                ))}
              </select>
            </div>
            <div className="field">
              <label htmlFor="ct-project">Link to project (optional)</label>
              <select id="ct-project" value={form.projectId}
                onChange={(e) => setForm({ ...form, projectId: e.target.value })}>
                <option value="">No project linked</option>
                {(data?.projects || []).map((p) => (
                  <option key={p.id} value={p.id}>{p.name}</option>
                ))}
              </select>
            </div>
          </div>
          <h4>Preview</h4>
          <ContractDocument contract={{
            title: form.title, party_a_name: form.partyAName,
            party_a_contact: form.partyAContact, party_b_name: form.partyBName,
            party_b_contact: form.partyBContact, scope: form.scope,
            terms: form.terms, amount: Number(form.amount || 0),
            currency: form.currency, start_date: form.startDate,
            end_date: form.endDate, payment_due_date: form.paymentDueDate,
            renewal_date: form.renewalDate,
          }} />
          <div className="contract-actions">
            <button type="button" className="btn btn-primary" disabled={busy}
              onClick={saveForm}>
              {busy ? "Saving..." : editingId ? "Save draft" : "Create draft"}
            </button>
            <button type="button" className="btn btn-secondary"
              onClick={() => { setForm(null); setEditingId(null); }}>
              Back
            </button>
          </div>
        </div>
      ) : null}

      {detail && c && !form ? (
        <div>
          <span className={`contract-status ${c.display_status}`}>
            {STATUS_LABELS[c.display_status] || c.display_status}
          </span>
          <ContractDocument contract={c} />
          <div className="contract-actions contract-no-print">
            <button type="button" className="btn btn-secondary"
              onClick={() => { setDetail(null); setShareUrl(""); load(); }}>
              All contracts
            </button>
            <a className="btn btn-secondary" href={`/api/contracts/${c.id}?format=pdf`}>
              Download PDF
            </a>
            <button type="button" className="btn btn-secondary" onClick={() => window.print()}>
              Print
            </button>
            {c.display_status === "draft" ? (
              <button type="button" className="btn btn-secondary"
                onClick={() => { setForm(formFromContract(c)); setEditingId(c.id); }}>
                Edit draft
              </button>
            ) : null}
            {["draft", "sent"].includes(c.display_status) ? (
              <>
                <button type="button" className="btn btn-primary" disabled={busy}
                  onClick={() => act("send", { channel: "link" })}>
                  Create signing link
                </button>
                <button type="button" className="btn btn-secondary" disabled={busy}
                  onClick={() => act("send", { channel: "email" })}>
                  Send by email
                </button>
              </>
            ) : null}
            {c.share_expires_at && c.display_status === "sent" ? (
              <button type="button" className="btn btn-secondary" disabled={busy}
                onClick={() => act("revokeShare")}>
                Cancel signing link
              </button>
            ) : null}
            {c.display_status !== "signed" && c.display_status !== "cancelled" ? (
              <button type="button" className="btn btn-danger" disabled={busy}
                onClick={() => {
                  if (window.confirm("Cancel this contract? The history stays on record.")) act("cancel");
                }}>
                Cancel contract
              </button>
            ) : null}
          </div>

          {shareUrl ? (
            <div className="contract-share-box contract-no-print">
              <p style={{ marginTop: 0 }}>
                Signing link, works for 14 days, no account needed:
              </p>
              <p>{shareUrl}</p>
              <div className="contract-actions">
                <button type="button" className="btn btn-secondary btn-sm"
                  onClick={async () => {
                    try { await navigator.clipboard.writeText(shareUrl); setNotice("Signing link copied."); }
                    catch { setNotice("Copy the link above by hand."); }
                  }}>
                  Copy link
                </button>
                <a className="btn btn-secondary btn-sm" href={whatsappUrl(c)}
                  target="_blank" rel="noreferrer">
                  Share on WhatsApp
                </a>
                <a className="btn btn-secondary btn-sm"
                  href={`mailto:${encodeURIComponent(c.party_b_contact || "")}?subject=${encodeURIComponent("Please read and sign: " + c.title)}&body=${encodeURIComponent("Hello " + c.party_b_name + ", please read and sign this contract. No KopaBook account is needed: " + shareUrl)}`}>
                  Share by email
                </a>
              </div>
            </div>
          ) : null}

          {!c.owner_signed_name && c.display_status !== "cancelled" ? (
            <div className="card contract-no-print" style={{ marginTop: 16 }}>
              <h3>Sign as the sender</h3>
              <div className="field">
                <label htmlFor="owner-name">Your full name</label>
                <input id="owner-name" value={ownerName}
                  onChange={(e) => setOwnerName(e.target.value)} />
              </div>
              <div className="field">
                <label>Your drawn signature</label>
                <SignaturePad onChange={setOwnerSignature} />
              </div>
              <button type="button" className="btn btn-primary"
                disabled={busy || !ownerName.trim() || !ownerSignature}
                onClick={() => act("ownerSign", { name: ownerName, signatureData: ownerSignature })}>
                Sign contract
              </button>
            </div>
          ) : null}

          <div className="card contract-no-print" style={{ marginTop: 16 }}>
            <h3>Linked recorded payments</h3>
            <p className="contracts-note">
              Link payments you already recorded in KopaBook. KopaBook
              records the payment, it never takes the contract payment.
            </p>
            {detail.paymentLinks.length ? (
              <ul className="contract-history">
                {detail.paymentLinks.map((l) => (
                  <li key={l.id}>
                    {moneyText(l.amount_snapshot, c.currency)} recorded payment,
                    linked {String(l.created_at).slice(0, 10)}
                    <button type="button" className="btn btn-secondary btn-sm"
                      style={{ marginLeft: 8 }} disabled={busy}
                      onClick={() => act("unlinkPayment", { linkId: l.id })}>
                      Unlink
                    </button>
                  </li>
                ))}
              </ul>
            ) : <p className="contracts-note">No recorded payment linked yet.</p>}
            <div className="field">
              <label htmlFor="link-payment">Choose a recorded payment</label>
              <select id="link-payment" value={linkPaymentId}
                onChange={(e) => setLinkPaymentId(e.target.value)}>
                <option value="">Choose recorded payment</option>
                {(data?.payments || []).map((p) => (
                  <option key={p.id} value={p.id}>
                    {moneyText(p.amount, c.currency)}, {String(p.created_at).slice(0, 10)}
                    {p.customer_name ? `, ${p.customer_name}` : ""}
                    {p.payment_method ? `, ${p.payment_method}` : ""}
                  </option>
                ))}
              </select>
            </div>
            <button type="button" className="btn btn-secondary"
              disabled={busy || !linkPaymentId}
              onClick={() => act("linkPayment", { sourceType: "payment_record", sourceId: Number(linkPaymentId) })}>
              Link payment
            </button>
          </div>

          <div className="card contract-no-print" style={{ marginTop: 16 }}>
            <h3>History</h3>
            <p className="contracts-note">
              Append only. Nothing is silently deleted.
            </p>
            <ul className="contract-history">
              {detail.events.map((ev) => (
                <li key={ev.id}>
                  {EVENT_LABELS[ev.event_type] || ev.event_type}, {ev.created_at} (UTC)
                </li>
              ))}
            </ul>
          </div>
        </div>
      ) : null}
    </div>
  );
}
