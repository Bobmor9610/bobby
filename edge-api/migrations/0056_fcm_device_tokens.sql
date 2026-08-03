CREATE TABLE IF NOT EXISTS fcm_device_tokens (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  token TEXT NOT NULL UNIQUE,
  user_id INTEGER NOT NULL,
  workspace_role TEXT NOT NULL DEFAULT '',
  installation_id TEXT NOT NULL DEFAULT '',
  platform TEXT NOT NULL DEFAULT 'android',
  enabled INTEGER NOT NULL DEFAULT 1,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_fcm_device_tokens_user_role
  ON fcm_device_tokens(user_id, workspace_role, enabled);
