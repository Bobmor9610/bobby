CREATE INDEX IF NOT EXISTS idx_service_orders_scheduled_date
  ON service_orders(scheduled_date);

CREATE INDEX IF NOT EXISTS idx_service_orders_city
  ON service_orders(city);

CREATE INDEX IF NOT EXISTS idx_service_orders_request_number
  ON service_orders(request_number);

CREATE INDEX IF NOT EXISTS idx_service_orders_updated_at
  ON service_orders(updated_at);

CREATE INDEX IF NOT EXISTS idx_service_orders_status_scheduled_date
  ON service_orders(status, scheduled_date);
