PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS system_authority_grants (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL,
  authority TEXT NOT NULL CHECK (authority = 'system_owner'),
  granted_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  granted_by_user_id INTEGER,
  grant_reason TEXT NOT NULL CHECK (length(trim(grant_reason)) BETWEEN 10 AND 500),
  revoked_at TEXT,
  revoked_by_user_id INTEGER,
  revocation_reason TEXT,
  CONSTRAINT system_authority_revocation_consistent CHECK (
    (revoked_at IS NULL AND revoked_by_user_id IS NULL AND revocation_reason IS NULL)
    OR
    (revoked_at IS NOT NULL AND revocation_reason IS NOT NULL
      AND length(trim(revocation_reason)) BETWEEN 10 AND 500)
  ),
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE RESTRICT,
  FOREIGN KEY (granted_by_user_id) REFERENCES users(id) ON DELETE SET NULL,
  FOREIGN KEY (revoked_by_user_id) REFERENCES users(id) ON DELETE SET NULL
);

CREATE UNIQUE INDEX IF NOT EXISTS system_authority_one_active_owner_idx
  ON system_authority_grants (authority)
  WHERE revoked_at IS NULL;

CREATE INDEX IF NOT EXISTS system_authority_user_history_idx
  ON system_authority_grants (user_id, granted_at DESC, id DESC);
