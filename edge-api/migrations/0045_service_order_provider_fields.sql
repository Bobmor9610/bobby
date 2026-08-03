ALTER TABLE service_orders ADD COLUMN provider_id TEXT NOT NULL DEFAULT '';
ALTER TABLE service_orders ADD COLUMN import_source TEXT NOT NULL DEFAULT '';
ALTER TABLE service_orders ADD COLUMN external_order_id TEXT NOT NULL DEFAULT '';
ALTER TABLE service_orders ADD COLUMN external_work_order_id TEXT NOT NULL DEFAULT '';

CREATE INDEX IF NOT EXISTS idx_service_orders_provider_id ON service_orders(provider_id);
CREATE INDEX IF NOT EXISTS idx_service_orders_external_order_id ON service_orders(external_order_id);
CREATE INDEX IF NOT EXISTS idx_service_orders_external_work_order_id ON service_orders(external_work_order_id);
CREATE INDEX IF NOT EXISTS idx_service_orders_provider_external_order_id
  ON service_orders(provider_id, external_order_id);
CREATE INDEX IF NOT EXISTS idx_service_orders_provider_external_work_order_id
  ON service_orders(provider_id, external_work_order_id);
