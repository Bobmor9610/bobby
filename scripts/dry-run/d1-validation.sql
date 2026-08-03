-- Read-only validation queries for the current D1 database.
-- Run against D1 remote only after explicit approval.
-- Kept as separate statements for Wrangler/D1 compatibility.

SELECT 'row_count' AS check_type, 'users' AS name, COUNT(*) AS value FROM users;
SELECT 'row_count' AS check_type, 'user_workspace_roles' AS name, COUNT(*) AS value FROM user_workspace_roles;
SELECT 'row_count' AS check_type, 'products' AS name, COUNT(*) AS value FROM products;
SELECT 'row_count' AS check_type, 'bookings' AS name, COUNT(*) AS value FROM bookings;
SELECT 'row_count' AS check_type, 'footer_settings' AS name, COUNT(*) AS value FROM footer_settings;
SELECT 'row_count' AS check_type, 'home_settings' AS name, COUNT(*) AS value FROM home_settings;
SELECT 'row_count' AS check_type, 'technicians' AS name, COUNT(*) AS value FROM technicians;
SELECT 'row_count' AS check_type, 'service_time_standards' AS name, COUNT(*) AS value FROM service_time_standards;
SELECT 'row_count' AS check_type, 'internal_area_clusters' AS name, COUNT(*) AS value FROM internal_area_clusters;
SELECT 'row_count' AS check_type, 'service_orders' AS name, COUNT(*) AS value FROM service_orders;
SELECT 'row_count' AS check_type, 'service_order_archives' AS name, COUNT(*) AS value FROM service_order_archives;
SELECT 'row_count' AS check_type, 'service_order_photos' AS name, COUNT(*) AS value FROM service_order_photos;
SELECT 'row_count' AS check_type, 'notifications' AS name, COUNT(*) AS value FROM notifications;
SELECT 'row_count' AS check_type, 'import_jobs' AS name, COUNT(*) AS value FROM import_jobs;
SELECT 'row_count' AS check_type, 'import_previews' AS name, COUNT(*) AS value FROM import_previews;
SELECT 'row_count' AS check_type, 'import_job_chunks' AS name, COUNT(*) AS value FROM import_job_chunks;
SELECT 'row_count' AS check_type, 'push_subscriptions' AS name, COUNT(*) AS value FROM push_subscriptions;

SELECT 'invalid_json' AS check_type, 'footer_settings.useful_links_json' AS name, COUNT(*) AS value FROM footer_settings WHERE json_valid(COALESCE(NULLIF(useful_links_json, ''), '[]')) = 0;
SELECT 'invalid_json' AS check_type, 'footer_settings.customer_service_links_json' AS name, COUNT(*) AS value FROM footer_settings WHERE json_valid(COALESCE(NULLIF(customer_service_links_json, ''), '[]')) = 0;
SELECT 'invalid_json' AS check_type, 'footer_settings.social_links_json' AS name, COUNT(*) AS value FROM footer_settings WHERE json_valid(COALESCE(NULLIF(social_links_json, ''), '[]')) = 0;
SELECT 'invalid_json' AS check_type, 'home_settings.stats_json' AS name, COUNT(*) AS value FROM home_settings WHERE json_valid(COALESCE(NULLIF(stats_json, ''), '[]')) = 0;
SELECT 'invalid_json' AS check_type, 'technicians.coverage_json' AS name, COUNT(*) AS value FROM technicians WHERE json_valid(COALESCE(NULLIF(coverage_json, ''), '[]')) = 0;
SELECT 'invalid_json' AS check_type, 'service_orders.audit_log_json' AS name, COUNT(*) AS value FROM service_orders WHERE json_valid(COALESCE(NULLIF(audit_log_json, ''), '[]')) = 0;
SELECT 'invalid_json' AS check_type, 'service_orders.service_items_json' AS name, COUNT(*) AS value FROM service_orders WHERE json_valid(COALESCE(NULLIF(service_items_json, ''), '[]')) = 0;
SELECT 'invalid_json' AS check_type, 'service_order_archives.audit_log_json' AS name, COUNT(*) AS value FROM service_order_archives WHERE json_valid(COALESCE(NULLIF(audit_log_json, ''), '[]')) = 0;
SELECT 'invalid_json' AS check_type, 'service_order_archives.service_items_json' AS name, COUNT(*) AS value FROM service_order_archives WHERE json_valid(COALESCE(NULLIF(service_items_json, ''), '[]')) = 0;
SELECT 'invalid_json' AS check_type, 'import_jobs.orders_json' AS name, COUNT(*) AS value FROM import_jobs WHERE json_valid(COALESCE(NULLIF(orders_json, ''), '[]')) = 0;
SELECT 'invalid_json' AS check_type, 'import_jobs.skipped_orders_json' AS name, COUNT(*) AS value FROM import_jobs WHERE json_valid(COALESCE(NULLIF(skipped_orders_json, ''), '[]')) = 0;
SELECT 'invalid_json' AS check_type, 'import_previews.orders_json' AS name, COUNT(*) AS value FROM import_previews WHERE json_valid(COALESCE(NULLIF(orders_json, ''), '[]')) = 0;
SELECT 'invalid_json' AS check_type, 'import_job_chunks.orders_json' AS name, COUNT(*) AS value FROM import_job_chunks WHERE json_valid(COALESCE(NULLIF(orders_json, ''), '[]')) = 0;

