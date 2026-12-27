-- Migration 0072: Sign in with FVA Connect client (27 Dec 2026).
-- Identity key is the pairwise sub, never email. One Connect account
-- links to at most one KopaBook account and vice versa. Flow/pending
-- rows hold hashes only and expire in minutes; webhook event ids make
-- deliveries idempotent. No tokens are stored anywhere.
-- Applied live one statement at a time after an absence check.

CREATE TABLE IF NOT EXISTS identity_links (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  provider TEXT NOT NULL,
  sub TEXT NOT NULL,
  user_id INTEGER NOT NULL REFERENCES users(id),
  email_at_link TEXT,
  linked_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE(provider, sub),
  UNIQUE(provider, user_id)
);

CREATE TABLE IF NOT EXISTS connect_flows (
  state_hash TEXT PRIMARY KEY,
  nonce_hash TEXT NOT NULL,
  verifier_hash TEXT NOT NULL,
  return_to TEXT NOT NULL DEFAULT '/app/dashboard',
  link_user_id INTEGER,
  expires_at INTEGER NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS connect_pending (
  token_hash TEXT PRIMARY KEY,
  kind TEXT NOT NULL CHECK (kind IN ('onboard', 'link')),
  sub TEXT NOT NULL,
  email TEXT,
  name TEXT,
  email_verified INTEGER NOT NULL DEFAULT 0,
  user_id INTEGER,
  return_to TEXT NOT NULL DEFAULT '/app/dashboard',
  expires_at INTEGER NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS connect_webhook_events (
  event_id TEXT PRIMARY KEY,
  event_type TEXT NOT NULL,
  processed_at TEXT NOT NULL DEFAULT (datetime('now'))
);
