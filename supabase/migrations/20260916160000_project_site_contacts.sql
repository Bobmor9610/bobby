-- The ops team's school registry source file carries three distinct school
-- contacts (engineer / supervisor / guard), not one. Extend project_sites
-- (and the import preview/commit pipeline that populates it) with dedicated
-- name/phone columns for each, alongside the existing contact_name/
-- contact_phone fields (kept as-is; not dropped). Also surface latitude,
-- longitude and every contact field through read_project_execution_sites so
-- the per-school workspace page and its PDF export can display them.

alter table public.project_sites
  add column engineer_name text not null default '',
  add column engineer_phone text not null default '',
  add column supervisor_name text not null default '',
  add column supervisor_phone text not null default '',
  add column guard_name text not null default '',
  add column guard_phone text not null default '';

alter table public.project_site_import_rows
  add column engineer_name text not null default '',
  add column engineer_phone text not null default '',
  add column supervisor_name text not null default '',
  add column supervisor_phone text not null default '',
  add column guard_name text not null default '',
  add column guard_phone text not null default '';


-- Preview (legacy worker): persist the 6 new fields alongside
-- contact_name/contact_phone. The public create_project_site_import_preview
-- wrapper (added in 20260909153000+) delegates here unchanged; only the
-- underlying row insert needs the new columns.
create or replace function public.create_project_site_import_preview_legacy(p_metadata jsonb, p_rows jsonb, p_issues jsonb)
 returns jsonb
 language plpgsql
 set search_path to ''
as $$
declare
  v_import_id uuid;
  v_project_id bigint;
  v_content_sha256 text;
  v_source_revision integer;
  v_valid_row_count integer;
  v_error_count integer;
  v_warning_count integer;
  v_added_count integer;
  v_updated_count integer;
  v_unchanged_count integer;
  v_missing_count integer;
  v_unique_school_count integer;
  v_window_unit_count integer;
  v_split_unit_count integer;
  v_requires_variance_reason boolean := false;
  v_area_reconciliation jsonb := '[]'::jsonb;