SELECT 'invalid_date' AS check_type, 'service_orders.work_started_at' AS name, COUNT(*) AS value FROM service_orders WHERE TRIM(COALESCE(work_started_at, '')) != '' AND datetime(work_started_at) IS NULL;
SELECT 'invalid_date' AS check_type, 'service_orders.canceled_at' AS name, COUNT(*) AS value FROM service_orders WHERE TRIM(COALESCE(canceled_at, '')) != '' AND datetime(canceled_at) IS NULL;
SELECT 'invalid_date' AS check_type, 'service_orders.completed_at' AS name, COUNT(*) AS value FROM service_orders WHERE TRIM(COALESCE(completed_at, '')) != '' AND datetime(completed_at) IS NULL;
SELECT 'invalid_date' AS check_type, 'service_orders.created_at' AS name, COUNT(*) AS value FROM service_orders WHERE TRIM(COALESCE(created_at, '')) != '' AND datetime(created_at) IS NULL;
SELECT 'invalid_date' AS check_type, 'service_orders.updated_at' AS name, COUNT(*) AS value FROM service_orders WHERE TRIM(COALESCE(updated_at, '')) != '' AND datetime(updated_at) IS NULL;
SELECT 'invalid_date' AS check_type, 'service_orders.preferred_date' AS name, COUNT(*) AS value FROM service_orders WHERE TRIM(COALESCE(preferred_date, '')) != '' AND date(preferred_date) IS NULL;
SELECT 'invalid_date' AS check_type, 'service_orders.scheduled_date' AS name, COUNT(*) AS value FROM service_orders WHERE TRIM(COALESCE(scheduled_date, '')) != '' AND date(scheduled_date) IS NULL;

SELECT 'orphan_fk' AS check_type, 'user_workspace_roles.user_id' AS name, COUNT(*) AS value FROM user_workspace_roles r LEFT JOIN users u ON u.id = r.user_id WHERE u.id IS NULL;
SELECT 'orphan_fk' AS check_type, 'products.owner_user_id' AS name, COUNT(*) AS value FROM products p LEFT JOIN users u ON u.id = p.owner_user_id WHERE p.owner_user_id IS NOT NULL AND u.id IS NULL;
SELECT 'orphan_fk' AS check_type, 'bookings.user_id' AS name, COUNT(*) AS value FROM bookings b LEFT JOIN users u ON u.id = b.user_id WHERE u.id IS NULL;
SELECT 'orphan_fk' AS check_type, 'bookings.product_id' AS name, COUNT(*) AS value FROM bookings b LEFT JOIN products p ON p.id = b.product_id WHERE p.id IS NULL;
SELECT 'orphan_fk' AS check_type, 'technicians.user_id' AS name, COUNT(*) AS value FROM technicians t LEFT JOIN users u ON u.id = t.user_id WHERE u.id IS NULL;
SELECT 'orphan_fk' AS check_type, 'service_orders.technician_id' AS name, COUNT(*) AS value FROM service_orders o LEFT JOIN technicians t ON t.id = o.technician_id WHERE o.technician_id IS NOT NULL AND t.id IS NULL;
SELECT 'orphan_fk' AS check_type, 'service_orders.created_by_user_id' AS name, COUNT(*) AS value FROM service_orders o LEFT JOIN users u ON u.id = o.created_by_user_id WHERE o.created_by_user_id IS NOT NULL AND u.id IS NULL;
SELECT 'orphan_fk' AS check_type, 'service_order_photos.order_id' AS name, COUNT(*) AS value FROM service_order_photos p LEFT JOIN service_orders o ON o.id = p.order_id WHERE o.id IS NULL;
SELECT 'orphan_fk' AS check_type, 'notifications.user_id' AS name, COUNT(*) AS value FROM notifications n LEFT JOIN users u ON u.id = n.user_id WHERE u.id IS NULL;
SELECT 'orphan_fk' AS check_type, 'notifications.related_order_id' AS name, COUNT(*) AS value FROM notifications n LEFT JOIN service_orders o ON o.id = n.related_order_id WHERE n.related_order_id IS NOT NULL AND o.id IS NULL;
