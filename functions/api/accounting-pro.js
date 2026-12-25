// /api/accounting-pro — remaining QuickBooks-class records: estimates,
// credit notes, customer statements, budgets/forecast, classes,
// locations, branches, warehouses, FIFO costing, assemblies, barcode,
// attachments, accountant invites, saved/custom reports, approvals,
// reminders, recurring automation, FX rates, QuickBooks CSV
// import/export and activity. KopaBook RECORDS payments received/made;
// it never takes, processes or collects them. Regulated services
// (live bank feeds, payroll tax, tax e-filing, receipt OCR) are honest
// not-connected adapters, never faked.
import { json, getAuthContext, requireAuth, audit } from "./_utils";
import { sendMail, mailConfigured, escapeHtml, sha256Hex, randomToken } from "./_mail";
import { r2, fifoConsume, fifoValue, budgetVariance, forecast,
  customerStatement, toCsv, parseQbCsv, dimensionTotals, ADAPTERS }
  from "../../src/lib/accountingPro.js";

const today = () => new Date().toISOString().slice(0, 10);
const dateOk = (s) => /^\d{4}-\d{2}-\d{2}$/.test(String(s || ""));
const monthOk = (s) => /^\d{4}-\d{2}$/.test(String(s || ""));
const curOk = (s) => /^[A-Z]{3}$/.test(String(s || ""));
const num = (v) => Math.max(0, Number(v) || 0);
const canWrite = (auth) => ["owner", "partner", "manager", "accountant"].includes(auth.business.role);
const isOwnerSide = (auth) => ["owner", "partner"].includes(auth.business.role);

function totals(items, taxRate) {
  const clean = (Array.isArray(items) ? items : []).map((i) => ({
    name: String(i.name || "Item").slice(0, 120),
    qty: Math.max(0, Number(i.qty) || 0),
    price: Math.max(0, Number(i.price) || 0),
    product_id: i.product_id ? Number(i.product_id) : null,
  })).filter((i) => i.qty > 0).slice(0, 50);
  const subtotal = r2(clean.reduce((s, i) => s + i.qty * i.price, 0));
  const tax = r2(subtotal * (Math.min(100, num(taxRate)) / 100));
  return { items: clean, subtotal, tax_amount: tax, total: r2(subtotal + tax) };
}

async function nextNumber(db, table, bid, prefix) {
  const n = await db.prepare(`SELECT COUNT(*) AS n FROM ${table} WHERE business_id=?`).bind(bid).first();
  return prefix + String((n?.n || 0) + 1).padStart(4, "0");
}

