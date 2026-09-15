-- Adds an optional installed-date range filter to the full-project
-- installation report (and its .xlsx export), so a customer can request a
-- report scoped to schools installed within a given window. A school is
-- "in range" when it has an installed date and that date falls within
-- [p_installed_from, p_installed_to]; schools with no installed date are
-- excluded whenever either bound is supplied. New trailing params default
-- to null, preserving every existing caller. Body-only replace (plus the
-- two new trailing params) of the function from
-- 20260915090000_project_customer_installation_report.sql.

create or replace function public.read_project_customer_installation_report(
  p_project_id bigint,
  p_customer_user_id bigint,
  p_installed_from date default null,
  p_installed_to date default null
)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_can_view_evidence boolean;
  v_result jsonb;
begin
  if coalesce(p_project_id, 0) <= 0 or coalesce(p_customer_user_id, 0) <= 0
    or (p_installed_from is not null and p_installed_to is not null and p_installed_from > p_installed_to) then
    raise exception 'INVALID_PROJECT_CUSTOMER_READ_SCOPE' using errcode = '22023';
  end if;

  select access.can_view_evidence
  into v_can_view_evidence
  from public.project_customer_access access
  where access.project_id = p_project_id
    and access.user_id = p_customer_user_id
    and access.status = 'active';

  if not found then
    raise exception 'PROJECT_CUSTOMER_ACCESS_REQUIRED' using errcode = '42501';
  end if;

  v_can_view_evidence := coalesce(v_can_view_evidence, false);

  with base_sites as materialized (
    select
      site.id,
      site.site_code,
      site.name as school_name,
      site.project_area_id,
      coalesce(site.education_office, '') as education_office,
      project_city.city_code,
      operational_city.name_ar as city_name_ar,
      operational_city.name_en as city_name_en,
      execution.stage,
      execution.assigned_at,
      execution.delivered_at,
      execution.installed_at,
      execution.inspected_at,
      execution.closed_at
    from public.project_sites site
    join public.project_site_imports committed_import
      on committed_import.id = site.last_seen_import_id
     and committed_import.project_id = site.project_id
     and committed_import.status = 'committed'
    left join public.project_area_cities project_city
      on project_city.id = site.project_area_city_id
     and project_city.project_id = site.project_id
     and project_city.project_area_id = site.project_area_id
    left join public.operational_cities operational_city
      on operational_city.code = project_city.city_code
    left join public.project_site_executions execution
      on execution.project_id = site.project_id
     and execution.project_site_id = site.id
    where site.project_id = p_project_id
      and site.site_type = 'school'
      and site.status = 'active'
      and site.source_presence_status = 'present'
      and (
        (p_installed_from is null and p_installed_to is null)
        or (
          execution.installed_at is not null
          and (p_installed_from is null or execution.installed_at::date >= p_installed_from)
          and (p_installed_to is null or execution.installed_at::date <= p_installed_to)
        )
      )
  ),
  equipment as materialized (
    select
      equipment.project_site_id,
      type.code,
      type.name_ar,
      type.name_en,
      equipment.baseline_unit_count,
      equipment.delivered_unit_count,
      equipment.installed_unit_count,
      equipment.accepted_unit_count,
      equipment.installed_at
    from public.project_site_equipment_executions equipment
    join public.project_equipment_types type
      on type.id = equipment.equipment_type_id
     and type.project_id = equipment.project_id
    where equipment.project_id = p_project_id
  ),
  evidence as materialized (
    select
      evt.project_site_id,
      evd.id,
      evd.file_name,
      evd.evidence_category
    from public.project_execution_events evt
    join public.project_execution_evidence evd
      on evd.event_id = evt.id
     and evd.project_id = evt.project_id
     and evd.visibility = 'client'
    where evt.project_id = p_project_id
  )
  select jsonb_build_object(
    'schools', coalesce(jsonb_agg(jsonb_build_object(
      'id', base.id,
      'schoolCode', base.site_code,
      'schoolName', base.school_name,
      'projectAreaId', base.project_area_id,
      'city', jsonb_build_object(
        'code', coalesce(base.city_code, ''),
        'nameAr', coalesce(base.city_name_ar, ''),
        'nameEn', coalesce(base.city_name_en, '')
      ),
      'educationOffice', base.education_office,
      'execution', case when base.stage is null then null else jsonb_build_object(
        'stage', base.stage,
        'assignedAt', base.assigned_at,
        'deliveredAt', base.delivered_at,
        'installedAt', base.installed_at,
        'inspectedAt', base.inspected_at,
        'closedAt', base.closed_at
      ) end,
      'equipment', coalesce((
        select jsonb_agg(jsonb_build_object(
          'code', eq.code,
          'nameAr', eq.name_ar,
          'nameEn', eq.name_en,
          'baselineUnitCount', eq.baseline_unit_count,
          'deliveredUnitCount', eq.delivered_unit_count,
          'installedUnitCount', eq.installed_unit_count,
          'acceptedUnitCount', eq.accepted_unit_count,
          'installedAt', eq.installed_at
        ) order by eq.code)
        from equipment eq
        where eq.project_site_id = base.id
      ), '[]'::jsonb),
      'serialNumberEvidence', case when v_can_view_evidence then coalesce((
        select jsonb_agg(jsonb_build_object('id', ev.id, 'fileName', ev.file_name) order by ev.id)
        from evidence ev
        where ev.project_site_id = base.id and ev.evidence_category = 'serial_number'
      ), '[]'::jsonb) else '[]'::jsonb end,
      'installationEvidence', case when v_can_view_evidence then coalesce((
        select jsonb_agg(jsonb_build_object('id', ev.id, 'fileName', ev.file_name) order by ev.id)
        from evidence ev
        where ev.project_site_id = base.id and ev.evidence_category = 'installation'
      ), '[]'::jsonb) else '[]'::jsonb end,
      'oldUnitEvidence', case when v_can_view_evidence then coalesce((
        select jsonb_agg(jsonb_build_object('id', ev.id, 'fileName', ev.file_name) order by ev.id)
        from evidence ev
        where ev.project_site_id = base.id and ev.evidence_category = 'old_unit'
      ), '[]'::jsonb) else '[]'::jsonb end
    ) order by base.school_name asc nulls last, base.id asc), '[]'::jsonb)
  ) into v_result
  from base_sites base;

  return v_result;
end;
$$;

revoke all on function public.read_project_customer_installation_report(bigint, bigint, date, date) from public, anon, authenticated;
grant execute on function public.read_project_customer_installation_report(bigint, bigint, date, date) to service_role;

comment on function public.read_project_customer_installation_report(bigint, bigint, date, date)
  is 'Full-project, non-paginated per-school installation report for the customer portal: equipment by type with installed dates, category-split client-visible evidence, and an optional installed-date range filter.';
