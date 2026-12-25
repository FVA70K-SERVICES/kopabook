// Accounting calculations shared by the page and tests. Records only:
// KopaBook records payments received/made, never takes or collects them.
export const round2 = (n) => Math.round((Number(n) || 0) * 100) / 100;

export function invoiceTotals(items, taxRate) {
  const clean = (Array.isArray(items) ? items : []).map((i) => ({
    name: String(i.name || "Item").slice(0, 120),
    qty: Math.max(0, Number(i.qty) || 0),
    price: Math.max(0, Number(i.price) || 0),
    product_id: i.product_id ? Number(i.product_id) : null,
  })).filter((i) => i.qty > 0);
  const subtotal = round2(clean.reduce((s, i) => s + i.qty * i.price, 0));
  const tax = round2(subtotal * (Math.max(0, Number(taxRate) || 0) / 100));
  return { items: clean, subtotal, tax_amount: tax, total: round2(subtotal + tax) };
}

export function docStatus(total, paid, base) {
  if (base === "void" || base === "draft") return base;
  if (paid >= total && total > 0) return "paid";
  if (paid > 0) return "part_paid";
  return base === "open" ? "open" : "sent";
}

export function isOverdue(doc, today) {
  return doc.due_on && doc.due_on < today && !["paid", "void", "draft"].includes(doc.status);
}

// Parse bank CSV: date,description,amount (header optional, any order
// containing those names). Amounts may be quoted / have commas.
export function parseBankCsv(text) {
  const rows = String(text || "").split(/\r?\n/).map((r) => r.trim()).filter(Boolean);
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
    ai = head.findIndex((h) => /amount|value|credit|debit/.test(h));
    start = 1;
  }
  const out = [];
  for (const line of rows.slice(start)) {
    const c = split(line);
    const amount = Number(String(c[ai] || "").replace(/[^0-9.\-]/g, ""));
    const date = String(c[di] || "").slice(0, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !Number.isFinite(amount) || amount === 0) continue;
    out.push({ line_date: date, description: String(c[si] || "").slice(0, 200), amount: round2(amount) });
    if (out.length >= 500) break;
  }
  return out;
}

export const DEFAULT_ACCOUNTS = [
  ["1000", "Cash and bank", "asset"], ["1100", "Money owed by customers", "asset"],
  ["1200", "Stock on hand", "asset"], ["2000", "Money owed to vendors", "liability"],
  ["2100", "Tax payable", "liability"], ["3000", "Owner equity", "equity"],
  ["4000", "Sales income", "income"], ["4100", "Other income", "income"],
  ["5000", "Cost of goods", "expense"], ["5100", "Rent", "expense"],
  ["5200", "Transport", "expense"], ["5300", "Salaries and wages", "expense"],
  ["5400", "Utilities", "expense"], ["5900", "Other expenses", "expense"],
];
