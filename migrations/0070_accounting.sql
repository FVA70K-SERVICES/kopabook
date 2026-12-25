-- 0070: Accounting suite (QuickBooks-class records). KopaBook records
-- payments received/made; it never takes, processes or collects them.
CREATE TABLE IF NOT EXISTS acct_accounts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  business_id INTEGER NOT NULL,
  code TEXT NOT NULL,
  name TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('asset','liability','equity','income','expense')),
  is_system INTEGER NOT NULL DEFAULT 0,
  created_at TEXT DEFAULT (datetime('now')),
  UNIQUE(business_id, code)
);
CREATE TABLE IF NOT EXISTS acct_invoices (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  business_id INTEGER NOT NULL,
  number TEXT NOT NULL,
  customer_name TEXT NOT NULL,
  customer_email TEXT,
  items_json TEXT NOT NULL DEFAULT '[]',
  subtotal REAL NOT NULL DEFAULT 0,
  tax_rate REAL NOT NULL DEFAULT 0,
  tax_amount REAL NOT NULL DEFAULT 0,
  total REAL NOT NULL DEFAULT 0,
  amount_recorded_paid REAL NOT NULL DEFAULT 0,
  currency TEXT NOT NULL DEFAULT 'NGN',
  fx_rate REAL NOT NULL DEFAULT 1,
  status TEXT NOT NULL DEFAULT 'sent' CHECK (status IN ('draft','sent','part_paid','paid','void')),
  issued_on TEXT NOT NULL,
  due_on TEXT,
  note TEXT,
  attachment_url TEXT,
  public_token TEXT UNIQUE,
  created_by INTEGER,
  created_at TEXT DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS acct_bills (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  business_id INTEGER NOT NULL,
  vendor_name TEXT NOT NULL,
  reference TEXT,
  amount REAL NOT NULL DEFAULT 0,
  tax_amount REAL NOT NULL DEFAULT 0,
  amount_recorded_paid REAL NOT NULL DEFAULT 0,
  currency TEXT NOT NULL DEFAULT 'NGN',
  fx_rate REAL NOT NULL DEFAULT 1,
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','part_paid','paid','void')),
  issued_on TEXT NOT NULL,
  due_on TEXT,
  note TEXT,
  attachment_url TEXT,
  created_by INTEGER,
  created_at TEXT DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS acct_purchase_orders (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  business_id INTEGER NOT NULL,
  number TEXT NOT NULL,
  vendor_name TEXT NOT NULL,
  items_json TEXT NOT NULL DEFAULT '[]',
  total REAL NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','received','cancelled')),
  expected_on TEXT,
  created_by INTEGER,
  created_at TEXT DEFAULT (datetime('now')),
  received_at TEXT
);
CREATE TABLE IF NOT EXISTS acct_bank_lines (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  business_id INTEGER NOT NULL,
  line_date TEXT NOT NULL,
  description TEXT,
  amount REAL NOT NULL,
  matched_type TEXT,
  matched_id INTEGER,
  reconciled INTEGER NOT NULL DEFAULT 0,
  import_batch TEXT,
  created_at TEXT DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS acct_recurring (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  business_id INTEGER NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('invoice','bill')),
  label TEXT NOT NULL,
  party_name TEXT NOT NULL,
  amount REAL NOT NULL DEFAULT 0,
  tax_rate REAL NOT NULL DEFAULT 0,
  every_days INTEGER NOT NULL DEFAULT 30,
  next_on TEXT NOT NULL,
  active INTEGER NOT NULL DEFAULT 1,
  created_by INTEGER,
  created_at TEXT DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS acct_payroll_runs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  business_id INTEGER NOT NULL,
  period_label TEXT NOT NULL,
  lines_json TEXT NOT NULL DEFAULT '[]',
  gross_total REAL NOT NULL DEFAULT 0,
  deductions_total REAL NOT NULL DEFAULT 0,
  net_total REAL NOT NULL DEFAULT 0,
  paid_on TEXT,
  note TEXT,
  created_by INTEGER,
  created_at TEXT DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS acct_time_entries (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  business_id INTEGER NOT NULL,
  project_name TEXT,
  person_name TEXT NOT NULL,
  minutes INTEGER NOT NULL DEFAULT 0,
  rate_per_hour REAL NOT NULL DEFAULT 0,
  worked_on TEXT NOT NULL,
  note TEXT,
  created_by INTEGER,
  created_at TEXT DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_acct_inv_biz ON acct_invoices(business_id, status);
CREATE INDEX IF NOT EXISTS idx_acct_bill_biz ON acct_bills(business_id, status);
CREATE INDEX IF NOT EXISTS idx_acct_bank_biz ON acct_bank_lines(business_id, reconciled);
CREATE INDEX IF NOT EXISTS idx_acct_po_biz ON acct_purchase_orders(business_id, status);
