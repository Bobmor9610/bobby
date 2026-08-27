ALTER TABLE service_orders
  ADD COLUMN closure_policy TEXT NOT NULL DEFAULT 'provider_otp'
  CHECK (closure_policy IN ('provider_otp', 'internal_direct'));

UPDATE service_orders
SET closure_policy = CASE
  WHEN LOWER(TRIM(COALESCE(source, ''))) IN ('manual', 'customer_service', 'phone', 'whatsapp', 'showroom', 'complaint')
    AND TRIM(COALESCE(provider_id, '')) = ''
    AND LOWER(TRIM(COALESCE(import_source, ''))) NOT LIKE '%zamil%'
    AND LOWER(TRIM(COALESCE(import_source, ''))) NOT LIKE '%provider%'
    THEN 'internal_direct'
  ELSE 'provider_otp'
END;

ALTER TABLE service_order_archives
  ADD COLUMN closure_policy TEXT NOT NULL DEFAULT 'provider_otp'
  CHECK (closure_policy IN ('provider_otp', 'internal_direct'));

UPDATE service_order_archives
SET closure_policy = CASE
  WHEN LOWER(TRIM(COALESCE(source, ''))) IN ('manual', 'customer_service', 'phone', 'whatsapp', 'showroom', 'complaint')
    AND TRIM(COALESCE(provider_id, '')) = ''
    AND LOWER(TRIM(COALESCE(import_source, ''))) NOT LIKE '%zamil%'
    AND LOWER(TRIM(COALESCE(import_source, ''))) NOT LIKE '%provider%'
    THEN 'internal_direct'
  ELSE 'provider_otp'
END;
