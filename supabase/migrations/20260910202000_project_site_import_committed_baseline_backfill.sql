-- A previously committed import can predate the final commit wrapper when a
-- release stops after seed commit and before validation. Repair only those
-- mutable source targets whose own project-scoped import is already committed.
-- Configuration snapshots and all source provenance/status fields remain
-- immutable inputs to this one-time compatibility backfill.

update public.project_site_equipment_targets target
set baseline_unit_count = target.planned_unit_count
from public.project_site_imports source_import
where target.baseline_unit_count is null
  and source_import.id = target.source_import_id
  and source_import.project_id = target.project_id
  and source_import.status = 'committed';
