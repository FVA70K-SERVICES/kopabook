import { useEffect, useState } from "react";
import { fmt } from "../lib/api";

// Client portal: read-only invoice view from a share link. No account,
// no payment collection. The business records payment when received.
export default function InvoicePublicPage() {
  const [data, setData] = useState(null);
  const [err, setErr] = useState("");
  useEffect(() => {
    const token = new URLSearchParams(window.location.search).get("token") || "";
    fetch("/api/invoice-public?token=" + encodeURIComponent(token))
      .then((r) => r.json())
      .then((d) => (d.ok ? setData(d) : setErr(d.message || "Invoice not found.")))
      .catch(() => setErr("Could not load this invoice."));
  }, []);
  if (err) return <div className="page acct"><h1>Invoice</h1><p>{err}</p></div>;
  if (!data) return <div className="page acct"><h1>Invoice</h1><p>Loading…</p></div>;
  const i = data.invoice;
  const items = (() => { try { return JSON.parse(i.items_json || "[]"); } catch { return []; } })();
  const balance = Math.max(0, i.total - i.amount_recorded_paid);
  return (
    <div className="page acct">
      <section className="card">
        <h1>{i.business_name}</h1>
        <p className="acct-note">Invoice {i.number} · {i.status} · issued {i.issued_on}{i.due_on ? ` · due ${i.due_on}` : ""}</p>
        <p>Billed to <strong>{i.customer_name}</strong></p>
        {items.map((it, n) => (
          <div className="acct-line" key={n}><span>{it.name} × {it.qty}</span><strong>{fmt(it.qty * it.price, i.currency)}</strong></div>
        ))}
        <div className="acct-line"><span>Subtotal</span><strong>{fmt(i.subtotal, i.currency)}</strong></div>
        <div className="acct-line"><span>Tax ({i.tax_rate}%)</span><strong>{fmt(i.tax_amount, i.currency)}</strong></div>
        <div className="acct-line"><span>Total</span><strong>{fmt(i.total, i.currency)}</strong></div>
        <div className="acct-line"><span>Recorded paid</span><strong>{fmt(i.amount_recorded_paid, i.currency)}</strong></div>
        <div className="acct-line"><span>Balance</span><strong>{fmt(balance, i.currency)}</strong></div>
        {i.note && <p>{i.note}</p>}
        <p className="acct-note">{data.note}</p>
        <button className="btn-primary acct-btn" onClick={() => window.print()}>Print / save PDF</button>
      </section>
    </div>
  );
}
