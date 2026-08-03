INSERT INTO service_order_archives (
  original_order_id, customer_name, request_number, phone, secondary_phone, whatsapp_phone, district, city, address, address_text,
  landmark, map_link, ac_type, service_category, standard_duration_minutes, work_started_at, completion_note, delay_reason,
  delay_note, work_type, ac_count, status, priority, delivery_type, preferred_date, preferred_time, scheduled_date, scheduled_time,
  coordination_note, source, notes, customer_action, reschedule_reason, cancellation_reason, canceled_at, completed_at,
  approval_status, proof_status, approved_at, approved_by, client_signature, zamil_closure_status, zamil_close_requested_at,
  zamil_otp_code, zamil_otp_submitted_at, zamil_closed_at, suspension_reason, suspension_note, suspended_at, exception_status,
  audit_log_json, technician_id, copper_meters, base_included, extras_total, service_items_json, created_by_user_id,
  original_created_at, original_updated_at, archived_at, archive_reason
)
SELECT
  id, customer_name, request_number, phone, secondary_phone, whatsapp_phone, district, city, address, address_text,
  landmark, map_link, ac_type, service_category, standard_duration_minutes, work_started_at, completion_note, delay_reason,
  delay_note, work_type, ac_count,
  CASE
    WHEN status IN ('completed', 'canceled') THEN status
    ELSE 'canceled'
  END,
  priority, delivery_type, preferred_date, preferred_time, scheduled_date, scheduled_time,
  coordination_note, source, notes, customer_action, reschedule_reason,
  CASE
    WHEN status NOT IN ('completed', 'canceled') THEN 'Archived by legacy cleanup: return/refund request'
    ELSE cancellation_reason
  END,
  CASE
    WHEN status NOT IN ('completed', 'canceled') THEN COALESCE(canceled_at, CURRENT_TIMESTAMP)
    ELSE canceled_at
  END,
  completed_at,
  approval_status, proof_status, approved_at, approved_by, client_signature, zamil_closure_status, zamil_close_requested_at,
  zamil_otp_code, zamil_otp_submitted_at, zamil_closed_at, suspension_reason, suspension_note, suspended_at, exception_status,
  audit_log_json, technician_id, copper_meters, base_included, extras_total, service_items_json, created_by_user_id,
  created_at, updated_at, CURRENT_TIMESTAMP,
  CASE
    WHEN status IN ('completed', 'canceled') THEN 'legacy_completed_canceled_cleanup'
    ELSE 'legacy_return_cleanup'
  END
FROM service_orders
WHERE (
    status IN ('completed', 'canceled')
    OR LOWER(COALESCE(notes, '')) LIKE '%return%'
    OR LOWER(COALESCE(notes, '')) LIKE '%refund%'
    OR COALESCE(notes, '') LIKE '%إرجاع%'
    OR COALESCE(notes, '') LIKE '%ارجاع%'
    OR COALESCE(notes, '') LIKE '%مرتجع%'
    OR COALESCE(notes, '') LIKE '%استرجاع%'
  )
  AND NOT EXISTS (
    SELECT 1
    FROM service_order_archives archived
    WHERE archived.original_order_id = service_orders.id
  );

DELETE FROM service_orders
WHERE (
    status IN ('completed', 'canceled')
    OR LOWER(COALESCE(notes, '')) LIKE '%return%'
    OR LOWER(COALESCE(notes, '')) LIKE '%refund%'
    OR COALESCE(notes, '') LIKE '%إرجاع%'
    OR COALESCE(notes, '') LIKE '%ارجاع%'
    OR COALESCE(notes, '') LIKE '%مرتجع%'
    OR COALESCE(notes, '') LIKE '%استرجاع%'
  );

