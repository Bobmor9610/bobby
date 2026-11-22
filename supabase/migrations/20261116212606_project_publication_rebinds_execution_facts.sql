-- R05 (local candidate, 2026-11-17): publishing a new project configuration (first publication
-- or an approved change request) re-binds existing execution facts to the published baseline.
-- Before this, facts stayed on the superseded version until the school's next action; the
-- progress and installation reports join on the published version, so after a change request
-- delivered/installed/accepted counts dropped to zero, permanently for closed schools
-- (reproduced locally: installed 9 / accepted 6 -> 0 / 0 after an approved quantity change).
-- The rebind mirrors execute_project_site_action and refuses a baseline below recorded facts
-- (PROJECT_EQUIPMENT_BASELINE_EXCEEDED). Signature, security, search_path, owner and grants are
-- unchanged. A one-time repair at the end re-binds facts already orphaned by an earlier publication
-- under the same rule (version pointer and baseline copy only).

do $guard$
begin
  if (select md5(p.prosrc) from pg_proc p where p.oid = to_regprocedure('execute_project_configuration_publication(bigint,bigint,integer,bigint,bigint,text,jsonb)')) is distinct from '5dc1f3e00435ec7dddf71ae6402ab65e' then
    raise exception 'R05 precondition failed: execute_project_configuration_publication differs from the reviewed chain';
  end if;
end
$guard$;

