-- CodeQuest current schema snapshot. Bootstrap history remains in migrations/0001_init.sql;
-- apply migrations in filename order; 0004 adds reset credentials, 0005 adds settings,
-- 0006 adds student class membership and per-class course visibility.

CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  username TEXT NOT NULL UNIQUE,
  email TEXT UNIQUE,
  display_name TEXT,
  class_name TEXT,
  role TEXT NOT NULL CHECK (role IN ('student','teacher','admin')),
  status TEXT NOT NULL CHECK (status IN ('active','disabled')),
  password_hash TEXT,
  password_updated_at TEXT,
  must_change_password INTEGER NOT NULL DEFAULT 0,
  auth_version INTEGER NOT NULL DEFAULT 1,
  last_seen_at TEXT,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS user_sessions (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id),
  token_hash TEXT NOT NULL UNIQUE,
  user_agent TEXT,
  ip_hash TEXT,
  created_at TEXT NOT NULL,
  last_seen_at TEXT,
  expires_at TEXT NOT NULL,
  revoked_at TEXT,
  auth_version INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_sessions_user ON user_sessions(user_id);

CREATE TABLE IF NOT EXISTS user_auth_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id TEXT,
  identifier TEXT NOT NULL,
  event_type TEXT NOT NULL,
  ip_hash TEXT,
  user_agent TEXT,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS password_resets (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token_hash TEXT NOT NULL UNIQUE,
  expires_at TEXT NOT NULL,
  used_at TEXT,
  created_at TEXT NOT NULL,
  request_ip TEXT
);
CREATE INDEX IF NOT EXISTS idx_password_resets_user_created
  ON password_resets(user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_password_resets_expires
  ON password_resets(expires_at, used_at);

CREATE TABLE IF NOT EXISTS instance_settings (
  k TEXT PRIMARY KEY,
  v TEXT
);

CREATE TABLE IF NOT EXISTS settings (
  key TEXT PRIMARY KEY,
  value TEXT,
  updated_at TEXT NOT NULL,
  updated_by TEXT REFERENCES users(id)
);
CREATE INDEX IF NOT EXISTS idx_settings_updated
  ON settings(updated_at DESC, key);

CREATE TABLE IF NOT EXISTS courses (
  id TEXT PRIMARY KEY,
  slug TEXT NOT NULL UNIQUE,
  title TEXT NOT NULL,
  summary TEXT NOT NULL DEFAULT '',
  langs TEXT NOT NULL DEFAULT '',
  difficulty TEXT NOT NULL DEFAULT 'beginner',
  entry TEXT NOT NULL DEFAULT 'project.json',
  version INTEGER NOT NULL DEFAULT 1,
  pack_json TEXT,
  pack_key TEXT NOT NULL,
  bytes INTEGER NOT NULL,
  sha256 TEXT NOT NULL,
  enabled INTEGER NOT NULL DEFAULT 1,
  visible_classes TEXT,
  created_by TEXT REFERENCES users(id),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  current_version_id TEXT REFERENCES course_versions(id)
);

CREATE TABLE IF NOT EXISTS course_versions (
  id TEXT PRIMARY KEY,
  course_id TEXT NOT NULL REFERENCES courses(id) ON DELETE CASCADE,
  version TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('ready','published','failed')),
  manifest_key TEXT NOT NULL,
  manifest_sha TEXT NOT NULL,
  size_bytes INTEGER NOT NULL,
  file_count INTEGER NOT NULL,
  created_by TEXT REFERENCES users(id),
  created_at TEXT NOT NULL,
  published_at TEXT,
  UNIQUE(course_id, version)
);
CREATE UNIQUE INDEX IF NOT EXISTS course_one_published
  ON course_versions(course_id) WHERE status = 'published';
CREATE INDEX IF NOT EXISTS idx_course_versions_course_status
  ON course_versions(course_id, status, created_at DESC);

