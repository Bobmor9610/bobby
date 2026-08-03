CREATE TABLE IF NOT EXISTS kumeeltech_app_control (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  enabled INTEGER NOT NULL DEFAULT 1,
  message TEXT NOT NULL DEFAULT 'تم إيقاف التطبيق مؤقتاً من الإدارة.',
  min_version_name TEXT NOT NULL DEFAULT '',
  min_version_code INTEGER NOT NULL DEFAULT 0,
  weekly_check_interval_days INTEGER NOT NULL DEFAULT 7,
  updated_by_email TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

INSERT INTO kumeeltech_app_control (id, enabled, message, weekly_check_interval_days)
VALUES (1, 1, 'تم إيقاف التطبيق مؤقتاً من الإدارة.', 7)
ON CONFLICT(id) DO NOTHING;

CREATE TABLE IF NOT EXISTS kumeeltech_app_devices (
  device_id TEXT PRIMARY KEY,
  allowed INTEGER NOT NULL DEFAULT 1,
  user_label TEXT NOT NULL DEFAULT '',
  app_version_name TEXT NOT NULL DEFAULT '',
  app_version_code INTEGER NOT NULL DEFAULT 0,
  package_name TEXT NOT NULL DEFAULT '',
  platform TEXT NOT NULL DEFAULT 'android',
  manufacturer TEXT NOT NULL DEFAULT '',
  model TEXT NOT NULL DEFAULT '',
  android_sdk INTEGER NOT NULL DEFAULT 0,
  first_seen_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  last_seen_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  last_ip TEXT NOT NULL DEFAULT '',
  last_user_agent TEXT NOT NULL DEFAULT '',
  updated_by_email TEXT NOT NULL DEFAULT '',
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_kumeeltech_app_devices_last_seen
  ON kumeeltech_app_devices(last_seen_at DESC);

CREATE INDEX IF NOT EXISTS idx_kumeeltech_app_devices_allowed
  ON kumeeltech_app_devices(allowed, last_seen_at DESC);
