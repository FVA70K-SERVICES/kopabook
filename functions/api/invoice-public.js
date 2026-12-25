// GET /api/invoice-public?token= — client portal view of one invoice.
// Read-only. KopaBook records payments; it does not collect them here.
import { json } from "./_utils";

export async function onRequestGet(context) {
  const token = new URL(context.request.url).searchParams.get("token") || "";
  if (!/^[a-f0-9]{32,}$/.test(token)) return json({ ok: false, message: "Invoice not found." }, 404);
  const db = context.env.KOPABOOK_DB;
  const inv = await db.prepare(
    `SELECT i.number, i.customer_name, i.items_json, i.subtotal, i.tax_rate, i.tax_amount,
            i.total, i.amount_recorded_paid, i.currency, i.status, i.issued_on, i.due_on, i.note,
            b.name AS business_name
     FROM acct_invoices i JOIN businesses b ON b.id = i.business_id
     WHERE i.public_token = ? AND i.status != 'draft'`).bind(token).first();
  if (!inv) return json({ ok: false, message: "Invoice not found." }, 404);
  return json({ ok: true, invoice: inv,
    note: "Pay the business directly as agreed, then they record it in KopaBook. KopaBook does not take or collect payment." });
}
