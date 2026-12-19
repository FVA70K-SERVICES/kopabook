-- Guest mode migration ledger (2026-12-19). One row per completed
-- guest book migration. The unique pair makes retries idempotent:
-- the same phone re-sending the same migration id gets the stored
-- result back, never a second copy of the history.
CREATE TABLE IF NOT EXISTS guest_migrations (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id),
  business_id INTEGER NOT NULL REFERENCES businesses(id),
  migration_id TEXT NOT NULL,
  counts_json TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE(user_id, migration_id)
);
