import { useEffect, useState } from "react";
import { api, fmt, todayISO } from "../lib/api";
import { invoiceTotals, isOverdue } from "../lib/accounting";
import AccountingPro from "./AccountingPro";

// Accounting suite: invoices, bills, purchase orders, chart of accounts,
// bank reconciliation, statements, recurring, payroll records, time.
// KopaBook records payments received/made; it never takes or collects them.
const TABS = ["Overview", "Invoices", "Bills", "Orders", "Bank", "Accounts", "Payroll & time", "Recurring", "Pro tools"];

export default function AccountingPage() {
  const [data, setData] = useState(null);
  const [tab, setTab] = useState("Overview");
  const [msg, setMsg] = useState("");
  const [busy, setBusy] = useState(false);
  const [form, setForm] = useState({ party_name: "", item: "", qty: 1, price: "", tax_rate: 0, due_on: "", currency: "", fx_rate: 1, amount: "", csv: "", code: "", name: "", kind: "expense", label: "", every_days: 30, next_on: todayISO(), person_name: "", minutes: "", project_name: "", period_label: "", gross: "", deductions: "" });

  async function load() {
    try { setData(await api.get("/api/accounting")); }
    catch (e) { setMsg(e.message || "Could not load accounting."); }
  }
  useEffect(() => { load(); }, []);
  const set = (k) => (e) => setForm({ ...form, [k]: e.target.value });

  async function act(body, okMsg) {
    setBusy(true); setMsg("");
    try {
      const r = await api.post("/api/accounting", body);
      setMsg(okMsg || r.message || "Saved.");
      await load();
      return r;
    } catch (e) { setMsg(e.message || "Could not save."); }
    finally { setBusy(false); }
  }
  const items = () => [{ name: form.item || "Item", qty: Number(form.qty) || 1, price: Number(form.price) || 0 }];
  const preview = invoiceTotals(items(), form.tax_rate);
  const R = data?.reports;

  if (!data) return <div className="page"><h1>Accounting</h1><p>{msg || "Loading…"}</p></div>;

  return (
    <div className="page acct">
      <h1>Accounting</h1>
      <p className="acct-note">Invoices, bills, orders, bank matching and statements in one place.
        KopaBook <strong>records</strong> payments received and made. It never takes, processes or collects payment.</p>
      <div className="acct-tabs" role="tablist">
        {TABS.map((t) => (
          <button key={t} role="tab" aria-selected={tab === t} className={tab === t ? "on" : ""} onClick={() => setTab(t)}>{t}</button>
        ))}
      </div>
      {msg && <p className="acct-msg" role="status">{msg}</p>}

      {tab === "Overview" && R && (
        <div className="acct-grid">
          <section className="card"><h3>Profit and loss</h3>
            <Row k="Revenue (sales + invoices)" v={fmt(R.profitLoss.revenue)} />
            <Row k="Cost of goods" v={fmt(R.profitLoss.cogs)} />
            <Row k="Gross profit" v={fmt(R.profitLoss.gross)} />
            <Row k="Expenses + bills" v={fmt(R.profitLoss.expenses)} />
            <Row k="Net" v={fmt(R.profitLoss.net)} strong /></section>
          <section className="card"><h3>Balance summary</h3>
            <Row k="Stock value" v={fmt(R.balance.stockValue)} />
            <Row k="Owed by customers" v={fmt(R.balance.receivables)} />
            <Row k="Bank reconciled net" v={fmt(R.balance.bankReconciledNet)} />
            <Row k="Owed to vendors" v={fmt(R.balance.payables)} />
            <Row k="Equity (assets − payables)" v={fmt(R.balance.equity)} strong /></section>
          <section className="card"><h3>Cash flow (recorded)</h3>
            <Row k="Money in recorded" v={fmt(R.cashflow.moneyInRecorded)} />
            <Row k="Money out recorded" v={fmt(R.cashflow.moneyOutRecorded)} />
            <Row k="Net" v={fmt(R.cashflow.net)} strong /></section>
          <section className="card"><h3>Tax summary</h3>
            <Row k="Tax on invoices" v={fmt(R.tax.collectedOnInvoices)} />
            <Row k="Tax on bills" v={fmt(R.tax.paidOnBills)} />
            <Row k="Net estimate" v={fmt(R.tax.netEstimate)} strong />
            <p className="acct-note">{R.tax.note}</p>
            <p className="acct-note">Overdue invoices: {R.ageing.invoicesOverdue} · Overdue bills: {R.ageing.billsOverdue}</p></section>
        </div>
      )}

      {tab === "Invoices" && (
        <>
          <section className="card acct-form"><h3>New invoice</h3>
            <input placeholder="Customer name" value={form.party_name} onChange={set("party_name")} />
            <input placeholder="Item or service" value={form.item} onChange={set("item")} />
            <div className="acct-2">
              <input type="number" min="0" placeholder="Qty" value={form.qty} onChange={set("qty")} />
              <input type="number" min="0" placeholder="Price each" value={form.price} onChange={set("price")} />
              <input type="number" min="0" max="100" placeholder="Tax %" value={form.tax_rate} onChange={set("tax_rate")} />
              <input type="date" aria-label="Due date" value={form.due_on} onChange={set("due_on")} />
              <input placeholder="Currency (NGN, USD…)" maxLength="3" value={form.currency} onChange={set("currency")} />
              <input type="number" min="0" step="any" placeholder="Rate to book currency" value={form.fx_rate} onChange={set("fx_rate")} />
            </div>
            <p className="acct-note">Subtotal {fmt(preview.subtotal)} · Tax {fmt(preview.tax_amount)} · Total {fmt(preview.total)}</p>
            <button className="btn-primary acct-btn" disabled={busy} onClick={() => act({ action: "create_invoice", party_name: form.party_name, items: items(), tax_rate: form.tax_rate, due_on: form.due_on, currency: form.currency.toUpperCase(), fx_rate: form.fx_rate }, "Invoice created. Share its client link from the list.")}>Create invoice</button>
          </section>
          <DocList docs={data.invoices} kind="invoice" act={act} busy={busy} />
        </>
      )}

      {tab === "Bills" && (
        <>
          <section className="card acct-form"><h3>New vendor bill</h3>
            <input placeholder="Vendor name" value={form.party_name} onChange={set("party_name")} />
            <div className="acct-2">
              <input type="number" min="0" placeholder="Amount" value={form.amount} onChange={set("amount")} />
              <input type="date" aria-label="Due date" value={form.due_on} onChange={set("due_on")} />
            </div>
            <button className="btn-primary acct-btn" disabled={busy} onClick={() => act({ action: "create_bill", party_name: form.party_name, amount: form.amount, due_on: form.due_on }, "Bill recorded.")}>Record bill</button>
          </section>
          <DocList docs={data.bills} kind="bill" act={act} busy={busy} />
        </>
      )}

      {tab === "Orders" && (
        <>
          <section className="card acct-form"><h3>New purchase order</h3>
            <input placeholder="Vendor name" value={form.party_name} onChange={set("party_name")} />
            <input placeholder="Item" value={form.item} onChange={set("item")} />
            <div className="acct-2">
              <input type="number" min="0" placeholder="Qty" value={form.qty} onChange={set("qty")} />
              <input type="number" min="0" placeholder="Price each" value={form.price} onChange={set("price")} />
            </div>
            <button className="btn-primary acct-btn" disabled={busy} onClick={() => act({ action: "create_po", party_name: form.party_name, items: items() }, "Purchase order created.")}>Create order</button>
            <p className="acct-note">Receiving an order adds linked products to stock. Link products by ordering from Products first if needed.</p>
          </section>
          {data.orders.map((o) => (
            <div className="card acct-row" key={o.id}>
              <div><strong>{o.number}</strong> · {o.vendor_name}<br /><span>{o.status} · {fmt(o.total)}</span></div>
              {o.status === "open" && <button disabled={busy} onClick={() => act({ action: "receive_po", id: o.id }, "Order received.")}>Receive</button>}
            </div>
          ))}
          {!data.orders.length && <p className="empty">No purchase orders yet.</p>}
        </>
      )}

      {tab === "Bank" && (
        <>
          <section className="card acct-form"><h3>Import bank statement (CSV)</h3>
            <p className="acct-note">Columns: date, description, amount. Money in positive, money out negative.
              Exact matches to recorded sales and expenses reconcile automatically.</p>
            <textarea rows="6" placeholder={"date,description,amount\n2026-12-25,Transfer from customer,50000"} value={form.csv} onChange={set("csv")} />
            <button className="btn-primary acct-btn" disabled={busy} onClick={() => act({ action: "import_bank", csv: form.csv }, "Statement imported and matched where exact.")}>Import and match</button>
          </section>
          {data.bank.map((l) => (
            <div className="card acct-row" key={l.id}>
              <div><strong>{fmt(l.amount)}</strong> · {l.line_date}<br /><span>{l.description || "—"}{l.matched_type ? ` · matched ${l.matched_type}` : ""}</span></div>
              <button disabled={busy} onClick={() => act({ action: "toggle_bank", id: l.id })}>{l.reconciled ? "Reconciled ✓" : "Mark reconciled"}</button>
            </div>
          ))}
          {!data.bank.length && <p className="empty">No bank lines yet. Import a statement CSV above.</p>}
        </>
      )}

      {tab === "Accounts" && (
        <>
          <section className="card acct-form"><h3>Add account</h3>
            <div className="acct-2">
              <input placeholder="Code e.g. 5500" value={form.code} onChange={set("code")} />
              <input placeholder="Name" value={form.name} onChange={set("name")} />
              <select value={form.kind} onChange={set("kind")} aria-label="Account type">
                {["asset", "liability", "equity", "income", "expense"].map((k) => <option key={k}>{k}</option>)}
              </select>
            </div>
            <button className="btn-primary acct-btn" disabled={busy} onClick={() => act({ action: "add_account", code: form.code, name: form.name, kind: form.kind }, "Account added.")}>Add account</button>
          </section>
          {["asset", "liability", "equity", "income", "expense"].map((kind) => (
            <section className="card" key={kind}><h3>{kind[0].toUpperCase() + kind.slice(1)}</h3>
              {data.accounts.filter((a) => a.kind === kind).map((a) => <Row key={a.id} k={`${a.code} ${a.name}`} v="" />)}
            </section>
          ))}
        </>
      )}

      {tab === "Payroll & time" && (
        <>
          <section className="card acct-form"><h3>Record payroll run</h3>
            <p className="acct-note">Record only. KopaBook does not pay staff or file payroll tax.</p>
            <input placeholder="Period e.g. December 2026" value={form.period_label} onChange={set("period_label")} />
            <input placeholder="Person name" value={form.person_name} onChange={set("person_name")} />
            <div className="acct-2">
              <input type="number" min="0" placeholder="Gross pay" value={form.gross} onChange={set("gross")} />
              <input type="number" min="0" placeholder="Deductions" value={form.deductions} onChange={set("deductions")} />
            </div>
            <button className="btn-primary acct-btn" disabled={busy} onClick={() => act({ action: "payroll_run", period_label: form.period_label, lines: [{ name: form.person_name, gross: form.gross, deductions: form.deductions }] }, "Payroll run recorded.")}>Record payroll</button>
          </section>
          {data.payroll.map((p) => <div className="card acct-row" key={p.id}><div><strong>{p.period_label}</strong><br /><span>Gross {fmt(p.gross_total)} · Deductions {fmt(p.deductions_total)} · Net {fmt(p.net_total)}</span></div></div>)}
          <section className="card acct-form"><h3>Time entry</h3>
            <input placeholder="Person name" value={form.person_name} onChange={set("person_name")} />
            <input placeholder="Project (optional)" value={form.project_name} onChange={set("project_name")} />
            <input type="number" min="0" placeholder="Minutes worked" value={form.minutes} onChange={set("minutes")} />
            <button className="btn-primary acct-btn" disabled={busy} onClick={() => act({ action: "time_entry", person_name: form.person_name, project_name: form.project_name, minutes: form.minutes }, "Time recorded.")}>Record time</button>
          </section>
          {data.time.map((t) => <div className="card acct-row" key={t.id}><div><strong>{t.person_name}</strong> · {t.minutes} min<br /><span>{t.project_name || "General"} · {t.worked_on}</span></div></div>)}
        </>
      )}

      {tab === "Pro tools" && <AccountingPro />}

      {tab === "Recurring" && (
        <>
          <section className="card acct-form"><h3>Recurring invoice or bill</h3>
            <input placeholder="Label e.g. Monthly rent" value={form.label} onChange={set("label")} />
            <input placeholder="Customer or vendor name" value={form.party_name} onChange={set("party_name")} />
            <div className="acct-2">
              <input type="number" min="0" placeholder="Amount" value={form.amount} onChange={set("amount")} />
              <input type="number" min="1" placeholder="Every days" value={form.every_days} onChange={set("every_days")} />
              <input type="date" aria-label="Next date" value={form.next_on} onChange={set("next_on")} />
            </div>
            <div className="acct-2">
              <button className="btn-primary acct-btn" disabled={busy} onClick={() => act({ action: "create_recurring", kind: "invoice", label: form.label, party_name: form.party_name, amount: form.amount, every_days: form.every_days, next_on: form.next_on }, "Recurring invoice saved.")}>Recurring invoice</button>
              <button className="acct-btn" disabled={busy} onClick={() => act({ action: "create_recurring", kind: "bill", label: form.label, party_name: form.party_name, amount: form.amount, every_days: form.every_days, next_on: form.next_on }, "Recurring bill saved.")}>Recurring bill</button>
            </div>
            <button className="acct-btn" disabled={busy} onClick={() => act({ action: "run_recurring" }, "Due recurring documents created.")}>Create due documents now</button>
          </section>
          {data.recurring.map((r) => <div className="card acct-row" key={r.id}><div><strong>{r.label}</strong> · {r.kind}<br /><span>{r.party_name} · {fmt(r.amount)} · every {r.every_days} days · next {r.next_on}</span></div></div>)}
          {!data.recurring.length && <p className="empty">No recurring documents yet.</p>}
        </>
      )}
    </div>
  );
}

