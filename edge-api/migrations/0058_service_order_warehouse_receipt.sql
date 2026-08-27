ALTER TABLE service_orders ADD COLUMN warehouse_received_at TEXT;
ALTER TABLE service_orders ADD COLUMN warehouse_received_by_user_id INTEGER REFERENCES users(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS idx_service_orders_warehouse_receipt
  ON service_orders (technician_id, warehouse_received_at);