export async function onRequestGet(context) {
  const auth = await getAuthContext(context);
  const denied = requireAuth(auth);
  if (denied) return denied;
  const db = context.env.KOPABOOK_DB, bid = auth.business.id;
  const url = new URL(context.request.url);
  const q = async (sql, ...b) => (await db.prepare(sql).bind(...b).all()).results || [];
  try {
    const barcode = String(url.searchParams.get("barcode") || "").trim();
    if (barcode) {
      const p = await db.prepare(
        `SELECT p.id, p.name, p.sku, p.barcode, p.unit_price, p.cost_price,
                COALESCE(i.quantity_on_hand,0) AS stock
         FROM products p LEFT JOIN inventory_items i ON i.product_id=p.id
         WHERE p.business_id=? AND (p.barcode=? OR p.sku=?) LIMIT 1`)
        .bind(bid, barcode, barcode).first();
      return p ? json({ ok: true, product: p })
        : json({ ok: false, message: "No product with that barcode or SKU." }, 404);
    }
    const exp = String(url.searchParams.get("export") || "");
    if (exp) return exportCsv(db, bid, exp);

    const month = monthOk(url.searchParams.get("month")) ? url.searchParams.get("month") : today().slice(0, 7);
    const [estimates, creditNotes, budgets, dimensions, tags, layers, attachments,
      invites, savedReports, approvals, assemblies, fxRates, reminders, importLog,
      invoices, bills, products, customers, activity, settingsRows] = await Promise.all([
      q("SELECT * FROM acct_estimates WHERE business_id=? ORDER BY id DESC LIMIT 200", bid),
      q("SELECT * FROM acct_credit_notes WHERE business_id=? ORDER BY id DESC LIMIT 200", bid),
      q("SELECT * FROM acct_budgets WHERE business_id=? AND period_month=? ORDER BY kind, category", bid, month),
      q("SELECT * FROM acct_dimensions WHERE business_id=? AND active=1 ORDER BY kind, name", bid),
      q("SELECT * FROM acct_doc_tags WHERE business_id=? LIMIT 2000", bid),
      q("SELECT * FROM acct_stock_layers WHERE business_id=? ORDER BY received_on, id LIMIT 1000", bid),
      q("SELECT * FROM acct_attachments WHERE business_id=? ORDER BY id DESC LIMIT 200", bid),
      q("SELECT id, email, status, expires_at, created_at, accepted_at FROM acct_accountant_invites WHERE business_id=? ORDER BY id DESC LIMIT 50", bid),
      q("SELECT * FROM acct_saved_reports WHERE business_id=? ORDER BY id DESC LIMIT 100", bid),
      q("SELECT * FROM acct_approvals WHERE business_id=? ORDER BY id DESC LIMIT 100", bid),
      q("SELECT * FROM acct_assemblies WHERE business_id=? AND active=1 ORDER BY id DESC LIMIT 100", bid),
      q("SELECT * FROM acct_fx_rates WHERE business_id=? ORDER BY as_of DESC LIMIT 100", bid),
      q("SELECT * FROM acct_reminders WHERE business_id=? ORDER BY id DESC LIMIT 100", bid),
      q("SELECT * FROM acct_import_log WHERE business_id=? ORDER BY id DESC LIMIT 20", bid),
      q("SELECT * FROM acct_invoices WHERE business_id=? ORDER BY id DESC LIMIT 500", bid),
      q("SELECT * FROM acct_bills WHERE business_id=? ORDER BY id DESC LIMIT 500", bid),
      q(`SELECT p.id, p.name, p.sku, p.barcode, p.unit_price, p.cost_price,
                COALESCE(i.quantity_on_hand,0) AS stock
         FROM products p LEFT JOIN inventory_items i ON i.product_id=p.id
         WHERE p.business_id=? AND (p.is_active IS NULL OR p.is_active=1) ORDER BY p.name LIMIT 500`, bid),
      q("SELECT id, name, phone, email FROM customers WHERE business_id=? ORDER BY name LIMIT 500", bid),
      q(`SELECT a.action_type, a.entity_type, a.entity_id, a.created_at, u.full_name AS actor
         FROM audit_logs a LEFT JOIN users u ON u.id=a.actor_user_id
         WHERE a.business_id=? ORDER BY a.id DESC LIMIT 100`, bid),
      q("SELECT key, value FROM acct_settings WHERE business_id=?", bid),
    ]);
    // Budget actuals for the month: expenses by category, sales+invoices income.
    const expRows = await q(
      `SELECT COALESCE(c.name,'Other') AS category, COALESCE(SUM(e.amount),0) AS total
       FROM expenses e LEFT JOIN expense_categories c ON c.id=e.category_id
       WHERE e.business_id=? AND substr(e.incurred_on,1,7)=? GROUP BY category`, bid, month);
    const actuals = {};
    for (const r of expRows) actuals[`expense|${r.category}`] = r.total;
    const monthIncome = invoices.filter((i) => ["sent", "part_paid", "paid"].includes(i.status)
      && String(i.issued_on).startsWith(month))
      .reduce((s, i) => s + i.total * (i.fx_rate || 1), 0);
    actuals["income|Sales income"] = r2(monthIncome);
    // Forecast from the last 3 full months of recorded sales + expenses.
    const salesMonths = await q(
      `SELECT substr(created_at,1,7) AS m, COALESCE(SUM(total_amount),0) AS t FROM sales
       WHERE business_id=? AND (status IS NULL OR status!='voided')
       GROUP BY m ORDER BY m DESC LIMIT 3`, bid);
    const expMonths = await q(
      `SELECT substr(incurred_on,1,7) AS m, COALESCE(SUM(amount),0) AS t FROM expenses
       WHERE business_id=? GROUP BY m ORDER BY m DESC LIMIT 3`, bid);
    const statementNames = [...new Set([
      ...invoices.map((i) => i.customer_name), ...creditNotes.map((c) => c.customer_name),
    ])].filter(Boolean).sort();
    const settings = Object.fromEntries(settingsRows.map((s) => [s.key, s.value]));
    return json({
      ok: true, currency: auth.business.currency || "NGN", month,
      estimates, creditNotes, dimensions, tags, layers, attachments, invites,
      savedReports, approvals, assemblies, fxRates, reminders, importLog,
      products, customers, activity, settings,
      budgets: budgetVariance(budgets, actuals),
      forecast: {
        income: forecast(salesMonths.map((r) => r.t).reverse(), 3),
        expenses: forecast(expMonths.map((r) => r.t).reverse(), 3),
        note: "Estimate from recorded monthly averages. Not a guarantee.",
      },
      fifo: { value: fifoValue(layers),
        units: r2(layers.reduce((s, l) => s + Math.max(0, l.qty_remaining), 0)) },
      dimensionTotals: dimensionTotals(dimensions, tags, invoices, bills),
      statements: statementNames.map((name) => ({
        customer: name, ...customerStatement(invoices, creditNotes, name) })),
      dueReminders: [
        ...invoices.filter((i) => i.due_on && i.due_on < today()
          && ["sent", "part_paid"].includes(i.status))
          .map((i) => ({ doc_type: "invoice", doc_id: i.id, label: `${i.number} · ${i.customer_name}`,
            due_on: i.due_on, balance: r2((i.total - i.amount_recorded_paid) * (i.fx_rate || 1)),
            email: i.customer_email || null })),
        ...bills.filter((b) => b.due_on && b.due_on < today()
          && ["open", "part_paid"].includes(b.status))
          .map((b) => ({ doc_type: "bill", doc_id: b.id, label: `Bill · ${b.vendor_name}`,
            due_on: b.due_on, balance: r2((b.amount - b.amount_recorded_paid) * (b.fx_rate || 1)),
            email: null })),
      ],
      adapters: ADAPTERS,
      mailReady: mailConfigured(context.env),
    });
  } catch (e) {
    return json({ ok: false, message: "Accounting Pro could not load. If this is new, the database update may still be applying." }, 500);
  }
}

async function exportCsv(db, bid, kind) {
  const q = async (sql, ...b) => (await db.prepare(sql).bind(...b).all()).results || [];
  let csv = null;
  if (kind === "customers") {
    const rows = await q("SELECT name, phone, email FROM customers WHERE business_id=? ORDER BY name", bid);
    csv = toCsv(["Customer", "Phone", "Email"], rows.map((r) => [r.name, r.phone || "", r.email || ""]));
  } else if (kind === "products") {
    const rows = await q("SELECT name, sku, barcode, unit_price, cost_price FROM products WHERE business_id=? ORDER BY name", bid);
    csv = toCsv(["Product/Service Name", "SKU", "Barcode", "Sales Price/Rate", "Cost"],
      rows.map((r) => [r.name, r.sku || "", r.barcode || "", r.unit_price, r.cost_price || 0]));
  } else if (kind === "accounts") {
    const rows = await q("SELECT code, name, kind FROM acct_accounts WHERE business_id=? ORDER BY code", bid);
    csv = toCsv(["Account Number", "Account Name", "Account Type"],
      rows.map((r) => [r.code, r.name, r.kind]));
  } else if (kind === "invoices") {
    const rows = await q("SELECT number, customer_name, issued_on, due_on, total, amount_recorded_paid, status, currency FROM acct_invoices WHERE business_id=? ORDER BY id", bid);
    csv = toCsv(["Num", "Customer", "Date", "Due Date", "Amount", "Recorded Paid", "Status", "Currency"],
      rows.map((r) => [r.number, r.customer_name, r.issued_on, r.due_on || "", r.total, r.amount_recorded_paid, r.status, r.currency]));
  } else if (kind === "bills") {
    const rows = await q("SELECT vendor_name, issued_on, due_on, amount, amount_recorded_paid, status, currency FROM acct_bills WHERE business_id=? ORDER BY id", bid);
    csv = toCsv(["Vendor", "Date", "Due Date", "Amount", "Recorded Paid", "Status", "Currency"],
      rows.map((r) => [r.vendor_name, r.issued_on, r.due_on || "", r.amount, r.amount_recorded_paid, r.status, r.currency]));
  } else if (kind === "estimates") {
    const rows = await q("SELECT number, customer_name, issued_on, valid_until, total, status, currency FROM acct_estimates WHERE business_id=? ORDER BY id", bid);
    csv = toCsv(["Num", "Customer", "Date", "Valid Until", "Amount", "Status", "Currency"],
      rows.map((r) => [r.number, r.customer_name, r.issued_on, r.valid_until || "", r.total, r.status, r.currency]));
  }
  if (!csv) return json({ ok: false, message: "Unknown export." }, 400);
  return new Response(csv, { headers: {
    "Content-Type": "text/csv; charset=utf-8",
    "Content-Disposition": `attachment; filename="kopabook-${kind}.csv"`,
    "Cache-Control": "no-store",
  } });
}

