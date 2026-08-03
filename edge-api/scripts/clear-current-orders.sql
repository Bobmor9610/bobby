DELETE FROM import_job_chunks;
DELETE FROM import_previews;
DELETE FROM import_jobs;
DELETE FROM notifications;
DELETE FROM service_order_photos;
DELETE FROM service_order_archives;
DELETE FROM service_orders;
DELETE FROM sqlite_sequence
WHERE name IN (
  'service_orders',
  'service_order_archives',
  'service_order_photos',
  'notifications'
);