begin
  if jsonb_typeof(p_metadata) is distinct from 'object' then
    raise exception using errcode = '22023', message = 'IMPORT_METADATA_MUST_BE_OBJECT';
  end if;

  if jsonb_typeof(p_rows) is distinct from 'array' then
    raise exception using errcode = '22023', message = 'IMPORT_ROWS_MUST_BE_ARRAY';
  end if;

  if jsonb_array_length(p_rows) > 5000 then
    raise exception using errcode = '22023', message = 'IMPORT_ROW_LIMIT_EXCEEDED';
  end if;

  if jsonb_typeof(p_issues) is distinct from 'array' then
    raise exception using errcode = '22023', message = 'IMPORT_ISSUES_MUST_BE_ARRAY';
  end if;

  v_import_id := nullif(p_metadata->>'importId', '')::uuid;
  v_project_id := nullif(p_metadata->>'projectId', '')::bigint;
  v_content_sha256 := lower(nullif(p_metadata->>'contentSha256', ''));

  if v_import_id is null then
    raise exception using errcode = '22023', message = 'IMPORT_ID_REQUIRED';
  end if;

  if v_project_id is null then
    raise exception using errcode = '22023', message = 'PROJECT_ID_REQUIRED';
  end if;

  select source_revision into v_source_revision
  from public.projects
  where id = v_project_id
  for share;

  if not found then
    raise exception using errcode = 'P0002', message = 'PROJECT_NOT_FOUND';
  end if;

  update public.project_site_imports
  set status = 'expired'
  where project_id = v_project_id
    and status = 'preview'
    and expires_at <= now();

  if exists (
    select 1
    from public.project_site_imports committed_import
    where committed_import.project_id = v_project_id
      and committed_import.content_sha256 = v_content_sha256
      and committed_import.status = 'committed'
  ) then
    raise exception using errcode = '23505', message = 'PROJECT_SITE_IMPORT_HASH_ALREADY_COMMITTED';
  end if;

  if exists (
    select 1
    from public.project_site_imports active_import
    where active_import.project_id = v_project_id
      and active_import.content_sha256 = v_content_sha256
      and active_import.status = 'preview'
  ) then
    raise exception using errcode = '23505', message = 'PROJECT_SITE_IMPORT_PREVIEW_ALREADY_ACTIVE';
  end if;

  if exists (
    select 1
    from jsonb_to_recordset(p_rows) as r(
      "projectAreaId" bigint,
      "areaCode" text
    )
    left join public.project_areas a
      on a.id = r."projectAreaId"
     and a.project_id = v_project_id
     and lower(btrim(a.code)) = lower(btrim(r."areaCode"))
    where r."projectAreaId" is null
       or a.id is null
  ) then
    raise exception using errcode = '23503', message = 'PROJECT_AREA_OWNERSHIP_MISMATCH';
  end if;

  select
    jsonb_array_length(p_rows),
    count(*) filter (where issue.severity = 'error')::integer,
    count(*) filter (where issue.severity = 'warning')::integer
  into v_valid_row_count, v_error_count, v_warning_count
  from jsonb_to_recordset(p_issues) as issue(severity text);

  select
    count(distinct lower(btrim(row_data."schoolCode")))::integer,
    coalesce(sum(row_data."windowUnits"), 0)::integer,
    coalesce(sum(row_data."splitUnits"), 0)::integer
  into v_unique_school_count, v_window_unit_count, v_split_unit_count
  from jsonb_to_recordset(p_rows) as row_data(
    "schoolCode" text,
    "windowUnits" integer,
    "splitUnits" integer
  );

  insert into public.project_site_imports (
    id,
    project_id,
    file_name,
    content_sha256,
    status,
    source_revision,
    row_count,
    valid_row_count,
    error_count,
    warning_count,
    added_count,
    updated_count,
    unchanged_count,
    missing_count,
    unique_school_count,
    window_unit_count,
    split_unit_count,
    previewed_by_user_id,
    expires_at
  ) values (
    v_import_id,
    v_project_id,
    p_metadata->>'fileName',
    v_content_sha256,
    'preview',
    v_source_revision,
    coalesce(nullif(p_metadata->>'rowCount', '')::integer, v_valid_row_count),
    v_valid_row_count,
    v_error_count,
    v_warning_count,
    0,
    0,
    0,
    0,
    v_unique_school_count,
    v_window_unit_count,
    v_split_unit_count,
    nullif(p_metadata->>'previewedByUserId', '')::bigint,
    now() + interval '24 hours'
  );

  insert into public.project_site_import_rows (
    import_id,
    row_number,
    school_code,
    school_name,
    project_area_id,
    area_code,
    window_units,
    split_units,
    address,
    latitude,
    longitude,
    contact_name,
    contact_phone,
    engineer_name,
    engineer_phone,
    supervisor_name,
    supervisor_phone,
    guard_name,
    guard_phone,
    notes,
    row_fingerprint
  )
  select
    v_import_id,
    row_data."rowNumber",
    btrim(row_data."schoolCode"),
    row_data."schoolName",
    row_data."projectAreaId",
    row_data."areaCode",
    row_data."windowUnits",
    row_data."splitUnits",
    coalesce(row_data.address, ''),
    row_data.latitude,
    row_data.longitude,
    coalesce(row_data."contactName", ''),
    coalesce(row_data."contactPhone", ''),
    coalesce(row_data."engineerName", ''),
    coalesce(row_data."engineerPhone", ''),
    coalesce(row_data."supervisorName", ''),
    coalesce(row_data."supervisorPhone", ''),
    coalesce(row_data."guardName", ''),
    coalesce(row_data."guardPhone", ''),
    coalesce(row_data.notes, ''),
    row_data."rowFingerprint"
  from jsonb_to_recordset(p_rows) as row_data(
    "rowNumber" integer,
    "schoolCode" text,
    "schoolName" text,
    "projectAreaId" bigint,
    "areaCode" text,
    "windowUnits" integer,
    "splitUnits" integer,
    address text,
    latitude numeric(9,6),
    longitude numeric(9,6),
    "contactName" text,
    "contactPhone" text,
    "engineerName" text,
    "engineerPhone" text,
    "supervisorName" text,
    "supervisorPhone" text,
    "guardName" text,
    "guardPhone" text,
    notes text,
    "rowFingerprint" text
  );

  insert into public.project_site_import_issues (
    import_id,
    row_number,
    severity,
    code,
    field_name,
    message,
    safe_value
  )
  select
    v_import_id,
    issue."rowNumber",
    issue.severity,
    issue.code,
    coalesce(issue."fieldName", ''),
    issue.message,
    coalesce(issue."safeValue", '')
  from jsonb_to_recordset(p_issues) as issue(
    "rowNumber" integer,
    severity text,
    code text,
    "fieldName" text,
    message text,
    "safeValue" text
  );

  select
    count(*) filter (where site.id is null)::integer,
    count(*) filter (
      where site.id is not null
        and (
          site.source_fingerprint is distinct from row_data.row_fingerprint
          or site.source_presence_status is distinct from 'present'
        )
    )::integer,
    count(*) filter (
      where site.id is not null
        and site.source_fingerprint is not distinct from row_data.row_fingerprint
        and site.source_presence_status is not distinct from 'present'
    )::integer
  into v_added_count, v_updated_count, v_unchanged_count
  from public.project_site_import_rows row_data
  left join public.project_sites site
    on site.project_id = v_project_id
   and lower(btrim(site.site_code)) = lower(btrim(row_data.school_code))
  where row_data.import_id = v_import_id;

  select count(*)::integer into v_missing_count
  from public.project_sites site
  where site.project_id = v_project_id
    and not exists (
      select 1
      from public.project_site_import_rows row_data
      where row_data.import_id = v_import_id
        and lower(btrim(row_data.school_code)) = lower(btrim(site.site_code))
    );

  with imported_area_totals as (
    select
      row_data.project_area_id,
      coalesce(sum(row_data.window_units), 0)::bigint as window_units,
      coalesce(sum(row_data.split_units), 0)::bigint as split_units
    from public.project_site_import_rows row_data
    where row_data.import_id = v_import_id
    group by row_data.project_area_id
  ),
  planned_area_totals as (
    select
      target.project_area_id,
      coalesce(sum(target.unit_count) filter (
        where lower(btrim(target.equipment_type_code)) = 'window'
      ), 0)::bigint as window_units,
      coalesce(sum(target.unit_count) filter (
        where lower(btrim(target.equipment_type_code)) = 'split'
      ), 0)::bigint as split_units
    from public.project_area_targets target
    where target.project_id = v_project_id
      and lower(btrim(target.equipment_type_code)) in ('window', 'split')
    group by target.project_area_id
  ),
  relevant_area_totals as (
    select
      coalesce(imported.project_area_id, planned.project_area_id) as project_area_id,
      coalesce(imported.window_units, 0)::integer as imported_window_units,
      coalesce(imported.split_units, 0)::integer as imported_split_units,
      coalesce(planned.window_units, 0)::integer as planned_window_units,
      coalesce(planned.split_units, 0)::integer as planned_split_units
    from imported_area_totals imported
    full join planned_area_totals planned
      on planned.project_area_id = imported.project_area_id
  ),
  reconciled_areas as (
    select
      area.id as project_area_id,
      area.code as area_code,
      area.name as area_name,
      area.sort_order,
      totals.imported_window_units,
      totals.imported_split_units,
      totals.planned_window_units,
      totals.planned_split_units,
      totals.imported_window_units - totals.planned_window_units as window_unit_delta,
      totals.imported_split_units - totals.planned_split_units as split_unit_delta
    from relevant_area_totals totals
    join public.project_areas area
      on area.id = totals.project_area_id
     and area.project_id = v_project_id
  )
  select
    coalesce(
      jsonb_agg(
        jsonb_build_object(
          'projectAreaId', area.project_area_id,
          'areaCode', area.area_code,
          'areaName', area.area_name,
          'importedWindowUnitCount', area.imported_window_units,
          'importedSplitUnitCount', area.imported_split_units,
          'plannedWindowUnitCount', area.planned_window_units,
          'plannedSplitUnitCount', area.planned_split_units,
          'windowUnitDelta', area.window_unit_delta,
          'splitUnitDelta', area.split_unit_delta,
          'status', case when area.window_unit_delta <> 0 or area.split_unit_delta <> 0
            then 'mismatch' else 'match' end
        ) order by area.sort_order, area.project_area_id
      ),
      '[]'::jsonb
    ),
    coalesce(bool_or(area.window_unit_delta <> 0 or area.split_unit_delta <> 0), false)
  into v_area_reconciliation, v_requires_variance_reason
  from reconciled_areas area;

  update public.project_site_imports
  set added_count = v_added_count,
      updated_count = v_updated_count,
      unchanged_count = v_unchanged_count,
      missing_count = v_missing_count
  where id = v_import_id;

  return jsonb_build_object(
    'importId', v_import_id,
    'projectId', v_project_id,
    'status', 'preview',
    'sourceRevision', v_source_revision,
    'rowCount', coalesce(nullif(p_metadata->>'rowCount', '')::integer, v_valid_row_count),
    'validRowCount', v_valid_row_count,
    'errorCount', v_error_count,
    'warningCount', v_warning_count,
    'addedCount', v_added_count,
    'updatedCount', v_updated_count,
    'unchangedCount', v_unchanged_count,
    'missingCount', v_missing_count,
    'uniqueSchoolCount', v_unique_school_count,
    'windowUnitCount', v_window_unit_count,
    'splitUnitCount', v_split_unit_count,
    'requiresVarianceReason', v_requires_variance_reason,
    'areaReconciliation', v_area_reconciliation
  );
