import assert from "node:assert";
import { readFileSync } from "node:fs";
import { fifoConsume, fifoValue, budgetVariance, forecast,
  customerStatement, toCsv, parseQbCsv, dimensionTotals, ADAPTERS }
  from "../src/lib/accountingPro.js";
let n = 0; const ok = (c, m) => { assert(c, m); n++; };

// FIFO oldest first
const layers = [
  { id: 2, received_on: "2026-12-02", qty_remaining: 10, unit_cost: 120 },
  { id: 1, received_on: "2026-12-01", qty_remaining: 5, unit_cost: 100 },
];
const f = fifoConsume(layers, 8);
ok(f.cogs === 5 * 100 + 3 * 120 && f.shortfall === 0, "fifo cogs oldest first");
ok(f.remaining.find((l) => l.id === 2).qty_remaining === 7, "fifo remaining");
ok(fifoConsume(layers, 99).shortfall === 84, "fifo shortfall honest");
ok(fifoValue(layers) === 5 * 100 + 10 * 120, "fifo value");

// Budgets + forecast
const bv = budgetVariance([{ category: "Rent", kind: "expense", amount: 100000 }],
  { "expense|Rent": 75000 });
ok(bv[0].variance === 25000 && bv[0].usedPct === 75, "budget variance");
const fc = forecast([100, 200, 300], 3);
ok(fc.average === 200 && fc.projected === 600 && fc.basedOn === 3, "forecast average");

// Customer statement running balance
const st = customerStatement(
  [{ customer_name: "Ada", number: "INV-0001", issued_on: "2026-12-01", total: 1000, amount_recorded_paid: 400, fx_rate: 1, status: "part_paid" },
   { customer_name: "Bob", number: "INV-0002", issued_on: "2026-12-01", total: 5, amount_recorded_paid: 0, fx_rate: 1, status: "sent" }],
  [{ customer_name: "ada", number: "CN-0001", issued_on: "2026-12-03", amount: 100, status: "open" }],
  "Ada");
ok(st.balance === 500 && st.lines.length === 3, "statement balance");

// QuickBooks CSV import parsing
const cust = parseQbCsv("customers", "Customer,Phone,Email\nAda Lovelace,0803,ada@example.com\n,,\nBob,,");
ok(cust.rows.length === 2 && cust.skipped === 1, "qb customers");
const prod = parseQbCsv("products",
  'Product/Service Name,SKU,Sales Price/Rate,Cost\nRice 50kg,RICE50,"52,000","45,000"');
ok(prod.rows[0].price === 52000 && prod.rows[0].cost === 45000, "qb products money");
const acct = parseQbCsv("accounts",
  "Account Number,Account Name,Account Type\n1000,Cash,Bank\n2000,Payables,Accounts Payable (A/P)\n4000,Sales,Income");
ok(acct.rows.map((r) => r.kind).join() === "asset,liability,income", "qb account kinds");
const inv = parseQbCsv("invoices", "Num,Customer,Date,Due Date,Amount\n1001,Ada,2026-12-01,2026-12-15,\"10,000\"");
ok(inv.rows[0].total === 10000 && inv.rows[0].customer === "Ada", "qb invoices");
ok(parseQbCsv("nope", "a,b").error, "qb unknown kind honest");
ok(toCsv(["A", "B"], [["x,y", 'q"z']]).includes('"x,y","q""z"'), "csv escape");

// Dimension profit
const dt = dimensionTotals(
  [{ id: 1, kind: "branch", name: "Lagos" }],
  [{ doc_type: "invoice", doc_id: 1, dimension_id: 1 },
   { doc_type: "bill", doc_id: 1, dimension_id: 1 }],
  [{ id: 1, total: 1000, fx_rate: 1, status: "sent" }],
  [{ id: 1, amount: 300, fx_rate: 1, status: "open" }]);
ok(dt[0].profit === 700, "dimension profit");

// Honest adapters, never faked
ok(ADAPTERS.every((a) => a.status === "not_connected"), "adapters not connected");
ok(ADAPTERS.map((a) => a.key).join() === "bank_feeds,payroll_tax,tax_filing,receipt_ocr", "adapter keys");

// API surface + records-only wording + no payment processing
const api = readFileSync(new URL("../functions/api/accounting-pro.js", import.meta.url), "utf8");
for (const s of ["create_estimate", "convert_estimate", "create_credit_note",
  "apply_credit_note", "set_budget", "add_dimension", "tag_doc",
  "receive_stock_layer", "fifo_consume", "set_barcode", "create_assembly",
  "build_assembly", "invite_accountant", "accept_accountant_invite",
  "save_report", "run_report", "request_approval", "decide_approval",
  "send_reminder", "run_recurring_auto", "set_fx_rate", "import_csv",
  "attachment_meta", "exportCsv", "dueReminders", "statements"])
  ok(api.includes(s), "api " + s);
ok(api.includes("never takes, processes or collects"), "records-only wording");
ok(!/paystack|stripe|flutterwave/i.test(api), "no payment processing added");
ok(api.includes("cannot approve your own request"), "approval self-gate");
ok(api.includes("token_hash"), "invite token hashed");

const files = readFileSync(new URL("../functions/api/accounting-files.js", import.meta.url), "utf8");
ok(files.includes("sniffUploadType") && files.includes("not_connected"), "upload sniff + ocr honest");

const mig = readFileSync(new URL("../migrations/0071_accounting_pro.sql", import.meta.url), "utf8");
for (const s of ["acct_estimates", "acct_credit_notes", "acct_budgets",
  "acct_dimensions", "acct_doc_tags", "acct_stock_layers", "acct_attachments",
  "acct_accountant_invites", "acct_saved_reports", "acct_approvals",
  "acct_assemblies", "acct_fx_rates", "acct_reminders", "barcode"])
  ok(mig.includes(s), "migration " + s);

const page = readFileSync(new URL("../src/pages/AccountingPro.jsx", import.meta.url), "utf8");
for (const s of ["Estimates", "Credit notes", "Statements", "Budgets",
  "Classes & branches", "Stock FIFO", "Receipts", "Accountant", "Reports",
  "Approvals", "Reminders", "Import / Export", "Activity", "Not connected"])
  ok(page.includes(s), "page " + s);
const acctPage = readFileSync(new URL("../src/pages/Accounting.jsx", import.meta.url), "utf8");
ok(acctPage.includes("Pro tools") && acctPage.includes("AccountingPro"), "tab wired");

console.log(`accounting-pro ${n} checks pass`);