export async function onRequestPost(context) {
  const auth = await getAuthContext(context);
  const denied = requireAuth(auth);
  if (denied) return denied;
  const db = context.env.KOPABOOK_DB, bid = auth.business.id;
  let body = {};
  try { body = await context.request.json(); } catch { return json({ ok: false, message: "Bad request." }, 400); }
  const act = String(body.action || "");
  // Accepting an accountant invite is the one action open to any
  // signed-in user whose email matches the invite.
  if (act !== "accept_accountant_invite" && !canWrite(auth))
    return json({ ok: false, message: "Only the owner, partner, manager or accountant can change accounting records." }, 403);
  try {
    if (act === "create_estimate") {
      const party = String(body.party_name || "").trim().slice(0, 120);
      const t = totals(body.items, body.tax_rate);
      if (!party || !t.items.length || !t.total)
        return json({ ok: false, message: "Customer and at least one priced item are required." }, 400);
      const number = await nextNumber(db, "acct_estimates", bid, "EST-");
      const r = await db.prepare(
        `INSERT INTO acct_estimates (business_id, number, customer_name, customer_email, items_json, subtotal, tax_rate, tax_amount, total, currency, fx_rate, status, issued_on, valid_until, note, created_by)
         VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`)
        .bind(bid, number, party, String(body.customer_email || "").slice(0, 160) || null,
          JSON.stringify(t.items), t.subtotal, num(body.tax_rate), t.tax_amount, t.total,
          curOk(body.currency) ? body.currency : (auth.business.currency || "NGN"),
          Math.max(0.000001, Number(body.fx_rate) || 1),
          body.status === "draft" ? "draft" : "sent", today(),
          dateOk(body.valid_until) ? body.valid_until : null,
          String(body.note || "").slice(0, 500), auth.user.id).run();
      await audit(context, auth, "estimate_create", "acct_estimate", r.meta.last_row_id, { total: t.total });
      return json({ ok: true, id: r.meta.last_row_id, number });
    }
    if (act === "estimate_status") {
      const status = ["draft", "sent", "accepted", "declined", "void"].includes(body.status) ? body.status : null;
      if (!status) return json({ ok: false, message: "Unknown status." }, 400);
      const r = await db.prepare(
        "UPDATE acct_estimates SET status=? WHERE id=? AND business_id=? AND status!='converted'")
        .bind(status, Number(body.id), bid).run();
      if (!r.meta.changes) return json({ ok: false, message: "Estimate not found or already converted." }, 404);
      await audit(context, auth, "estimate_status", "acct_estimate", Number(body.id), { status });
      return json({ ok: true, status });
    }
    if (act === "convert_estimate") {
      const est = await db.prepare("SELECT * FROM acct_estimates WHERE id=? AND business_id=?")
        .bind(Number(body.id), bid).first();
      if (!est || est.status === "converted" || est.status === "void")
        return json({ ok: false, message: "Estimate cannot be converted." }, 400);
      const number = await nextNumber(db, "acct_invoices", bid, "INV-");
      const token = randomToken(32);
      const r = await db.prepare(
        `INSERT INTO acct_invoices (business_id, number, customer_name, customer_email, items_json, subtotal, tax_rate, tax_amount, total, currency, fx_rate, status, issued_on, due_on, note, public_token, created_by)
         VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`)
        .bind(bid, number, est.customer_name, est.customer_email, est.items_json, est.subtotal,
          est.tax_rate, est.tax_amount, est.total, est.currency, est.fx_rate, "sent", today(),
          dateOk(body.due_on) ? body.due_on : null, `From estimate ${est.number}`, token, auth.user.id).run();
      await db.prepare("UPDATE acct_estimates SET status='converted', converted_invoice_id=? WHERE id=?")
        .bind(r.meta.last_row_id, est.id).run();
      await audit(context, auth, "estimate_convert", "acct_estimate", est.id, { invoice: number });
      return json({ ok: true, invoice_id: r.meta.last_row_id, number, public_token: token });
    }
    if (act === "create_credit_note") {
      const party = String(body.party_name || "").trim().slice(0, 120);
      const amount = num(body.amount);
      if (!party || !amount) return json({ ok: false, message: "Customer and amount are required." }, 400);
      const number = await nextNumber(db, "acct_credit_notes", bid, "CN-");
      const r = await db.prepare(
        `INSERT INTO acct_credit_notes (business_id, number, customer_name, invoice_id, amount, reason, issued_on, created_by)
         VALUES (?,?,?,?,?,?,?,?)`)
        .bind(bid, number, party, body.invoice_id ? Number(body.invoice_id) : null, amount,
          String(body.reason || "").slice(0, 300), today(), auth.user.id).run();
      await audit(context, auth, "credit_note_create", "acct_credit_note", r.meta.last_row_id, { amount });
      return json({ ok: true, id: r.meta.last_row_id, number });
    }
    if (act === "apply_credit_note") {
      const cn = await db.prepare("SELECT * FROM acct_credit_notes WHERE id=? AND business_id=?")
        .bind(Number(body.id), bid).first();
      const inv = await db.prepare("SELECT * FROM acct_invoices WHERE id=? AND business_id=?")
        .bind(Number(body.invoice_id), bid).first();
      if (!cn || cn.status !== "open" || !inv || inv.status === "void")
        return json({ ok: false, message: "Credit note or invoice cannot be used." }, 400);
      const balance = Math.max(0, inv.total - inv.amount_recorded_paid);
      const apply = r2(Math.min(cn.amount - cn.applied_amount, balance, num(body.amount) || Infinity));
      if (!apply) return json({ ok: false, message: "Nothing to apply. The invoice balance may already be zero." }, 400);
      const paid = r2(inv.amount_recorded_paid + apply);
      await db.prepare("UPDATE acct_invoices SET amount_recorded_paid=?, status=? WHERE id=?")
        .bind(paid, paid >= inv.total ? "paid" : "part_paid", inv.id).run();
      const appliedTotal = r2(cn.applied_amount + apply);
      await db.prepare("UPDATE acct_credit_notes SET applied_amount=?, invoice_id=?, status=? WHERE id=?")
        .bind(appliedTotal, inv.id, appliedTotal >= cn.amount ? "applied" : "open", cn.id).run();
      await audit(context, auth, "credit_note_apply", "acct_credit_note", cn.id, { apply, invoice: inv.number });
      return json({ ok: true, applied: apply,
        message: "Credit applied to the invoice balance. No payment was taken or collected." });
    }
    if (act === "void_credit_note") {
      await db.prepare("UPDATE acct_credit_notes SET status='void' WHERE id=? AND business_id=? AND applied_amount=0")
        .bind(Number(body.id), bid).run();
      return json({ ok: true });
    }
    if (act === "set_budget") {
      const month = monthOk(body.period_month) ? body.period_month : today().slice(0, 7);
      const category = String(body.category || "").trim().slice(0, 80);
      if (!category || !num(body.amount)) return json({ ok: false, message: "Category and amount are required." }, 400);
      await db.prepare(
        `INSERT INTO acct_budgets (business_id, period_month, category, kind, amount, created_by)
         VALUES (?,?,?,?,?,?) ON CONFLICT(business_id, period_month, kind, category)
         DO UPDATE SET amount=excluded.amount`)
        .bind(bid, month, category, body.kind === "income" ? "income" : "expense",
          num(body.amount), auth.user.id).run();
      await audit(context, auth, "budget_set", "acct_budget", null, { month, category });
      return json({ ok: true });
    }
    if (act === "add_dimension") {
      const kind = ["class", "location", "branch", "warehouse"].includes(body.kind) ? body.kind : null;
      const name = String(body.name || "").trim().slice(0, 80);
      if (!kind || !name) return json({ ok: false, message: "Type and name are required." }, 400);
      const r = await db.prepare(
        "INSERT OR IGNORE INTO acct_dimensions (business_id, kind, name, code) VALUES (?,?,?,?)")
        .bind(bid, kind, name, String(body.code || "").slice(0, 20) || null).run();
      return json({ ok: true, id: r.meta.last_row_id || null });
    }
    if (act === "tag_doc") {
      const docType = ["invoice", "bill", "estimate"].includes(body.doc_type) ? body.doc_type : null;
      if (!docType || !Number(body.doc_id) || !Number(body.dimension_id))
        return json({ ok: false, message: "Document and dimension are required." }, 400);
      const dim = await db.prepare("SELECT id FROM acct_dimensions WHERE id=? AND business_id=?")
        .bind(Number(body.dimension_id), bid).first();
      if (!dim) return json({ ok: false, message: "Dimension not found." }, 404);
      if (body.remove) {
        await db.prepare("DELETE FROM acct_doc_tags WHERE business_id=? AND doc_type=? AND doc_id=? AND dimension_id=?")
          .bind(bid, docType, Number(body.doc_id), dim.id).run();
      } else {
        await db.prepare(
          "INSERT OR IGNORE INTO acct_doc_tags (business_id, doc_type, doc_id, dimension_id) VALUES (?,?,?,?)")
          .bind(bid, docType, Number(body.doc_id), dim.id).run();
      }
      return json({ ok: true });
    }
    if (act === "receive_stock_layer") {
      const product = await db.prepare("SELECT id, name FROM products WHERE id=? AND business_id=?")
        .bind(Number(body.product_id), bid).first();
      if (!product || !num(body.qty)) return json({ ok: false, message: "Product and quantity are required." }, 400);
      const qty = num(body.qty), cost = num(body.unit_cost);
      const r = await db.prepare(
        `INSERT INTO acct_stock_layers (business_id, product_id, warehouse_id, qty_remaining, unit_cost, source_type, received_on, created_by)
         VALUES (?,?,?,?,?,?,?,?)`)
        .bind(bid, product.id, body.warehouse_id ? Number(body.warehouse_id) : null, qty, cost,
          "receipt", dateOk(body.received_on) ? body.received_on : today(), auth.user.id).run();
      await db.prepare(
        `INSERT INTO inventory_items (product_id, quantity_on_hand) VALUES (?, ?)
         ON CONFLICT(product_id) DO UPDATE SET quantity_on_hand = quantity_on_hand + excluded.quantity_on_hand,
           updated_at = datetime('now')`).bind(product.id, qty).run();
      await db.prepare(
        `INSERT INTO inventory_movements (product_id, movement_type, quantity_delta, source_type, source_id, note, created_by)
         VALUES (?, 'fifo_receipt', ?, 'acct_stock_layer', ?, ?, ?)`)
        .bind(product.id, qty, r.meta.last_row_id, `FIFO layer @ ${cost}`, auth.user.id).run();
      await audit(context, auth, "stock_layer_receive", "product", product.id, { qty, cost });
      return json({ ok: true, id: r.meta.last_row_id });
    }
    if (act === "fifo_preview" || act === "fifo_consume") {
      const layers = (await db.prepare(
        "SELECT * FROM acct_stock_layers WHERE business_id=? AND product_id=? AND qty_remaining>0 ORDER BY received_on, id")
        .bind(bid, Number(body.product_id)).all()).results || [];
      if (!layers.length) return json({ ok: false, message: "No FIFO layers for this product. Receive stock with a cost first." }, 400);
      const res = fifoConsume(layers, num(body.qty));
      if (act === "fifo_consume") {
        if (res.shortfall > 0)
          return json({ ok: false, message: `Only ${r2(num(body.qty) - res.shortfall)} units in FIFO layers.` }, 400);
        for (const l of res.remaining) {
          if (l.taken > 0)
            await db.prepare("UPDATE acct_stock_layers SET qty_remaining=? WHERE id=?")
              .bind(l.qty_remaining, l.id).run();
        }
        await db.prepare(
          `INSERT INTO inventory_items (product_id, quantity_on_hand) VALUES (?, ?)
           ON CONFLICT(product_id) DO UPDATE SET quantity_on_hand = MAX(0, quantity_on_hand + excluded.quantity_on_hand),
             updated_at = datetime('now')`).bind(Number(body.product_id), -num(body.qty)).run();
        await db.prepare(
          `INSERT INTO inventory_movements (product_id, movement_type, quantity_delta, source_type, note, created_by)
           VALUES (?, 'fifo_consume', ?, 'acct_stock_layer', ?, ?)`)
          .bind(Number(body.product_id), -num(body.qty), `FIFO COGS ${res.cogs}`, auth.user.id).run();
        await audit(context, auth, "fifo_consume", "product", Number(body.product_id), { cogs: res.cogs });
      }
      return json({ ok: true, cogs: res.cogs, shortfall: res.shortfall });
    }
    if (act === "set_barcode") {
      const barcode = String(body.barcode || "").trim().slice(0, 60);
      if (!Number(body.product_id) || !barcode)
        return json({ ok: false, message: "Product and barcode are required." }, 400);
      try {
        const r = await db.prepare("UPDATE products SET barcode=? WHERE id=? AND business_id=?")
          .bind(barcode, Number(body.product_id), bid).run();
        if (!r.meta.changes) return json({ ok: false, message: "Product not found." }, 404);
      } catch {
        return json({ ok: false, message: "That barcode is already used by another product." }, 409);
      }
      return json({ ok: true });
    }
    if (act === "create_assembly") {
      const product = await db.prepare("SELECT id, name FROM products WHERE id=? AND business_id=?")
        .bind(Number(body.product_id), bid).first();
      const comps = (Array.isArray(body.components) ? body.components : [])
        .map((c) => ({ product_id: Number(c.product_id), qty: num(c.qty) }))
        .filter((c) => c.product_id && c.qty > 0).slice(0, 50);
      if (!product || !comps.length)
        return json({ ok: false, message: "Finished product and at least one component are required." }, 400);
      const r = await db.prepare(
        `INSERT INTO acct_assemblies (business_id, product_id, name, components_json, created_by)
         VALUES (?,?,?,?,?)`)
        .bind(bid, product.id, String(body.name || product.name).slice(0, 120),
          JSON.stringify(comps), auth.user.id).run();
      await audit(context, auth, "assembly_create", "acct_assembly", r.meta.last_row_id, {});
      return json({ ok: true, id: r.meta.last_row_id });
    }
    if (act === "build_assembly") {
      const asm = await db.prepare("SELECT * FROM acct_assemblies WHERE id=? AND business_id=? AND active=1")
        .bind(Number(body.id), bid).first();
      if (!asm) return json({ ok: false, message: "Assembly not found." }, 404);
      const units = Math.max(1, Math.floor(num(body.qty) || 1));
      const comps = JSON.parse(asm.components_json || "[]");
      let unitCost = 0;
      for (const c of comps) {
        const inv = await db.prepare(
          `SELECT COALESCE(i.quantity_on_hand,0) AS stock, COALESCE(p.cost_price,0) AS cost
           FROM products p LEFT JOIN inventory_items i ON i.product_id=p.id
           WHERE p.id=? AND p.business_id=?`).bind(c.product_id, bid).first();
        if (!inv || inv.stock < c.qty * units)
          return json({ ok: false, message: "Not enough component stock to build that many." }, 400);
        unitCost = r2(unitCost + c.qty * inv.cost);
      }
      for (const c of comps) {
        await db.prepare(
          `INSERT INTO inventory_items (product_id, quantity_on_hand) VALUES (?, ?)
           ON CONFLICT(product_id) DO UPDATE SET quantity_on_hand = quantity_on_hand + excluded.quantity_on_hand,
             updated_at = datetime('now')`).bind(c.product_id, -c.qty * units).run();
        await db.prepare(
          `INSERT INTO inventory_movements (product_id, movement_type, quantity_delta, source_type, source_id, note, created_by)
           VALUES (?, 'assembly_component', ?, 'acct_assembly', ?, ?, ?)`)
          .bind(c.product_id, -c.qty * units, asm.id, asm.name, auth.user.id).run();
      }
      await db.prepare(
        `INSERT INTO inventory_items (product_id, quantity_on_hand) VALUES (?, ?)
         ON CONFLICT(product_id) DO UPDATE SET quantity_on_hand = quantity_on_hand + excluded.quantity_on_hand,
           updated_at = datetime('now')`).bind(asm.product_id, units).run();
      await db.prepare(
        `INSERT INTO acct_stock_layers (business_id, product_id, qty_remaining, unit_cost, source_type, source_id, received_on, created_by)
         VALUES (?,?,?,?,?,?,?,?)`)
        .bind(bid, asm.product_id, units, unitCost, "assembly", asm.id, today(), auth.user.id).run();
      await db.prepare(
        `INSERT INTO inventory_movements (product_id, movement_type, quantity_delta, source_type, source_id, note, created_by)
         VALUES (?, 'assembly_built', ?, 'acct_assembly', ?, ?, ?)`)
        .bind(asm.product_id, units, asm.id, asm.name, auth.user.id).run();
      await audit(context, auth, "assembly_build", "acct_assembly", asm.id, { units, unitCost });
      return json({ ok: true, units, unit_cost: unitCost });
    }
    if (act === "invite_accountant") {
      if (!isOwnerSide(auth)) return json({ ok: false, message: "Only the owner or a partner can invite an accountant." }, 403);
      const email = String(body.email || "").trim().toLowerCase().slice(0, 160);
      if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email))
        return json({ ok: false, message: "Enter the accountant's email." }, 400);
      const token = randomToken(32);
      const expires = new Date(Date.now() + 14 * 86400000).toISOString();
      const r = await db.prepare(
        `INSERT INTO acct_accountant_invites (business_id, email, token_hash, expires_at, invited_by)
         VALUES (?,?,?,?,?)`)
        .bind(bid, email, await sha256Hex(token), expires, auth.user.id).run();
      const link = `https://kopabook.com/app/accounting?acct_invite=${token}`;
      let emailed = false;
      if (mailConfigured(context.env)) {
        try {
          await sendMail(context.env, { to: email,
            subject: `Accountant access to ${auth.business.name || "a KopaBook business"}`,
            text: `You have been invited as accountant for ${auth.business.name || "a business"} on KopaBook.\n\nSign in or create your free KopaBook account with this email, then open:\n${link}\n\nThe link expires in 14 days. KopaBook records payments; it never takes or collects them.`,
            html: `<p>You have been invited as <strong>accountant</strong> for ${escapeHtml(auth.business.name || "a business")} on KopaBook.</p><p>Sign in or create your free KopaBook account with this email, then open the invite link:</p><p><a href="${link}">Accept accountant access</a></p><p>The link expires in 14 days.</p>` });
          emailed = true;
        } catch { emailed = false; }
      }
      await audit(context, auth, "accountant_invite", "acct_invite", r.meta.last_row_id, { emailed });
      return json({ ok: true, id: r.meta.last_row_id, invite_link: link, emailed,
        message: emailed ? "Invite emailed." : "Invite created. Share the link with your accountant." });
    }
    if (act === "revoke_accountant_invite") {
      if (!isOwnerSide(auth)) return json({ ok: false, message: "Only the owner or a partner can revoke invites." }, 403);
      await db.prepare("UPDATE acct_accountant_invites SET status='revoked' WHERE id=? AND business_id=? AND status='pending'")
        .bind(Number(body.id), bid).run();
      return json({ ok: true });
    }
    if (act === "accept_accountant_invite") {
      const token = String(body.token || "");
      if (!token) return json({ ok: false, message: "Invite link is missing its token." }, 400);
      const invite = await db.prepare(
        "SELECT * FROM acct_accountant_invites WHERE token_hash=?").bind(await sha256Hex(token)).first();
      if (!invite || invite.status !== "pending")
        return json({ ok: false, message: "This invite is no longer valid." }, 404);
      if (invite.expires_at < new Date().toISOString()) {
        await db.prepare("UPDATE acct_accountant_invites SET status='expired' WHERE id=?").bind(invite.id).run();
        return json({ ok: false, message: "This invite has expired. Ask the owner for a new one." }, 410);
      }
      if (String(auth.user.email || "").toLowerCase() !== invite.email)
        return json({ ok: false, message: `Sign in with ${invite.email} to accept this invite.` }, 403);
      const existing = await db.prepare(
        "SELECT id FROM business_members WHERE business_id=? AND user_id=?")
        .bind(invite.business_id, auth.user.id).first();
      if (!existing) {
        await db.prepare(
          `INSERT INTO business_members (business_id, user_id, role, joined_at,
             can_view_profit, can_discount, can_manage_expenses, can_manage_products)
           VALUES (?, ?, 'accountant', datetime('now'), 1, 0, 1, 0)`)
          .bind(invite.business_id, auth.user.id).run();
      }
      await db.prepare(
        "UPDATE acct_accountant_invites SET status='accepted', accepted_user_id=?, accepted_at=datetime('now') WHERE id=?")
        .bind(auth.user.id, invite.id).run();
      return json({ ok: true, message: "Accountant access accepted. Switch to that business from your account menu." });
    }
    if (act === "save_report") {
      const name = String(body.name || "").trim().slice(0, 80);
      if (!name) return json({ ok: false, message: "Report name is required." }, 400);
      const config = {
        dataset: ["invoices", "bills", "estimates", "expenses", "sales"].includes(body.dataset) ? body.dataset : "invoices",
        group_by: ["month", "party", "status", "category"].includes(body.group_by) ? body.group_by : "month",
        from: dateOk(body.from) ? body.from : null,
        to: dateOk(body.to) ? body.to : null,
      };
      const r = await db.prepare(
        "INSERT INTO acct_saved_reports (business_id, name, config_json, created_by) VALUES (?,?,?,?)")
        .bind(bid, name, JSON.stringify(config), auth.user.id).run();
      return json({ ok: true, id: r.meta.last_row_id, config });
    }
    if (act === "run_report") {
      let config = body.config || {};
      if (body.id) {
        const saved = await db.prepare("SELECT * FROM acct_saved_reports WHERE id=? AND business_id=?")
          .bind(Number(body.id), bid).first();
        if (!saved) return json({ ok: false, message: "Saved report not found." }, 404);
        config = JSON.parse(saved.config_json || "{}");
      }
      return json({ ok: true, ...(await runCustomReport(db, bid, config)) });
    }
    if (act === "delete_report") {
      await db.prepare("DELETE FROM acct_saved_reports WHERE id=? AND business_id=?")
        .bind(Number(body.id), bid).run();
      return json({ ok: true });
    }
    if (act === "request_approval") {
      const docType = ["invoice", "bill", "estimate", "purchase_order", "expense"].includes(body.doc_type) ? body.doc_type : null;
      if (!docType || !Number(body.doc_id))
        return json({ ok: false, message: "Document is required." }, 400);
      const r = await db.prepare(
        `INSERT INTO acct_approvals (business_id, doc_type, doc_id, label, amount, requested_by)
         VALUES (?,?,?,?,?,?)`)
        .bind(bid, docType, Number(body.doc_id), String(body.label || "").slice(0, 160),
          num(body.amount), auth.user.id).run();
      await audit(context, auth, "approval_request", "acct_approval", r.meta.last_row_id, { docType });
      return json({ ok: true, id: r.meta.last_row_id });
    }
    if (act === "decide_approval") {
      if (!isOwnerSide(auth) && auth.business.role !== "manager")
        return json({ ok: false, message: "Only the owner, partner or manager can decide approvals." }, 403);
      const row = await db.prepare("SELECT * FROM acct_approvals WHERE id=? AND business_id=? AND status='pending'")
        .bind(Number(body.id), bid).first();
      if (!row) return json({ ok: false, message: "Approval not found or already decided." }, 404);
      if (row.requested_by === auth.user.id && !isOwnerSide(auth))
        return json({ ok: false, message: "You cannot approve your own request. Ask the owner or partner." }, 403);
      const status = body.decision === "approved" ? "approved" : "rejected";
      await db.prepare(
        "UPDATE acct_approvals SET status=?, decided_by=?, note=?, decided_at=datetime('now') WHERE id=?")
        .bind(status, auth.user.id, String(body.note || "").slice(0, 300), row.id).run();
      await audit(context, auth, "approval_decide", "acct_approval", row.id, { status });
      return json({ ok: true, status });
    }
    if (act === "set_setting") {
      const key = ["approval_threshold", "reminder_days"].includes(body.key) ? body.key : null;
      if (!key) return json({ ok: false, message: "Unknown setting." }, 400);
      await db.prepare(
        `INSERT INTO acct_settings (business_id, key, value) VALUES (?,?,?)
         ON CONFLICT(business_id, key) DO UPDATE SET value=excluded.value`)
        .bind(bid, key, String(num(body.value))).run();
      return json({ ok: true });
    }
    if (act === "send_reminder") {
      const inv = await db.prepare("SELECT * FROM acct_invoices WHERE id=? AND business_id=?")
        .bind(Number(body.doc_id), bid).first();
      if (!inv || ["paid", "void", "draft"].includes(inv.status))
        return json({ ok: false, message: "Invoice does not need a reminder." }, 400);
      const to = String(body.email || inv.customer_email || "").trim().toLowerCase();
      const balance = r2((inv.total - inv.amount_recorded_paid) * (inv.fx_rate || 1));
      let status = "not_connected", note = "Email is not configured yet. Share the client link instead.";
      if (to && mailConfigured(context.env)) {
        try {
          const link = `https://kopabook.com/invoice?token=${inv.public_token}`;
          await sendMail(context.env, { to,
            subject: `Reminder: invoice ${inv.number} from ${auth.business.name || "your supplier"}`,
            text: `Hello ${inv.customer_name},\n\nA friendly reminder that invoice ${inv.number} has a balance of ${balance} ${auth.business.currency || "NGN"}${inv.due_on ? `, due ${inv.due_on}` : ""}.\n\nView it here: ${link}\n\nThank you.`,
            html: `<p>Hello ${escapeHtml(inv.customer_name)},</p><p>A friendly reminder that invoice <strong>${escapeHtml(inv.number)}</strong> has a balance of <strong>${balance} ${escapeHtml(auth.business.currency || "NGN")}</strong>${inv.due_on ? `, due ${escapeHtml(inv.due_on)}` : ""}.</p><p><a href="${link}">View invoice</a></p><p>Thank you.</p>` });
          status = "sent"; note = "Reminder emailed.";
        } catch { status = "failed"; note = "Email could not be sent. Share the client link instead."; }
      } else if (!to) {
        status = "no_email"; note = "No customer email on this invoice. Add one or share the client link.";
      }
      await db.prepare(
        `INSERT INTO acct_reminders (business_id, doc_type, doc_id, sent_to, status, note, created_by)
         VALUES (?, 'invoice', ?, ?, ?, ?, ?)`)
        .bind(bid, inv.id, to || null, status, note, auth.user.id).run();
      await audit(context, auth, "reminder_send", "acct_invoice", inv.id, { status });
      return json({ ok: true, status, message: note });
    }
    if (act === "run_recurring_auto") {
      const due = (await db.prepare(
        "SELECT * FROM acct_recurring WHERE business_id=? AND active=1 AND auto_create=1 AND next_on<=?")
        .bind(bid, today()).all()).results || [];
      let created = 0;
      for (const rec of due) {
        if (rec.kind === "bill") {
          await db.prepare(
            `INSERT INTO acct_bills (business_id, vendor_name, amount, issued_on, due_on, note, created_by)
             VALUES (?,?,?,?,?,?,?)`)
            .bind(bid, rec.party_name, rec.amount, today(), today(), rec.label, auth.user.id).run();
        } else {
          const t = totals([{ name: rec.label, qty: 1, price: rec.amount }], rec.tax_rate);
          const number = await nextNumber(db, "acct_invoices", bid, "INV-");
          await db.prepare(
            `INSERT INTO acct_invoices (business_id, number, customer_name, items_json, subtotal, tax_rate, tax_amount, total, status, issued_on, due_on, note, public_token, created_by)
             VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)`)
            .bind(bid, number, rec.party_name, JSON.stringify(t.items), t.subtotal, rec.tax_rate,
              t.tax_amount, t.total, "sent", today(), today(), rec.label, randomToken(32), auth.user.id).run();
        }
        const next = new Date(Date.now() + rec.every_days * 86400000).toISOString().slice(0, 10);
        await db.prepare("UPDATE acct_recurring SET next_on=?, last_run_on=? WHERE id=?")
          .bind(next, today(), rec.id).run();
        created++;
      }
      await audit(context, auth, "recurring_auto_run", "acct_recurring", null, { created });
      return json({ ok: true, created });
    }
    if (act === "set_fx_rate") {
      if (!curOk(body.currency) || !(Number(body.rate) > 0))
        return json({ ok: false, message: "Currency code and a positive rate are required." }, 400);
      await db.prepare(
        `INSERT INTO acct_fx_rates (business_id, currency, rate, as_of, created_by) VALUES (?,?,?,?,?)
         ON CONFLICT(business_id, currency, as_of) DO UPDATE SET rate=excluded.rate`)
        .bind(bid, body.currency, Number(body.rate),
          dateOk(body.as_of) ? body.as_of : today(), auth.user.id).run();
      return json({ ok: true });
    }
    if (act === "import_csv") {
      const kind = ["customers", "products", "accounts", "invoices"].includes(body.kind) ? body.kind : null;
      if (!kind) return json({ ok: false, message: "Choose what to import." }, 400);
      const parsed = parseQbCsv(kind, body.csv);
      if (parsed.error) return json({ ok: false, message: parsed.error }, 400);
      let okCount = 0, skipped = parsed.skipped;
      for (const row of parsed.rows) {
        try {
          if (kind === "customers") {
            const exists = await db.prepare(
              "SELECT id FROM customers WHERE business_id=? AND lower(name)=lower(?)")
              .bind(bid, row.name).first();
            if (exists) { skipped++; continue; }
            await db.prepare("INSERT INTO customers (business_id, name, phone, email) VALUES (?,?,?,?)")
              .bind(bid, row.name, row.phone || null, row.email || null).run();
          } else if (kind === "products") {
            await db.prepare(
              `INSERT INTO products (business_id, name, sku, barcode, unit_price, cost_price)
               VALUES (?,?,?,?,?,?)`)
              .bind(bid, row.name, row.sku, row.barcode, row.price, row.cost).run();
          } else if (kind === "accounts") {
            const code = row.code || ("IMP-" + String(okCount + 1).padStart(3, "0"));
            const r = await db.prepare(
              "INSERT OR IGNORE INTO acct_accounts (business_id, code, name, kind) VALUES (?,?,?,?)")
              .bind(bid, code, row.name, row.kind).run();
            if (!r.meta.changes) { skipped++; continue; }
          } else if (kind === "invoices") {
            const number = row.number || await nextNumber(db, "acct_invoices", bid, "INV-");
            const items = [{ name: "Imported from QuickBooks", qty: 1, price: row.total, product_id: null }];
            await db.prepare(
              `INSERT INTO acct_invoices (business_id, number, customer_name, items_json, subtotal, total, status, issued_on, due_on, note, public_token, created_by)
               VALUES (?,?,?,?,?,?,'sent',?,?,?, ?,?)`)
              .bind(bid, number, row.customer, JSON.stringify(items), row.total, row.total,
                row.date || today(), row.due, "Imported from QuickBooks CSV", randomToken(32), auth.user.id).run();
          }
          okCount++;
        } catch { skipped++; }
      }
      await db.prepare(
        "INSERT INTO acct_import_log (business_id, kind, rows_ok, rows_skipped, note, created_by) VALUES (?,?,?,?,?,?)")
        .bind(bid, kind, okCount, skipped, "QuickBooks CSV import", auth.user.id).run();
      await audit(context, auth, "qb_import", "acct_import", null, { kind, okCount, skipped });
      return json({ ok: true, imported: okCount, skipped });
    }
    if (act === "attachment_meta") {
      const r = await db.prepare(
        "UPDATE acct_attachments SET ocr_vendor=?, ocr_amount=?, ocr_date=? WHERE id=? AND business_id=?")
        .bind(String(body.vendor || "").slice(0, 120) || null,
          body.amount ? num(body.amount) : null,
          dateOk(body.date) ? body.date : null, Number(body.id), bid).run();
      if (!r.meta.changes) return json({ ok: false, message: "Attachment not found." }, 404);
      return json({ ok: true, message: "Receipt details saved with the photo." });
    }
    return json({ ok: false, message: "Unknown action." }, 400);
  } catch (e) {
    return json({ ok: false, message: "Could not save. Check the values and try again." }, 500);
  }
}