CREATE TABLE IF NOT EXISTS blobs (
  sha256 TEXT PRIMARY KEY,
  size INTEGER NOT NULL,
  mime TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS version_blobs (
  version_id TEXT NOT NULL REFERENCES course_versions(id) ON DELETE CASCADE,
  path TEXT NOT NULL,
  sha256 TEXT NOT NULL REFERENCES blobs(sha256),
  size INTEGER NOT NULL,
  mime TEXT NOT NULL,
  layer TEXT NOT NULL CHECK (layer IN ('content','sealed')),
  PRIMARY KEY(version_id, path)
);
CREATE INDEX IF NOT EXISTS idx_version_blobs_sha ON version_blobs(sha256);

CREATE TABLE IF NOT EXISTS asset_licenses (
  id TEXT PRIMARY KEY,
  asset TEXT,
  pack TEXT,
  license TEXT NOT NULL,
  author TEXT NOT NULL,
  source TEXT NOT NULL,
  evidence TEXT,
  registered_at TEXT NOT NULL,
  registered_by TEXT REFERENCES users(id),
  CHECK ((asset IS NULL) <> (pack IS NULL))
);
CREATE UNIQUE INDEX IF NOT EXISTS asset_licenses_one_asset
  ON asset_licenses(asset) WHERE asset IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_asset_licenses_pack ON asset_licenses(pack);

CREATE TABLE IF NOT EXISTS media_assets (
  media_id TEXT PRIMARY KEY,
  sha256 TEXT NOT NULL,
  path TEXT NOT NULL,
  mime TEXT NOT NULL,
  size INTEGER NOT NULL,
  pack TEXT,
  status TEXT NOT NULL CHECK (status IN ('pending','ready','failed')),
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_media_assets_sha ON media_assets(sha256, status);

CREATE TABLE IF NOT EXISTS editor_drafts (
  course_id TEXT PRIMARY KEY REFERENCES courses(id) ON DELETE CASCADE,
  owner_id TEXT NOT NULL REFERENCES users(id),
  draft_key TEXT NOT NULL,
  draft_sha TEXT NOT NULL,
  project_json TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS progress (
  user_id TEXT NOT NULL REFERENCES users(id),
  course_id TEXT NOT NULL REFERENCES courses(id),
  data_json TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (user_id, course_id)
);

CREATE TABLE IF NOT EXISTS freeform_drafts (
  user_id TEXT NOT NULL REFERENCES users(id),
  lang TEXT NOT NULL CHECK (lang IN ('javascript','python','cpp','shell','java')),
  code TEXT NOT NULL DEFAULT '',
  stdin TEXT NOT NULL DEFAULT '',
  testcases_json TEXT NOT NULL DEFAULT '[]',
  updated_at TEXT NOT NULL,
  PRIMARY KEY (user_id, lang)
);

CREATE TABLE IF NOT EXISTS issued_batches (
  id TEXT PRIMARY KEY,
  admin_id TEXT NOT NULL REFERENCES users(id),
  filename TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'student' CHECK (role IN ('student','teacher')),
  count INTEGER NOT NULL CHECK (count > 0),
  download_token_hash TEXT NOT NULL UNIQUE,
  csv_text TEXT,
  expires_at TEXT NOT NULL,
  downloaded_at TEXT,
  revoked_at TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_issued_batches_pending
  ON issued_batches(revoked_at, downloaded_at, expires_at, created_at);
CREATE TRIGGER IF NOT EXISTS issued_batches_clear_csv_after_download
  AFTER UPDATE OF downloaded_at ON issued_batches
  WHEN NEW.downloaded_at IS NOT NULL AND OLD.downloaded_at IS NULL
BEGIN
  UPDATE issued_batches SET csv_text = NULL WHERE id = NEW.id;
END;

CREATE TABLE IF NOT EXISTS user_issuance (
  user_id TEXT PRIMARY KEY REFERENCES users(id),
  batch_id TEXT NOT NULL REFERENCES issued_batches(id),
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_user_issuance_batch ON user_issuance(batch_id, created_at);

CREATE TABLE IF NOT EXISTS admin_audit_events (
  id TEXT PRIMARY KEY,
  actor_id TEXT NOT NULL REFERENCES users(id),
  actor_username TEXT NOT NULL,
  actor_email TEXT NULL,
  action TEXT NOT NULL,
  target_type TEXT NOT NULL,
  target_id TEXT,
  metadata_json TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_admin_audit_events_created
  ON admin_audit_events(created_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS idx_admin_audit_events_target
  ON admin_audit_events(target_type, target_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_users_role_status ON users(role, status, created_at);
CREATE INDEX IF NOT EXISTS idx_users_role_password_state ON users(role, must_change_password);
CREATE INDEX IF NOT EXISTS idx_users_role_class ON users(role, class_name);
