-- Y: administrator-managed runtime settings. Values are strings or JSON scalars.
CREATE TABLE IF NOT EXISTS settings (
  key TEXT PRIMARY KEY,
  value TEXT,
  updated_at TEXT NOT NULL,
  updated_by TEXT REFERENCES users(id)
);

CREATE INDEX IF NOT EXISTS idx_settings_updated
  ON settings(updated_at DESC, key);
