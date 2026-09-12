-- Imports committed after the configuration-domain migration must persist the
-- same stable equipment identity and operational baseline as its historical
-- backfill.  The legacy commit remains responsible for reconciliation,
-- revision/audit/idempotency/error behavior; this final wrapper only stamps
-- the source-target rows it has atomically committed.

alter function public.commit_project_site_import(
  bigint, uuid, bigint, text, integer, jsonb
) rename to commit_project_site_import_city_locked;

create or replace function public.commit_project_site_import(
  p_project_id bigint,
  p_import_id uuid,
  p_committed_by_user_id bigint,
  p_variance_reason text,
  p_expected_source_revision integer,
  p_actor jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_result jsonb;
  v_expected_target_count integer;
  v_updated_target_count integer;
begin
  -- This preserves the project/city locks and all legacy commit semantics.
  -- If it rejects a stale, expired, or already-committed preview, no source
  -- target row is touched by this wrapper.
  v_result := public.commit_project_site_import_city_locked(
    p_project_id,
    p_import_id,
    p_committed_by_user_id,
    p_variance_reason,
    p_expected_source_revision,
    p_actor
  );

  -- The legacy path marks sites missing before upserting current source rows.
  -- Keep source-target presence aligned with that authoritative site state;
  -- historical source_import_id is deliberately retained for missing rows.
  update public.project_site_equipment_targets target
  set source_presence_status = site.source_presence_status
  from public.project_sites site
  where target.project_id = p_project_id
    and site.project_id = target.project_id
    and site.id = target.project_site_id
    and target.source_presence_status is distinct from site.source_presence_status;

  -- The active import always carries the fixed source types.  Resolve their
  -- stable project-local identities and stamp a mutable operational baseline.
  -- This does not touch configuration_version_id or any immutable published
  -- snapshot; publishing a new configuration remains a separate command.
  select count(*)::integer * 2
  into v_expected_target_count
  from public.project_site_import_rows row_data
  where row_data.import_id = p_import_id;

  update public.project_site_equipment_targets target
  set equipment_type_id = equipment.id,
      baseline_unit_count = target.planned_unit_count,
      source_import_id = p_import_id,
      source_presence_status = 'present'
  from public.project_site_import_rows row_data
  join public.project_sites site
    on site.project_id = p_project_id
   and lower(btrim(site.site_code)) = lower(btrim(row_data.school_code))
  join public.project_equipment_types equipment
    on equipment.project_id = p_project_id
   and lower(btrim(equipment.code)) in ('window', 'split')
  where row_data.import_id = p_import_id
    and target.project_id = p_project_id
    and target.project_site_id = site.id
    and lower(btrim(target.equipment_type_code)) = lower(btrim(equipment.code));
  get diagnostics v_updated_target_count = row_count;

  if v_updated_target_count <> v_expected_target_count
     or exists (
       select 1
       from public.project_site_import_rows row_data
       cross join lateral (values ('window'::text), ('split'::text)) expected(code)
       left join public.project_sites site
         on site.project_id = p_project_id
        and lower(btrim(site.site_code)) = lower(btrim(row_data.school_code))
       left join public.project_site_equipment_targets target
         on target.project_id = p_project_id
        and target.project_site_id = site.id
        and lower(btrim(target.equipment_type_code)) = expected.code
       left join public.project_equipment_types equipment
         on equipment.project_id = p_project_id
        and equipment.id = target.equipment_type_id
        and lower(btrim(equipment.code)) = expected.code
       where row_data.import_id = p_import_id
         and (
           site.id is null
           or target.id is null
           or equipment.id is null
           or target.baseline_unit_count is distinct from target.planned_unit_count
           or target.source_import_id is distinct from p_import_id
           or target.source_presence_status is distinct from 'present'
         )
     ) then
    raise exception using errcode = '23514', message = 'PROJECT_SITE_IMPORT_BASELINE_PERSISTENCE_FAILED';
  end if;

  return v_result;
end;
$$;

alter function public.commit_project_site_import(bigint, uuid, bigint, text, integer, jsonb)
  owner to postgres;

-- The renamed implementation is internal-only, so backend callers cannot
-- bypass the baseline persistence boundary through its former public shape.
revoke all on function public.commit_project_site_import_city_locked(
  bigint, uuid, bigint, text, integer, jsonb
) from public, anon, authenticated, service_role;
revoke all on function public.commit_project_site_import(
  bigint, uuid, bigint, text, integer, jsonb
) from public, anon, authenticated;
grant execute on function public.commit_project_site_import(
  bigint, uuid, bigint, text, integer, jsonb
) to service_role;
