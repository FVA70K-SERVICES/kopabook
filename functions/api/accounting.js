// /api/accounting — QuickBooks-class records: invoices, bills, purchase
// orders, chart of accounts, bank reconciliation import, statements,
// recurring documents, payroll records, time entries.
// KopaBook RECORDS payments received/made; it never takes, processes or
// collects them (except its own subscription checkout).
import { json, getAuthContext, requireAuth, audit } from "./_utils";

const r2 = (n) => Math.round((Number(n) || 0) * 100) / 100;
const today = () => new Date().toISOString().slice(0, 10);
const dateOk = (s) => /^\d{4}-\d{2}-\d{2}$/.test(String(s || ""));
const curOk = (s) => /^[A-Z]{3}$/.test(String(s || ""));
const DEFAULT_ACCOUNTS = [
  ["1000", "Cash and bank", "asset"], ["1100", "Money owed by customers", "asset"],
  ["1200", "Stock on hand", "asset"], ["2000", "Money owed to vendors", "liability"],
  ["2100", "Tax payable", "liability"], ["3000", "Owner equity", "equity"],
  ["4000", "Sales income", "income"], ["4100", "Other income", "income"],
  ["5000", "Cost of goods", "expense"], ["5100", "Rent", "expense"],
  ["5200", "Transport", "expense"], ["5300", "Salaries and wages", "expense"],
  ["5400", "Utilities", "expense"], ["5900", "Other expenses", "expense"],
];

function totals(items, taxRate) {
  const clean = (Array.isArray(items) ? items : []).map((i) => ({
    name: String(i.name || "Item").slice(0, 120),
    qty: Math.max(0, Number(i.qty) || 0),
    price: Math.max(0, Number(i.price) || 0),
    product_id: i.product_id ? Number(i.product_id) : null,
  })).filter((i) => i.qty > 0).slice(0, 50);
  const subtotal = r2(clean.reduce((s, i) => s + i.qty * i.price, 0));
  const tax = r2(subtotal * (Math.min(100, Math.max(0, Number(taxRate) || 0)) / 100));
  return { items: clean, subtotal, tax_amount: tax, total: r2(subtotal + tax) };
}
function parseBankCsv(text) {
  const rows = String(text || "").split(/\r?\n/).map((x) => x.trim()).filter(Boolean);
  if (!rows.length) return [];
  const split = (line) => {
    const out = []; let cur = "", q = false;
    for (const ch of line) {
      if (ch === '"') q = !q;
      else if (ch === "," && !q) { out.push(cur); cur = ""; }
      else cur += ch;
    }
    out.push(cur); return out.map((s) => s.trim());
  };
  let di = 0, si = 1, ai = 2, start = 0;
  const head = split(rows[0]).map((h) => h.toLowerCase());
  if (head.some((h) => /date|amount|description|narration/.test(h))) {
    di = head.findIndex((h) => h.includes("date"));
    si = head.findIndex((h) => /desc|narration|details/.test(h));
    ai = head.findIndex((h) => /amount|value/.test(h));
    start = 1;
  }
  const out = [];
  for (const line of rows.slice(start)) {
    const c = split(line);
    const amount = Number(String(c[ai] || "").replace(/[^0-9.\-]/g, ""));
    const date = String(c[di] || "").slice(0, 10);
    if (!dateOk(date) || !Number.isFinite(amount) || amount === 0) continue;
    out.push({ line_date: date, description: String(c[si] || "").slice(0, 200), amount: r2(amount) });
    if (out.length >= 500) break;
  }
  return out;
}
const canWrite = (auth) => ["owner", "partner", "manager", "accountant"].includes(auth.business.role);

async function ensureAccounts(db, bid) {
  const n = await db.prepare("SELECT COUNT(*) AS n FROM acct_accounts WHERE business_id = ?").bind(bid).first();
  if (n && n.n > 0) return;
  for (const [code, name, kind] of DEFAULT_ACCOUNTS) {
    await db.prepare("INSERT OR IGNORE INTO acct_accounts (business_id, code, name, kind, is_system) VALUES (?, ?, ?, ?, 1)")
      .bind(bid, code, name, kind).run();
  }
}

