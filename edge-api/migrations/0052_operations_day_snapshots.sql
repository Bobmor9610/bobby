CREATE TABLE IF NOT EXISTS operations_day_snapshots (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  operational_date TEXT NOT NULL,
  title TEXT NOT NULL DEFAULT '',
  summary_json TEXT NOT NULL DEFAULT '{}',
  technician_rows_json TEXT NOT NULL DEFAULT '[]',
  city_rows_json TEXT NOT NULL DEFAULT '[]',
  status_rows_json TEXT NOT NULL DEFAULT '[]',
  attention_orders_json TEXT NOT NULL DEFAULT '[]',
  orders_json TEXT NOT NULL DEFAULT '[]',
  created_by_user_id INTEGER,
  created_by_role TEXT NOT NULL DEFAULT '',
  created_by_email TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_operations_day_snapshots_date_created
  ON operations_day_snapshots (operational_date, created_at DESC);
