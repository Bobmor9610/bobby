-- Read-only validation queries for Supabase local/staging.
-- Do not run against production.

SELECT 'row_count' AS check_type, 'users' AS table_name, COUNT(*) AS value FROM public.users
UNION ALL SELECT 'row_count', 'user_workspace_roles', COUNT(*) FROM public.user_workspace_roles
UNION ALL SELECT 'row_count', 'products', COUNT(*) FROM public.products
UNION ALL SELECT 'row_count', 'bookings', COUNT(*) FROM public.bookings
UNION ALL SELECT 'row_count', 'footer_settings', COUNT(*) FROM public.footer_settings
UNION ALL SELECT 'row_count', 'home_settings', COUNT(*) FROM public.home_settings
UNION ALL SELECT 'row_count', 'technicians', COUNT(*) FROM public.technicians
UNION ALL SELECT 'row_count', 'service_time_standards', COUNT(*) FROM public.service_time_standards
UNION ALL SELECT 'row_count', 'internal_area_clusters', COUNT(*) FROM public.internal_area_clusters
UNION ALL SELECT 'row_count', 'service_orders', COUNT(*) FROM public.service_orders
UNION ALL SELECT 'row_count', 'service_order_archives', COUNT(*) FROM public.service_order_archives
UNION ALL SELECT 'row_count', 'service_order_photos', COUNT(*) FROM public.service_order_photos
UNION ALL SELECT 'row_count', 'notifications', COUNT(*) FROM public.notifications
UNION ALL SELECT 'row_count', 'import_jobs', COUNT(*) FROM public.import_jobs
UNION ALL SELECT 'row_count', 'import_previews', COUNT(*) FROM public.import_previews
UNION ALL SELECT 'row_count', 'import_job_chunks', COUNT(*) FROM public.import_job_chunks
UNION ALL SELECT 'row_count', 'push_subscriptions', COUNT(*) FROM public.push_subscriptions
UNION ALL SELECT 'row_count', 'desktop_license_apps', COUNT(*) FROM public.desktop_license_apps
UNION ALL SELECT 'row_count', 'desktop_license_devices', COUNT(*) FROM public.desktop_license_devices;

SELECT 'json_shape' AS check_type, 'footer_settings.useful_links_json_not_array' AS field_name, COUNT(*) AS value
FROM public.footer_settings
WHERE jsonb_typeof(useful_links_json) != 'array'
UNION ALL SELECT 'json_shape', 'footer_settings.customer_service_links_json_not_array', COUNT(*)
FROM public.footer_settings
WHERE jsonb_typeof(customer_service_links_json) != 'array'
UNION ALL SELECT 'json_shape', 'footer_settings.social_links_json_not_array', COUNT(*)
FROM public.footer_settings
WHERE jsonb_typeof(social_links_json) != 'array'
UNION ALL SELECT 'json_shape', 'technicians.coverage_json_not_array', COUNT(*)
FROM public.technicians
WHERE jsonb_typeof(coverage_json) != 'array'
UNION ALL SELECT 'json_shape', 'service_orders.audit_log_json_not_array', COUNT(*)
FROM public.service_orders
WHERE jsonb_typeof(audit_log_json) != 'array'
UNION ALL SELECT 'json_shape', 'service_orders.service_items_json_not_array', COUNT(*)
FROM public.service_orders
WHERE jsonb_typeof(service_items_json) != 'array'
UNION ALL SELECT 'json_shape', 'service_order_archives.audit_log_json_not_array', COUNT(*)
FROM public.service_order_archives
WHERE jsonb_typeof(audit_log_json) != 'array'
UNION ALL SELECT 'json_shape', 'service_order_archives.service_items_json_not_array', COUNT(*)
FROM public.service_order_archives
WHERE jsonb_typeof(service_items_json) != 'array'
UNION ALL SELECT 'json_shape', 'import_jobs.orders_json_not_array', COUNT(*)
FROM public.import_jobs
WHERE jsonb_typeof(orders_json) != 'array'
UNION ALL SELECT 'json_shape', 'import_jobs.skipped_orders_json_not_array', COUNT(*)
FROM public.import_jobs
WHERE jsonb_typeof(skipped_orders_json) != 'array'
UNION ALL SELECT 'json_shape', 'import_previews.orders_json_not_array', COUNT(*)
FROM public.import_previews
WHERE jsonb_typeof(orders_json) != 'array'
UNION ALL SELECT 'json_shape', 'import_job_chunks.orders_json_not_array', COUNT(*)
FROM public.import_job_chunks
WHERE jsonb_typeof(orders_json) != 'array';

