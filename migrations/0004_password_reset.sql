-- X1: single-use password reset credentials. Plaintext tokens are never stored.
CREATE TABLE IF NOT EXISTS password_resets (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token_hash TEXT NOT NULL UNIQUE,
  expires_at TEXT NOT NULL,
  used_at TEXT,
  created_at TEXT NOT NULL,
  -- SHA-256(IP + TOKEN_PEPPER); null when Cloudflare does not provide an IP.
  request_ip TEXT
);

CREATE INDEX IF NOT EXISTS idx_password_resets_user_created
  ON password_resets(user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_password_resets_expires
  ON password_resets(expires_at, used_at);
