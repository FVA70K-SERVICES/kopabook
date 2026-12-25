// Accounting Pro calculations shared by page, API tests and UI.
// Records only: KopaBook records payments received/made; it never
// takes, processes or collects them.
export const r2 = (n) => Math.round((Number(n) || 0) * 100) / 100;

// FIFO: consume oldest layers first. Returns cost of goods for qty and
// the remaining layers (does not mutate the input).
export function fifoConsume(layers, qty) {
  let need = Math.max(0, Number(qty) || 0);
  let cogs = 0;
  const remaining = [];
  const sorted = [...(layers || [])].sort((a, b) =>
    String(a.received_on).localeCompare(String(b.received_on)) || (a.id - b.id));
  for (const l of sorted) {
    const avail = Math.max(0, Number(l.qty_remaining) || 0);
    if (need > 0 && avail > 0) {
      const take = Math.min(avail, need);
      cogs = r2(cogs + take * (Number(l.unit_cost) || 0));
      need = r2(need - take);
      remaining.push({ ...l, qty_remaining: r2(avail - take), taken: take });
    } else {
      remaining.push({ ...l, qty_remaining: avail, taken: 0 });
    }
  }
  return { cogs, shortfall: need, remaining };
}

export function fifoValue(layers) {
  return r2((layers || []).reduce((s, l) =>
    s + Math.max(0, Number(l.qty_remaining) || 0) * (Number(l.unit_cost) || 0), 0));
}

// Budget vs actual rows: budgets [{category,kind,amount}],
// actuals { "expense|Rent": 12000, ... }
export function budgetVariance(budgets, actuals) {
  return (budgets || []).map((b) => {
    const actual = r2(actuals?.[`${b.kind}|${b.category}`] || 0);
    const budget = r2(b.amount);
    return { ...b, budget, actual, variance: r2(budget - actual),
      usedPct: budget > 0 ? Math.round((actual / budget) * 100) : 0 };
  });
}

// Simple honest forecast: average of the given monthly totals,
// projected for the next `months`. Labelled an estimate in the UI.
export function forecast(monthlyTotals, months = 3) {
  const vals = (monthlyTotals || []).map((v) => Number(v) || 0);
  const avg = vals.length ? r2(vals.reduce((s, v) => s + v, 0) / vals.length) : 0;
  return { average: avg, projected: r2(avg * months), months,
    basedOn: vals.length };
}

// Customer statement: invoices, recorded payments and credit notes
// for one customer name (case-insensitive), oldest first, running
// balance. Positive balance = customer still owes.
export function customerStatement(invoices, creditNotes, customerName) {
  const name = String(customerName || "").trim().toLowerCase();
  const lines = [];
  for (const i of invoices || []) {
    if (String(i.customer_name || "").trim().toLowerCase() !== name) continue;
    if (i.status === "void" || i.status === "draft") continue;
    lines.push({ date: i.issued_on, label: `Invoice ${i.number}`, debit: r2(i.total * (i.fx_rate || 1)), credit: 0 });
    if (i.amount_recorded_paid > 0)
      lines.push({ date: i.issued_on, label: `Payment recorded on ${i.number}`, debit: 0, credit: r2(i.amount_recorded_paid * (i.fx_rate || 1)) });
  }
  for (const c of creditNotes || []) {
    if (String(c.customer_name || "").trim().toLowerCase() !== name) continue;
    if (c.status === "void") continue;
    lines.push({ date: c.issued_on, label: `Credit note ${c.number}`, debit: 0, credit: r2(c.amount) });
  }
  lines.sort((a, b) => String(a.date).localeCompare(String(b.date)));
  let balance = 0;
  for (const l of lines) { balance = r2(balance + l.debit - l.credit); l.balance = balance; }
  return { lines, balance };
}

export function csvEscape(v) {
  const s = String(v ?? "");
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}
export function toCsv(headers, rows) {
  return [headers.join(","), ...rows.map((r) => r.map(csvEscape).join(","))].join("\n") + "\n";
}

export function splitCsvLine(line) {
  const out = []; let cur = "", q = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') { if (q && line[i + 1] === '"') { cur += '"'; i++; } else q = !q; }
    else if (ch === "," && !q) { out.push(cur); cur = ""; }
    else cur += ch;
  }
  out.push(cur);
  return out.map((s) => s.trim());
}