end;
$$;

-- Commit (legacy worker): upsert the 6 new fields into project_sites
-- alongside contact_name/contact_phone. The public commit_project_site_import
-- wrapper and its city-locked/city-validated intermediaries (added in
-- 20260909153000..20260910200000) delegate here unchanged.
create or replace function public.commit_project_site_import_legacy(p_project_id bigint, p_import_id uuid, p_committed_by_user_id bigint, p_variance_reason text, p_expected_source_revision integer, p_actor jsonb)
 returns jsonb
 language plpgsql
 set search_path to ''
as $$
declare
  v_current_revision integer;
  v_new_revision integer;
  v_project_name text;
  v_import public.project_site_imports%rowtype;
  v_has_area_variance boolean;
  v_added_count integer;
  v_updated_count integer;
  v_unchanged_count integer;
  v_missing_count integer;
  v_valid_row_count integer;
  v_unique_school_count integer;
  v_window_unit_count integer;
  v_split_unit_count integer;
  v_variance_reason_length integer;
begin
  select source_revision into v_current_revision
  from public.projects
  where id = p_project_id
  for update;

  if not found then
    raise exception using errcode = 'P0002', message = 'PROJECT_NOT_FOUND';
  end if;

  if v_current_revision is distinct from p_expected_source_revision then
    raise exception using errcode = '40001', message = 'PROJECT_SOURCE_REVISION_CONFLICT';
  end if;

  select * into v_import
  from public.project_site_imports
  where id = p_import_id
    and project_id = p_project_id
  for update;

  if not found then
    raise exception using errcode = 'P0002', message = 'PROJECT_SITE_IMPORT_NOT_FOUND';
  end if;

  if v_import.status <> 'preview' then
    raise exception using errcode = '55000', message = 'PROJECT_SITE_IMPORT_NOT_PREVIEW';
  end if;

  if v_import.expires_at <= now() then
    raise exception using errcode = '55000', message = 'PROJECT_SITE_IMPORT_EXPIRED';
  end if;

  if v_import.error_count > 0 then
    raise exception using errcode = '22000', message = 'PROJECT_SITE_IMPORT_HAS_ERRORS';
  end if;

  if v_import.source_revision is distinct from p_expected_source_revision then
    raise exception using errcode = '40001', message = 'PROJECT_SOURCE_REVISION_CONFLICT';
  end if;

  if exists (
    select 1
    from public.project_site_imports committed_import
    where committed_import.project_id = p_project_id
      and committed_import.content_sha256 = v_import.content_sha256
      and committed_import.status = 'committed'
      and committed_import.id <> p_import_id
  ) then
    raise exception using errcode = '23505', message = 'PROJECT_SITE_IMPORT_HASH_ALREADY_COMMITTED';
  end if;

  if exists (
    select 1
    from public.project_site_import_rows row_data
    left join public.project_areas area
      on area.id = row_data.project_area_id
     and area.project_id = p_project_id
     and lower(btrim(area.code)) = lower(btrim(row_data.area_code))
    where row_data.import_id = p_import_id
      and area.id is null
  ) then
    raise exception using errcode = '23503', message = 'PROJECT_AREA_OWNERSHIP_MISMATCH';
  end if;

  with imported_area_totals as (
    select
      row_data.project_area_id,
      coalesce(sum(row_data.window_units), 0)::bigint as window_units,
      coalesce(sum(row_data.split_units), 0)::bigint as split_units
    from public.project_site_import_rows row_data
    where row_data.import_id = p_import_id
    group by row_data.project_area_id
  ),
  planned_area_totals as (
    select
      target.project_area_id,
      coalesce(sum(target.unit_count) filter (
        where lower(btrim(target.equipment_type_code)) = 'window'
      ), 0)::bigint as window_units,
      coalesce(sum(target.unit_count) filter (
        where lower(btrim(target.equipment_type_code)) = 'split'
      ), 0)::bigint as split_units
    from public.project_area_targets target
    where target.project_id = p_project_id
      and lower(btrim(target.equipment_type_code)) in ('window', 'split')
    group by target.project_area_id
  )
  select exists (
    select 1
    from imported_area_totals imported
    full join planned_area_totals planned
      on planned.project_area_id = imported.project_area_id
    where coalesce(imported.window_units, 0) <> coalesce(planned.window_units, 0)
       or coalesce(imported.split_units, 0) <> coalesce(planned.split_units, 0)
  ) into v_has_area_variance;

  v_variance_reason_length := char_length(btrim(coalesce(p_variance_reason, '')));
  if (v_variance_reason_length between 1 and 9)
     or (v_has_area_variance and v_variance_reason_length < 10) then
    raise exception using errcode = '22023', message = 'PROJECT_SITE_IMPORT_VARIANCE_REASON_REQUIRED';
  end if;

  select
    count(*) filter (where site.id is null)::integer,
    count(*) filter (
      where site.id is not null
        and (
          site.source_fingerprint is distinct from row_data.row_fingerprint
          or site.source_presence_status is distinct from 'present'
        )
    )::integer,
    count(*) filter (
      where site.id is not null
        and site.source_fingerprint is not distinct from row_data.row_fingerprint
        and site.source_presence_status is not distinct from 'present'
    )::integer
  into v_added_count, v_updated_count, v_unchanged_count
  from public.project_site_import_rows row_data
  left join public.project_sites site
    on site.project_id = p_project_id
   and lower(btrim(site.site_code)) = lower(btrim(row_data.school_code))
  where row_data.import_id = p_import_id;

  select count(*)::integer into v_missing_count
  from public.project_sites site
  where site.project_id = p_project_id
    and not exists (
      select 1
      from public.project_site_import_rows row_data
      where row_data.import_id = p_import_id
        and lower(btrim(row_data.school_code)) = lower(btrim(site.site_code))
    );

  select
    count(*)::integer,
    count(distinct lower(btrim(row_data.school_code)))::integer,
    coalesce(sum(row_data.window_units), 0)::integer,
    coalesce(sum(row_data.split_units), 0)::integer
  into
    v_valid_row_count,
    v_unique_school_count,
    v_window_unit_count,
    v_split_unit_count
  from public.project_site_import_rows row_data
  where row_data.import_id = p_import_id;

  v_new_revision := v_current_revision + 1;

  update public.project_sites
  set source_presence_status = 'missing_from_latest',
      source_revision = v_current_revision + 1
  where project_id = p_project_id;

  insert into public.project_sites (
    project_id, project_area_id, site_code, site_type, name, address,
    latitude, longitude, contact_name, contact_phone,
    engineer_name, engineer_phone, supervisor_name, supervisor_phone,
    guard_name, guard_phone, notes,
    status, last_seen_import_id, source_presence_status, source_fingerprint,
    source_revision
  )
  select p_project_id, r.project_area_id, r.school_code, 'school', r.school_name,
         r.address, r.latitude, r.longitude, r.contact_name, r.contact_phone,
         r.engineer_name, r.engineer_phone, r.supervisor_name, r.supervisor_phone,
         r.guard_name, r.guard_phone, r.notes,
         'active', p_import_id, 'present', r.row_fingerprint, v_current_revision + 1
  from public.project_site_import_rows r
  where r.import_id = p_import_id
  on conflict (project_id, lower(btrim(site_code))) do update
  set project_area_id = excluded.project_area_id,
      name = excluded.name,
      address = excluded.address,
      latitude = excluded.latitude,
      longitude = excluded.longitude,
      contact_name = excluded.contact_name,
      contact_phone = excluded.contact_phone,
      engineer_name = excluded.engineer_name,
      engineer_phone = excluded.engineer_phone,
      supervisor_name = excluded.supervisor_name,
      supervisor_phone = excluded.supervisor_phone,
      guard_name = excluded.guard_name,
      guard_phone = excluded.guard_phone,
      notes = excluded.notes,
      last_seen_import_id = excluded.last_seen_import_id,
      source_presence_status = 'present',
      source_fingerprint = excluded.source_fingerprint,
      source_revision = excluded.source_revision;

  insert into public.project_site_equipment_targets (
    project_id,
    project_site_id,
    equipment_type_code,
    planned_unit_count,
    source_import_id
  )
  select
    p_project_id,
    site.id,
    equipment.equipment_type_code,
    equipment.planned_unit_count,
    p_import_id
  from public.project_site_import_rows row_data
  join public.project_sites site
    on site.project_id = p_project_id
   and lower(btrim(site.site_code)) = lower(btrim(row_data.school_code))
  cross join lateral (
    values
      ('window'::text, row_data.window_units),
      ('split'::text, row_data.split_units)
  ) as equipment(equipment_type_code, planned_unit_count)
  where row_data.import_id = p_import_id
  on conflict (project_site_id, equipment_type_code) do update
  set project_id = excluded.project_id,
      planned_unit_count = excluded.planned_unit_count,
      source_import_id = excluded.source_import_id;

  update public.projects
  set source_revision = v_new_revision
  where id = p_project_id;

  update public.project_site_imports
  set status = 'committed',
      source_revision = v_new_revision,
      valid_row_count = v_valid_row_count,
      error_count = 0,
      added_count = v_added_count,
      updated_count = v_updated_count,
      unchanged_count = v_unchanged_count,
      missing_count = v_missing_count,
      unique_school_count = v_unique_school_count,
      window_unit_count = v_window_unit_count,
      split_unit_count = v_split_unit_count,
      variance_reason = coalesce(p_variance_reason, ''),
      committed_by_user_id = p_committed_by_user_id,
      committed_at = now()
  where id = p_import_id;

  select name into v_project_name
  from public.projects
  where id = p_project_id;

  insert into public.audit_logs (
    event_type,
    actor_user_id,
    actor_name,
    actor_email,
    actor_role,
    target_type,
    target_id,
    target_label,
    action,
    before_json,
    after_json,
    metadata_json,
    ip_address,
    user_agent
  ) values (
    'project_school_import',
    p_committed_by_user_id,
    coalesce(p_actor->>'name', ''),
    coalesce(p_actor->>'email', ''),
    coalesce(p_actor->>'role', ''),
    'project',
    p_project_id::text,
    coalesce(v_project_name, p_project_id::text),
    'project_school_import_committed',
    '{}'::jsonb,
    '{}'::jsonb,
    jsonb_build_object(
      'rowCount', v_import.row_count,
      'validRowCount', v_valid_row_count,
      'warningCount', v_import.warning_count,
      'addedCount', v_added_count,
      'updatedCount', v_updated_count,
      'unchangedCount', v_unchanged_count,
      'missingCount', v_missing_count,
      'uniqueSchoolCount', v_unique_school_count,
      'windowUnitCount', v_window_unit_count,
      'splitUnitCount', v_split_unit_count
    ),
    coalesce(p_actor->>'ipAddress', ''),
    coalesce(p_actor->>'userAgent', '')
  );

  return jsonb_build_object(
    'importId', p_import_id,
    'projectId', p_project_id,
    'status', 'committed',
    'sourceRevision', v_new_revision,
    'addedCount', v_added_count,
    'updatedCount', v_updated_count,
    'unchangedCount', v_unchanged_count,
    'missingCount', v_missing_count,
    'uniqueSchoolCount', v_unique_school_count,
    'windowUnitCount', v_window_unit_count,
    'splitUnitCount', v_split_unit_count
  );
