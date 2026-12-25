-- 0071: Accounting Pro (remaining QuickBooks-class records).
-- KopaBook records payments received/made; it never takes, processes
-- or collects them. Regulated services (live bank feeds, payroll tax
-- filing, tax e-filing) stay honest not-connected adapters in code.
CREATE TABLE IF NOT EXISTS acct_estimates (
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
  currency TEXT NOT NULL DEFAULT 'NGN',
  fx_rate REAL NOT NULL DEFAULT 1,
  status TEXT NOT NULL DEFAULT 'sent' CHECK (status IN ('draft','sent','accepted','declined','converted','void')),
  issued_on TEXT NOT NULL,
  valid_until TEXT,
  note TEXT,
  converted_invoice_id INTEGER,
  created_by INTEGER,
  created_at TEXT DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS acct_credit_notes (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  business_id INTEGER NOT NULL,
  number TEXT NOT NULL,
  customer_name TEXT NOT NULL,
  invoice_id INTEGER,
  amount REAL NOT NULL DEFAULT 0,
  applied_amount REAL NOT NULL DEFAULT 0,
  reason TEXT,
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','applied','void')),
  issued_on TEXT NOT NULL,
  created_by INTEGER,
  created_at TEXT DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS acct_budgets (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  business_id INTEGER NOT NULL,
  period_month TEXT NOT NULL,
  category TEXT NOT NULL,
  kind TEXT NOT NULL DEFAULT 'expense' CHECK (kind IN ('income','expense')),
  amount REAL NOT NULL DEFAULT 0,
  created_by INTEGER,
  created_at TEXT DEFAULT (datetime('now')),
  UNIQUE(business_id, period_month, kind, category)
);
CREATE TABLE IF NOT EXISTS acct_dimensions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  business_id INTEGER NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('class','location','branch','warehouse')),
  name TEXT NOT NULL,
  code TEXT,
  active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT DEFAULT (datetime('now')),
  UNIQUE(business_id, kind, name)
);
CREATE TABLE IF NOT EXISTS acct_doc_tags (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  business_id INTEGER NOT NULL,
  doc_type TEXT NOT NULL,
  doc_id INTEGER NOT NULL,
  dimension_id INTEGER NOT NULL,
  created_at TEXT DEFAULT (datetime('now')),
  UNIQUE(doc_type, doc_id, dimension_id)
);
CREATE TABLE IF NOT EXISTS acct_stock_layers (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  business_id INTEGER NOT NULL,
  product_id INTEGER NOT NULL,
  warehouse_id INTEGER,
  qty_remaining REAL NOT NULL DEFAULT 0,
  unit_cost REAL NOT NULL DEFAULT 0,
  source_type TEXT,
  source_id INTEGER,
  received_on TEXT NOT NULL,
  created_by INTEGER,
  created_at TEXT DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS acct_attachments (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  business_id INTEGER NOT NULL,
  doc_type TEXT NOT NULL DEFAULT 'receipt',
  doc_id INTEGER,
  file_key TEXT NOT NULL,
  file_name TEXT,
  mime TEXT,
  size_bytes INTEGER NOT NULL DEFAULT 0,
  ocr_status TEXT NOT NULL DEFAULT 'not_connected',
  ocr_vendor TEXT,
  ocr_amount REAL,
  ocr_date TEXT,
  created_by INTEGER,
  created_at TEXT DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS acct_accountant_invites (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  business_id INTEGER NOT NULL,
  email TEXT NOT NULL,
  token_hash TEXT NOT NULL UNIQUE,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','accepted','revoked','expired')),
  expires_at TEXT NOT NULL,
  invited_by INTEGER,
  accepted_user_id INTEGER,
  created_at TEXT DEFAULT (datetime('now')),
  accepted_at TEXT
);
CREATE TABLE IF NOT EXISTS acct_saved_reports (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  business_id INTEGER NOT NULL,
  name TEXT NOT NULL,
  config_json TEXT NOT NULL DEFAULT '{}',
  created_by INTEGER,
  created_at TEXT DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS acct_approvals (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  business_id INTEGER NOT NULL,
  doc_type TEXT NOT NULL,
  doc_id INTEGER NOT NULL,
  label TEXT,
  amount REAL NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','approved','rejected')),
  requested_by INTEGER,
  decided_by INTEGER,
  note TEXT,
  created_at TEXT DEFAULT (datetime('now')),
  decided_at TEXT
);
CREATE TABLE IF NOT EXISTS acct_settings (
  business_id INTEGER NOT NULL,
  key TEXT NOT NULL,
  value TEXT,
  PRIMARY KEY (business_id, key)
);
CREATE TABLE IF NOT EXISTS acct_assemblies (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  business_id INTEGER NOT NULL,
  product_id INTEGER NOT NULL,
  name TEXT NOT NULL,
  components_json TEXT NOT NULL DEFAULT '[]',
  active INTEGER NOT NULL DEFAULT 1,
  created_by INTEGER,
  created_at TEXT DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS acct_fx_rates (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  business_id INTEGER NOT NULL,
  currency TEXT NOT NULL,
  rate REAL NOT NULL,
  as_of TEXT NOT NULL,
  created_by INTEGER,
  created_at TEXT DEFAULT (datetime('now')),
  UNIQUE(business_id, currency, as_of)
);
CREATE TABLE IF NOT EXISTS acct_reminders (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  business_id INTEGER NOT NULL,
  doc_type TEXT NOT NULL,
  doc_id INTEGER NOT NULL,
  channel TEXT NOT NULL DEFAULT 'email',
  sent_to TEXT,
  status TEXT NOT NULL DEFAULT 'queued',
  note TEXT,
  created_by INTEGER,
  created_at TEXT DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS acct_import_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  business_id INTEGER NOT NULL,
  kind TEXT NOT NULL,
  rows_ok INTEGER NOT NULL DEFAULT 0,
  rows_skipped INTEGER NOT NULL DEFAULT 0,
  note TEXT,
  created_by INTEGER,
  created_at TEXT DEFAULT (datetime('now'))
);
ALTER TABLE products ADD COLUMN barcode TEXT;
CREATE UNIQUE INDEX IF NOT EXISTS idx_products_business_barcode
  ON products(business_id, barcode) WHERE barcode IS NOT NULL AND barcode != '';
ALTER TABLE acct_recurring ADD COLUMN auto_create INTEGER NOT NULL DEFAULT 1;
ALTER TABLE acct_recurring ADD COLUMN last_run_on TEXT;
CREATE INDEX IF NOT EXISTS idx_acct_est_biz ON acct_estimates(business_id, status);
CREATE INDEX IF NOT EXISTS idx_acct_cn_biz ON acct_credit_notes(business_id, status);
CREATE INDEX IF NOT EXISTS idx_acct_dim_biz ON acct_dimensions(business_id, kind);
CREATE INDEX IF NOT EXISTS idx_acct_layer_fifo ON acct_stock_layers(business_id, product_id, received_on, id);
CREATE INDEX IF NOT EXISTS idx_acct_appr_biz ON acct_approvals(business_id, status);
CREATE INDEX IF NOT EXISTS idx_acct_attach_biz ON acct_attachments(business_id, doc_type, doc_id);
