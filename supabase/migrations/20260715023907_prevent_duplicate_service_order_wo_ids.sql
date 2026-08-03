-- Prevent duplicate active service orders for the same provider work order.
-- Empty values are ignored so manual/non-provider requests are unaffected.
CREATE UNIQUE INDEX IF NOT EXISTS service_orders_external_work_order_id_unique
ON public.service_orders ((upper(trim(external_work_order_id))))
WHERE nullif(trim(external_work_order_id), '') IS NOT NULL;