export async function onRequestGet(context) {
  const auth = await getAuthContext(context);
  const denied = requireAuth(auth);
  if (denied) return denied;
  const db = context.env.KOPABOOK_DB, bid = auth.business.id;
  const url = new URL(context.request.url);
  const from = dateOk(url.searchParams.get("from")) ? url.searchParams.get("from") : "2000-01-01";
  const to = dateOk(url.searchParams.get("to")) ? url.searchParams.get("to") : today();
  try {
    await ensureAccounts(db, bid);
    const q = async (sql, ...b) => (await db.prepare(sql).bind(...b).all()).results || [];
    const one = async (sql, ...b) => (await db.prepare(sql).bind(...b).first()) || {};
    const [invoices, bills, orders, accounts, bank, recurring, payroll, time] = await Promise.all([
      q("SELECT * FROM acct_invoices WHERE business_id=? ORDER BY id DESC LIMIT 200", bid),
      q("SELECT * FROM acct_bills WHERE business_id=? ORDER BY id DESC LIMIT 200", bid),
      q("SELECT * FROM acct_purchase_orders WHERE business_id=? ORDER BY id DESC LIMIT 100", bid),
      q("SELECT * FROM acct_accounts WHERE business_id=? ORDER BY code", bid),
      q("SELECT * FROM acct_bank_lines WHERE business_id=? ORDER BY line_date DESC, id DESC LIMIT 300", bid),
      q("SELECT * FROM acct_recurring WHERE business_id=? ORDER BY next_on", bid),
      q("SELECT * FROM acct_payroll_runs WHERE business_id=? ORDER BY id DESC LIMIT 50", bid),
      q("SELECT * FROM acct_time_entries WHERE business_id=? ORDER BY worked_on DESC LIMIT 100", bid),
    ]);
    const sales = await one(
      `SELECT COALESCE(SUM(total_amount),0) rev, COALESCE(SUM(amount_paid),0) paid,
              COALESCE(SUM(balance_due),0) due FROM sales
       WHERE business_id=? AND (status IS NULL OR status!='voided') AND date(created_at) BETWEEN ? AND ?`, bid, from, to);
    const cogs = await one(
      `SELECT COALESCE(SUM(si.quantity*si.cost_snapshot),0) c FROM sale_items si
       JOIN sales s ON s.id=si.sale_id WHERE s.business_id=? AND (s.status IS NULL OR s.status!='voided')
       AND date(s.created_at) BETWEEN ? AND ?`, bid, from, to);
    const exp = await one("SELECT COALESCE(SUM(amount),0) t FROM expenses WHERE business_id=? AND incurred_on BETWEEN ? AND ?", bid, from, to);
    const stock = await one(
      `SELECT COALESCE(SUM(i.quantity_on_hand * COALESCE(p.cost_price,0)),0) v FROM inventory_items i
       JOIN products p ON p.id=i.product_id WHERE p.business_id=?`, bid);
    const invIssued = invoices.filter((i) => ["sent", "part_paid", "paid"].includes(i.status) && i.issued_on >= from && i.issued_on <= to);
    const billIssued = bills.filter((b) => b.status !== "void" && b.issued_on >= from && b.issued_on <= to);
    const revenue = r2(sales.rev + invIssued.reduce((s, i) => s + i.total * (i.fx_rate || 1), 0));
    const expensesTotal = r2(exp.t + billIssued.reduce((s, b) => s + b.amount * (b.fx_rate || 1), 0));
    const receivables = r2(sales.due + invoices.filter((i) => ["sent", "part_paid"].includes(i.status))
      .reduce((s, i) => s + (i.total - i.amount_recorded_paid) * (i.fx_rate || 1), 0));
    const payables = r2(bills.filter((b) => ["open", "part_paid"].includes(b.status))
      .reduce((s, b) => s + (b.amount - b.amount_recorded_paid) * (b.fx_rate || 1), 0));
    const cashIn = r2(sales.paid + invIssued.reduce((s, i) => s + i.amount_recorded_paid * (i.fx_rate || 1), 0));
    const cashOut = r2(exp.t + billIssued.reduce((s, b) => s + b.amount_recorded_paid * (b.fx_rate || 1), 0));
    const taxCollected = r2(invIssued.reduce((s, i) => s + i.tax_amount * (i.fx_rate || 1), 0));
    const taxPaid = r2(billIssued.reduce((s, b) => s + (b.tax_amount || 0) * (b.fx_rate || 1), 0));
    const bankNet = r2(bank.filter((l) => l.reconciled).reduce((s, l) => s + l.amount, 0));
    const assets = r2(stock.v + receivables + Math.max(0, bankNet));
    return json({
      ok: true, currency: auth.business.currency || "NGN", from, to,
      invoices, bills, orders, accounts, bank, recurring, payroll, time,
      reports: {
        profitLoss: { revenue, cogs: r2(cogs.c), gross: r2(revenue - cogs.c), expenses: expensesTotal, net: r2(revenue - cogs.c - expensesTotal) },
        balance: { stockValue: r2(stock.v), receivables, bankReconciledNet: bankNet, assets, payables, equity: r2(assets - payables) },
        cashflow: { moneyInRecorded: cashIn, moneyOutRecorded: cashOut, net: r2(cashIn - cashOut) },
        tax: { collectedOnInvoices: taxCollected, paidOnBills: taxPaid, netEstimate: r2(taxCollected - taxPaid),
               note: "Recorded estimate only. KopaBook does not file tax for you." },
        ageing: {
          invoicesOverdue: invoices.filter((i) => i.due_on && i.due_on < today() && ["sent", "part_paid"].includes(i.status)).length,
          billsOverdue: bills.filter((b) => b.due_on && b.due_on < today() && ["open", "part_paid"].includes(b.status)).length,
        },
      },
    });
  } catch (e) {
    return json({ ok: false, message: "Accounting could not load. If this is new, the database update may still be applying." }, 500);
  }
}

