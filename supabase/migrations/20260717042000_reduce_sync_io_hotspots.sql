create index if not exists idx_service_orders_preferred_date
  on public.service_orders(preferred_date);

create index if not exists idx_internal_area_clusters_sort_order
  on public.internal_area_clusters(sort_order);

create index if not exists idx_import_jobs_zamil_active
  on public.import_jobs(created_at desc)
  where file_name like 'zamil-source-sync-%'
    and status in ('pending', 'processing');

create index if not exists idx_sync_runs_zamil_active
  on public.sync_runs(started_at desc)
  where source_id = 'zamil'
    and status in ('queued', 'running');

create index if not exists idx_sync_runs_zamil_completed_full
  on public.sync_runs(started_at desc)
  where source_id = 'zamil'
    and status = 'completed'
    and coalesce(metadata_json->>'syncMode', '') = 'full';