SELECT 'date_nulls' AS check_type, 'service_orders.scheduled_date_null' AS field_name, COUNT(*) AS value
FROM public.service_orders
WHERE scheduled_date IS NULL
UNION ALL SELECT 'date_nulls', 'service_orders.preferred_date_null', COUNT(*)
FROM public.service_orders
WHERE preferred_date IS NULL
UNION ALL SELECT 'date_nulls', 'service_orders.created_at_null', COUNT(*)
FROM public.service_orders
WHERE created_at IS NULL
UNION ALL SELECT 'date_nulls', 'service_orders.updated_at_null', COUNT(*)
FROM public.service_orders
WHERE updated_at IS NULL;

SELECT 'orphan_fk' AS check_type, 'user_workspace_roles.user_id' AS relationship, COUNT(*) AS value
FROM public.user_workspace_roles r
LEFT JOIN public.users u ON u.id = r.user_id
WHERE u.id IS NULL
UNION ALL SELECT 'orphan_fk', 'products.owner_user_id', COUNT(*)
FROM public.products p
LEFT JOIN public.users u ON u.id = p.owner_user_id
WHERE p.owner_user_id IS NOT NULL AND u.id IS NULL
UNION ALL SELECT 'orphan_fk', 'bookings.user_id', COUNT(*)
FROM public.bookings b
LEFT JOIN public.users u ON u.id = b.user_id
WHERE u.id IS NULL
UNION ALL SELECT 'orphan_fk', 'bookings.product_id', COUNT(*)
FROM public.bookings b
LEFT JOIN public.products p ON p.id = b.product_id
WHERE p.id IS NULL
UNION ALL SELECT 'orphan_fk', 'technicians.user_id', COUNT(*)
FROM public.technicians t
LEFT JOIN public.users u ON u.id = t.user_id
WHERE u.id IS NULL
UNION ALL SELECT 'orphan_fk', 'service_orders.technician_id', COUNT(*)
FROM public.service_orders o
LEFT JOIN public.technicians t ON t.id = o.technician_id
WHERE o.technician_id IS NOT NULL AND t.id IS NULL
UNION ALL SELECT 'orphan_fk', 'service_orders.created_by_user_id', COUNT(*)
FROM public.service_orders o
LEFT JOIN public.users u ON u.id = o.created_by_user_id
WHERE o.created_by_user_id IS NOT NULL AND u.id IS NULL
UNION ALL SELECT 'orphan_fk', 'service_order_photos.order_id', COUNT(*)
FROM public.service_order_photos p
LEFT JOIN public.service_orders o ON o.id = p.order_id
WHERE o.id IS NULL
UNION ALL SELECT 'orphan_fk', 'notifications.user_id', COUNT(*)
FROM public.notifications n
LEFT JOIN public.users u ON u.id = n.user_id
WHERE u.id IS NULL
UNION ALL SELECT 'orphan_fk', 'notifications.related_order_id', COUNT(*)
FROM public.notifications n
LEFT JOIN public.service_orders o ON o.id = n.related_order_id
WHERE n.related_order_id IS NOT NULL AND o.id IS NULL;

SELECT 'identity_health' AS check_type, 'users.id_has_identity' AS relationship,
  CASE WHEN identity_generation IS NULL THEN 0 ELSE 1 END AS value
FROM information_schema.columns
WHERE table_schema = 'public' AND table_name = 'users' AND column_name = 'id'
UNION ALL SELECT 'identity_health', 'products.id_has_identity',
  CASE WHEN identity_generation IS NULL THEN 0 ELSE 1 END
FROM information_schema.columns
WHERE table_schema = 'public' AND table_name = 'products' AND column_name = 'id'
UNION ALL SELECT 'identity_health', 'service_orders.id_has_identity',
  CASE WHEN identity_generation IS NULL THEN 0 ELSE 1 END
FROM information_schema.columns
WHERE table_schema = 'public' AND table_name = 'service_orders' AND column_name = 'id'
UNION ALL SELECT 'identity_health', 'technicians.id_has_identity',
  CASE WHEN identity_generation IS NULL THEN 0 ELSE 1 END
