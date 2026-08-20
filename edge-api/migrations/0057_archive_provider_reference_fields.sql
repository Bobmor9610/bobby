ALTER TABLE service_order_archives ADD COLUMN provider_id TEXT NOT NULL DEFAULT '';
ALTER TABLE service_order_archives ADD COLUMN import_source TEXT NOT NULL DEFAULT '';
ALTER TABLE service_order_archives ADD COLUMN external_order_id TEXT NOT NULL DEFAULT '';
ALTER TABLE service_order_archives ADD COLUMN external_work_order_id TEXT NOT NULL DEFAULT '';
ALTER TABLE service_order_archives ADD COLUMN zamil_status TEXT NOT NULL DEFAULT '';
ALTER TABLE service_order_archives ADD COLUMN return_phase TEXT NOT NULL DEFAULT 'none';
ALTER TABLE service_order_archives ADD COLUMN return_started_at TEXT NOT NULL DEFAULT '';
ALTER TABLE service_order_archives ADD COLUMN return_deadline TEXT NOT NULL DEFAULT '';
ALTER TABLE service_order_archives ADD COLUMN return_source TEXT NOT NULL DEFAULT '';

CREATE INDEX IF NOT EXISTS idx_service_order_archives_external_order_id
  ON service_order_archives(external_order_id);
CREATE INDEX IF NOT EXISTS idx_service_order_archives_external_work_order_id
  ON service_order_archives(external_work_order_id);

UPDATE service_order_archives
SET
  import_source = CASE WHEN TRIM(COALESCE(import_source, '')) = '' THEN COALESCE(NULLIF(TRIM(source), ''), 'manual') ELSE import_source END,
  external_order_id = CASE WHEN TRIM(COALESCE(external_order_id, '')) = '' THEN COALESCE(NULLIF(TRIM(request_number), ''), '') ELSE external_order_id END,
  return_phase = CASE WHEN TRIM(COALESCE(return_phase, '')) = '' THEN 'none' ELSE return_phase END;
