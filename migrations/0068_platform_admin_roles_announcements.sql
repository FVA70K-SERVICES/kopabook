-- KopaBook platform admin roles, announcements and admin write rate
-- counter (2026-12-19). PREPARED, NOT APPLIED by the build set.
-- Apply one statement at a time on live D1, absence check first:
-- check users has no platform_role column before statement 1, and run
-- statements 1 and 2 together so the existing platform admin becomes
-- founder with no gap. Roles: founder, operations, support. NULL means
-- no team access. The gate fails closed on any other value.
ALTER TABLE users ADD COLUMN platform_role TEXT;

UPDATE users SET platform_role = 'founder' WHERE is_platform_admin = 1;

CREATE TABLE IF NOT EXISTS platform_announcements (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  title TEXT NOT NULL,
  body TEXT NOT NULL,
  is_active INTEGER NOT NULL DEFAULT 1,
  starts_at TEXT NOT NULL DEFAULT (datetime('now')),
  ends_at TEXT,
  created_by INTEGER REFERENCES users(id),
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_platform_announcements_active
  ON platform_announcements(is_active, starts_at, ends_at);

CREATE TABLE IF NOT EXISTS admin_write_rate (
  user_id INTEGER NOT NULL REFERENCES users(id),
  window_start INTEGER NOT NULL,
  count INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (user_id, window_start)
);
