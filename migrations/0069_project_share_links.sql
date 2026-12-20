-- KopaBook project portability (2026-12-20). A project must not be
-- stuck inside KopaBook: read-only share links a client or partner
-- can open with no account. Only the token hash is stored, links
-- expire and can be revoked, views are logged as count and time only.
-- Apply one statement at a time on live D1, absence check first.
-- The API also creates these tables if absent, so push order is safe.
-- Prepared locally only in this set, NOT applied to live D1.

CREATE TABLE IF NOT EXISTS project_share_links (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  project_id INTEGER NOT NULL REFERENCES projects(id),
  business_id INTEGER NOT NULL REFERENCES businesses(id),
  token_hash TEXT NOT NULL UNIQUE,
  created_by INTEGER REFERENCES users(id),
  expires_at TEXT NOT NULL,
  revoked_at TEXT,
  view_count INTEGER NOT NULL DEFAULT 0,
  last_viewed_at TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS project_share_views (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  share_link_id INTEGER NOT NULL REFERENCES project_share_links(id),
  viewed_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_pshare_token ON project_share_links(token_hash);

CREATE INDEX IF NOT EXISTS idx_pshare_project ON project_share_links(project_id, revoked_at);

CREATE INDEX IF NOT EXISTS idx_pshare_views_link ON project_share_views(share_link_id, viewed_at);
