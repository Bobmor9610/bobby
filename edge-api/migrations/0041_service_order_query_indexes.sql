CREATE INDEX IF NOT EXISTS idx_service_orders_status_task_date_id
  ON service_orders(
    status,
    COALESCE(NULLIF(scheduled_date, ''), NULLIF(preferred_date, ''), DATE(created_at)),
    id
  );

CREATE INDEX IF NOT EXISTS idx_service_orders_task_date_id
  ON service_orders(
    COALESCE(NULLIF(scheduled_date, ''), NULLIF(preferred_date, ''), DATE(created_at)),
    id
  );

CREATE INDEX IF NOT EXISTS idx_service_orders_technician_status_task_date
  ON service_orders(
    technician_id,
    status,
    COALESCE(NULLIF(scheduled_date, ''), NULLIF(preferred_date, ''), DATE(created_at))
  );

CREATE INDEX IF NOT EXISTS idx_service_orders_source_task_date
  ON service_orders(
    source,
    COALESCE(NULLIF(scheduled_date, ''), NULLIF(preferred_date, ''), DATE(created_at))
  );