async function runCustomReport(db, bid, config) {
  const dataset = ["invoices", "bills", "estimates", "expenses", "sales"].includes(config.dataset)
    ? config.dataset : "invoices";
  const groupBy = ["month", "party", "status", "category"].includes(config.group_by)
    ? config.group_by : "month";
  const from = dateOk(config.from) ? config.from : "2000-01-01";
  const to = dateOk(config.to) ? config.to : today();
  const q = async (sql, ...b) => (await db.prepare(sql).bind(...b).all()).results || [];
  let rows = [];
  if (dataset === "invoices") {
    rows = await q(`SELECT issued_on AS d, customer_name AS party, status,
      total * fx_rate AS amount FROM acct_invoices
      WHERE business_id=? AND status!='void' AND issued_on BETWEEN ? AND ?`, bid, from, to);
  } else if (dataset === "bills") {
    rows = await q(`SELECT issued_on AS d, vendor_name AS party, status,
      amount * fx_rate AS amount FROM acct_bills
      WHERE business_id=? AND status!='void' AND issued_on BETWEEN ? AND ?`, bid, from, to);
  } else if (dataset === "estimates") {
    rows = await q(`SELECT issued_on AS d, customer_name AS party, status,
      total * fx_rate AS amount FROM acct_estimates
      WHERE business_id=? AND status!='void' AND issued_on BETWEEN ? AND ?`, bid, from, to);
  } else if (dataset === "expenses") {
    rows = await q(`SELECT e.incurred_on AS d, COALESCE(c.name,'Other') AS party,
      COALESCE(c.name,'Other') AS category, e.amount AS amount
      FROM expenses e LEFT JOIN expense_categories c ON c.id=e.category_id
      WHERE e.business_id=? AND e.incurred_on BETWEEN ? AND ?`, bid, from, to);
  } else {
    rows = await q(`SELECT date(created_at) AS d, 'Sales' AS party, status,
      total_amount AS amount FROM sales
      WHERE business_id=? AND (status IS NULL OR status!='voided')
      AND date(created_at) BETWEEN ? AND ?`, bid, from, to);
  }
  const groups = new Map();
  for (const r of rows) {
    const key = groupBy === "month" ? String(r.d || "").slice(0, 7)
      : groupBy === "party" ? (r.party || "—")
      : groupBy === "category" ? (r.category || r.party || "—")
      : (r.status || "—");
    const g = groups.get(key) || { key, count: 0, total: 0 };
    g.count++; g.total = r2(g.total + (Number(r.amount) || 0));
    groups.set(key, g);
  }
  const out = [...groups.values()].sort((a, b) => String(a.key).localeCompare(String(b.key)));
  return { config: { dataset, group_by: groupBy, from, to }, rows: out,
    total: r2(out.reduce((s, g) => s + g.total, 0)), count: rows.length };
}
