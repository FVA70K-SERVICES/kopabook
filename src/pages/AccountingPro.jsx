import { useEffect, useState } from "react";
import { api, fmt, todayISO } from "../lib/api";

// Accounting Pro: estimates, credit notes, statements, budgets,
// dimensions, FIFO, assemblies, attachments, accountant portal,
// custom reports, approvals, reminders, import/export, activity.
// KopaBook records payments received/made; it never takes or
// collects them. Regulated adapters are labelled not connected.
const SECTIONS = ["Estimates", "Credit notes", "Statements", "Budgets",
  "Classes & branches", "Stock FIFO", "Receipts", "Accountant",
  "Reports", "Approvals", "Reminders", "Import / Export", "Activity"];

export default function AccountingPro() {
  const [data, setData] = useState(null);
  const [section, setSection] = useState("Estimates");
  const [msg, setMsg] = useState("");
  const [busy, setBusy] = useState(false);
  const [report, setReport] = useState(null);
  const [f, setF] = useState({
    party_name: "", item: "", qty: 1, price: "", tax_rate: 0, valid_until: "",
    amount: "", reason: "", invoice_id: "", category: "", kind: "expense",
    month: todayISO().slice(0, 7), dim_kind: "class", dim_name: "",
    product_id: "", unit_cost: "", barcode: "", lookup: "",
    email: "", report_name: "", dataset: "invoices", group_by: "month",
    from: "", to: "", import_kind: "customers", csv: "",
    currency: "USD", rate: "", threshold: "", vendor: "", ocr_amount: "", ocr_date: "",
    assembly_name: "", comp_product_id: "", comp_qty: 1, build_qty: 1,
  });
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });

  async function load() {
    try { setData(await api.get("/api/accounting-pro")); }
    catch (e) { setMsg(e.message || "Could not load Accounting Pro."); }
  }
  useEffect(() => {
    load();
    // Accountant invite link: /app/accounting?acct_invite=token
    const token = new URLSearchParams(window.location.search).get("acct_invite");
    if (token) {
      api.post("/api/accounting-pro", { action: "accept_accountant_invite", token })
        .then((r) => { setMsg(r.message); load(); })
        .catch((e) => setMsg(e.message || "Invite could not be accepted."));
    }
    // Recurring automation: create anything due when Accounting opens.
    api.post("/api/accounting-pro", { action: "run_recurring_auto" }).catch(() => {});
  }, []);

  async function act(body, okMsg) {
    setBusy(true); setMsg("");
    try {
      const r = await api.post("/api/accounting-pro", body);
      setMsg(okMsg || r.message || "Saved.");
      await load();
      return r;
    } catch (e) { setMsg(e.message || "Could not save."); }
    finally { setBusy(false); }
  }
  const items = () => [{ name: f.item || "Item", qty: Number(f.qty) || 1, price: Number(f.price) || 0 }];
  const productOptions = (data?.products || []).map((p) =>
    <option key={p.id} value={p.id}>{p.name} · stock {p.stock}</option>);

  if (!data) return <p>{msg || "Loading Accounting Pro…"}</p>;

  return (
    <div>
      <p className="acct-note">Estimates, credit notes, statements, budgets, branches,
        FIFO costing, accountant access and QuickBooks migration.
        KopaBook <strong>records</strong> payments. It never takes or collects them.</p>
      <div className="acct-tabs" role="tablist" aria-label="Accounting Pro sections">
        {SECTIONS.map((s) => (
          <button key={s} role="tab" aria-selected={section === s}
            className={section === s ? "on" : ""} onClick={() => setSection(s)}>{s}</button>
        ))}
      </div>
      {msg && <p className="acct-msg" role="status">{msg}</p>}

      {section === "Estimates" && (
        <>
          <section className="card acct-form"><h3>New estimate / quote</h3>
            <input placeholder="Customer name" value={f.party_name} onChange={set("party_name")} />
            <input placeholder="Item or service" value={f.item} onChange={set("item")} />
            <div className="acct-2">
              <input type="number" min="0" placeholder="Qty" value={f.qty} onChange={set("qty")} />
              <input type="number" min="0" placeholder="Price each" value={f.price} onChange={set("price")} />
              <input type="number" min="0" max="100" placeholder="Tax %" value={f.tax_rate} onChange={set("tax_rate")} />
              <input type="date" aria-label="Valid until" value={f.valid_until} onChange={set("valid_until")} />
            </div>
            <button className="btn-primary acct-btn" disabled={busy}
              onClick={() => act({ action: "create_estimate", party_name: f.party_name, items: items(), tax_rate: f.tax_rate, valid_until: f.valid_until }, "Estimate created.")}>
              Create estimate</button>
          </section>
          {data.estimates.map((e) => (
            <div className="card acct-row" key={e.id}>
              <div><strong>{e.number}</strong> · {e.customer_name}<br />
                <span>{e.status} · {fmt(e.total, e.currency)}{e.valid_until ? ` · valid to ${e.valid_until}` : ""}
                {e.converted_invoice_id ? " · converted to invoice" : ""}</span></div>
              <div className="acct-actions">
                {e.status === "sent" && <button disabled={busy} onClick={() => act({ action: "estimate_status", id: e.id, status: "accepted" }, "Marked accepted.")}>Accepted</button>}
                {e.status === "sent" && <button disabled={busy} onClick={() => act({ action: "estimate_status", id: e.id, status: "declined" }, "Marked declined.")}>Declined</button>}
                {["sent", "accepted"].includes(e.status) &&
                  <button className="btn-primary" disabled={busy}
                    onClick={() => act({ action: "convert_estimate", id: e.id }, "Estimate converted to invoice.")}>Convert to invoice</button>}
              </div>
            </div>
          ))}
          {!data.estimates.length && <p className="empty">No estimates yet. Send a quote first, convert it when the customer agrees.</p>}
        </>
      )}

      {section === "Credit notes" && (
        <>
          <section className="card acct-form"><h3>New credit note</h3>
            <input placeholder="Customer name" value={f.party_name} onChange={set("party_name")} />
            <div className="acct-2">
              <input type="number" min="0" placeholder="Amount" value={f.amount} onChange={set("amount")} />
              <input placeholder="Reason e.g. returned goods" value={f.reason} onChange={set("reason")} />
            </div>
            <button className="btn-primary acct-btn" disabled={busy}
              onClick={() => act({ action: "create_credit_note", party_name: f.party_name, amount: f.amount, reason: f.reason }, "Credit note created.")}>
              Create credit note</button>
            <p className="acct-note">Apply a credit note to an open invoice from the list below. It reduces the balance recorded; no payment moves.</p>
          </section>
          {data.creditNotes.map((c) => (
            <div className="card acct-row" key={c.id}>
              <div><strong>{c.number}</strong> · {c.customer_name}<br />
                <span>{c.status} · {fmt(c.amount)} · applied {fmt(c.applied_amount)}{c.reason ? ` · ${c.reason}` : ""}</span></div>
              {c.status === "open" && (
                <div className="acct-pay">
                  <input type="number" min="0" placeholder="Invoice ID" aria-label="Invoice ID"
                    value={f.invoice_id} onChange={set("invoice_id")} />
                  <button disabled={busy}
                    onClick={() => act({ action: "apply_credit_note", id: c.id, invoice_id: f.invoice_id })}>
                    Apply to invoice</button>
                </div>
              )}
            </div>
          ))}
          {!data.creditNotes.length && <p className="empty">No credit notes yet.</p>}
        </>
      )}

      {section === "Statements" && (
        <>
          <p className="acct-note">Customer statements from invoices, recorded payments and credit notes.</p>
          {data.statements.map((s) => (
            <section className="card" key={s.customer}>
              <h3>{s.customer}</h3>
              {s.lines.map((l, i) => (
                <div className="acct-line" key={i}>
                  <span>{l.date} · {l.label}</span>
                  <strong>{l.debit ? fmt(l.debit) : `−${fmt(l.credit)}`} · bal {fmt(l.balance)}</strong>
                </div>
              ))}
              <div className="acct-line"><span>Balance owed</span><strong>{fmt(s.balance)}</strong></div>
            </section>
          ))}
          {!data.statements.length && <p className="empty">No customer invoices yet, so no statements.</p>}
        </>
      )}

      {section === "Budgets" && (
        <>
          <section className="card acct-form"><h3>Set a monthly budget</h3>
            <div className="acct-2">
              <input type="month" aria-label="Budget month" value={f.month} onChange={set("month")} />
              <select value={f.kind} onChange={set("kind")} aria-label="Budget type">
                <option value="expense">Expense</option><option value="income">Income</option>
              </select>
              <input placeholder="Category e.g. Rent or Sales income" value={f.category} onChange={set("category")} />
              <input type="number" min="0" placeholder="Budget amount" value={f.amount} onChange={set("amount")} />
            </div>
            <button className="btn-primary acct-btn" disabled={busy}
              onClick={() => act({ action: "set_budget", period_month: f.month, category: f.category, kind: f.kind, amount: f.amount }, "Budget saved.")}>
              Save budget</button>
          </section>
          <section className="card"><h3>Budget vs actual · {data.month}</h3>
            {data.budgets.map((b) => (
              <div className="acct-line" key={b.id}>
                <span>{b.kind} · {b.category}</span>
                <strong>{fmt(b.actual)} of {fmt(b.budget)} · {b.usedPct}%</strong>
              </div>
            ))}
            {!data.budgets.length && <p className="empty">No budgets for this month yet.</p>}
          </section>
          <section className="card"><h3>Forecast (estimate)</h3>
            <div className="acct-line"><span>Average monthly sales recorded</span><strong>{fmt(data.forecast.income.average)}</strong></div>
            <div className="acct-line"><span>Next 3 months sales estimate</span><strong>{fmt(data.forecast.income.projected)}</strong></div>
            <div className="acct-line"><span>Average monthly expenses recorded</span><strong>{fmt(data.forecast.expenses.average)}</strong></div>
            <div className="acct-line"><span>Next 3 months expenses estimate</span><strong>{fmt(data.forecast.expenses.projected)}</strong></div>
            <p className="acct-note">{data.forecast.note}</p>
          </section>
        </>
      )}

      {section === "Classes & branches" && (
        <>
          <section className="card acct-form"><h3>Add class, location, branch or warehouse</h3>
            <div className="acct-2">
              <select value={f.dim_kind} onChange={set("dim_kind")} aria-label="Dimension type">
                <option value="class">Class</option><option value="location">Location</option>
                <option value="branch">Branch</option><option value="warehouse">Warehouse</option>
              </select>
              <input placeholder="Name e.g. Lagos branch" value={f.dim_name} onChange={set("dim_name")} />
            </div>
            <button className="btn-primary acct-btn" disabled={busy}
              onClick={() => act({ action: "add_dimension", kind: f.dim_kind, name: f.dim_name }, "Added.")}>Add</button>
            <p className="acct-note">Tag invoices and bills to a class or branch from here by document ID, then read profit per dimension below.</p>
            <div className="acct-2">
              <input type="number" min="0" placeholder="Invoice ID to tag" value={f.invoice_id} onChange={set("invoice_id")} />
              <select value={f.product_id} onChange={set("product_id")} aria-label="Dimension">
                <option value="">Choose dimension</option>
                {data.dimensions.map((d) => <option key={d.id} value={d.id}>{d.kind}: {d.name}</option>)}
              </select>
            </div>
            <button className="acct-btn" disabled={busy}
              onClick={() => act({ action: "tag_doc", doc_type: "invoice", doc_id: f.invoice_id, dimension_id: f.product_id }, "Invoice tagged.")}>
              Tag invoice</button>
          </section>
          {data.dimensionTotals.map((d) => (
            <div className="card acct-row" key={d.id}>
              <div><strong>{d.name}</strong> · {d.kind}<br />
                <span>Income {fmt(d.income)} · Expenses {fmt(d.expense)} · Profit {fmt(d.profit)}</span></div>
            </div>
          ))}
          {!data.dimensions.length && <p className="empty">No classes or branches yet.</p>}
        </>
      )}

      {section === "Stock FIFO" && (
        <>
          <section className="card"><h3>FIFO stock value</h3>
            <div className="acct-line"><span>Layers value (oldest cost first)</span><strong>{fmt(data.fifo.value)}</strong></div>
            <div className="acct-line"><span>Units in layers</span><strong>{data.fifo.units}</strong></div>
          </section>
          <section className="card acct-form"><h3>Receive stock with cost (FIFO layer)</h3>
            <select value={f.product_id} onChange={set("product_id")} aria-label="Product">
              <option value="">Choose product</option>{productOptions}
            </select>
            <div className="acct-2">
              <input type="number" min="0" placeholder="Quantity" value={f.qty} onChange={set("qty")} />
              <input type="number" min="0" placeholder="Unit cost" value={f.unit_cost} onChange={set("unit_cost")} />
            </div>
            <div className="acct-2">
              <button className="btn-primary acct-btn" disabled={busy}
                onClick={() => act({ action: "receive_stock_layer", product_id: f.product_id, qty: f.qty, unit_cost: f.unit_cost }, "Stock received into FIFO layer.")}>
                Receive stock</button>
              <button className="acct-btn" disabled={busy}
                onClick={async () => { const r = await act({ action: "fifo_preview", product_id: f.product_id, qty: f.qty }); if (r) setMsg(`FIFO cost for ${f.qty} units: ${fmt(r.cogs)}${r.shortfall ? ` (short ${r.shortfall})` : ""}`); }}>
                Preview FIFO cost</button>
            </div>
            <button className="acct-btn" disabled={busy}
              onClick={() => act({ action: "fifo_consume", product_id: f.product_id, qty: f.qty }, "FIFO layers consumed, cost recorded.")}>
              Consume FIFO (record cost of goods)</button>
          </section>
          <section className="card acct-form"><h3>Barcode</h3>
            <div className="acct-2">
              <input placeholder="Scan or type barcode to look up" value={f.lookup} onChange={set("lookup")} />
              <button className="acct-btn" disabled={busy} onClick={async () => {
                try {
                  const r = await api.get(`/api/accounting-pro?barcode=${encodeURIComponent(f.lookup)}`);
                  setMsg(`${r.product.name} · stock ${r.product.stock} · ${fmt(r.product.unit_price)}`);
                } catch (e) { setMsg(e.message); }
              }}>Look up</button>
            </div>
            <div className="acct-2">
              <input placeholder="Barcode to assign to chosen product" value={f.barcode} onChange={set("barcode")} />
              <button className="acct-btn" disabled={busy}
                onClick={() => act({ action: "set_barcode", product_id: f.product_id, barcode: f.barcode }, "Barcode saved.")}>
                Assign barcode</button>
            </div>
          </section>
          <section className="card acct-form"><h3>Assembly (build finished goods)</h3>
            <input placeholder="Assembly name" value={f.assembly_name} onChange={set("assembly_name")} />
            <select value={f.product_id} onChange={set("product_id")} aria-label="Finished product">
              <option value="">Finished product</option>{productOptions}
            </select>
            <div className="acct-2">
              <select value={f.comp_product_id} onChange={set("comp_product_id")} aria-label="Component">
                <option value="">Component product</option>{productOptions}
              </select>
              <input type="number" min="0" placeholder="Component qty per unit" value={f.comp_qty} onChange={set("comp_qty")} />
            </div>
            <button className="btn-primary acct-btn" disabled={busy}
              onClick={() => act({ action: "create_assembly", product_id: f.product_id, name: f.assembly_name,
                components: [{ product_id: f.comp_product_id, qty: f.comp_qty }] }, "Assembly saved.")}>
              Save assembly</button>
          </section>
          {data.assemblies.map((a) => (
            <div className="card acct-row" key={a.id}>
              <div><strong>{a.name}</strong><br /><span>{JSON.parse(a.components_json || "[]").length} component(s)</span></div>
              <div className="acct-pay">
                <input type="number" min="1" aria-label="Units to build" value={f.build_qty} onChange={set("build_qty")} />
                <button disabled={busy} onClick={() => act({ action: "build_assembly", id: a.id, qty: f.build_qty }, "Built. Components deducted, finished stock added.")}>Build</button>
              </div>
            </div>
          ))}
          {data.layers.slice(0, 30).map((l) => (
            <div className="card acct-row" key={l.id}>
              <div><strong>{data.products.find((p) => p.id === l.product_id)?.name || `Product ${l.product_id}`}</strong><br />
                <span>{l.qty_remaining} left @ {fmt(l.unit_cost)} · {l.received_on} · {l.source_type}</span></div>
            </div>
          ))}
        </>
      )}

      {section === "Receipts" && (
        <>
          <section className="card acct-form"><h3>Attach a receipt or document</h3>
            <p className="acct-note">Photo or PDF, max 3 MB, stored safely.
              Receipt OCR is <strong>not connected</strong> yet, so confirm the vendor, amount and date after upload.</p>
            <input type="file" accept="image/*,application/pdf" aria-label="Receipt file"
              onChange={async (e) => {
                const file = e.target.files?.[0];
                if (!file) return;
                setBusy(true);
                try {
                  const fd = new FormData();
                  fd.append("file", file); fd.append("doc_type", "receipt");
                  const res = await fetch("/api/accounting-files", { method: "POST", body: fd, credentials: "same-origin" });
                  const d = await res.json().catch(() => ({}));
                  if (!res.ok || d.ok === false) throw new Error(d.message || "Upload failed.");
                  setMsg(d.message); await load();
                } catch (err) { setMsg(err.message); }
                setBusy(false);
              }} />
          </section>
          {data.attachments.map((a) => (
            <div className="card acct-row" key={a.id}>
              <div><strong>{a.file_name || "Receipt"}</strong><br />
                <span>{a.doc_type} · OCR {a.ocr_status === "not_connected" ? "not connected" : a.ocr_status}
                {a.ocr_vendor ? ` · ${a.ocr_vendor}` : ""}{a.ocr_amount ? ` · ${fmt(a.ocr_amount)}` : ""}
                {a.ocr_date ? ` · ${a.ocr_date}` : ""}</span><br />
                <a className="acct-link" href={`/api/accounting-files?key=${encodeURIComponent(a.file_key)}`} target="_blank" rel="noreferrer">Open file</a></div>
              <div className="acct-pay">
                <input placeholder="Vendor" aria-label="Vendor" value={f.vendor} onChange={set("vendor")} />
                <input type="number" min="0" placeholder="Amount" aria-label="Amount" value={f.ocr_amount} onChange={set("ocr_amount")} />
                <button disabled={busy}
                  onClick={() => act({ action: "attachment_meta", id: a.id, vendor: f.vendor, amount: f.ocr_amount, date: f.ocr_date })}>
                  Save details</button>
              </div>
            </div>
          ))}
          {!data.attachments.length && <p className="empty">No receipts attached yet.</p>}
        </>
      )}

      {section === "Accountant" && (
        <>
          <section className="card acct-form"><h3>Invite your accountant</h3>
            <p className="acct-note">They get the accountant role: expenses, reports, profit and Accounting.
              No sales or stock changes. Owner or partner only. Invite expires in 14 days.</p>
            <input type="email" placeholder="Accountant email" value={f.email} onChange={set("email")} />
            <button className="btn-primary acct-btn" disabled={busy}
              onClick={async () => {
                const r = await act({ action: "invite_accountant", email: f.email });
                if (r?.invite_link) setMsg(`${r.message} Link: ${r.invite_link}`);
              }}>Send invite</button>
          </section>
          {data.invites.map((i) => (
            <div className="card acct-row" key={i.id}>
              <div><strong>{i.email}</strong><br /><span>{i.status} · expires {String(i.expires_at).slice(0, 10)}</span></div>
              {i.status === "pending" &&
                <button disabled={busy} onClick={() => act({ action: "revoke_accountant_invite", id: i.id }, "Invite revoked.")}>Revoke</button>}
            </div>
          ))}
          {!data.invites.length && <p className="empty">No accountant invites yet.</p>}
        </>
      )}

      {section === "Reports" && (
        <>
          <section className="card acct-form"><h3>Custom report builder</h3>
            <div className="acct-2">
              <select value={f.dataset} onChange={set("dataset")} aria-label="Data">
                <option value="invoices">Invoices</option><option value="bills">Bills</option>
                <option value="estimates">Estimates</option><option value="expenses">Expenses</option>
                <option value="sales">Sales</option>
              </select>
              <select value={f.group_by} onChange={set("group_by")} aria-label="Group by">
                <option value="month">By month</option><option value="party">By customer / vendor</option>
                <option value="status">By status</option><option value="category">By category</option>
              </select>
              <input type="date" aria-label="From" value={f.from} onChange={set("from")} />
              <input type="date" aria-label="To" value={f.to} onChange={set("to")} />
            </div>
            <div className="acct-2">
              <button className="btn-primary acct-btn" disabled={busy} onClick={async () => {
                const r = await act({ action: "run_report", config: { dataset: f.dataset, group_by: f.group_by, from: f.from, to: f.to } }, "Report ready.");
                if (r) setReport(r);
              }}>Run report</button>
              <button className="acct-btn" disabled={busy}
                onClick={() => act({ action: "save_report", name: f.report_name || `${f.dataset} by ${f.group_by}`,
                  dataset: f.dataset, group_by: f.group_by, from: f.from, to: f.to }, "Report saved.")}>
                Save report</button>
            </div>
            <input placeholder="Saved report name (optional)" value={f.report_name} onChange={set("report_name")} />
          </section>
          {report && (
            <section className="card"><h3>{report.config.dataset} by {report.config.group_by}</h3>
              {report.rows.map((r) => (
                <div className="acct-line" key={r.key}><span>{r.key} · {r.count}</span><strong>{fmt(r.total)}</strong></div>
              ))}
              <div className="acct-line"><span>Total · {report.count} records</span><strong>{fmt(report.total)}</strong></div>
            </section>
          )}
          {data.savedReports.map((r) => (
            <div className="card acct-row" key={r.id}>
              <div><strong>{r.name}</strong></div>
              <div className="acct-actions">
                <button disabled={busy} onClick={async () => {
                  const res = await act({ action: "run_report", id: r.id }, "Report ready.");
                  if (res) setReport(res);
                }}>Run</button>
                <button disabled={busy} onClick={() => act({ action: "delete_report", id: r.id }, "Report deleted.")}>Delete</button>
              </div>
            </div>
          ))}
          <section className="card acct-form"><h3>Currency rates</h3>
            <p className="acct-note">Record the rate to your book currency ({data.currency}) for foreign invoices and bills.</p>
            <div className="acct-2">
              <input placeholder="Currency e.g. USD" maxLength="3" value={f.currency}
                onChange={(e) => setF({ ...f, currency: e.target.value.toUpperCase() })} />
              <input type="number" min="0" step="any" placeholder={`Rate to ${data.currency}`} value={f.rate} onChange={set("rate")} />
            </div>
            <button className="acct-btn" disabled={busy}
              onClick={() => act({ action: "set_fx_rate", currency: f.currency, rate: f.rate }, "Rate saved.")}>Save rate</button>
            {data.fxRates.slice(0, 10).map((r) => (
              <div className="acct-line" key={r.id}><span>{r.currency} · {r.as_of}</span><strong>{r.rate}</strong></div>
            ))}
          </section>
        </>
      )}

      {section === "Approvals" && (
        <>
          <section className="card acct-form"><h3>Approval threshold</h3>
            <p className="acct-note">Documents above this amount should be sent for approval.
              Current: {data.settings.approval_threshold ? fmt(Number(data.settings.approval_threshold)) : "not set"}.
              Nobody approves their own request except the owner or partner.</p>
            <div className="acct-2">
              <input type="number" min="0" placeholder="Threshold amount" value={f.threshold} onChange={set("threshold")} />
              <button className="acct-btn" disabled={busy}
                onClick={() => act({ action: "set_setting", key: "approval_threshold", value: f.threshold }, "Threshold saved.")}>
                Save threshold</button>
            </div>
            <div className="acct-2">
              <input type="number" min="0" placeholder="Invoice ID for approval" value={f.invoice_id} onChange={set("invoice_id")} />
              <input type="number" min="0" placeholder="Amount" value={f.amount} onChange={set("amount")} />
            </div>
            <button className="btn-primary acct-btn" disabled={busy}
              onClick={() => act({ action: "request_approval", doc_type: "invoice", doc_id: f.invoice_id, amount: f.amount, label: `Invoice ${f.invoice_id}` }, "Approval requested.")}>
              Request approval</button>
          </section>
          {data.approvals.map((a) => (
            <div className="card acct-row" key={a.id}>
              <div><strong>{a.label || `${a.doc_type} ${a.doc_id}`}</strong><br />
                <span>{a.status} · {fmt(a.amount)}</span></div>
              {a.status === "pending" && (
                <div className="acct-actions">
                  <button className="btn-primary" disabled={busy}
                    onClick={() => act({ action: "decide_approval", id: a.id, decision: "approved" }, "Approved.")}>Approve</button>
                  <button disabled={busy}
                    onClick={() => act({ action: "decide_approval", id: a.id, decision: "rejected" }, "Rejected.")}>Reject</button>
                </div>
              )}
            </div>
          ))}
          {!data.approvals.length && <p className="empty">No approvals yet.</p>}
        </>
      )}

      {section === "Reminders" && (
        <>
          <p className="acct-note">Overdue invoices and bills. Email reminders use your connected mail
            {data.mailReady ? " (ready)" : " (not configured yet — share the client link instead)"}.
            Recurring documents due are created automatically when Accounting opens.</p>
          {data.dueReminders.map((r) => (
            <div className="card acct-row" key={`${r.doc_type}-${r.doc_id}`}>
              <div><strong>{r.label}</strong><br />
                <span>Due {r.due_on} · balance {fmt(r.balance)}{r.email ? ` · ${r.email}` : " · no email"}</span></div>
              {r.doc_type === "invoice" &&
                <button disabled={busy} onClick={() => act({ action: "send_reminder", doc_id: r.doc_id })}>Send reminder</button>}
            </div>
          ))}
          {!data.dueReminders.length && <p className="empty">Nothing overdue. Well done.</p>}
          <button className="acct-btn" disabled={busy}
            onClick={() => act({ action: "run_recurring_auto" }, "Due recurring documents created.")}>
            Create due recurring now</button>
          {data.reminders.slice(0, 20).map((r) => (
            <div className="card acct-row" key={r.id}>
              <div><strong>Invoice {r.doc_id}</strong><br />
                <span>{r.status}{r.sent_to ? ` · ${r.sent_to}` : ""} · {String(r.created_at).slice(0, 10)}</span></div>
            </div>
          ))}
        </>
      )}

      {section === "Import / Export" && (
        <>
          <section className="card acct-form"><h3>Import from QuickBooks (CSV)</h3>
            <p className="acct-note">Export customers, products, chart of accounts or invoices from
              QuickBooks as CSV and paste here. QuickBooks headers are understood.
              Duplicates are skipped, never overwritten.</p>
            <select value={f.import_kind} onChange={set("import_kind")} aria-label="Import type">
              <option value="customers">Customers</option><option value="products">Products</option>
              <option value="accounts">Chart of accounts</option><option value="invoices">Invoices</option>
            </select>
            <textarea rows="6" placeholder="Paste CSV here" value={f.csv} onChange={set("csv")} />
            <button className="btn-primary acct-btn" disabled={busy}
              onClick={() => act({ action: "import_csv", kind: f.import_kind, csv: f.csv }, "Import finished.")}>
              Import</button>
            {data.importLog.slice(0, 5).map((l) => (
              <div className="acct-line" key={l.id}>
                <span>{l.kind} · {String(l.created_at).slice(0, 10)}</span>
                <strong>{l.rows_ok} in · {l.rows_skipped} skipped</strong>
              </div>
            ))}
          </section>
          <section className="card"><h3>Export (QuickBooks-style CSV)</h3>
            <div className="acct-actions">
              {["customers", "products", "accounts", "invoices", "bills", "estimates"].map((k) => (
                <a key={k} className="acct-btn acct-download"
                  href={`/api/accounting-pro?export=${k}`}>{k}</a>
              ))}
            </div>
            <p className="acct-note">Your records are never stuck inside KopaBook. Download them any time.</p>
          </section>
          <section className="card"><h3>Connected services</h3>
            {data.adapters.map((a) => (
              <div className="acct-line" key={a.key}>
                <span>{a.name}<br /><small>{a.note}</small></span>
                <strong>Not connected</strong>
              </div>
            ))}
          </section>
        </>
      )}

      {section === "Activity" && (
        <>
          <p className="acct-note">Who did what in this business, newest first.</p>
          {data.activity.map((a, i) => (
            <div className="card acct-row" key={i}>
              <div><strong>{String(a.action_type).replace(/_/g, " ")}</strong><br />
                <span>{a.actor || "System"} · {a.entity_type || ""} {a.entity_id || ""} · {String(a.created_at).slice(0, 16)}</span></div>
            </div>
          ))}
          {!data.activity.length && <p className="empty">No activity recorded yet.</p>}
        </>
      )}
    </div>
  );
}
