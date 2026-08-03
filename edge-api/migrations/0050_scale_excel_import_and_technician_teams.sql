ALTER TABLE technicians ADD COLUMN manager_technician_id INTEGER REFERENCES technicians(id) ON DELETE RESTRICT;
ALTER TABLE technicians ADD COLUMN team_role TEXT NOT NULL DEFAULT 'manager' CHECK (team_role IN ('manager', 'member'));
CREATE INDEX IF NOT EXISTS idx_technicians_manager_status ON technicians(manager_technician_id, status);

CREATE UNIQUE INDEX IF NOT EXISTS uq_service_orders_request_number_normalized
  ON service_orders(LOWER(TRIM(request_number))) WHERE TRIM(request_number) != '';
CREATE UNIQUE INDEX IF NOT EXISTS uq_service_orders_external_order_id_normalized
  ON service_orders(LOWER(TRIM(external_order_id))) WHERE TRIM(external_order_id) != '';
CREATE UNIQUE INDEX IF NOT EXISTS uq_service_orders_external_work_order_id_normalized
  ON service_orders(LOWER(TRIM(external_work_order_id))) WHERE TRIM(external_work_order_id) != '';

ALTER TABLE import_job_chunks ADD COLUMN processing_at TEXT;
ALTER TABLE import_job_chunks ADD COLUMN attempt_count INTEGER NOT NULL DEFAULT 0;
ALTER TABLE import_job_chunks ADD COLUMN last_error TEXT NOT NULL DEFAULT '';
CREATE INDEX IF NOT EXISTS idx_import_job_chunks_claim
  ON import_job_chunks(job_id, processed_at, processing_at, chunk_index);
