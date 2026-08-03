ALTER TABLE service_orders ADD COLUMN zamil_status TEXT NOT NULL DEFAULT '';
ALTER TABLE service_orders ADD COLUMN return_phase TEXT NOT NULL DEFAULT '';
ALTER TABLE service_orders ADD COLUMN return_started_at TEXT NOT NULL DEFAULT '';
ALTER TABLE service_orders ADD COLUMN return_deadline TEXT NOT NULL DEFAULT '';
ALTER TABLE service_orders ADD COLUMN return_source TEXT NOT NULL DEFAULT '';

CREATE INDEX IF NOT EXISTS idx_service_orders_return_phase ON service_orders(return_phase);
CREATE INDEX IF NOT EXISTS idx_service_orders_return_deadline ON service_orders(return_deadline);