end;
$$;


-- Surface latitude/longitude and all contact fields (existing + new) through
-- the execution-sites reader that backs the per-school workspace page.
create or replace function public.read_project_execution_sites(
  p_project_id bigint,
  p_site_id bigint default null,
  p_area_id bigint default null,
  p_team_ids bigint[] default null,
  p_stage text default '',
  p_query text default '',
  p_city_code text default '',
  p_limit integer default 50,
  p_offset bigint default 0
)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_stage text := btrim(coalesce(p_stage, ''));
  v_query text := left(btrim(coalesce(p_query, '')), 120);
  v_city_code text := lower(btrim(coalesce(p_city_code, '')));
  v_limit integer := least(100, greatest(1, coalesce(p_limit, 50)));
  v_offset bigint := least(100000, greatest(0, coalesce(p_offset, 0)));
  v_result jsonb;
begin
  if coalesce(p_project_id, 0) <= 0
    or (p_site_id is not null and p_site_id <= 0)
    or (p_area_id is not null and p_area_id <= 0)
    or cardinality(p_team_ids) > 1000
    or exists (select 1 from unnest(coalesce(p_team_ids, '{}'::bigint[])) team_id where team_id is null or team_id <= 0)
    or v_stage not in ('', 'unassigned', 'assigned', 'delivered', 'installed', 'correction_required', 'inspected', 'closed')
    or (v_city_code <> '' and v_city_code !~ '^[a-z0-9][a-z0-9_-]{0,79}$') then
    raise exception 'INVALID_PROJECT_EXECUTION_READ_SCOPE' using errcode = '22023';
  end if;

  with base_sites as materialized (
    select
      site.id,
      site.project_id,
      site.project_area_id,
      site.site_code,
      site.name,
      site.address,
      site.latitude,
      site.longitude,
      site.status,
      site.source_presence_status,
      coalesce(site.education_office, '') as education_office,
      coalesce(site.contact_name, '') as contact_name,
      coalesce(site.contact_phone, '') as contact_phone,
      coalesce(site.engineer_name, '') as engineer_name,
      coalesce(site.engineer_phone, '') as engineer_phone,
      coalesce(site.supervisor_name, '') as supervisor_name,
      coalesce(site.supervisor_phone, '') as supervisor_phone,
      coalesce(site.guard_name, '') as guard_name,
      coalesce(site.guard_phone, '') as guard_phone,
      project_city.city_code,
      operational_city.name_ar as city_name_ar,
      operational_city.name_en as city_name_en,
      execution.id as execution_id,
      execution.team_id,
      execution.assigned_user_id,
      execution.stage as execution_stage,
      execution.version as execution_version,
      execution.assigned_at,
      execution.delivered_at,
      execution.installed_at,
      execution.inspected_at,
      execution.closed_at,
      execution.correction_reason,
      execution.correction_requested_at,
      execution.updated_at as execution_updated_at,
      assigned_user.name as assigned_user_name,
      assigned_user.email as assigned_user_email,
      assigned_user.status as assigned_user_status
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
    left join public.users assigned_user
      on assigned_user.id = execution.assigned_user_id
    where site.project_id = p_project_id
      and site.site_type = 'school'
      and site.status = 'active'
      and site.source_presence_status = 'present'
      and (p_site_id is null or site.id = p_site_id)
      and (p_area_id is null or site.project_area_id = p_area_id)
      and (p_team_ids is null or execution.team_id = any(p_team_ids))
      and (v_city_code = '' or project_city.city_code = v_city_code)
      and (
        v_query = ''
        or site.site_code ilike '%' || v_query || '%'
        or site.name ilike '%' || v_query || '%'
      )
  ),
  filtered_sites as materialized (
    select *
    from base_sites
    where v_stage = ''
       or (v_stage = 'unassigned' and (execution_id is null or execution_stage = 'unassigned'))
       or (v_stage <> 'unassigned' and execution_stage = v_stage)
  ),
  stage_counts as (
    select jsonb_build_object(
      'unassigned', count(*) filter (where execution_id is null or execution_stage = 'unassigned'),
      'assigned', count(*) filter (where execution_stage = 'assigned'),
      'delivered', count(*) filter (where execution_stage = 'delivered'),
      'installed', count(*) filter (where execution_stage = 'installed'),
      'correction_required', count(*) filter (where execution_stage = 'correction_required'),
      'inspected', count(*) filter (where execution_stage = 'inspected'),
      'closed', count(*) filter (where execution_stage = 'closed')
    ) as value,
    count(*) filter (where installed_at is not null and installed_at::date = current_date) as installed_today
    from base_sites
  ),
  paged_sites as (
    select *
    from filtered_sites
    order by name asc nulls last, id asc
    limit v_limit offset v_offset
  )
  select jsonb_build_object(
    'rows', page_rows.value,
    'stageCounts', stage_counts.value,
    'installedToday', stage_counts.installed_today,
    'page', jsonb_build_object('limit', v_limit, 'offset', v_offset, 'total', (select count(*) from filtered_sites))
  ) into v_result
  from stage_counts
  cross join lateral (
    select coalesce(jsonb_agg(jsonb_build_object(
      'id', paged.id,
      'project_id', paged.project_id,
      'project_area_id', paged.project_area_id,
      'site_code', paged.site_code,
      'name', paged.name,
      'address', paged.address,
      'latitude', paged.latitude,
      'longitude', paged.longitude,
      'status', paged.status,
      'source_presence_status', paged.source_presence_status,
      'education_office', paged.education_office,
      'contact_name', paged.contact_name,
      'contact_phone', paged.contact_phone,
      'engineer_name', paged.engineer_name,
      'engineer_phone', paged.engineer_phone,
      'supervisor_name', paged.supervisor_name,
      'supervisor_phone', paged.supervisor_phone,
      'guard_name', paged.guard_name,
      'guard_phone', paged.guard_phone,
      'project_area_cities', jsonb_build_object(
        'city_code', coalesce(paged.city_code, ''),
        'operational_cities', jsonb_build_object('code', coalesce(paged.city_code, ''), 'name_ar', coalesce(paged.city_name_ar, ''), 'name_en', coalesce(paged.city_name_en, ''))
      ),
      'project_site_equipment_targets', (
        select coalesce(jsonb_agg(jsonb_build_object(
          'equipment_type_id', target.equipment_type_id,
          'equipment_type_code', target.equipment_type_code,
          'planned_unit_count', target.planned_unit_count,
          'baseline_unit_count', target.baseline_unit_count,
          'project_equipment_types', jsonb_build_object('code', coalesce(equipment.code, ''), 'name_ar', coalesce(equipment.name_ar, ''), 'name_en', coalesce(equipment.name_en, ''), 'unit_name', coalesce(equipment.unit_name, ''))
        ) order by target.equipment_type_id), '[]'::jsonb)
        from public.project_site_equipment_targets target
        left join public.project_equipment_types equipment
          on equipment.project_id = target.project_id and equipment.id = target.equipment_type_id
        where target.project_site_id = paged.id and target.project_id = paged.project_id
      ),
      'execution', case when paged.execution_id is null then null else jsonb_build_object(
        'id', paged.execution_id,
        'team_id', paged.team_id,
        'assigned_user_id', paged.assigned_user_id,
        'stage', paged.execution_stage,
        'version', paged.execution_version,
        'assigned_at', paged.assigned_at,
        'delivered_at', paged.delivered_at,
        'installed_at', paged.installed_at,
        'inspected_at', paged.inspected_at,
        'closed_at', paged.closed_at,
        'correction_reason', paged.correction_reason,
        'correction_requested_at', paged.correction_requested_at,
        'updated_at', paged.execution_updated_at,
        'users', case when paged.assigned_user_id is null then null else jsonb_build_object('id', paged.assigned_user_id, 'name', coalesce(paged.assigned_user_name, ''), 'email', coalesce(paged.assigned_user_email, ''), 'status', coalesce(paged.assigned_user_status, '')) end
      ) end,
      'equipment', (
        select coalesce(jsonb_agg(jsonb_build_object(
          'equipment_type_id', actual.equipment_type_id,
          'baseline_unit_count', actual.baseline_unit_count,
          'delivered_unit_count', actual.delivered_unit_count,
          'installed_unit_count', actual.installed_unit_count,
          'accepted_unit_count', actual.accepted_unit_count,
          'version', actual.version,
          'project_equipment_types', jsonb_build_object('code', coalesce(equipment.code, ''), 'name_ar', coalesce(equipment.name_ar, ''), 'name_en', coalesce(equipment.name_en, ''), 'unit_name', coalesce(equipment.unit_name, ''))
        ) order by actual.equipment_type_id), '[]'::jsonb)
        from public.project_site_equipment_executions actual
        left join public.project_equipment_types equipment
          on equipment.project_id = actual.project_id and equipment.id = actual.equipment_type_id
        where actual.project_site_id = paged.id
          and actual.project_id = paged.project_id
          and actual.execution_id = paged.execution_id
      )
    ) order by paged.name asc nulls last, paged.id asc), '[]'::jsonb) as value
    from paged_sites paged
  ) page_rows;

  return v_result;
end;
$$;

revoke all on function public.read_project_execution_sites(bigint, bigint, bigint, bigint[], text, text, text, integer, bigint)
  from public, anon, authenticated;
grant execute on function public.read_project_execution_sites(bigint, bigint, bigint, bigint[], text, text, text, integer, bigint)
  to service_role;
