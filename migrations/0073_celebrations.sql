-- Calendar celebrations mail: preferences, suppression, dedupe ledger.
-- Religious wishes are explicit opt-in only (religious_json list of
-- faith keys, empty by default; never inferred).
CREATE TABLE IF NOT EXISTS celebration_prefs (
  user_id INTEGER PRIMARY KEY REFERENCES users(id),
  general INTEGER NOT NULL DEFAULT 1,
  national INTEGER NOT NULL DEFAULT 1,
  religious_json TEXT NOT NULL DEFAULT '[]',
  timezone TEXT,
  unsub_token_hash TEXT,
  updated_at TEXT DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS celebration_suppressions (
  email_hash TEXT PRIMARY KEY,
  user_id INTEGER,
  reason TEXT NOT NULL DEFAULT 'unsubscribe',
  created_at TEXT DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS celebration_sends (
  event_key TEXT NOT NULL,
  user_id INTEGER NOT NULL,
  email_hash TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'sending',
  attempts INTEGER NOT NULL DEFAULT 1,
  scheduled_for TEXT,
  sent_at TEXT,
  message_id TEXT,
  last_error TEXT,
  created_at TEXT DEFAULT (datetime('now')),
  updated_at TEXT DEFAULT (datetime('now')),
  PRIMARY KEY (event_key, user_id)
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_celebration_sends_email
  ON celebration_sends(event_key, email_hash);
CREATE INDEX IF NOT EXISTS idx_celebration_sends_sent
  ON celebration_sends(status, sent_at);