FROM information_schema.columns
WHERE table_schema = 'public' AND table_name = 'technicians' AND column_name = 'id';

SELECT 'auto_id_health' AS check_type, 'users.id_has_identity_or_sequence' AS relationship,
  CASE
    WHEN identity_generation IS NOT NULL THEN 1
    WHEN column_default LIKE 'nextval(%' THEN 1
    WHEN pg_get_serial_sequence('public.users', 'id') IS NOT NULL THEN 1
    ELSE 0
  END AS value
FROM information_schema.columns
WHERE table_schema = 'public' AND table_name = 'users' AND column_name = 'id'
UNION ALL SELECT 'auto_id_health', 'products.id_has_identity_or_sequence',
  CASE
    WHEN identity_generation IS NOT NULL THEN 1
    WHEN column_default LIKE 'nextval(%' THEN 1
    WHEN pg_get_serial_sequence('public.products', 'id') IS NOT NULL THEN 1
    ELSE 0
  END
FROM information_schema.columns
WHERE table_schema = 'public' AND table_name = 'products' AND column_name = 'id'
UNION ALL SELECT 'auto_id_health', 'service_orders.id_has_identity_or_sequence',
  CASE
    WHEN identity_generation IS NOT NULL THEN 1
    WHEN column_default LIKE 'nextval(%' THEN 1
    WHEN pg_get_serial_sequence('public.service_orders', 'id') IS NOT NULL THEN 1
    ELSE 0
  END
FROM information_schema.columns
WHERE table_schema = 'public' AND table_name = 'service_orders' AND column_name = 'id'
UNION ALL SELECT 'auto_id_health', 'technicians.id_has_identity_or_sequence',
  CASE
    WHEN identity_generation IS NOT NULL THEN 1
    WHEN column_default LIKE 'nextval(%' THEN 1
    WHEN pg_get_serial_sequence('public.technicians', 'id') IS NOT NULL THEN 1
    ELSE 0
  END
FROM information_schema.columns
WHERE table_schema = 'public' AND table_name = 'technicians' AND column_name = 'id';

SELECT 'sequence_position' AS check_type, 'users.id_sequence_after_max' AS relationship,
  CASE
    WHEN pg_get_serial_sequence('public.users', 'id') IS NULL THEN 0
    WHEN (
      SELECT last_value
      FROM pg_sequences
      WHERE schemaname = 'public'
        AND sequencename = split_part(pg_get_serial_sequence('public.users', 'id'), '.', 2)
    ) >= (SELECT COALESCE(MAX(id), 0) FROM public.users) THEN 1
    ELSE 0
  END AS value
UNION ALL SELECT 'sequence_position', 'products.id_sequence_after_max',
  CASE
    WHEN pg_get_serial_sequence('public.products', 'id') IS NULL THEN 0
    WHEN (
      SELECT last_value
      FROM pg_sequences
      WHERE schemaname = 'public'
        AND sequencename = split_part(pg_get_serial_sequence('public.products', 'id'), '.', 2)
    ) >= (SELECT COALESCE(MAX(id), 0) FROM public.products) THEN 1
    ELSE 0
  END
UNION ALL SELECT 'sequence_position', 'service_orders.id_sequence_after_max',
  CASE
    WHEN pg_get_serial_sequence('public.service_orders', 'id') IS NULL THEN 0
    WHEN (
      SELECT last_value
      FROM pg_sequences
      WHERE schemaname = 'public'
        AND sequencename = split_part(pg_get_serial_sequence('public.service_orders', 'id'), '.', 2)
    ) >= (SELECT COALESCE(MAX(id), 0) FROM public.service_orders) THEN 1
    ELSE 0
  END
UNION ALL SELECT 'sequence_position', 'technicians.id_sequence_after_max',
  CASE
    WHEN pg_get_serial_sequence('public.technicians', 'id') IS NULL THEN 0
    WHEN (
      SELECT last_value
      FROM pg_sequences
      WHERE schemaname = 'public'
        AND sequencename = split_part(pg_get_serial_sequence('public.technicians', 'id'), '.', 2)
    ) >= (SELECT COALESCE(MAX(id), 0) FROM public.technicians) THEN 1
    ELSE 0
  END;