function Row({ k, v, strong }) {
  return <div className="acct-line"><span>{k}</span><strong style={strong ? {} : { fontWeight: 600 }}>{v}</strong></div>;
}

function DocList({ docs, kind, act, busy }) {
  const [amounts, setAmounts] = useState({});
  if (!docs.length) return <p className="empty">Nothing here yet.</p>;
  return docs.map((d) => {
    const total = kind === "bill" ? d.amount : d.total;
    const name = kind === "bill" ? d.vendor_name : d.customer_name;
    const balance = Math.max(0, total - d.amount_recorded_paid);
    return (
      <div className="card acct-row" key={d.id}>
        <div>
          <strong>{d.number || d.reference || ("#" + d.id)}</strong> · {name}<br />
          <span>{d.status}{isOverdue(d, todayISO()) ? " · overdue" : ""} · Total {fmt(total, d.currency)} · Recorded paid {fmt(d.amount_recorded_paid, d.currency)} · Balance {fmt(balance, d.currency)}{d.due_on ? ` · due ${d.due_on}` : ""}</span>
          {kind === "invoice" && d.public_token && (
            <><br /><button className="acct-link" onClick={() => {
              const link = `${window.location.origin}/invoice?token=${d.public_token}`;
              if (navigator.clipboard) navigator.clipboard.writeText(link);
            }}>Copy client link</button></>
          )}
        </div>
        {balance > 0 && d.status !== "void" && (
          <div className="acct-pay">
            <input type="number" min="0" placeholder="Amount" aria-label="Amount recorded"
              value={amounts[d.id] || ""} onChange={(e) => setAmounts({ ...amounts, [d.id]: e.target.value })} />
            <button disabled={busy} onClick={() => act({ action: "record_payment", kind, id: d.id, amount: amounts[d.id] || balance },
              kind === "bill" ? "Payment made recorded." : "Payment received recorded.")}>Record {kind === "bill" ? "paid" : "received"}</button>
          </div>
        )}
      </div>
    );
  });
}
