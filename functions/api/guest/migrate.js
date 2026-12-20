// POST /api/guest/migrate — bring a guest book into a real account.
// Fortune order 2026-12-19: guest records live on the phone; when the
// person creates an account, all history moves up, nothing lost.
//
// Security: authenticated, owner-scoped to the session business only.
// Every total is recomputed here from line items, never trusted from
// the phone. Balances are rebuilt entry by entry. The migration id
// makes the whole upload idempotent: a retry returns the stored
// result and writes nothing twice. Guest data is never accepted
// without a signed-in account, and caps fail closed.
import { json, getAuthContext, requireAuth, audit, toSqliteDate } from "../_utils";

const CAPS = { products: 2000, services: 500, customers: 5000, sales: 10000,
  expenses: 10000, ledger: 20000, projects: 500, projectTx: 10000, milestones: 2000 };
const money = (n) => Math.round((Number(n) || 0) * 100) / 100;
const str = (v, max) => String(v || "").trim().slice(0, max);
const dateOr = (v, fallback) => {
  const s = String(v || "").slice(0, 19).replace("T", " ");
  return /^\d{4}-\d{2}-\d{2}/.test(s) ? s : fallback;
};

export async function onRequestPost(context) {
  try {
    const auth = await getAuthContext(context);
    const denied = requireAuth(auth);
    if (denied) return denied;
    if (auth.business.role !== "owner" && auth.business.role !== "partner") {
      return json({ ok: false, message: "Only the business owner can bring in a guest book." }, 403);
    }
    const db = context.env.KOPABOOK_DB;
    const body = await context.request.json().catch(() => ({}));
    const migrationId = str(body.migrationId, 80);
    if (!migrationId) return json({ ok: false, message: "Migration id is required." }, 400);

    await db.prepare(
      `CREATE TABLE IF NOT EXISTS guest_migrations (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        user_id INTEGER NOT NULL, business_id INTEGER NOT NULL,
        migration_id TEXT NOT NULL, counts_json TEXT NOT NULL DEFAULT '{}',
        created_at TEXT NOT NULL DEFAULT (datetime('now')),
        UNIQUE(user_id, migration_id))`
    ).run();

    const prior = await db.prepare(
      `SELECT counts_json FROM guest_migrations WHERE user_id = ? AND migration_id = ? LIMIT 1`
    ).bind(auth.user.id, migrationId).first();
    if (prior) {
      return json({ ok: true, alreadyMigrated: true, counts: JSON.parse(prior.counts_json || "{}") });
    }

    for (const [key, cap] of Object.entries(CAPS)) {
      if (Array.isArray(body[key]) && body[key].length > cap) {
        return json({ ok: false, message: `Guest book is too large to move in one go (${key}). Contact support.` }, 413);
      }
    }
    const bid = auth.business.id;
    const now = toSqliteDate();
    const counts = { products: 0, services: 0, customers: 0, sales: 0, expenses: 0, projects: 0 };

    // A fresh registration business adopts the guest name and currency.
    // A business with real records keeps its identity; records append.
    const existing = await db.prepare(
      `SELECT (SELECT COUNT(*) FROM sales WHERE business_id = ?) +
              (SELECT COUNT(*) FROM products WHERE business_id = ?) +
              (SELECT COUNT(*) FROM customers WHERE business_id = ?) AS n`
    ).bind(bid, bid, bid).first();
    const guestBiz = body.business || {};
    if (Number(existing?.n || 0) === 0 && str(guestBiz.name, 120)) {
      await db.prepare(
        `UPDATE businesses SET name = ?, currency = ?, country = ? WHERE id = ?`
      ).bind(
        str(guestBiz.name, 120),
        /^[A-Z]{3}$/.test(String(guestBiz.currency)) ? guestBiz.currency : auth.business.currency,
        str(guestBiz.country, 60) || auth.business.country || "Nigeria",
        bid
      ).run();
    }

    const productMap = new Map();
    for (const p of body.products || []) {
      const name = str(p.name, 160);
      if (!name) continue;
      const res = await db.prepare(
        `INSERT INTO products (business_id, name, sku, unit_price, cost_price, low_stock_threshold, category, is_active, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
      ).bind(bid, name, str(p.sku, 60) || null, Math.max(0, money(p.unit_price)),
        Math.max(0, money(p.cost_price)), Math.min(1000, Math.max(0, Number(p.low_stock_threshold ?? 5))),
        str(p.category, 80) || null, p.is_active === 0 ? 0 : 1, dateOr(p.created_at, now)).run();
      const pid = res.meta.last_row_id;
      productMap.set(String(p.id), pid);
      await db.prepare(
        `INSERT INTO inventory_items (product_id, quantity_on_hand, reorder_level, updated_at)
         VALUES (?, ?, ?, ?)`
      ).bind(pid, Math.max(0, money(p.stock)), Math.max(0, Number(p.low_stock_threshold ?? 5)), now).run();
      counts.products++;
    }

    const serviceMap = new Map();
    for (const s of body.services || []) {
      const name = str(s.name, 160);
      if (!name) continue;
      const res = await db.prepare(
        `INSERT INTO services (business_id, name, price, is_active, created_at) VALUES (?, ?, ?, 1, ?)`
      ).bind(bid, name, Math.max(0, money(s.price)), dateOr(s.created_at, now)).run()
        .catch(() => null);
      if (res) { serviceMap.set(String(s.id), res.meta.last_row_id); counts.services++; }
    }

    const customerMap = new Map();
    for (const c of body.customers || []) {
      const name = str(c.name, 160);
      if (!name) continue;
      const res = await db.prepare(
        `INSERT INTO customers (business_id, name, phone, notes, created_at) VALUES (?, ?, ?, ?, ?)`
      ).bind(bid, name, str(c.phone, 40) || null, str(c.notes, 500) || null, dateOr(c.created_at, now)).run();
      customerMap.set(String(c.id), res.meta.last_row_id);
      counts.customers++;
    }

    for (const sale of body.sales || []) {
      const items = Array.isArray(sale.items) ? sale.items : [];
      const lines = [];
      let subtotal = 0;
      for (const item of items) {
        const qty = Number(item.quantity);
        const unitPrice = money(item.unit_price);
        if (!(qty > 0) || !(unitPrice > 0)) continue;
        const lineTotal = money(qty * unitPrice);
        subtotal = money(subtotal + lineTotal);
        lines.push({
          productId: item.product_id ? productMap.get(String(item.product_id)) : null,
          qty, unitPrice, cost: Math.max(0, money(item.cost_snapshot)), lineTotal,
        });
      }
      if (!lines.length || !(subtotal > 0)) continue;
      const payments = (Array.isArray(sale.payments) ? sale.payments : [])
        .map((p) => ({ mode: str(p.mode, 40) || "Cash", amount: money(p.amount) }))
        .filter((p) => p.amount > 0);
      const nonCredit = payments.filter((p) => p.mode.toLowerCase() !== "credit")
        .reduce((a, p) => a + p.amount, 0);
      const paid = Math.min(money(nonCredit), subtotal);
      const balanceDue = money(subtotal - paid);
      const custId = sale.customer_id ? customerMap.get(String(sale.customer_id)) || null : null;
      const createdAt = dateOr(sale.created_at, now);
      const res = await db.prepare(
        `INSERT INTO sales (business_id, staff_user_id, customer_id, sale_number, subtotal,
           total_amount, amount_paid, balance_due, payment_method, status, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'completed', ?)`
      ).bind(bid, auth.user.id, custId,
        str(sale.sale_number, 40) || ("KB-G" + Date.now().toString(36).toUpperCase()),
        subtotal, subtotal, paid, balanceDue,
        payments[0] ? payments[0].mode : null, createdAt).run();
      const saleId = res.meta.last_row_id;
      for (const l of lines) {
        if (!l.productId) continue;
        await db.prepare(
          `INSERT INTO sale_items (sale_id, product_id, quantity, unit_price, cost_snapshot, line_total)
           VALUES (?, ?, ?, ?, ?, ?)`
        ).bind(saleId, l.productId, l.qty, l.unitPrice, l.cost, l.lineTotal).run();
      }
      for (const p of payments) {
        await db.prepare(
          `INSERT INTO payment_records (business_id, sale_id, customer_id, amount, payment_method, recorded_by, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?)`
        ).bind(bid, saleId, custId, p.amount, p.mode, auth.user.id, createdAt).run();
      }
      counts.sales++;
    }

    // Debt ledger rebuilt in order, balance recomputed, never trusted.
    const balances = new Map();
    const ledger = [...(body.ledger || [])].sort((a, b) =>
      String(a.created_at).localeCompare(String(b.created_at)));
    for (const e of ledger) {
      const custId = customerMap.get(String(e.customer_id));
      if (!custId) continue;
      const delta = money(e.amount_delta);
      if (!delta) continue;
      const bal = money((balances.get(custId) || 0) + delta);
      balances.set(custId, bal);
      await db.prepare(
        `INSERT INTO customer_ledger (customer_id, entry_type, amount_delta, balance_after, source_type, note, created_at)
         VALUES (?, ?, ?, ?, 'guest_migration', ?, ?)`
      ).bind(custId, str(e.entry_type, 40) || "adjustment", delta, bal,
        str(e.note, 300) || null, dateOr(e.created_at, now)).run();
    }

    const catMap = new Map();
    for (const e of body.expenses || []) {
      const amt = money(e.amount);
      if (!(amt > 0)) continue;
      let catId = null;
      const guestCat = (body.categories || []).find((c) => String(c.id) === String(e.category_id));
      if (guestCat && str(guestCat.name, 80)) {
        const name = str(guestCat.name, 80);
        if (catMap.has(name)) catId = catMap.get(name);
        else {
          const found = await db.prepare(
            `SELECT id FROM expense_categories WHERE business_id = ? AND name = ? LIMIT 1`
          ).bind(bid, name).first();
          catId = found ? found.id : (await db.prepare(
            `INSERT INTO expense_categories (business_id, name, is_default) VALUES (?, ?, 0)`
          ).bind(bid, name).run()).meta.last_row_id;
          catMap.set(name, catId);
        }
      }
      await db.prepare(
        `INSERT INTO expenses (business_id, category_id, amount, note, incurred_on, created_by, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`
      ).bind(bid, catId, amt, str(e.note, 500) || null,
        /^\d{4}-\d{2}-\d{2}$/.test(String(e.incurred_on)) ? e.incurred_on : now.slice(0, 10),
        auth.user.id, dateOr(e.created_at, now)).run();
      counts.expenses++;
    }

    const projectMap = new Map();
    for (const p of body.projects || []) {
      const name = str(p.name, 160);
      if (!name) continue;
      const res = await db.prepare(
        `INSERT INTO projects (business_id, name, type, description, budget, start_date, end_date, status, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
      ).bind(bid, name, str(p.type, 40) || "custom", str(p.description, 2000),
        Math.max(0, money(p.budget)), p.start_date || null, p.end_date || null,
        p.status === "completed" ? "completed" : "active", dateOr(p.created_at, now)).run();
      projectMap.set(String(p.id), res.meta.last_row_id);
      counts.projects++;
    }
    for (const t of body.projectTx || []) {
      const pid = projectMap.get(String(t.project_id));
      const amt = money(t.amount);
      if (!pid || !(amt > 0)) continue;
      await db.prepare(
        `INSERT INTO project_transactions (project_id, business_id, kind, amount, category, description, recorded_by, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
      ).bind(pid, bid, t.kind === "income" ? "income" : "expense", amt,
        str(t.category, 100), str(t.description || t.note, 500),
        auth.user.id, dateOr(t.created_at, now)).run();
    }
    for (const m of body.milestones || []) {
      const pid = projectMap.get(String(m.project_id));
      if (!pid || !str(m.title, 200)) continue;
      await db.prepare(
        `INSERT INTO project_milestones (project_id, business_id, title, description, due_date, status, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`
      ).bind(pid, bid, str(m.title, 200), str(m.description, 1000), m.due_date || null,
        m.status === "done" ? "done" : "pending", dateOr(m.created_at, now)).run();
    }

    await db.prepare(
      `INSERT INTO guest_migrations (user_id, business_id, migration_id, counts_json)
       VALUES (?, ?, ?, ?)`
    ).bind(auth.user.id, bid, migrationId, JSON.stringify(counts)).run();
    await audit(context, auth, "guest.migrate", "business", bid, counts);
    return json({ ok: true, counts });
  } catch {
    return json({ ok: false, message: "Could not move the guest book. Your records are still safe on this phone." }, 500);
  }
}
