// KopaBook guest mode (Fortune order, 2026-12-19).
// Use the app without registering. Every guest record lives on this
// phone in the existing IndexedDB database ("kopabook", meta store,
// one guest book document). Nothing guest is sent to the server until
// the person creates an account and chooses to bring the book along.
// Migration uploads once with a stable migration id, the server
// recomputes every total, and the local copy is cleared only after
// the server confirms. A retry with the same id never duplicates.
import { idbGet, idbPut, idbDelete } from "./db.js";

const GUEST_KEY = "guest_book_v1";
const ACTIVE_FLAG = "kb_guest_active";
const PENDING_FLAG = "kb_guest_pending_migration";

export function guestActive() {
  try { return localStorage.getItem(ACTIVE_FLAG) === "1"; } catch { return false; }
}
function setActive(on) {
  try {
    if (on) localStorage.setItem(ACTIVE_FLAG, "1");
    else localStorage.removeItem(ACTIVE_FLAG);
  } catch { /* storage unavailable: guest simply will not persist */ }
}

const nowISO = () => new Date().toISOString().slice(0, 19).replace("T", " ");
const today = () => new Date().toISOString().slice(0, 10);
const money = (n) => Math.round((Number(n) || 0) * 100) / 100;
const uid = () =>
  (crypto.randomUUID ? crypto.randomUUID() : "g" + Date.now().toString(36) + Math.random().toString(36).slice(2, 10));

function emptyBook() {
  return {
    version: 1,
    migrationId: uid(),
    createdAt: nowISO(),
    business: {
      id: "guest", name: "My Business", business_type: "other", custom_type: "",
      city: "", state: "", country: "Nigeria", currency: "NGN",
      timezone: (() => { try { return Intl.DateTimeFormat().resolvedOptions().timeZone || "Africa/Lagos"; } catch { return "Africa/Lagos"; } })(),
      plan_tier: "free", role: "owner", status: "active", brand_color: "#166534",
      tagline: "", overdue_days: 7,
    },
    seq: 1,
    products: [], services: [], customers: [], sales: [], expenses: [],
    categories: ["Stock / Purchases", "Transport", "Rent", "Salaries", "Utilities", "Marketing", "Other"]
      .map((name, i) => ({ id: "cat" + (i + 1), name })),
    ledger: [], projects: [], projectTx: [], milestones: [], notes: [],
  };
}

let cache = null;
export async function loadGuestBook() {
  if (cache) return cache;
  const row = await idbGet("meta", GUEST_KEY).catch(() => null);
  cache = row && row.value && row.value.version === 1 ? row.value : null;
  return cache;
}
async function save(book) {
  cache = book;
  try {
    await idbPut("meta", { key: GUEST_KEY, value: book });
  } catch (e) {
    const err = new Error(
      e && e.name === "QuotaExceededError"
        ? "This phone storage is full, so the record could not be saved. Create a free account to keep your book safe, or free some space and try again."
        : "Could not save on this phone. Create a free account to keep your book safe."
    );
    err.guestStorage = true;
    throw err;
  }
  return book;
}
export async function startGuest() {
  let book = await loadGuestBook();
  if (!book) book = await save(emptyBook());
  setActive(true);
  return book;
}
export async function guestHasData() {
  const b = await loadGuestBook();
  if (!b) return false;
  return b.products.length + b.customers.length + b.sales.length +
    b.expenses.length + b.projects.length + b.services.length > 0;
}
export async function clearGuest() {
  cache = null;
  setActive(false);
  try { localStorage.removeItem(PENDING_FLAG); } catch { /* ignore */ }
  await idbDelete("meta", GUEST_KEY).catch(() => {});
}
export function markPendingMigration() {
  try { localStorage.setItem(PENDING_FLAG, "1"); } catch { /* ignore */ }
}
export function pendingMigration() {
  try { return localStorage.getItem(PENDING_FLAG) === "1"; } catch { return false; }
}

