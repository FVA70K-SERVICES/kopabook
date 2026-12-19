-- KopaBook Contracts (2026-12-19). Easy contracts anybody can use,
-- not stuck inside KopaBook: PDF, print, share link, email, WhatsApp,
-- and a public verification code on the signed copy.
-- Apply one statement at a time on live D1, absence check first.
-- The API also creates these tables if absent, so push order is safe.

CREATE TABLE IF NOT EXISTS contracts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  business_id INTEGER NOT NULL REFERENCES businesses(id),
  created_by INTEGER REFERENCES users(id),
  template_key TEXT NOT NULL DEFAULT 'blank',
  title TEXT NOT NULL,
  party_a_name TEXT NOT NULL DEFAULT '',
  party_a_contact TEXT NOT NULL DEFAULT '',
  party_b_name TEXT NOT NULL DEFAULT '',
  party_b_contact TEXT NOT NULL DEFAULT '',
  scope TEXT NOT NULL DEFAULT '',
  terms TEXT NOT NULL DEFAULT '',
  amount REAL NOT NULL DEFAULT 0,
  currency TEXT NOT NULL DEFAULT 'NGN',
  start_date TEXT,
  end_date TEXT,
  payment_due_date TEXT,
  renewal_date TEXT,
  status TEXT NOT NULL DEFAULT 'draft'
    CHECK (status IN ('draft', 'sent', 'signed', 'expired', 'cancelled')),
  customer_id INTEGER REFERENCES customers(id),
  project_id INTEGER REFERENCES projects(id),
  share_token_hash TEXT,
  share_expires_at TEXT,
  share_revoked_at TEXT,
  sent_at TEXT,
  owner_signed_name TEXT,
  owner_signature_data TEXT,
  owner_signed_at TEXT,
  signer_name TEXT,
  signature_data TEXT,
  signed_at TEXT,
  document_hash TEXT,
  verification_code TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS contract_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  contract_id INTEGER NOT NULL REFERENCES contracts(id),
  business_id INTEGER NOT NULL REFERENCES businesses(id),
  event_type TEXT NOT NULL,
  actor TEXT NOT NULL DEFAULT 'owner',
  detail TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS contract_payment_links (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  contract_id INTEGER NOT NULL REFERENCES contracts(id),
  business_id INTEGER NOT NULL REFERENCES businesses(id),
  source_type TEXT NOT NULL CHECK (source_type IN ('payment_record', 'project_transaction')),
  source_id INTEGER NOT NULL,
  amount_snapshot REAL NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE(contract_id, source_type, source_id)
);

CREATE INDEX IF NOT EXISTS idx_contracts_business ON contracts(business_id, status, id);
CREATE INDEX IF NOT EXISTS idx_contracts_share_hash ON contracts(share_token_hash);
CREATE INDEX IF NOT EXISTS idx_contracts_verify_code ON contracts(verification_code);
CREATE INDEX IF NOT EXISTS idx_contract_events_contract ON contract_events(contract_id, id);
CREATE INDEX IF NOT EXISTS idx_contract_payment_links_contract ON contract_payment_links(contract_id);
