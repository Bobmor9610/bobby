UPDATE service_orders
SET return_phase = CASE
  WHEN TRIM(COALESCE(return_phase, '')) = '' THEN 'none'
  WHEN LOWER(TRIM(return_phase)) = 'closed' THEN 'resolved'
  WHEN LOWER(TRIM(return_phase)) = 'overdue' THEN 'open'
  WHEN LOWER(TRIM(return_phase)) IN ('none', 'open', 'resolved', 'canceled') THEN LOWER(TRIM(return_phase))
  ELSE 'none'
END;

CREATE INDEX IF NOT EXISTS idx_service_orders_open_return_deadline
  ON service_orders(return_deadline)
  WHERE return_phase = 'open';