export function guestSession(book) {
  return {
    ok: true, guest: true,
    user: { id: "guest", fullName: "Guest", email: "", phone: "", role: "owner" },
    business: { ...book.business },
    perms: {
      can_view_profit: true, can_discount: true, can_manage_expenses: true,
      can_manage_products: true, can_manage_staff: false,
    },
  };
}

function nextId(book, prefix) { return prefix + (book.seq++); }
function outstanding(book, customerId) {
  let bal = 0;
  for (const e of book.ledger) if (e.customer_id === customerId) bal = e.balance_after;
  return money(bal);
}
function addLedger(book, customerId, type, delta, note) {
  const bal = money(outstanding(book, customerId) + delta);
  book.ledger.push({
    id: nextId(book, "led"), customer_id: customerId, entry_type: type,
    amount_delta: money(delta), balance_after: bal, note: note || null,
    created_at: nowISO(),
  });
  return bal;
}
const err = (message, status = 400) => { const e = new Error(message); e.status = status; return e; };
const guestLimited = () => err("Create a free account to use this part of KopaBook. Your guest records stay safe on this phone.", 403);

// Local API: same shapes the screens already read from the server.
export async function guestHandle(method, rawPath, body = {}) {
  const url = new URL(rawPath, "http://guest.local");
  const path = url.pathname;
  const q = url.searchParams;
  // Contracts are an account feature. Guest is free access only, so
  // contracts stay locked with an honest create-account prompt,
  // before any guest book is even opened.
  if (path.startsWith("/api/contracts")) throw guestLimited();
  // Project share links need an account: guest records live only on
  // this phone and nothing guest is sent to the server. Guest export
  // is generated on the phone, so the server export and public share
  // paths are refused locally too, with the same honest prompt.
  if (path === "/api/projects/share" || path === "/api/projects/export" ||
      path.startsWith("/api/projects/public/")) throw guestLimited();
  const book = (await loadGuestBook()) || (await startGuest());
  const done = async (data) => { await save(book); return { ok: true, ...data }; };
  const read = (data) => ({ ok: true, ...data });

  if (path === "/api/auth/me") return guestSession(book);
  if (path === "/api/auth/app-lock") return read({ appLock: { enabled: false, hasPin: false, locked: false, relockMinutes: 5 } });
  if (path === "/api/business" && method === "GET") return read({ business: { ...book.business } });
  if (path === "/api/business" && method === "PATCH") {
    const allowed = ["name", "business_type", "custom_type", "city", "state", "country",
      "currency", "timezone", "brand_color", "tagline", "overdue_days"];
    for (const k of allowed) if (body[k] !== undefined) book.business[k] = body[k];
    if (body.businessType !== undefined) book.business.business_type = body.businessType;
    return done({});
  }
  if (path === "/api/billing") return read({ tier: "free", plan: "free", guest: true, subscription: null });
  if (path === "/api/payment-modes" && method === "GET") {
    return read({ modes: ["Cash", "Bank Transfer", "POS / Card", "USSD", "Credit"]
      .map((name, i) => ({ id: i + 1, name, kind: name === "Credit" ? "credit" : "money", sort_order: i + 1 })) });
  }
  if (path === "/api/reminders" && method === "GET") return read({ reminders: [] });
  if (path === "/api/staff" && method === "GET") return read({ staff: [], members: [] });
  if (path === "/api/businesses" && method === "GET") {
    return read({ businesses: [{ id: "guest", name: book.business.name, role: "owner" }], activeId: "guest" });
  }

  if (path === "/api/dashboard") {
    const day = today();
    const salesToday = book.sales.filter((s) => s.created_at.slice(0, 10) === day && s.status !== "voided");
    const expToday = book.expenses.filter((e) => e.incurred_on === day);
    const debtors = book.customers.map((c) => ({ name: c.name, outstanding: outstanding(book, c.id) }))
      .filter((d) => d.outstanding > 0);
    const byMethod = {};
    for (const s of salesToday) for (const p of s.payments || []) {
      if (String(p.mode).toLowerCase() !== "credit") byMethod[p.mode] = money((byMethod[p.mode] || 0) + p.amount);
    }
    const trend7d = [];
    for (let i = 6; i >= 0; i--) {
      const d = new Date(Date.now() - i * 86400000).toISOString().slice(0, 10);
      trend7d.push({ period: d, revenue: money(book.sales.filter((s) => s.created_at.slice(0, 10) === d && s.status !== "voided").reduce((a, s) => a + s.total_amount, 0)), cost: null, profit: null });
    }
    const low = book.products.filter((p) => p.is_active && p.stock <= (p.low_stock_threshold ?? 5));
    return read({
      metrics: {
        todaySalesTotal: money(salesToday.reduce((a, s) => a + s.total_amount, 0)),
        todaySalesCount: salesToday.length, todayChangeGiven: 0,
        todayExpensesTotal: money(expToday.reduce((a, e) => a + e.amount, 0)),
        todayExpensesCount: expToday.length,
        outstandingDebtTotal: money(debtors.reduce((a, d) => a + d.outstanding, 0)),
        openDebtCount: debtors.length, collectedByMethod: byMethod,
        todayCashCollected: byMethod.Cash || byMethod.cash || 0,
        lowStockCount: low.length, totalProducts: book.products.filter((p) => p.is_active).length,
        tenderedByMethod: byMethod, moneyInByMethod: byMethod, creditTenderedToday: 0,
        actuallyReceived: money(Object.values(byMethod).reduce((a, v) => a + v, 0)),
        creditMethods: [], trend7d, busiestHour: null,
        topDebtor: debtors.sort((a, b) => b.outstanding - a.outstanding)[0] || null,
        bestSeller: null, lowStockNames: low.slice(0, 3).map((p) => p.name),
        overdueCount: 0, overdueDays: book.business.overdue_days || 7,
      },
      recentSales: [...book.sales].reverse().slice(0, 5).map((s) => ({
        ...s, customer_name: (book.customers.find((c) => c.id === s.customer_id) || {}).name || null,
      })),
    });
  }

  if (path === "/api/products" && method === "GET") {
    let rows = book.products.filter((p) => q.get("active") === "all" || p.is_active);
    const term = (q.get("q") || "").toLowerCase();
    if (term) rows = rows.filter((p) => p.name.toLowerCase().includes(term));
    return read({ products: rows.map((p) => ({ ...p, reorder_level: p.low_stock_threshold })) });
  }
  if (path === "/api/products" && method === "POST") {
    const name = String(body.name || "").trim();
    const price = Number(body.unitPrice ?? body.unit_price);
    if (!name || !(price >= 0)) throw err("Product name and unit price are required.");
    const p = {
      id: nextId(book, "prod"), business_id: "guest", name, sku: body.sku || null,
      unit_price: money(price), cost_price: money(body.costPrice ?? body.cost_price ?? 0),
      unit: body.unit || "piece", category: body.category || null,
      low_stock_threshold: Number(body.lowStockThreshold ?? body.low_stock_threshold ?? 5),
      stock: Math.max(0, Number(body.openingStock ?? body.stock ?? body.quantity ?? 0)),
      is_active: 1, created_at: nowISO(),
    };
    book.products.push(p);
    return done({ productId: p.id });
  }
  const prodMatch = path.match(/^\/api\/products\/([^/]+)(\/adjust)?$/);
  if (prodMatch) {
    const p = book.products.find((x) => String(x.id) === prodMatch[1]);
    if (!p) throw err("Product not found.", 404);
    if (prodMatch[2]) { p.stock = Math.max(0, money(p.stock + Number(body.delta || 0))); return done({ stock: p.stock }); }
    if (method === "PATCH" || method === "PUT") { Object.assign(p, body, { id: p.id }); return done({}); }
    if (method === "DELETE") { p.is_active = 0; return done({}); }
    return read({ product: p });
  }

  if (path === "/api/services" && method === "GET") return read({ services: book.services.filter((s) => s.is_active) });
  if (path === "/api/services" && method === "POST") {
    const name = String(body.name || "").trim();
    if (!name) throw err("Service name is required.");
    const s = { id: nextId(book, "svc"), name, price: money(body.price), is_active: 1, created_at: nowISO() };
    book.services.push(s);
    return done({ serviceId: s.id, id: s.id });
  }

  if (path === "/api/customers" && method === "GET") {
    let rows = book.customers.map((c) => ({ ...c, outstanding: outstanding(book, c.id) }));
    if (q.get("debtors") === "1") rows = rows.filter((c) => c.outstanding > 0);
    return read({ customers: rows.sort((a, b) => a.name.localeCompare(b.name)) });
  }
  if (path === "/api/customers" && method === "POST") {
    const name = String(body.name || "").trim();
    if (!name) throw err("Customer name is required.");
    const c = { id: nextId(book, "cust"), business_id: "guest", name,
      phone: body.phone || null, notes: body.notes || null, email: body.email || null,
      tags: body.tags || null, created_at: nowISO() };
    book.customers.push(c);
    return done({ customerId: c.id });
  }

  if (path === "/api/sales" && method === "GET") {
    const limit = Math.min(Number(q.get("limit") || 50), 200);
    return read({ sales: [...book.sales].reverse().slice(0, limit).map((s) => ({
      ...s, customer_name: (book.customers.find((c) => c.id === s.customer_id) || {}).name || null })) });
  }
  if (path === "/api/sales" && method === "POST") {
    const items = Array.isArray(body.items) ? body.items : [];
    if (!items.length) throw err("Add at least one item to the sale.");
    let subtotal = 0; const lines = [];
    for (const item of items) {
      const qty = Number(item.quantity);
      if (!(qty > 0)) throw err("Invalid quantity for one of the sale items.");
      if (item.serviceId != null) {
        const svc = book.services.find((s) => String(s.id) === String(item.serviceId));
        if (!svc) throw err("Service not found.");
        const unitPrice = money(item.unitPrice ?? svc.price);
        if (!(unitPrice > 0)) throw err("Unit price must be a valid amount above zero.");
        lines.push({ service_id: svc.id, product_id: null, name: svc.name, quantity: qty, unit_price: unitPrice, cost_snapshot: 0, line_total: money(unitPrice * qty) });
      } else {
        const p = book.products.find((x) => String(x.id) === String(item.productId));
        if (!p) throw err("Product not found.");
        if (p.stock < qty) throw err(`Not enough stock for ${p.name} (have ${p.stock}).`);
        const unitPrice = money(item.unitPrice ?? p.unit_price);
        if (!(unitPrice > 0)) throw err("Unit price must be a valid amount above zero.");
        lines.push({ product_id: p.id, service_id: null, name: p.name, quantity: qty, unit_price: unitPrice, cost_snapshot: p.cost_price || 0, line_total: money(unitPrice * qty) });
      }
      subtotal = money(subtotal + lines[lines.length - 1].line_total);
    }
    let payments = [];
    if (Array.isArray(body.payments) && body.payments.length) {
      payments = body.payments.map((p) => ({ mode: String(p.mode || "Cash").slice(0, 40), amount: money(p.amount) })).filter((p) => p.amount > 0);
    } else if (Number(body.amountPaid) > 0) {
      payments = [{ mode: String(body.paymentMethod || "cash").slice(0, 40), amount: money(body.amountPaid) }];
    }
    const nonCredit = payments.filter((p) => p.mode.toLowerCase() !== "credit").reduce((a, p) => a + p.amount, 0);
    const paid = Math.min(money(nonCredit), subtotal);
    const balanceDue = money(subtotal - paid);
    let customer = body.customerId ? book.customers.find((c) => String(c.id) === String(body.customerId)) : null;
    if (balanceDue > 0 && !customer && !String(body.customerName || "").trim()) {
      throw err("Unpaid balance needs a customer. Add or select one.");
    }
    if (!customer && String(body.customerName || "").trim()) {
      customer = { id: nextId(book, "cust"), business_id: "guest", name: String(body.customerName).trim(),
        phone: body.customerPhone || null, notes: null, email: null, created_at: nowISO() };
      book.customers.push(customer);
    }
    for (const l of lines) if (l.product_id) {
      const p = book.products.find((x) => x.id === l.product_id);
      p.stock = money(p.stock - l.quantity);
    }
    const sale = {
      id: nextId(book, "sale"), business_id: "guest", customer_id: customer ? customer.id : null,
      sale_number: "KB-G" + Date.now().toString(36).toUpperCase(),
      subtotal, total_amount: subtotal, amount_paid: paid, balance_due: balanceDue,
      payment_method: payments[0] ? payments[0].mode : null, payments, items: lines,
      status: "completed", created_at: nowISO(),
    };
    book.sales.push(sale);
    if (balanceDue > 0 && customer) addLedger(book, customer.id, "sale_balance", balanceDue, "Sale " + sale.sale_number);
    return done({ saleId: sale.id, saleNumber: sale.sale_number, total: subtotal, balanceDue });
  }

  if (path === "/api/expenses" && method === "GET") {
    const rows = [...book.expenses].reverse().map((e) => ({
      ...e, category_name: (book.categories.find((c) => c.id === e.category_id) || {}).name || null }));
    return read({ expenses: rows, total: money(rows.reduce((a, e) => a + e.amount, 0)), categories: book.categories });
  }
  if (path === "/api/expenses" && method === "POST") {
    const amt = money(body.amount);
    if (!(amt > 0)) throw err("Amount must be greater than zero.");
    let cat = body.categoryId ? book.categories.find((c) => String(c.id) === String(body.categoryId)) : null;
    if (!cat && body.categoryName) {
      cat = book.categories.find((c) => c.name === String(body.categoryName).trim());
      if (!cat) { cat = { id: nextId(book, "cat"), name: String(body.categoryName).trim() }; book.categories.push(cat); }
    }
    const e = { id: nextId(book, "exp"), business_id: "guest", category_id: cat ? cat.id : null,
      amount: amt, note: body.note || null, incurred_on: body.incurredOn || today(), created_at: nowISO() };
    book.expenses.push(e);
    return done({ expenseId: e.id });
  }
  if (path === "/api/expenses" && method === "DELETE") {
    book.expenses = book.expenses.filter((e) => String(e.id) !== q.get("id"));
    return done({});
  }

  if (path === "/api/debts" && method === "GET") {
    const debtors = book.customers.map((c) => ({
      id: c.id, name: c.name, phone: c.phone, outstanding: outstanding(book, c.id),
      last_activity: (book.ledger.filter((e) => e.customer_id === c.id).slice(-1)[0] || {}).created_at || null,
      last_reminded_at: null,
    })).filter((d) => d.outstanding > 0).sort((a, b) => b.outstanding - a.outstanding);
    return read({ total: money(debtors.reduce((a, d) => a + d.outstanding, 0)), count: debtors.length, debtors });
  }
  if (path === "/api/debts/add" || path === "/api/debts/payment" || path === "/api/debts/writeoff") {
    let customer = body.customerId ? book.customers.find((c) => String(c.id) === String(body.customerId)) : null;
    if (!customer && String(body.customerName || body.name || "").trim()) {
      customer = { id: nextId(book, "cust"), business_id: "guest",
        name: String(body.customerName || body.name).trim(), phone: body.phone || null,
        notes: null, email: null, created_at: nowISO() };
      book.customers.push(customer);
    }
    if (!customer) throw err("Customer is required.");
    if (path.endsWith("/writeoff")) {
      const bal = outstanding(book, customer.id);
      if (bal > 0) addLedger(book, customer.id, "writeoff", -bal, "Written off");
    } else {
      const amt = money(body.amount);
      if (!(amt > 0)) throw err("Amount must be greater than zero.");
      addLedger(book, customer.id, path.endsWith("/add") ? "debt_add" : "payment",
        path.endsWith("/add") ? amt : -amt, body.note || null);
    }
    return done({ customerId: customer.id, outstanding: outstanding(book, customer.id) });
  }
  if (path === "/api/debts/history") {
    return read({ history: book.ledger.filter((e) => String(e.customer_id) === q.get("customerId")).reverse() });
  }

  if (path === "/api/projects" && method === "GET") {
    return read({ projects: book.projects.map((p) => ({ ...p, totals: projectTotals(book, p.id) })) });
  }
  if (path === "/api/projects/shared") return read({ projects: [] });
  if (path === "/api/projects" && method === "POST") {
    const name = String(body.name || "").trim();
    if (!name) throw err("Project name is required.");
    const p = { id: nextId(book, "proj"), business_id: "guest", name, type: body.type || "custom",
      description: String(body.description || "").slice(0, 2000), budget: money(body.budget),
      start_date: body.startDate || null, end_date: body.endDate || null,
      status: "active", created_at: nowISO() };
    book.projects.push(p);
    return done({ id: p.id });
  }
  if (path === "/api/projects/transactions" && method === "GET") {
    return read({ transactions: book.projectTx.filter((t) => String(t.project_id) === q.get("projectId")) });
  }
  if (path === "/api/projects/transactions" && method === "POST") {
    const amt = money(body.amount);
    if (!(amt > 0)) throw err("Amount must be greater than zero.");
    const t = { id: nextId(book, "ptx"), project_id: body.projectId, kind: body.kind || "expense",
      amount: amt, category: String(body.category || "").slice(0, 100),
      description: String(body.description || body.note || "").slice(0, 500),
      note: body.note || body.description || null, receipt_url: null,
      recorded_by_name: "Guest",
      incurred_on: body.incurredOn || today(), created_at: nowISO() };
    book.projectTx.push(t);
    return done({ id: t.id });
  }
  if (path === "/api/projects/transactions" && method === "DELETE") {
    book.projectTx = book.projectTx.filter((t) => String(t.id) !== q.get("id"));
    return done({});
  }
  if (path === "/api/projects/milestones" && method === "GET") {
    return read({ milestones: book.milestones.filter((m) => String(m.project_id) === q.get("projectId")) });
  }
  if (path === "/api/projects/milestones" && method === "POST") {
    const m = { id: nextId(book, "ms"), project_id: body.projectId, title: String(body.title || "").trim(),
      description: String(body.description || "").slice(0, 1000),
      status: "pending", due_date: body.dueDate || null, created_at: nowISO() };
    book.milestones.push(m);
    return done({ id: m.id });
  }
  if (path === "/api/projects/milestones" && method === "PATCH") {
    const m = book.milestones.find((x) => String(x.id) === String(body.id));
    if (m) m.status = body.status || m.status;
    return done({});
  }
  if (path === "/api/projects/report") {
    const p = book.projects.find((x) => String(x.id) === q.get("projectId"));
    if (!p) throw err("Project not found.", 404);
    const tx = book.projectTx.filter((t) => String(t.project_id) === String(p.id));
    const byCat = {};
    for (const t of tx) {
      const key = t.kind + "|" + (t.category || "");
      byCat[key] = byCat[key] || { kind: t.kind, category: t.category || "", count: 0, total: 0 };
      byCat[key].count += 1;
      byCat[key].total = money(byCat[key].total + t.amount);
    }
    const totals = projectTotals(book, p.id);
    return read({
      generatedAt: new Date().toISOString(),
      businessName: book.business.name,
      currency: book.business.currency || "NGN",
      generatedBy: "Guest",
      project: p,
      totals,
      byCategory: Object.values(byCat),
      transactions: tx.map((t) => ({
        ...t, description: t.description || t.note || "",
        category: t.category || "", recorded_by_name: t.recorded_by_name || "Guest",
      })),
      milestones: book.milestones.filter((m) => String(m.project_id) === String(p.id)),
      team: [], contracts: [], recordedPayments: [],
      attachments: { supported: false, receiptLinks: [] },
    });
  }
  const projMatch = path.match(/^\/api\/projects\/([^/]+)$/);
  if (projMatch && method === "GET") {
    const p = book.projects.find((x) => String(x.id) === projMatch[1]);
    if (!p) throw err("Project not found.", 404);
    return read({ project: p, totals: projectTotals(book, p.id) });
  }
  if (projMatch && method === "PATCH") {
    const p = book.projects.find((x) => String(x.id) === projMatch[1]);
    if (p && body.status) p.status = body.status;
    return done({});
  }

  if (path === "/api/backup") return read({ backups: [], guest: true });
  if (path === "/api/history" || path === "/api/activity") return read({ history: [], events: [], items: [] });
  if (path === "/api/reports") {
    const revenue = money(book.sales.filter((s) => s.status !== "voided").reduce((a, s) => a + s.total_amount, 0));
    const expenses = money(book.expenses.reduce((a, e) => a + e.amount, 0));
    return read({ summary: { revenue, expenses, profit: money(revenue - expenses) }, guest: true });
  }
  if (path === "/api/notes" && method === "GET") return read({ notes: book.notes });
  if (path === "/api/notes" && method === "POST") {
    const n = { id: nextId(book, "note"), ...body, created_at: nowISO() };
    book.notes.push(n);
    return done({ id: n.id });
  }

  throw guestLimited();
}
function projectTotals(book, projectId) {
  const tx = book.projectTx.filter((t) => String(t.project_id) === String(projectId));
  const income = money(tx.filter((t) => t.kind === "income").reduce((a, t) => a + t.amount, 0));
  const expense = money(tx.filter((t) => t.kind !== "income").reduce((a, t) => a + t.amount, 0));
  const ms = book.milestones.filter((m) => String(m.project_id) === String(projectId));
  return {
    income, expense, expenses: expense,
    totalIncome: income, totalExpense: expense,
    balance: money(income - expense), profit: money(income - expense),
    milestonesTotal: ms.length,
    milestonesDone: ms.filter((m) => m.status === "done").length,
  };
}