export async function onRequestPost(context) {
  const auth = await getAuthContext(context);
  const denied = requireAuth(auth);
  if (denied) return denied;
  if (!canWrite(auth)) return json({ ok: false, message: "Only the owner, partner, manager or accountant can change accounting records." }, 403);
  const db = context.env.KOPABOOK_DB, bid = auth.business.id;
  let body = {};
  try { body = await context.request.json(); } catch { return json({ ok: false, message: "Bad request." }, 400); }
  const act = String(body.action || "");
  const num = (v) => Math.max(0, Number(v) || 0);
  try {
    await ensureAccounts(db, bid);
    if (act === "create_invoice" || act === "create_bill" || act === "create_po") {
      const party = String(body.party_name || "").trim().slice(0, 120);
      if (!party) return json({ ok: false, message: "Name is required." }, 400);
      const currency = curOk(body.currency) ? body.currency : (auth.business.currency || "NGN");
      const fx = Math.max(0.000001, Number(body.fx_rate) || 1);
      if (act === "create_bill") {
        const amount = num(body.amount);
        if (!amount) return json({ ok: false, message: "Bill amount is required." }, 400);
        const r = await db.prepare(
          `INSERT INTO acct_bills (business_id, vendor_name, reference, amount, tax_amount, currency, fx_rate, issued_on, due_on, note, attachment_url, created_by)
           VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`)
          .bind(bid, party, String(body.reference || "").slice(0, 80), amount, num(body.tax_amount), currency, fx,
            dateOk(body.issued_on) ? body.issued_on : today(), dateOk(body.due_on) ? body.due_on : null,
            String(body.note || "").slice(0, 500), String(body.attachment_url || "").slice(0, 500) || null, auth.user.id).run();
        await audit(context, auth, "bill_create", "acct_bill", r.meta.last_row_id, { amount });
        return json({ ok: true, id: r.meta.last_row_id });
      }
      const t = totals(body.items, body.tax_rate);
      if (!t.items.length || !t.total) return json({ ok: false, message: "Add at least one item with quantity and price." }, 400);
      if (act === "create_po") {
        const n = await db.prepare("SELECT COUNT(*) AS n FROM acct_purchase_orders WHERE business_id=?").bind(bid).first();
        const r = await db.prepare(
          `INSERT INTO acct_purchase_orders (business_id, number, vendor_name, items_json, total, expected_on, created_by)
           VALUES (?,?,?,?,?,?,?)`)
          .bind(bid, "PO-" + String((n?.n || 0) + 1).padStart(4, "0"), party, JSON.stringify(t.items), t.subtotal,
            dateOk(body.expected_on) ? body.expected_on : null, auth.user.id).run();
        await audit(context, auth, "po_create", "acct_po", r.meta.last_row_id, { total: t.subtotal });
        return json({ ok: true, id: r.meta.last_row_id });
      }
      const n = await db.prepare("SELECT COUNT(*) AS n FROM acct_invoices WHERE business_id=?").bind(bid).first();
      const token = crypto.randomUUID().replace(/-/g, "") + crypto.randomUUID().replace(/-/g, "");
      const r = await db.prepare(
        `INSERT INTO acct_invoices (business_id, number, customer_name, customer_email, items_json, subtotal, tax_rate, tax_amount, total, currency, fx_rate, status, issued_on, due_on, note, attachment_url, public_token, created_by)
         VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`)
        .bind(bid, "INV-" + String((n?.n || 0) + 1).padStart(4, "0"), party,
          String(body.customer_email || "").slice(0, 160) || null, JSON.stringify(t.items), t.subtotal,
          num(body.tax_rate), t.tax_amount, t.total, currency, fx,
          body.status === "draft" ? "draft" : "sent",
          dateOk(body.issued_on) ? body.issued_on : today(), dateOk(body.due_on) ? body.due_on : null,
          String(body.note || "").slice(0, 500), String(body.attachment_url || "").slice(0, 500) || null, token, auth.user.id).run();
      await audit(context, auth, "invoice_create", "acct_invoice", r.meta.last_row_id, { total: t.total });
      return json({ ok: true, id: r.meta.last_row_id, public_token: token });
    }
    if (act === "record_payment") {
      const table = body.kind === "bill" ? "acct_bills" : "acct_invoices";
      const totalCol = body.kind === "bill" ? "amount" : "total";
      const row = await db.prepare(`SELECT * FROM ${table} WHERE id=? AND business_id=?`).bind(Number(body.id), bid).first();
      if (!row || row.status === "void") return json({ ok: false, message: "Document not found." }, 404);
      const paid = r2(Math.min(row[totalCol], row.amount_recorded_paid + num(body.amount)));
      if (!num(body.amount)) return json({ ok: false, message: "Enter the amount received or paid." }, 400);
      const status = paid >= row[totalCol] ? "paid" : "part_paid";
      await db.prepare(`UPDATE ${table} SET amount_recorded_paid=?, status=? WHERE id=?`).bind(paid, status, row.id).run();
      await audit(context, auth, "payment_recorded", table, row.id, { amount: num(body.amount), status });
      return json({ ok: true, status, amount_recorded_paid: paid,
        message: "Recorded. KopaBook records payments; it does not take or collect them." });
    }
    if (act === "void_doc") {
      const table = body.kind === "bill" ? "acct_bills" : "acct_invoices";
      await db.prepare(`UPDATE ${table} SET status='void' WHERE id=? AND business_id=?`).bind(Number(body.id), bid).run();
      await audit(context, auth, "doc_void", table, Number(body.id), {});
      return json({ ok: true });
    }
    if (act === "receive_po") {
      const po = await db.prepare("SELECT * FROM acct_purchase_orders WHERE id=? AND business_id=?").bind(Number(body.id), bid).first();
      if (!po || po.status !== "open") return json({ ok: false, message: "Purchase order is not open." }, 400);
      let stocked = 0;
      for (const item of JSON.parse(po.items_json || "[]")) {
        if (!item.product_id) continue;
        const p = await db.prepare("SELECT id FROM products WHERE id=? AND business_id=?").bind(item.product_id, bid).first();
        if (!p) continue;
        await db.prepare(
          `INSERT INTO inventory_items (product_id, quantity_on_hand) VALUES (?, ?)
           ON CONFLICT(product_id) DO UPDATE SET quantity_on_hand = quantity_on_hand + excluded.quantity_on_hand,
             updated_at = datetime('now')`).bind(item.product_id, item.qty).run();
        await db.prepare(
          `INSERT INTO inventory_movements (product_id, movement_type, quantity_delta, source_type, source_id, note, created_by)
           VALUES (?, 'purchase_order', ?, 'acct_po', ?, ?, ?)`)
          .bind(item.product_id, item.qty, po.id, po.number, auth.user.id).run();
        stocked++;
      }
      await db.prepare("UPDATE acct_purchase_orders SET status='received', received_at=datetime('now') WHERE id=?").bind(po.id).run();
      await audit(context, auth, "po_received", "acct_po", po.id, { stocked });
      return json({ ok: true, stocked });
    }
    if (act === "add_account") {
      const code = String(body.code || "").trim().slice(0, 12), name = String(body.name || "").trim().slice(0, 80);
      const kind = ["asset", "liability", "equity", "income", "expense"].includes(body.kind) ? body.kind : "expense";
      if (!code || !name) return json({ ok: false, message: "Code and name are required." }, 400);
      await db.prepare("INSERT INTO acct_accounts (business_id, code, name, kind) VALUES (?,?,?,?)")
        .bind(bid, code, name, kind).run();
      return json({ ok: true });
    }
    if (act === "import_bank") {
      const lines = parseBankCsv(body.csv);
      if (!lines.length) return json({ ok: false, message: "No valid rows. Use CSV columns: date,description,amount with dates like 2026-12-25." }, 400);
      const batch = "imp-" + Date.now();
      let matched = 0;
      for (const l of lines) {
        let mType = null, mId = null;
        if (l.amount > 0) {
          const s = await db.prepare(
            `SELECT id FROM sales WHERE business_id=? AND ABS(amount_paid-?)<0.01
             AND ABS(julianday(date(created_at))-julianday(?))<=3 ORDER BY id DESC LIMIT 1`)
            .bind(bid, l.amount, l.line_date).first();
          if (s) { mType = "sale"; mId = s.id; }
        } else {
          const e = await db.prepare(
            `SELECT id FROM expenses WHERE business_id=? AND ABS(amount-?)<0.01
             AND ABS(julianday(incurred_on)-julianday(?))<=3 ORDER BY id DESC LIMIT 1`)
            .bind(bid, -l.amount, l.line_date).first();
          if (e) { mType = "expense"; mId = e.id; }
        }
        if (mType) matched++;
        await db.prepare(
          `INSERT INTO acct_bank_lines (business_id, line_date, description, amount, matched_type, matched_id, reconciled, import_batch)
           VALUES (?,?,?,?,?,?,?,?)`)
          .bind(bid, l.line_date, l.description, l.amount, mType, mId, mType ? 1 : 0, batch).run();
      }
      await audit(context, auth, "bank_import", "acct_bank", null, { lines: lines.length, matched });
      return json({ ok: true, imported: lines.length, autoMatched: matched });
    }
    if (act === "toggle_bank") {
      const row = await db.prepare("SELECT * FROM acct_bank_lines WHERE id=? AND business_id=?").bind(Number(body.id), bid).first();
      if (!row) return json({ ok: false, message: "Bank line not found." }, 404);
      await db.prepare("UPDATE acct_bank_lines SET reconciled=? WHERE id=?").bind(row.reconciled ? 0 : 1, row.id).run();
      return json({ ok: true, reconciled: row.reconciled ? 0 : 1 });
    }
    if (act === "create_recurring") {
      const party = String(body.party_name || "").trim().slice(0, 120);
      if (!party || !num(body.amount)) return json({ ok: false, message: "Name and amount are required." }, 400);
      const r = await db.prepare(
        `INSERT INTO acct_recurring (business_id, kind, label, party_name, amount, tax_rate, every_days, next_on, created_by)
         VALUES (?,?,?,?,?,?,?,?,?)`)
        .bind(bid, body.kind === "bill" ? "bill" : "invoice", String(body.label || party).slice(0, 120), party,
          num(body.amount), num(body.tax_rate), Math.min(366, Math.max(1, Number(body.every_days) || 30)),
          dateOk(body.next_on) ? body.next_on : today(), auth.user.id).run();
      return json({ ok: true, id: r.meta.last_row_id });
    }
    if (act === "run_recurring") {
      const due = (await db.prepare("SELECT * FROM acct_recurring WHERE business_id=? AND active=1 AND next_on<=?")
        .bind(bid, today()).all()).results || [];
      let created = 0;
      for (const rec of due) {
        if (rec.kind === "bill") {
          await db.prepare(
            `INSERT INTO acct_bills (business_id, vendor_name, amount, issued_on, due_on, note, created_by) VALUES (?,?,?,?,?,?,?)`)
            .bind(bid, rec.party_name, rec.amount, today(), today(), rec.label, auth.user.id).run();
        } else {
          const t = totals([{ name: rec.label, qty: 1, price: rec.amount }], rec.tax_rate);
          const n = await db.prepare("SELECT COUNT(*) AS n FROM acct_invoices WHERE business_id=?").bind(bid).first();
          const token = crypto.randomUUID().replace(/-/g, "") + crypto.randomUUID().replace(/-/g, "");
          await db.prepare(
            `INSERT INTO acct_invoices (business_id, number, customer_name, items_json, subtotal, tax_rate, tax_amount, total, status, issued_on, due_on, note, public_token, created_by)
             VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)`)
            .bind(bid, "INV-" + String((n?.n || 0) + 1).padStart(4, "0"), rec.party_name, JSON.stringify(t.items),
              t.subtotal, rec.tax_rate, t.tax_amount, t.total, "sent", today(), today(), rec.label, token, auth.user.id).run();
        }
        const next = new Date(Date.now() + rec.every_days * 86400000).toISOString().slice(0, 10);
        await db.prepare("UPDATE acct_recurring SET next_on=? WHERE id=?").bind(next, rec.id).run();
        created++;
      }
      await audit(context, auth, "recurring_run", "acct_recurring", null, { created });
      return json({ ok: true, created });
    }
    if (act === "payroll_run") {
      const lines = (Array.isArray(body.lines) ? body.lines : []).map((l) => ({
        name: String(l.name || "").slice(0, 80), gross: num(l.gross), deductions: num(l.deductions),
      })).filter((l) => l.name && l.gross > 0).slice(0, 200);
      if (!lines.length) return json({ ok: false, message: "Add at least one person with gross pay." }, 400);
      const gross = r2(lines.reduce((s, l) => s + l.gross, 0));
      const ded = r2(lines.reduce((s, l) => s + l.deductions, 0));
      const r = await db.prepare(
        `INSERT INTO acct_payroll_runs (business_id, period_label, lines_json, gross_total, deductions_total, net_total, paid_on, note, created_by)
         VALUES (?,?,?,?,?,?,?,?,?)`)
        .bind(bid, String(body.period_label || today()).slice(0, 80), JSON.stringify(lines), gross, ded, r2(gross - ded),
          dateOk(body.paid_on) ? body.paid_on : null,
          "Payroll record only. KopaBook does not pay staff or file payroll tax.", auth.user.id).run();
      await audit(context, auth, "payroll_record", "acct_payroll", r.meta.last_row_id, { net: r2(gross - ded) });
      return json({ ok: true, id: r.meta.last_row_id, net_total: r2(gross - ded) });
    }
    if (act === "time_entry") {
      const person = String(body.person_name || "").trim().slice(0, 80);
      if (!person || !num(body.minutes)) return json({ ok: false, message: "Person and minutes are required." }, 400);
      const r = await db.prepare(
        `INSERT INTO acct_time_entries (business_id, project_name, person_name, minutes, rate_per_hour, worked_on, note, created_by)
         VALUES (?,?,?,?,?,?,?,?)`)
        .bind(bid, String(body.project_name || "").slice(0, 120) || null, person, Math.round(num(body.minutes)),
          num(body.rate_per_hour), dateOk(body.worked_on) ? body.worked_on : today(),
          String(body.note || "").slice(0, 300), auth.user.id).run();
      return json({ ok: true, id: r.meta.last_row_id });
    }
    return json({ ok: false, message: "Unknown action." }, 400);
  } catch (e) {
    return json({ ok: false, message: "Could not save. Check the values and try again." }, 500);
  }
}
