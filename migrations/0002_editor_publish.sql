-- M5/M6a/M6d: editor build/publish metadata, media licenses and single-version pointer.
-- 0001 remains the immutable bootstrap baseline; new tables are additive and courses is rebuilt safely.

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

-- 线上只保留一个 published 版本；旧版本在同一 D1 batch 内删除。
CREATE UNIQUE INDEX IF NOT EXISTS course_one_published
  ON course_versions(course_id) WHERE status = 'published';
CREATE INDEX IF NOT EXISTS idx_course_versions_course_status
  ON course_versions(course_id, status, created_at DESC);

-- 重建 courses 以移除 0001 的 WebGAL 默认入口，并增加单版本指针。
-- 旧 entry 值统一迁移为 project.json；0001 文件本身保持不可变。
PRAGMA foreign_keys=OFF;
PRAGMA defer_foreign_keys=ON;
CREATE TABLE courses_new (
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
  created_by TEXT REFERENCES users(id),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  current_version_id TEXT REFERENCES course_versions(id)
);
INSERT INTO courses_new
  (id, slug, title, summary, langs, difficulty, entry, version, pack_json, pack_key, bytes, sha256,
   enabled, created_by, created_at, updated_at, current_version_id)
SELECT id, slug, title, summary, langs, difficulty, 'project.json', version, pack_json, pack_key, bytes, sha256,
  enabled, created_by, created_at, updated_at, NULL FROM courses;
DROP TABLE courses;
ALTER TABLE courses_new RENAME TO courses;
PRAGMA defer_foreign_keys=OFF;
PRAGMA foreign_keys=ON;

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

-- 草稿正文只在 cq-content 的 blob/<sha256>，D1 仅存指针与 project 元数据。
CREATE TABLE IF NOT EXISTS editor_drafts (
  course_id TEXT PRIMARY KEY REFERENCES courses(id) ON DELETE CASCADE,
  owner_id TEXT NOT NULL REFERENCES users(id),
  draft_key TEXT NOT NULL,
  draft_sha TEXT NOT NULL,
  project_json TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