// QuickBooks-style CSV import parsing. Accepts QuickBooks export
// headers and KopaBook's own export headers.
const QB_MAPS = {
  customers: { name: ["customer", "name", "display name", "customer name"],
    phone: ["phone", "mobile", "telephone"], email: ["email", "email address"] },
  products: { name: ["product/service name", "name", "item", "product name"],
    sku: ["sku", "item code"], barcode: ["barcode", "upc"],
    price: ["sales price/rate", "price", "unit_price", "sales price"],
    cost: ["cost", "purchase cost", "cost_price"] },
  accounts: { code: ["account number", "code", "number"],
    name: ["account name", "name", "account"],
    kind: ["account type", "type", "kind"] },
  invoices: { customer: ["customer", "customer name", "name"],
    number: ["num", "number", "invoice number", "doc number"],
    date: ["date", "invoice date", "issued_on"],
    due: ["due date", "due_on"], total: ["amount", "total", "balance"] },
};
const KIND_MAP = { bank: "asset", "accounts receivable (a/r)": "asset", "other current assets": "asset",
  "fixed assets": "asset", "accounts payable (a/p)": "liability", "credit card": "liability",
  "other current liabilities": "liability", "long term liabilities": "liability",
  equity: "equity", income: "income", "other income": "income",
  expenses: "expense", expense: "expense", "cost of goods sold": "expense", "other expense": "expense" };

export function parseQbCsv(kind, text) {
  const map = QB_MAPS[kind];
  if (!map) return { rows: [], skipped: 0, error: "Unknown import kind." };
  const lines = String(text || "").split(/\r?\n/).filter((l) => l.trim());
  if (lines.length < 2) return { rows: [], skipped: 0, error: "CSV needs a header row and at least one data row." };
  const head = splitCsvLine(lines[0]).map((h) => h.toLowerCase());
  const idx = {};
  for (const [field, names] of Object.entries(map))
    idx[field] = head.findIndex((h) => names.includes(h));
  const rows = []; let skipped = 0;
  for (const line of lines.slice(1)) {
    const c = splitCsvLine(line);
    const get = (f) => (idx[f] >= 0 ? String(c[idx[f]] || "").trim() : "");
    if (kind === "customers") {
      if (!get("name")) { skipped++; continue; }
      rows.push({ name: get("name").slice(0, 120), phone: get("phone").slice(0, 40), email: get("email").slice(0, 160) });
    } else if (kind === "products") {
      if (!get("name")) { skipped++; continue; }
      rows.push({ name: get("name").slice(0, 160), sku: get("sku").slice(0, 60) || null,
        barcode: get("barcode").slice(0, 60) || null,
        price: Math.max(0, Number(get("price").replace(/[^0-9.\-]/g, "")) || 0),
        cost: Math.max(0, Number(get("cost").replace(/[^0-9.\-]/g, "")) || 0) });
    } else if (kind === "accounts") {
      if (!get("name")) { skipped++; continue; }
      rows.push({ code: (get("code") || "").slice(0, 12), name: get("name").slice(0, 80),
        kind: KIND_MAP[get("kind").toLowerCase()] ||
          (["asset", "liability", "equity", "income", "expense"].includes(get("kind").toLowerCase())
            ? get("kind").toLowerCase() : "expense") });
    } else if (kind === "invoices") {
      const total = Number(get("total").replace(/[^0-9.\-]/g, "")) || 0;
      if (!get("customer") || total <= 0) { skipped++; continue; }
      const d = get("date");
      rows.push({ customer: get("customer").slice(0, 120), number: get("number").slice(0, 40),
        date: /^\d{4}-\d{2}-\d{2}/.test(d) ? d.slice(0, 10) : null,
        due: /^\d{4}-\d{2}-\d{2}/.test(get("due")) ? get("due").slice(0, 10) : null,
        total: r2(total) });
    }
    if (rows.length >= 1000) break;
  }
  return { rows, skipped };
}

// Dimension profit: tagged invoices (income) and bills (expense).
export function dimensionTotals(dimensions, tags, invoices, bills) {
  const invById = new Map((invoices || []).map((i) => [i.id, i]));
  const billById = new Map((bills || []).map((b) => [b.id, b]));
  return (dimensions || []).map((d) => {
    let income = 0, expense = 0;
    for (const t of tags || []) {
      if (t.dimension_id !== d.id) continue;
      if (t.doc_type === "invoice") {
        const i = invById.get(t.doc_id);
        if (i && !["void", "draft"].includes(i.status)) income = r2(income + i.total * (i.fx_rate || 1));
      } else if (t.doc_type === "bill") {
        const b = billById.get(t.doc_id);
        if (b && b.status !== "void") expense = r2(expense + b.amount * (b.fx_rate || 1));
      }
    }
    return { ...d, income, expense, profit: r2(income - expense) };
  });
}

export const ADAPTERS = [
  { key: "bank_feeds", name: "Live bank feeds", status: "not_connected",
    note: "Needs a bank aggregator partnership and keys. CSV statement import and matching work today." },
  { key: "payroll_tax", name: "Payroll tax filing and paying staff", status: "not_connected",
    note: "Regulated. Payroll runs are recorded here; pay staff and file through your bank and tax authority." },
  { key: "tax_filing", name: "Tax e-filing", status: "not_connected",
    note: "Regulated per country. Tax summary is a recorded estimate to take to your accountant or tax portal." },
  { key: "receipt_ocr", name: "Receipt OCR", status: "not_connected",
    note: "Receipt photos are stored safely. Type the amount and date from the receipt until an OCR provider is connected." },
];
