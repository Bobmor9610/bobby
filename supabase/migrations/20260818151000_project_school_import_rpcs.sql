-- Atomic persistence boundary for project school import previews and commits.

-- Preview children are append-only after the preview RPC persists them. This
-- keeps commit validation, counters, and writes on one immutable row set.
revoke update on table public.project_site_import_rows
  from service_role;
revoke update on table public.project_site_import_issues
  from service_role;

create or replace function public.create_project_site_import_preview(
  p_metadata jsonb,
  p_rows jsonb,
  p_issues jsonb
)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_import_id uuid;
  v_project_id bigint;
  v_source_revision integer;
  v_valid_row_count integer;
  v_error_count integer;
  v_warning_count integer;
  v_unique_school_count integer;
  v_window_unit_count integer;
  v_split_unit_count integer;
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

  if v_import_id is null then
    raise exception using errcode = '22023', message = 'IMPORT_ID_REQUIRED';
  end if;

  if v_project_id is null then
    raise exception using errcode = '22023', message = 'PROJECT_ID_REQUIRED';
  end if;

  select source_revision into v_source_revision
  from public.projects
  where id = v_project_id;

  if not found then
    raise exception using errcode = 'P0002', message = 'PROJECT_NOT_FOUND';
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
    lower(p_metadata->>'contentSha256'),
    'preview',
    v_source_revision,
    coalesce(nullif(p_metadata->>'rowCount', '')::integer, v_valid_row_count),
    v_valid_row_count,
    v_error_count,
    v_warning_count,
    coalesce(nullif(p_metadata->>'addedCount', '')::integer, 0),
    coalesce(nullif(p_metadata->>'updatedCount', '')::integer, 0),
    coalesce(nullif(p_metadata->>'unchangedCount', '')::integer, 0),
    coalesce(nullif(p_metadata->>'missingCount', '')::integer, 0),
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

  return jsonb_build_object(
    'importId', v_import_id,
    'projectId', v_project_id,
    'status', 'preview',
    'sourceRevision', v_source_revision,
    'validRowCount', v_valid_row_count,
    'errorCount', v_error_count,
    'warningCount', v_warning_count
  );
end;
$$;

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
security invoker
set search_path = ''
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

  if v_has_area_variance and btrim(coalesce(p_variance_reason, '')) = '' then
    raise exception using errcode = '22023', message = 'PROJECT_SITE_IMPORT_VARIANCE_REASON_REQUIRED';
  end if;

  select
    count(*) filter (where site.id is null)::integer,
    count(*) filter (
      where site.id is not null
        and (
          site.project_area_id is distinct from row_data.project_area_id
          or site.name is distinct from row_data.school_name
          or site.address is distinct from row_data.address
          or site.latitude is distinct from row_data.latitude
          or site.longitude is distinct from row_data.longitude
          or site.contact_name is distinct from row_data.contact_name
          or site.contact_phone is distinct from row_data.contact_phone
          or site.notes is distinct from row_data.notes
          or site.source_presence_status is distinct from 'present'
          or window_target.planned_unit_count is distinct from row_data.window_units
          or split_target.planned_unit_count is distinct from row_data.split_units
        )
    )::integer,
    count(*) filter (
      where site.id is not null
        and site.project_area_id is not distinct from row_data.project_area_id
        and site.name is not distinct from row_data.school_name
        and site.address is not distinct from row_data.address
        and site.latitude is not distinct from row_data.latitude
        and site.longitude is not distinct from row_data.longitude
        and site.contact_name is not distinct from row_data.contact_name
        and site.contact_phone is not distinct from row_data.contact_phone
        and site.notes is not distinct from row_data.notes
        and site.source_presence_status is not distinct from 'present'
        and window_target.planned_unit_count is not distinct from row_data.window_units
        and split_target.planned_unit_count is not distinct from row_data.split_units
    )::integer
  into v_added_count, v_updated_count, v_unchanged_count
  from public.project_site_import_rows row_data
  left join public.project_sites site
    on site.project_id = p_project_id
   and lower(btrim(site.site_code)) = lower(btrim(row_data.school_code))
  left join public.project_site_equipment_targets window_target
    on window_target.project_site_id = site.id
   and window_target.equipment_type_code = 'window'
  left join public.project_site_equipment_targets split_target
    on split_target.project_site_id = site.id
   and split_target.equipment_type_code = 'split'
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
    latitude, longitude, contact_name, contact_phone, notes,
    status, last_seen_import_id, source_presence_status, source_revision
  )
  select p_project_id, r.project_area_id, r.school_code, 'school', r.school_name,
         r.address, r.latitude, r.longitude, r.contact_name, r.contact_phone, r.notes,
         'active', p_import_id, 'present', v_current_revision + 1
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
      notes = excluded.notes,
      last_seen_import_id = excluded.last_seen_import_id,
      source_presence_status = 'present',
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

revoke all on function public.create_project_site_import_preview(jsonb, jsonb, jsonb)
  from public;
revoke all on function public.create_project_site_import_preview(jsonb, jsonb, jsonb)
  from anon, authenticated;
grant execute on function public.create_project_site_import_preview(jsonb, jsonb, jsonb)
  to service_role;

revoke all on function public.commit_project_site_import(bigint, uuid, bigint, text, integer, jsonb)
  from public;
revoke all on function public.commit_project_site_import(bigint, uuid, bigint, text, integer, jsonb)
  from anon, authenticated;
grant execute on function public.commit_project_site_import(bigint, uuid, bigint, text, integer, jsonb)
  to service_role;