CREATE OR REPLACE FUNCTION public.execute_project_configuration_publication(p_project_id bigint, p_configuration_version_id bigint, p_expected_version integer, p_approved_change_request_id bigint, p_actor_user_id bigint, p_actor_role text, p_actor jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare
  v_project public.projects%rowtype;
  v_configuration public.project_configuration_versions%rowtype;
  v_previous public.project_configuration_versions%rowtype;
  v_change_request public.project_change_requests%rowtype;
  v_has_delivery boolean;
  v_result jsonb;
begin
  select * into v_project from public.projects
  where id = p_project_id for update;
  if not found then raise exception using errcode = 'P0002', message = 'PROJECT_NOT_FOUND'; end if;

  select * into v_configuration
  from public.project_configuration_versions
  where project_id = p_project_id and id = p_configuration_version_id
  for update;
  if not found then raise exception using errcode = 'P0002', message = 'PROJECT_CONFIGURATION_NOT_FOUND'; end if;
  if p_expected_version is null or p_expected_version <> v_configuration.version then
    raise exception using errcode = 'PT409', message = 'PROJECT_CONFIGURATION_VERSION_CONFLICT';
  end if;
  if v_configuration.status <> 'proposed' then
    raise exception using errcode = '23514', message = 'PROJECT_CONFIGURATION_NOT_PROPOSED';
  end if;
  if v_configuration.source_revision <> v_project.source_revision then
    raise exception using errcode = 'PT409', message = 'PROJECT_SOURCE_REVISION_CONFLICT';
  end if;

  select * into v_previous
  from public.project_configuration_versions
  where project_id = p_project_id and status = 'published'
  for update;

  select exists (
    select 1 from public.project_site_executions execution
    where execution.project_id = p_project_id
      and execution.stage in ('delivered', 'installed', 'inspected', 'closed')
  ) into v_has_delivery;

  if p_approved_change_request_id is not null then
    select * into v_change_request
    from public.project_change_requests
    where project_id = p_project_id and id = p_approved_change_request_id
    for update;
    if not found
       or v_change_request.status <> 'approved'
       or v_change_request.proposed_configuration_version_id <> p_configuration_version_id
       or v_previous.id is null
       or v_change_request.base_configuration_version_id <> v_previous.id then
      raise exception using errcode = '23514', message = 'PROJECT_CHANGE_REQUEST_REQUIRED';
    end if;
  elsif v_has_delivery then
    raise exception using errcode = '23514', message = 'PROJECT_CHANGE_REQUEST_REQUIRED';
  end if;

  perform public.assert_project_configuration_ready(p_project_id, p_configuration_version_id);

  -- Keep legacy import provenance intact. New configuration fields stamp the
  -- operational baseline; existing planned/source columns are not rewritten.
  insert into public.project_site_equipment_targets (
    project_id, project_site_id, equipment_type_id, equipment_type_code,
    planned_unit_count, source_import_id, configuration_version_id,
    baseline_unit_count, source_presence_status
  )
  select
    site_target.project_id,
    site_target.project_site_id,
    site_target.equipment_type_id,
    null,
    site_target.baseline_unit_count,
    site_target.source_import_id,
    site_target.configuration_version_id,
    site_target.baseline_unit_count,
    site_target.source_presence_status
  from public.project_configuration_site_targets site_target
  where site_target.project_id = p_project_id
    and site_target.configuration_version_id = p_configuration_version_id
  on conflict (project_site_id, equipment_type_id) do update set
    configuration_version_id = excluded.configuration_version_id,
    baseline_unit_count = excluded.baseline_unit_count,
    source_presence_status = excluded.source_presence_status;

  -- Execution facts follow the newly published baseline. Without this, facts stay bound to the
  -- superseded version until that school's next action, so closed schools vanish from reports.
  -- A baseline below facts already recorded is refused, matching the action-time rule.
  if exists (
    select 1
    from public.project_site_equipment_executions equipment
    join public.project_configuration_site_targets target
      on target.project_id = equipment.project_id
     and target.configuration_version_id = p_configuration_version_id
     and target.project_site_id = equipment.project_site_id
     and target.equipment_type_id = equipment.equipment_type_id
     and target.source_presence_status = 'present'
    where equipment.project_id = p_project_id
      and target.baseline_unit_count < greatest(
        equipment.delivered_unit_count,
        equipment.installed_unit_count,
        equipment.accepted_unit_count
      )
  ) then
    raise exception using errcode = '23514', message = 'PROJECT_EQUIPMENT_BASELINE_EXCEEDED';
  end if;

  update public.project_site_equipment_executions equipment
  set configuration_version_id = target.configuration_version_id,
      baseline_unit_count = target.baseline_unit_count,
      version = equipment.version + 1
  from public.project_configuration_site_targets target
  where equipment.project_id = p_project_id
    and target.project_id = equipment.project_id
    and target.configuration_version_id = p_configuration_version_id
    and target.project_site_id = equipment.project_site_id
    and target.equipment_type_id = equipment.equipment_type_id
    and target.source_presence_status = 'present'
    and (
      equipment.configuration_version_id is distinct from target.configuration_version_id
      or equipment.baseline_unit_count is distinct from target.baseline_unit_count
    );

  update public.project_configuration_versions
  set status = 'superseded'
  where project_id = p_project_id and status = 'published';

  update public.project_configuration_versions
  set status = 'published', published_by_user_id = p_actor_user_id,
      published_at = now(), version = version + 1
  where project_id = p_project_id and id = p_configuration_version_id
  returning * into v_configuration;

  v_result := jsonb_build_object(
    'configurationVersionId', v_configuration.id,
    'projectId', v_configuration.project_id,
    'versionNumber', v_configuration.version_number,
    'sourceRevision', v_configuration.source_revision,
    'status', v_configuration.status,
    'version', v_configuration.version,
    'publishedAt', v_configuration.published_at,
    'supersededConfigurationVersionId', v_previous.id,
    'changeRequestId', p_approved_change_request_id
  );

  insert into public.audit_logs (
    event_type, actor_user_id, actor_name, actor_email, actor_role,
    target_type, target_id, target_label, action, before_json, after_json,
    metadata_json, ip_address, user_agent
  ) values (
    'project_configuration', p_actor_user_id,
    coalesce(p_actor->>'name', ''), coalesce(p_actor->>'email', ''), lower(btrim(p_actor_role)),
    'project_configuration', v_configuration.id::text, v_project.name,
    'project_configuration_published',
    jsonb_build_object('status', 'proposed', 'version', p_expected_version), v_result,
    jsonb_build_object('projectId', p_project_id, 'changeRequestId', p_approved_change_request_id),
    coalesce(p_actor->>'ipAddress', ''), coalesce(p_actor->>'userAgent', '')
  );

  return v_result;
end;
$function$;

-- One-time repair with the same rule: facts still bound to a superseded version are re-bound to the
-- project's currently published version when that baseline covers them. Counts, dates and actors
-- are untouched; rows whose published baseline is below recorded facts are left as they are.
do $rebind$
declare
  v_rebound integer;
begin
  update public.project_site_equipment_executions equipment
  set configuration_version_id = target.configuration_version_id,
      baseline_unit_count = target.baseline_unit_count,
      version = equipment.version + 1
  from public.project_configuration_versions published
  join public.project_configuration_site_targets target
    on target.project_id = published.project_id
   and target.configuration_version_id = published.id
  where published.status = 'published'
    and equipment.project_id = published.project_id
    and target.project_site_id = equipment.project_site_id
    and target.equipment_type_id = equipment.equipment_type_id
    and target.source_presence_status = 'present'
    and equipment.configuration_version_id is distinct from published.id
    and target.baseline_unit_count >= greatest(
      equipment.delivered_unit_count,
      equipment.installed_unit_count,
      equipment.accepted_unit_count
    );
  get diagnostics v_rebound = row_count;
  raise notice 'R05 rebind: % execution fact rows re-bound to the published baseline', v_rebound;
end
$rebind$;