// Migration: upload the whole guest book once. The server recomputes
// totals and answers with counts. Local copy clears only on success.
export async function migrateGuestBook(onProgress) {
  const book = await loadGuestBook();
  if (!book) throw new Error("No guest book found on this phone.");
  if (onProgress) onProgress("Preparing your records...");
  const payload = {
    migrationId: book.migrationId,
    business: book.business,
    products: book.products, services: book.services, customers: book.customers,
    sales: book.sales, expenses: book.expenses, categories: book.categories,
    ledger: book.ledger, projects: book.projects, projectTx: book.projectTx,
    milestones: book.milestones,
  };
  if (onProgress) onProgress("Moving your records to your account...");
  const res = await fetch("/api/guest/migrate", {
    method: "POST", headers: { "Content-Type": "application/json" },
    credentials: "same-origin", body: JSON.stringify(payload),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || data.ok === false) {
    throw new Error(data.message || "Migration failed. Your guest records are still safe on this phone. Try again.");
  }
  await clearGuest();
  return data;
}
export async function guestCounts() {
  const b = await loadGuestBook();
  if (!b) return null;
  return {
    businessName: b.business.name, products: b.products.length, customers: b.customers.length,
    sales: b.sales.length, expenses: b.expenses.length, projects: b.projects.length,
  };
}
