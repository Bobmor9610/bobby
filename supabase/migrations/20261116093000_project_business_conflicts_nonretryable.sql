-- R06 (local candidate, 2026-11-16): deterministic business conflicts in project RPCs
-- (stale version/revision, idempotency-key reuse with another payload, changed preview rows)
-- must not raise serialization_failure (40001). PostgREST 14 retries 40001 indefinitely, so a
-- stale request never returns and keeps the database busy (reproduced locally: no response
-- after 6 s, Postgres ~87% CPU until PostgREST restarted). PT409 returns HTTP 409 at once.
-- Only the SQLSTATE of 35 raise sites in 22 functions changes; messages, signatures, security,
-- search_path, locks and grants are preserved (CREATE OR REPLACE keeps ACLs and owners).
-- repair_service_order_city_codes is intentionally unchanged: it is called by direct-SQL operator
-- scripts, not through PostgREST. Genuine PostgreSQL serialization failures are unaffected.
-- The guard below refuses to run if any target body differs from the reviewed chain.
-- https://supabase.com/kb/troubleshooting/high-cpu-and-infinite-transaction-retries-when-using-custom-error-codes-in-rpc-functions-77326b

do $guard$
declare
  v_expected constant jsonb := '{"adjust_project_site_baseline(bigint,bigint,bigint,integer,integer,integer,text,bigint,text,jsonb,text,text)":"1803031a990b95cbff4ede7c7cf52cb1","apply_project_change_request(bigint,bigint,integer,integer,bigint,text,jsonb,text)":"4010c4e4da2638a0d70105fd0152dcf5","approve_project_plan(bigint,bigint,integer,jsonb,text,bigint,jsonb)":"78995dd5c542aedb26c9fa7bb6916a55","assign_project_site_technician(bigint,bigint,integer,bigint,bigint,bigint,jsonb,date)":"e4ab47483ab7e5a8a129df08f0bd5787","assign_project_site_technician(bigint,bigint,integer,bigint,bigint,bigint,jsonb)":"2cd7b54f62439cec90a0db329215833f","assign_project_sites_to_team(bigint,bigint,jsonb,bigint,jsonb)":"7f067d3021655929c457c3c7b918c10e","create_project_plan_proposal(bigint,integer,integer,uuid,jsonb,jsonb,bigint,jsonb)":"9158ca350b9704251e3d5b51731cb39e","create_project_site_import_preview(jsonb,jsonb,jsonb)":"856206f54856155168a834ac8d49c357","decide_project_change_request(bigint,bigint,integer,text,text,bigint,text,jsonb,text)":"1e2f94e31051df3dbe49bc183d93ad7f","enforce_current_project_plan_profile()":"118b203ab316d990bc3910fa9b43a6a8","execute_project_configuration_publication(bigint,bigint,integer,bigint,bigint,text,jsonb)":"efb543cf333c10c6239bc2a73acb2712","execute_project_site_action(bigint,bigint,text,integer,jsonb,jsonb,text,text,text,text,bigint,text,jsonb)":"c376f332561a6459c694112391c1abe2","propose_project_change_request(bigint,bigint,integer,bigint,text,jsonb,text)":"c336a86f3bdcdbc6b3e282ac9140ff62","propose_project_configuration(bigint,bigint,integer,text,text,text,jsonb,jsonb,bigint,text,jsonb,text)":"f4fdece460814314dbdfbf99f6a89e77","provision_project_eastern_area(bigint,integer,integer,jsonb,bigint,text,jsonb,text,text)":"bf803c3ea441a5b8bb7eb1bf9aead19f","save_project_change_request_draft(bigint,bigint,integer,text,bigint,bigint,text,text,jsonb,jsonb,bigint,text,jsonb,text)":"b2bd842428dd0e00060a64015ef0f404","save_project_configuration_catalog(bigint,integer,jsonb,jsonb,bigint,text,jsonb,text,text)":"61e4ce04efcc230ca50016b0b4dff4ca","save_project_configuration_draft_registry_legacy(bigint,bigint,integer,integer,text,text,jsonb,jsonb,jsonb,bigint,text,jsonb,text)":"ab3b4e46e2c1e0476b0e6669e4d947be","save_project_configuration_draft(bigint,bigint,integer,integer,text,text,jsonb,jsonb,jsonb,bigint,text,jsonb,text)":"44a93fa099744073210e2ef2d64b94be","set_project_uploader_access(bigint,bigint,text,integer,bigint,text,jsonb)":"cf8ebf37ebe9552e1c9943b005b994cd","submit_project_customer_school(bigint,bigint,bigint,text,text,text,uuid,text,jsonb)":"25a1349051e5444375a8aa8fce0ed281","upsert_project_execution_team(bigint,bigint,integer,text,text,bigint,text,bigint[],bigint,bigint,jsonb)":"84b50606c54daaca37a0814bf4d35367"}'::jsonb;
  v_signature text;
  v_actual text;
begin
  for v_signature in select jsonb_object_keys(v_expected) loop
    select md5(p.prosrc) into v_actual from pg_proc p where p.oid = to_regprocedure(v_signature);
    if v_actual is distinct from v_expected ->> v_signature then
      raise exception 'R06 precondition failed for %: body fingerprint % does not match the reviewed chain', v_signature, coalesce(v_actual, 'missing');
    end if;
  end loop;
end
$guard$;

CREATE OR REPLACE FUNCTION public.adjust_project_site_baseline(p_project_id bigint, p_project_site_id bigint, p_equipment_type_id bigint, p_expected_source_revision integer, p_expected_baseline_unit_count integer, p_new_baseline_unit_count integer, p_reason text, p_actor_user_id bigint, p_actor_role text, p_actor jsonb, p_idempotency_key text, p_command_fingerprint text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  p_command_type constant text := 'adjust_project_site_baseline';
  v_project public.projects%rowtype;
  v_site public.project_sites%rowtype;
  v_target public.project_site_equipment_targets%rowtype;
  v_equipment public.project_equipment_types%rowtype;
  v_previous integer;
  v_minimum integer := 0;
  v_source_revision integer;
  v_adjustment_id bigint;
  v_requires_change_request boolean;
  v_key text := btrim(coalesce(p_idempotency_key, ''));
  v_fingerprint text := lower(btrim(coalesce(p_command_fingerprint, '')));
  v_receipt_fingerprint text;
  v_replayed jsonb;
  v_result jsonb;
  v_reason text := btrim(coalesce(p_reason, ''));
begin
  if coalesce(p_project_id, 0) <= 0
     or coalesce(p_project_site_id, 0) <= 0
     or coalesce(p_equipment_type_id, 0) <= 0
     or coalesce(p_expected_source_revision, -1) < 0
     or coalesce(p_expected_baseline_unit_count, -1) < 0
     or coalesce(p_new_baseline_unit_count, -1) < 0
     or p_new_baseline_unit_count > 2147483647
     or char_length(v_reason) not between 10 and 1000
     or char_length(v_key) not between 1 and 200
     or v_fingerprint !~ '^[0-9a-f]{64}$'
  then
    raise exception using errcode = '22023', message = 'PROJECT_BASELINE_ADJUSTMENT_INVALID';
  end if;

  if lower(btrim(coalesce(p_actor_role, ''))) <> 'admin'
     or coalesce(p_actor_user_id, 0) <= 0
     or not exists (
       select 1
       from public.users actor
       where actor.id = p_actor_user_id
         and actor.status = 'active'
         and (
           actor.role = 'admin'
           or exists (
             select 1 from public.user_workspace_roles role
             where role.user_id = actor.id and role.role = 'admin'
           )
         )
     )
     or not exists (
       select 1
       from public.system_authority_grants authority
       where authority.user_id = p_actor_user_id
         and authority.authority = 'system_owner'
         and authority.revoked_at is null
     )
  then
    raise exception using errcode = '42501', message = 'PROJECT_BASELINE_SYSTEM_OWNER_REQUIRED';
  end if;

  select * into v_project
  from public.projects
  where id = p_project_id
  for update;
  if not found then
    raise exception using errcode = 'P0002', message = 'PROJECT_NOT_FOUND';
  end if;

  if coalesce((to_jsonb(v_project)->>'school_operations_enabled')::boolean, false) then
    raise exception using errcode = '23514', message = 'PROJECT_BASELINE_MANAGED_BY_SCHOOL_OPERATIONS';
  end if;

  select receipt.command_fingerprint, receipt.result
    into v_receipt_fingerprint, v_replayed
  from public.project_command_receipts receipt
  where receipt.project_id = p_project_id
    and receipt.actor_user_id = p_actor_user_id
    and receipt.command_type = p_command_type
    and receipt.idempotency_key = v_key;
  if found then
    if v_receipt_fingerprint is distinct from v_fingerprint then
      raise exception using errcode = '23505', message = 'PROJECT_IDEMPOTENCY_KEY_REUSED';
    end if;
    return v_replayed;
  end if;

  if v_project.source_revision is distinct from p_expected_source_revision then
    raise exception using errcode = 'PT409', message = 'PROJECT_SOURCE_REVISION_CONFLICT';
  end if;

  select * into v_site
  from public.project_sites
  where project_id = p_project_id
    and id = p_project_site_id
    and site_type = 'school'
    and status = 'active'
    and source_presence_status = 'present'
  for update;
  if not found then
    raise exception using errcode = 'P0002', message = 'PROJECT_BASELINE_SITE_NOT_FOUND';
  end if;

  select * into v_equipment
  from public.project_equipment_types
  where project_id = p_project_id
    and id = p_equipment_type_id
    and status = 'active';
  if not found then
    raise exception using errcode = 'P0002', message = 'PROJECT_BASELINE_EQUIPMENT_NOT_FOUND';
  end if;

  select * into v_target
  from public.project_site_equipment_targets
  where project_id = p_project_id
    and project_site_id = p_project_site_id
    and equipment_type_id = p_equipment_type_id
    and source_presence_status = 'present'
  for update;
  if not found then
    raise exception using errcode = 'P0002', message = 'PROJECT_BASELINE_TARGET_NOT_FOUND';
  end if;

  v_previous := coalesce(v_target.baseline_unit_count, v_target.planned_unit_count, 0);
  if v_previous is distinct from p_expected_baseline_unit_count then
    raise exception using errcode = 'PT409', message = 'PROJECT_BASELINE_VERSION_CONFLICT';
  end if;
  if v_previous = p_new_baseline_unit_count then
    raise exception using errcode = '22023', message = 'PROJECT_BASELINE_ADJUSTMENT_NO_CHANGE';
  end if;

  select coalesce(max(greatest(
    execution.delivered_unit_count,
    execution.installed_unit_count,
    execution.accepted_unit_count
  )), 0)::integer
  into v_minimum
  from public.project_site_equipment_executions execution
  where execution.project_id = p_project_id
    and execution.project_site_id = p_project_site_id
    and execution.equipment_type_id = p_equipment_type_id;

  if p_new_baseline_unit_count < v_minimum then
    raise exception using errcode = '23514', message = 'PROJECT_BASELINE_BELOW_EXECUTED_QUANTITY';
  end if;

  update public.project_site_equipment_targets
  set planned_unit_count = p_new_baseline_unit_count,
      baseline_unit_count = p_new_baseline_unit_count,
      updated_at = now()
  where id = v_target.id;

  update public.projects
  set source_revision = source_revision + 1,
      updated_at = now()
  where id = p_project_id
  returning source_revision into v_source_revision;

  update public.project_sites
  set source_revision = v_source_revision,
      updated_at = now()
  where project_id = p_project_id and id = p_project_site_id;

  select exists (
    select 1
    from public.project_site_executions execution
    where execution.project_id = p_project_id
      and execution.stage in ('delivered', 'installed', 'inspected', 'closed')
  ) into v_requires_change_request;

  insert into public.project_site_baseline_adjustments (
    project_id, project_site_id, equipment_type_id,
    previous_baseline_unit_count, new_baseline_unit_count,
    minimum_allowed_unit_count, previous_source_revision, source_revision,
    reason, actor_user_id, request_id
  ) values (
    p_project_id, p_project_site_id, p_equipment_type_id,
    v_previous, p_new_baseline_unit_count,
    v_minimum, p_expected_source_revision, v_source_revision,
    v_reason, p_actor_user_id, left(coalesce(p_actor->>'requestId', ''), 200)
  ) returning id into v_adjustment_id;

  v_result := jsonb_build_object(
    'adjustmentId', v_adjustment_id,
    'projectId', p_project_id,
    'siteId', p_project_site_id,
    'siteCode', v_site.site_code,
    'siteName', v_site.name,
    'equipmentTypeId', p_equipment_type_id,
    'equipmentCode', v_equipment.code,
    'previousBaselineUnits', v_previous,
    'newBaselineUnits', p_new_baseline_unit_count,
    'minimumAllowedUnits', v_minimum,
    'previousSourceRevision', p_expected_source_revision,
    'sourceRevision', v_source_revision,
    'requiresChangeRequest', v_requires_change_request
  );

  insert into public.audit_logs (
    event_type, actor_user_id, actor_name, actor_email, actor_role,
    target_type, target_id, target_label, action,
    before_json, after_json, metadata_json, ip_address, user_agent
  ) values (
    'project_baseline_adjustment', p_actor_user_id,
    coalesce(p_actor->>'name', ''), coalesce(p_actor->>'email', ''), 'admin',
    'project_site', p_project_site_id::text,
    coalesce(v_site.name, v_site.site_code, p_project_site_id::text),
    'project_site_baseline_adjusted',
    jsonb_build_object(
      'baselineUnits', v_previous,
      'sourceRevision', p_expected_source_revision
    ),
    jsonb_build_object(
      'baselineUnits', p_new_baseline_unit_count,
      'sourceRevision', v_source_revision
    ),
    jsonb_build_object(
      'projectId', p_project_id,
      'equipmentTypeId', p_equipment_type_id,
      'equipmentCode', v_equipment.code,
      'minimumAllowedUnits', v_minimum,
      'reason', v_reason,
      'adjustmentId', v_adjustment_id
    ),
    coalesce(p_actor->>'ipAddress', ''), coalesce(p_actor->>'userAgent', '')
  );

  insert into public.project_command_receipts (
    project_id, actor_user_id, command_type, idempotency_key,
    command_fingerprint, result
  ) values (
    p_project_id, p_actor_user_id, p_command_type, v_key,
    v_fingerprint, v_result
  );

  return v_result;
end;
$function$;

CREATE OR REPLACE FUNCTION public.apply_project_change_request(p_project_id bigint, p_change_request_id bigint, p_expected_version integer, p_expected_configuration_version integer, p_actor_user_id bigint, p_actor_role text, p_actor jsonb, p_idempotency_key text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  p_command_type constant text := 'apply_project_change_request';
  v_project public.projects%rowtype;
  v_request public.project_change_requests%rowtype;
  v_published jsonb;
  v_replayed jsonb;
  v_result jsonb;
  v_key text := nullif(btrim(coalesce(p_idempotency_key, '')), '');
begin
  if v_key is null then
    raise exception using errcode = '22023', message = 'PROJECT_IDEMPOTENCY_KEY_REQUIRED';
  end if;
  if coalesce(p_actor_user_id, 0) <= 0
     or lower(btrim(coalesce(p_actor_role, ''))) <> 'admin'
     or not exists (
       select 1 from public.users actor
       where actor.id = p_actor_user_id and actor.status = 'active'
         and (actor.role = lower(btrim(p_actor_role))
              or exists (select 1 from public.user_workspace_roles role
                         where role.user_id = actor.id and role.role = lower(btrim(p_actor_role))))
     ) then
    raise exception using errcode = '42501', message = 'PROJECT_CONFIGURATION_ACCESS_DENIED';
  end if;

  select * into v_project from public.projects
  where id = p_project_id for update;
  if not found then raise exception using errcode = 'P0002', message = 'PROJECT_NOT_FOUND'; end if;

  select result into v_replayed
  from public.project_command_receipts
  where project_id = p_project_id
    and actor_user_id = p_actor_user_id
    and command_type = p_command_type
    and idempotency_key = v_key;
  if found then return v_replayed; end if;

  select * into v_request
  from public.project_change_requests
  where project_id = p_project_id and id = p_change_request_id
  for update;
  if not found then raise exception using errcode = 'P0002', message = 'PROJECT_CHANGE_REQUEST_NOT_FOUND'; end if;
  if p_expected_version is null or p_expected_version <> v_request.version then
    raise exception using errcode = 'PT409', message = 'PROJECT_CHANGE_REQUEST_VERSION_CONFLICT';
  end if;
  if v_request.status <> 'approved' then
    raise exception using errcode = '23514', message = 'PROJECT_CHANGE_REQUEST_NOT_APPROVED';
  end if;

  v_published := public.execute_project_configuration_publication(
    p_project_id,
    v_request.proposed_configuration_version_id,
    p_expected_configuration_version,
    v_request.id,
    p_actor_user_id,
    p_actor_role,
    p_actor
  );

  update public.project_change_requests
  set status = 'applied', applied_by_user_id = p_actor_user_id,
      applied_at = now(), version = version + 1, updated_at = now()
  where project_id = p_project_id and id = p_change_request_id
  returning * into v_request;

  v_result := jsonb_build_object(
    'changeRequestId', v_request.id,
    'projectId', v_request.project_id,
    'status', v_request.status,
    'version', v_request.version,
    'appliedAt', v_request.applied_at,
    'publishedConfiguration', v_published
  );

  insert into public.audit_logs (
    event_type, actor_user_id, actor_name, actor_email, actor_role,
    target_type, target_id, target_label, action, before_json, after_json,
    metadata_json, ip_address, user_agent
  ) values (
    'project_change_request', p_actor_user_id,
    coalesce(p_actor->>'name', ''), coalesce(p_actor->>'email', ''), lower(btrim(p_actor_role)),
    'project_change_request', v_request.id::text, v_project.name,
    'project_change_request_applied',
    jsonb_build_object('status', 'approved', 'version', p_expected_version), v_result,
    jsonb_build_object('projectId', p_project_id),
    coalesce(p_actor->>'ipAddress', ''), coalesce(p_actor->>'userAgent', '')
  );

  insert into public.project_command_receipts (
    project_id, actor_user_id, command_type, idempotency_key, result
  ) values (p_project_id, p_actor_user_id, p_command_type, v_key, v_result);

  return v_result;
end;
$function$;

CREATE OR REPLACE FUNCTION public.approve_project_plan(p_project_id bigint, p_plan_version_id bigint, p_expected_source_revision integer, p_overrides jsonb, p_approval_reason text, p_actor_user_id bigint, p_actor jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare
  v_current_source_revision integer;
  v_candidate public.project_plan_versions%rowtype;
  v_override jsonb;
  v_project_name text;
begin
  p_overrides := coalesce(p_overrides, '[]'::jsonb);
  if jsonb_typeof(p_overrides) <> 'array'
     or jsonb_array_length(p_overrides) > 200 then
    raise exception using errcode = '22023', message = 'PLAN_OVERRIDES_INVALID';
  end if;
  if jsonb_array_length(p_overrides) > 0
     and char_length(btrim(coalesce(p_approval_reason, ''))) < 10 then
    raise exception using errcode = '22023', message = 'PLAN_OVERRIDE_REASON_REQUIRED';
  end if;

  select source_revision, name
    into v_current_source_revision, v_project_name
  from public.projects
  where id = p_project_id
  for update;

  if not found then
    raise exception using errcode = 'P0002', message = 'PROJECT_NOT_FOUND';
  end if;
  if v_current_source_revision is distinct from p_expected_source_revision then
    raise exception using errcode = 'PT409', message = 'PLAN_SOURCE_STALE';
  end if;

  select * into v_candidate
  from public.project_plan_versions
  where id = p_plan_version_id
    and project_id = p_project_id
  for update;

  if not found then
    raise exception using errcode = 'P0002', message = 'PLAN_NOT_FOUND';
  end if;
  if v_candidate.status <> 'proposed' then
    raise exception using errcode = '23514', message = 'PLAN_NOT_PROPOSED';
  end if;
  if v_candidate.source_revision <> v_current_source_revision then
    raise exception using errcode = 'PT409', message = 'PLAN_SOURCE_STALE';
  end if;

  update public.project_area_plan_items
  set approved_team_count = recommended_team_count,
      approved_start_date = proposed_start_date,
      approved_completion_date = proposed_completion_date
  where plan_version_id = p_plan_version_id
    and project_id = p_project_id;

  for v_override in
    select value from jsonb_array_elements(p_overrides)
  loop
    if coalesce((v_override->>'projectAreaId')::bigint, 0) <= 0
       or coalesce((v_override->>'approvedTeamCount')::integer, 0) <= 0 then
      raise exception using errcode = '22023', message = 'PLAN_OVERRIDE_INVALID';
    end if;

    update public.project_area_plan_items
    set approved_team_count = (v_override->>'approvedTeamCount')::integer,
        approved_start_date = coalesce(
          nullif(v_override->>'approvedStartDate', '')::date,
          proposed_start_date
        ),
        approved_completion_date = coalesce(
          nullif(v_override->>'approvedCompletionDate', '')::date,
          proposed_completion_date
        )
    where plan_version_id = p_plan_version_id
      and project_id = p_project_id
      and project_area_id = (v_override->>'projectAreaId')::bigint;

    if not found then
      raise exception using errcode = '22023', message = 'PLAN_OVERRIDE_AREA_NOT_FOUND';
    end if;
  end loop;

  update public.project_plan_versions
  set status = 'superseded'
  where project_id = p_project_id
    and status = 'approved';

  update public.project_plan_versions
  set status = 'approved',
      approved_by_user_id = p_actor_user_id,
      approval_reason = btrim(coalesce(p_approval_reason, '')),
      approved_at = now()
  where id = p_plan_version_id
    and project_id = p_project_id;

  insert into public.audit_logs (
    event_type, actor_user_id, actor_name, actor_email, actor_role,
    target_type, target_id, target_label, action, before_json, after_json,
    metadata_json, ip_address, user_agent
  ) values (
    'project_plan',
    p_actor_user_id,
    coalesce(p_actor->>'name', ''),
    coalesce(p_actor->>'email', ''),
    coalesce(p_actor->>'role', ''),
    'project',
    p_project_id::text,
    coalesce(v_project_name, p_project_id::text),
    'project_plan_approved',
    jsonb_build_object('status', v_candidate.status),
    jsonb_build_object('status', 'approved', 'planVersionId', p_plan_version_id),
    jsonb_build_object(
      'versionNumber', v_candidate.version_number,
      'sourceRevision', v_candidate.source_revision,
      'overrideCount', jsonb_array_length(p_overrides),
      'approvalReason', btrim(coalesce(p_approval_reason, ''))
    ),
    coalesce(p_actor->>'ipAddress', ''),
    coalesce(p_actor->>'userAgent', '')
  );

  return jsonb_build_object(
    'planVersionId', p_plan_version_id,
    'projectId', p_project_id,
    'versionNumber', v_candidate.version_number,
    'status', 'approved',
    'sourceRevision', v_candidate.source_revision,
    'approvedAt', now()
  );
end;
$function$;

CREATE OR REPLACE FUNCTION public.assign_project_site_technician(p_project_id bigint, p_project_site_id bigint, p_expected_version integer, p_manager_user_id bigint, p_assigned_user_id bigint, p_actor_user_id bigint, p_actor jsonb, p_scheduled_installation_date date DEFAULT NULL::date)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare
  v_execution public.project_site_executions%rowtype;
  v_manager public.technicians%rowtype;
  v_assignee public.technicians%rowtype;
  v_previous_assigned_user_id bigint;
begin
  select * into v_manager
  from public.technicians
  where user_id = p_manager_user_id
    and team_role = 'manager'
    and manager_technician_id is null;
  if not found then
    raise exception using errcode = '42501', message = 'TECHNICIAN_MANAGER_ACCESS_REQUIRED';
  end if;

  select * into v_assignee
  from public.technicians
  where user_id = p_assigned_user_id
    and (
      id = v_manager.id
      or (team_role = 'member' and manager_technician_id = v_manager.id)
    );
  if not found or not exists (
    select 1
    from public.users u
    join public.user_workspace_roles uwr
      on uwr.user_id = u.id and uwr.role = 'technician'
    where u.id = p_assigned_user_id and u.status = 'active'
  ) then
    raise exception using errcode = '42501', message = 'TECHNICIAN_OUTSIDE_MANAGER_TEAM';
  end if;

  select * into v_execution
  from public.project_site_executions
  where project_id = p_project_id
    and project_site_id = p_project_site_id
  for update;
  if not found then
    raise exception using errcode = 'P0002', message = 'PROJECT_SITE_EXECUTION_NOT_FOUND';
  end if;
  if v_execution.version <> p_expected_version then
    raise exception using errcode = 'PT409', message = 'EXECUTION_VERSION_CONFLICT';
  end if;
  if v_execution.stage <> 'assigned' or v_execution.team_id is null then
    raise exception using errcode = '23514', message = 'EXECUTION_ALREADY_STARTED';
  end if;
  if not exists (
    select 1
    from public.project_execution_team_members member
    where member.project_id = p_project_id
      and member.team_id = v_execution.team_id
      and member.user_id = p_manager_user_id
      and member.member_role = 'lead'
      and member.status = 'active'
  ) then
    raise exception using errcode = '42501', message = 'PROJECT_TEAM_LEAD_ACCESS_REQUIRED';
  end if;

  insert into public.project_execution_team_members (
    project_id, team_id, user_id, member_role, status, created_by_user_id
  ) values (
    p_project_id, v_execution.team_id, p_assigned_user_id, 'member', 'active', p_actor_user_id
  )
  on conflict (team_id, user_id) do update
  set status = 'active', updated_at = now();

  v_previous_assigned_user_id := v_execution.assigned_user_id;
  update public.project_site_executions
  set assigned_user_id = p_assigned_user_id,
      scheduled_installation_date = coalesce(p_scheduled_installation_date, scheduled_installation_date),
      version = version + 1,
      updated_by_user_id = p_actor_user_id
  where id = v_execution.id
  returning * into v_execution;

  insert into public.project_execution_events (
    project_id, project_area_id, project_site_id, execution_id, team_id,
    assigned_user_id, event_type, from_stage, to_stage, actor_user_id,
    request_metadata
  ) values (
    p_project_id, v_execution.project_area_id, p_project_site_id, v_execution.id,
    v_execution.team_id, p_assigned_user_id, 'technician_assigned', 'assigned',
    'assigned', p_actor_user_id, coalesce(p_actor->'requestMetadata', '{}'::jsonb)
  );

  insert into public.audit_logs (
    event_type, actor_user_id, actor_name, actor_email, actor_role,
    target_type, target_id, target_label, action, before_json, after_json,
    metadata_json, ip_address, user_agent
  ) values (
    'project_execution', p_actor_user_id,
    coalesce(p_actor->>'name', ''), coalesce(p_actor->>'email', ''), coalesce(p_actor->>'role', ''),
    'project_site', p_project_site_id::text, p_project_site_id::text,
    'project_site_technician_assigned',
    jsonb_build_object('assignedUserId', v_previous_assigned_user_id, 'version', p_expected_version),
    jsonb_build_object('assignedUserId', p_assigned_user_id, 'version', v_execution.version, 'scheduledInstallationDate', p_scheduled_installation_date),
    jsonb_build_object('projectId', p_project_id, 'teamId', v_execution.team_id),
    coalesce(p_actor->>'ipAddress', ''), coalesce(p_actor->>'userAgent', '')
  );

  return jsonb_build_object(
    'projectId', p_project_id,
    'siteId', p_project_site_id,
    'teamId', v_execution.team_id,
    'assignedUserId', p_assigned_user_id,
    'stage', v_execution.stage,
    'version', v_execution.version,
    'scheduledInstallationDate', v_execution.scheduled_installation_date
  );
end;
$function$;

CREATE OR REPLACE FUNCTION public.assign_project_site_technician(p_project_id bigint, p_project_site_id bigint, p_expected_version integer, p_manager_user_id bigint, p_assigned_user_id bigint, p_actor_user_id bigint, p_actor jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare
  v_execution public.project_site_executions%rowtype;
  v_manager public.technicians%rowtype;
  v_assignee public.technicians%rowtype;
  v_previous_assigned_user_id bigint;
begin
  if p_actor_user_id is distinct from p_manager_user_id then
    raise exception using errcode = '42501', message = 'PROJECT_MANAGER_ACTOR_MISMATCH';
  end if;
  if lower(btrim(coalesce(p_actor->>'role', ''))) <> 'technician'
     or not exists (
       select 1 from public.users actor
       join public.user_workspace_roles workspace_role
         on workspace_role.user_id = actor.id and workspace_role.role = 'technician'
       where actor.id = p_actor_user_id and actor.status = 'active'
     ) then
    raise exception using errcode = '42501', message = 'TECHNICIAN_MANAGER_ACCESS_REQUIRED';
  end if;

  select * into v_manager
  from public.technicians
  where user_id = p_manager_user_id
    and team_role = 'manager'
    and manager_technician_id is null;
  if not found then
    raise exception using errcode = '42501', message = 'TECHNICIAN_MANAGER_ACCESS_REQUIRED';
  end if;

  select * into v_assignee
  from public.technicians
  where user_id = p_assigned_user_id
    and (
      id = v_manager.id
      or (team_role = 'member' and manager_technician_id = v_manager.id)
    );
  if not found or not exists (
    select 1
    from public.users actor
    join public.user_workspace_roles workspace_role
      on workspace_role.user_id = actor.id and workspace_role.role = 'technician'
    where actor.id = p_assigned_user_id and actor.status = 'active'
  ) then
    raise exception using errcode = '42501', message = 'TECHNICIAN_OUTSIDE_MANAGER_TEAM';
  end if;

  select * into v_execution
  from public.project_site_executions
  where project_id = p_project_id
    and project_site_id = p_project_site_id
  for update;
  if not found then
    raise exception using errcode = 'P0002', message = 'PROJECT_SITE_EXECUTION_NOT_FOUND';
  end if;
  if v_execution.version <> p_expected_version then
    raise exception using errcode = 'PT409', message = 'EXECUTION_VERSION_CONFLICT';
  end if;
  if v_execution.stage <> 'assigned' or v_execution.team_id is null then
    raise exception using errcode = '23514', message = 'EXECUTION_ALREADY_STARTED';
  end if;
  if not exists (
    select 1
    from public.project_execution_team_members member
    where member.project_id = p_project_id
      and member.team_id = v_execution.team_id
      and member.user_id = p_manager_user_id
      and member.member_role = 'lead'
      and member.status = 'active'
  ) then
    raise exception using errcode = '42501', message = 'PROJECT_TEAM_LEAD_ACCESS_REQUIRED';
  end if;
  if not exists (
    select 1
    from public.project_site_equipment_executions equipment
    where equipment.project_id = p_project_id
      and equipment.execution_id = v_execution.id
  ) then
    raise exception using errcode = '23514', message = 'PROJECT_ASSIGNMENT_BASELINE_REQUIRED';
  end if;

  insert into public.project_execution_team_members (
    project_id, team_id, user_id, member_role, status, created_by_user_id
  ) values (
    p_project_id, v_execution.team_id, p_assigned_user_id, 'member', 'active', p_actor_user_id
  )
  on conflict (team_id, user_id) do update
  set status = 'active', updated_at = now();

  v_previous_assigned_user_id := v_execution.assigned_user_id;
  update public.project_site_executions
  set assigned_user_id = p_assigned_user_id,
      version = version + 1,
      updated_by_user_id = p_actor_user_id
  where id = v_execution.id
  returning * into v_execution;

  insert into public.project_execution_events (
    project_id, project_area_id, project_site_id, execution_id, team_id,
    assigned_user_id, event_type, from_stage, to_stage, actor_user_id,
    request_metadata
  ) values (
    p_project_id, v_execution.project_area_id, p_project_site_id, v_execution.id,
    v_execution.team_id, p_assigned_user_id, 'technician_assigned', 'assigned',
    'assigned', p_actor_user_id, coalesce(p_actor->'requestMetadata', '{}'::jsonb)
  );

  insert into public.audit_logs (
    event_type, actor_user_id, actor_name, actor_email, actor_role,
    target_type, target_id, target_label, action, before_json, after_json,
    metadata_json, ip_address, user_agent
  ) values (
    'project_execution', p_actor_user_id,
    coalesce(p_actor->>'name', ''), coalesce(p_actor->>'email', ''), 'technician',
    'project_site', p_project_site_id::text, p_project_site_id::text,
    'project_site_technician_assigned',
    jsonb_build_object('assignedUserId', v_previous_assigned_user_id, 'version', p_expected_version),
    jsonb_build_object('assignedUserId', p_assigned_user_id, 'version', v_execution.version),
    jsonb_build_object('projectId', p_project_id, 'teamId', v_execution.team_id),
    coalesce(p_actor->>'ipAddress', ''), coalesce(p_actor->>'userAgent', '')
  );

  return jsonb_build_object(
    'projectId', p_project_id,
    'siteId', p_project_site_id,
    'teamId', v_execution.team_id,
    'assignedUserId', p_assigned_user_id,
    'stage', v_execution.stage,
    'version', v_execution.version
  );
end;
$function$;

CREATE OR REPLACE FUNCTION public.assign_project_sites_to_team(p_project_id bigint, p_team_id bigint, p_assignments jsonb, p_actor_user_id bigint, p_actor jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare
  v_role text := lower(btrim(coalesce(p_actor->>'role', '')));
  v_team public.project_execution_teams%rowtype;
  v_item jsonb;
  v_site public.project_sites%rowtype;
  v_execution public.project_site_executions%rowtype;
  v_execution_id bigint;
  v_from_stage text;
  v_event_type text;
  v_expected_version integer;
  v_scheduled_date date;
  v_configuration_id bigint;
  v_result jsonb := '[]'::jsonb;
begin
  if v_role not in ('admin', 'operations_manager')
     or not exists (
       select 1
       from public.users actor
       where actor.id = p_actor_user_id
         and actor.status = 'active'
         and (
           actor.role = v_role
           or exists (
             select 1 from public.user_workspace_roles workspace_role
             where workspace_role.user_id = actor.id and workspace_role.role = v_role
           )
         )
     ) then
    raise exception using errcode = '42501', message = 'PROJECT_ASSIGNMENT_ROLE_DENIED';
  end if;
  if jsonb_typeof(p_assignments) <> 'array'
     or jsonb_array_length(p_assignments) not between 1 and 500
     or exists (
       select 1 from jsonb_array_elements(p_assignments) source(item)
       where jsonb_typeof(item) <> 'object'
          or coalesce((item->>'siteId')::bigint, 0) <= 0
          or coalesce((item->>'expectedVersion')::integer, 0) < 0
     )
     or (select count(*) from jsonb_array_elements(p_assignments)) <>
        (select count(distinct (item->>'siteId')::bigint) from jsonb_array_elements(p_assignments) source(item)) then
    raise exception using errcode = '22023', message = 'ASSIGNMENTS_REQUIRED';
  end if;

  select * into v_team
  from public.project_execution_teams
  where project_id = p_project_id and id = p_team_id and status = 'active'
  for update;
  if not found then
    raise exception using errcode = 'P0002', message = 'EXECUTION_TEAM_NOT_FOUND';
  end if;

  select configuration.id into v_configuration_id
  from public.project_configuration_versions configuration
  where configuration.project_id = p_project_id
    and configuration.status = 'published'
  for share;
  if v_configuration_id is null then
    raise exception using errcode = '23514', message = 'PROJECT_ASSIGNMENT_BASELINE_REQUIRED';
  end if;

  for v_item in
    select value from jsonb_array_elements(p_assignments) order by (value->>'siteId')::bigint
  loop
    v_scheduled_date := nullif(v_item->>'scheduledInstallationDate', '')::date;
    if v_scheduled_date is null then
      raise exception 'SCHEDULED_INSTALLATION_DATE_REQUIRED' using errcode = '22023';
    end if;
    v_expected_version := coalesce((v_item->>'expectedVersion')::integer, 0);
    select * into v_site
    from public.project_sites
    where project_id = p_project_id
      and id = (v_item->>'siteId')::bigint
      and status = 'active'
      and source_presence_status = 'present'
    for update;
    if not found then
      raise exception using errcode = 'P0002', message = 'PROJECT_SITE_NOT_FOUND';
    end if;
    if v_team.project_area_id is not null
       and v_team.project_area_id is distinct from v_site.project_area_id then
      raise exception using errcode = '42501', message = 'PROJECT_ASSIGNMENT_AREA_MISMATCH';
    end if;
    if not exists (
      select 1
      from public.project_configuration_site_targets target
      where target.project_id = p_project_id
        and target.configuration_version_id = v_configuration_id
        and target.project_site_id = v_site.id
        and target.source_presence_status = 'present'
    ) then
      raise exception using errcode = '23514', message = 'PROJECT_ASSIGNMENT_BASELINE_REQUIRED';
    end if;

    select * into v_execution
    from public.project_site_executions
    where project_id = p_project_id and project_site_id = v_site.id
    for update;

    if not found then
      if v_expected_version <> 0 then
        raise exception using errcode = 'PT409', message = 'EXECUTION_VERSION_CONFLICT';
      end if;
      insert into public.project_site_executions (
        project_id, project_area_id, project_site_id, team_id, stage, version,
        scheduled_installation_date, assigned_user_id, assigned_by_user_id, assigned_at, updated_by_user_id
      ) values (
        p_project_id, v_site.project_area_id, v_site.id, p_team_id, 'assigned', 1,
        v_scheduled_date, null, p_actor_user_id, now(), p_actor_user_id
      ) returning id, version into v_execution_id, v_execution.version;
      v_from_stage := 'unassigned';
      v_event_type := 'assigned';
    else
      if v_execution.version <> v_expected_version then
        raise exception using errcode = 'PT409', message = 'EXECUTION_VERSION_CONFLICT';
      end if;
      if v_execution.stage not in ('unassigned', 'assigned') then
        raise exception using errcode = '23514', message = 'EXECUTION_ALREADY_STARTED';
      end if;
      v_execution_id := v_execution.id;
      v_from_stage := v_execution.stage;
      v_event_type := case when v_execution.team_id is null then 'assigned' else 'reassigned' end;
      update public.project_site_executions
      set team_id = p_team_id,
          scheduled_installation_date = v_scheduled_date,
          assigned_user_id = null,
          stage = 'assigned',
          version = version + 1,
          assigned_by_user_id = p_actor_user_id,
          assigned_at = now(),
          updated_by_user_id = p_actor_user_id
      where id = v_execution_id
      returning version into v_execution.version;
    end if;

    insert into public.project_site_equipment_executions (
      project_id, execution_id, project_site_id, configuration_version_id,
      equipment_type_id, baseline_unit_count
    )
    select
      p_project_id, v_execution_id, v_site.id, target.configuration_version_id,
      target.equipment_type_id, target.baseline_unit_count
    from public.project_configuration_site_targets target
    where target.project_id = p_project_id
      and target.configuration_version_id = v_configuration_id
      and target.project_site_id = v_site.id
      and target.source_presence_status = 'present'
    on conflict (project_id, execution_id, equipment_type_id) do update
    set configuration_version_id = excluded.configuration_version_id,
        baseline_unit_count = excluded.baseline_unit_count,
        version = public.project_site_equipment_executions.version + 1;

    insert into public.project_execution_events (
      project_id, project_area_id, project_site_id, execution_id, team_id,
      assigned_user_id, event_type, from_stage, to_stage, actor_user_id,
      request_metadata
    ) values (
      p_project_id, v_site.project_area_id, v_site.id, v_execution_id, p_team_id,
      null, v_event_type, v_from_stage, 'assigned', p_actor_user_id,
      coalesce(p_actor->'requestMetadata', '{}'::jsonb) || jsonb_build_object('scheduledInstallationDate', v_scheduled_date)
    );

    v_result := v_result || jsonb_build_array(jsonb_build_object(
      'siteId', v_site.id, 'executionId', v_execution_id, 'teamId', p_team_id,
      'stage', 'assigned', 'version', v_execution.version, 'scheduledInstallationDate', v_scheduled_date
    ));
  end loop;

  insert into public.audit_logs (
    event_type, actor_user_id, actor_name, actor_email, actor_role,
    target_type, target_id, target_label, action, after_json, metadata_json,
    ip_address, user_agent
  ) values (
    'project_execution', p_actor_user_id,
    coalesce(p_actor->>'name', ''), coalesce(p_actor->>'email', ''), v_role,
    'project', p_project_id::text, p_project_id::text, 'project_sites_assigned',
    jsonb_build_object('teamId', p_team_id, 'assignmentCount', jsonb_array_length(v_result)),
    jsonb_build_object(
      'siteIds', (select jsonb_agg((item->>'siteId')::bigint) from jsonb_array_elements(v_result) item),
      'configurationVersionId', v_configuration_id
    ),
    coalesce(p_actor->>'ipAddress', ''), coalesce(p_actor->>'userAgent', '')
  );

  return jsonb_build_object('assignments', v_result);
end;
$function$;

CREATE OR REPLACE FUNCTION public.create_project_plan_proposal(p_project_id bigint, p_expected_source_revision integer, p_expected_profile_version integer, p_source_import_id uuid, p_plan jsonb, p_area_items jsonb, p_actor_user_id bigint, p_actor jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare
  v_source_revision integer;
  v_profile_version integer;
  v_version_number integer;
  v_plan_version_id bigint;
  v_project_name text;
begin
  if coalesce(p_project_id, 0) <= 0 then
    raise exception using errcode = '22023', message = 'PROJECT_ID_REQUIRED';
  end if;
  if jsonb_typeof(coalesce(p_plan, '{}'::jsonb)) <> 'object' then
    raise exception using errcode = '22023', message = 'PLAN_PAYLOAD_INVALID';
  end if;
  if jsonb_typeof(coalesce(p_area_items, '[]'::jsonb)) <> 'array'
     or jsonb_array_length(coalesce(p_area_items, '[]'::jsonb)) = 0
     or jsonb_array_length(p_area_items) > 200 then
    raise exception using errcode = '22023', message = 'PLAN_AREA_ITEMS_INVALID';
  end if;

  select source_revision, name
    into v_source_revision, v_project_name
  from public.projects
  where id = p_project_id
  for update;

  if not found then
    raise exception using errcode = 'P0002', message = 'PROJECT_NOT_FOUND';
  end if;
  if v_source_revision is distinct from p_expected_source_revision then
    raise exception using errcode = 'PT409', message = 'PROJECT_SOURCE_REVISION_CONFLICT';
  end if;

  select version into v_profile_version
  from public.project_planning_profiles
  where project_id = p_project_id
  for update;

  if not found then
    raise exception using errcode = 'P0002', message = 'PROJECT_PLANNING_PROFILE_NOT_FOUND';
  end if;
  if v_profile_version is distinct from p_expected_profile_version then
    raise exception using errcode = 'PT409', message = 'PROJECT_PROFILE_VERSION_CONFLICT';
  end if;
  if not exists (
    select 1
    from public.project_site_imports
    where id = p_source_import_id
      and project_id = p_project_id
      and status = 'committed'
      and source_revision = p_expected_source_revision
  ) then
    raise exception using errcode = '23514', message = 'PROJECT_SOURCE_IMPORT_INVALID';
  end if;

  select coalesce(max(version_number), 0) + 1
    into v_version_number
  from public.project_plan_versions
  where project_id = p_project_id;

  insert into public.project_plan_versions (
    project_id,
    version_number,
    status,
    source_revision,
    source_import_id,
    profile_version,
    assumptions_json,
    plan_start_date,
    expected_completion_date,
    opportunity_completion_date,
    required_completion_date,
    risk_level,
    reason_codes,
    total_team_days,
    created_by_user_id
  ) values (
    p_project_id,
    v_version_number,
    'proposed',
    p_expected_source_revision,
    p_source_import_id,
    p_expected_profile_version,
    coalesce(p_plan->'assumptions', '{}'::jsonb),
    (p_plan->>'planStartDate')::date,
    (p_plan->>'expectedCompletionDate')::date,
    (p_plan->>'opportunityCompletionDate')::date,
    (p_plan->>'requiredCompletionDate')::date,
    p_plan->>'riskLevel',
    coalesce(p_plan->'reasonCodes', '[]'::jsonb),
    coalesce((p_plan->>'totalTeamDays')::integer, 0),
    p_actor_user_id
  )
  returning id into v_plan_version_id;

  insert into public.project_area_plan_items (
    project_id,
    plan_version_id,
    project_area_id,
    window_team_days,
    split_team_days,
    buffered_team_days,
    recommended_team_count,
    approved_team_count,
    parallel_wave,
    proposed_start_date,
    proposed_completion_date,
    approved_start_date,
    approved_completion_date,
    slack_working_days,
    risk_level,
    reason_codes
  )
  select
    p_project_id,
    v_plan_version_id,
    (item->>'projectAreaId')::bigint,
    coalesce((item->>'windowTeamDays')::numeric, 0),
    coalesce((item->>'splitTeamDays')::numeric, 0),
    coalesce((item->>'bufferedTeamDays')::integer, 0),
    coalesce((item->>'recommendedTeamCount')::integer, 0),
    coalesce((item->>'recommendedTeamCount')::integer, 0),
    (item->>'parallelWave')::integer,
    (item->>'proposedStartDate')::date,
    (item->>'proposedCompletionDate')::date,
    null,
    null,
    coalesce((item->>'slackWorkingDays')::integer, 0),
    item->>'riskLevel',
    coalesce(item->'reasonCodes', '[]'::jsonb)
  from jsonb_array_elements(p_area_items) as source(item);

  insert into public.audit_logs (
    event_type, actor_user_id, actor_name, actor_email, actor_role,
    target_type, target_id, target_label, action, before_json, after_json,
    metadata_json, ip_address, user_agent
  ) values (
    'project_plan',
    p_actor_user_id,
    coalesce(p_actor->>'name', ''),
    coalesce(p_actor->>'email', ''),
    coalesce(p_actor->>'role', ''),
    'project',
    p_project_id::text,
    coalesce(v_project_name, p_project_id::text),
    'project_plan_proposed',
    '{}'::jsonb,
    jsonb_build_object('planVersionId', v_plan_version_id, 'versionNumber', v_version_number),
    jsonb_build_object(
      'sourceRevision', p_expected_source_revision,
      'profileVersion', p_expected_profile_version,
      'riskLevel', p_plan->>'riskLevel'
    ),
    coalesce(p_actor->>'ipAddress', ''),
    coalesce(p_actor->>'userAgent', '')
  );

  return jsonb_build_object(
    'planVersionId', v_plan_version_id,
    'projectId', p_project_id,
    'versionNumber', v_version_number,
    'status', 'proposed',
    'sourceRevision', p_expected_source_revision,
    'profileVersion', p_expected_profile_version
  );
end;
$function$;

CREATE OR REPLACE FUNCTION public.create_project_site_import_preview(p_metadata jsonb, p_rows jsonb, p_issues jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_import_id uuid;
  v_project_id bigint;
  v_result jsonb;
  v_updated_row_count integer;
begin
  -- Authority is the function's service_role-only EXECUTE grant below. Keep
  -- the definer scope constrained to a valid project and its submitted rows.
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

  perform 1
  from public.projects project
  where project.id = v_project_id
  for share;
  if not found then
    raise exception using errcode = 'P0002', message = 'PROJECT_NOT_FOUND';
  end if;

  -- Validate the tenant/project, area, and active city ownership before the
  -- definer invokes the legacy insertion path.
  if exists (
    select 1
    from jsonb_to_recordset(p_rows) as row_data(
      "projectAreaId" bigint,
      "areaCode" text,
      "projectAreaCityId" bigint,
      "cityCode" text
    )
    left join public.project_areas area
      on area.id = row_data."projectAreaId"
     and area.project_id = v_project_id
     and lower(btrim(area.code)) = lower(btrim(row_data."areaCode"))
    left join public.project_area_cities project_city
      on project_city.id = row_data."projectAreaCityId"
     and project_city.project_id = v_project_id
     and project_city.project_area_id = row_data."projectAreaId"
     and lower(btrim(project_city.city_code)) = lower(btrim(row_data."cityCode"))
     and project_city.status = 'active'
    where area.id is null
       or row_data."projectAreaCityId" is null
       or project_city.id is null
  ) then
    raise exception using errcode = '23503', message = 'PROJECT_AREA_CITY_OWNERSHIP_MISMATCH';
  end if;

  v_result := public.create_project_site_import_preview_legacy(p_metadata, p_rows, p_issues);

  update public.project_site_import_rows persisted
  set project_area_city_id = row_data."projectAreaCityId",
      city_code = lower(btrim(row_data."cityCode")),
      education_office = coalesce(row_data."educationOffice", '')
  from jsonb_to_recordset(p_rows) as row_data(
    "rowNumber" integer,
    "projectAreaCityId" bigint,
    "cityCode" text,
    "educationOffice" text
  )
  where persisted.import_id = v_import_id
    and persisted.row_number = row_data."rowNumber";
  get diagnostics v_updated_row_count = row_count;
  if v_updated_row_count <> jsonb_array_length(p_rows) then
    raise exception using errcode = 'PT409', message = 'PROJECT_SITE_IMPORT_PREVIEW_ROWS_CHANGED';
  end if;

  return v_result;
end;
$function$;

CREATE OR REPLACE FUNCTION public.decide_project_change_request(p_project_id bigint, p_change_request_id bigint, p_expected_version integer, p_decision text, p_decision_reason text, p_actor_user_id bigint, p_actor_role text, p_actor jsonb, p_idempotency_key text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  p_command_type constant text := 'decide_project_change_request';
  v_project public.projects%rowtype;
  v_request public.project_change_requests%rowtype;
  v_replayed jsonb;
  v_result jsonb;
  v_key text := nullif(btrim(coalesce(p_idempotency_key, '')), '');
  v_decision text := lower(btrim(coalesce(p_decision, '')));
begin
  if v_key is null then
    raise exception using errcode = '22023', message = 'PROJECT_IDEMPOTENCY_KEY_REQUIRED';
  end if;
  if coalesce(p_actor_user_id, 0) <= 0
     or lower(btrim(coalesce(p_actor_role, ''))) <> 'admin'
     or not exists (
       select 1 from public.users actor
       where actor.id = p_actor_user_id and actor.status = 'active'
         and (actor.role = lower(btrim(p_actor_role))
              or exists (select 1 from public.user_workspace_roles role
                         where role.user_id = actor.id and role.role = lower(btrim(p_actor_role))))
     ) then
    raise exception using errcode = '42501', message = 'PROJECT_CONFIGURATION_ACCESS_DENIED';
  end if;
  if v_decision not in ('approved', 'rejected')
     or (v_decision = 'rejected' and btrim(coalesce(p_decision_reason, '')) = '') then
    raise exception using errcode = '22023', message = 'PROJECT_CHANGE_REQUEST_DECISION_INVALID';
  end if;

  select * into v_project from public.projects
  where id = p_project_id for update;
  if not found then raise exception using errcode = 'P0002', message = 'PROJECT_NOT_FOUND'; end if;

  if v_key is not null then
    select result into v_replayed
    from public.project_command_receipts
    where project_id = p_project_id and actor_user_id = p_actor_user_id
      and command_type = p_command_type and idempotency_key = v_key;
    if found then return v_replayed; end if;
  end if;

  select * into v_request
  from public.project_change_requests
  where project_id = p_project_id and id = p_change_request_id
  for update;
  if not found then raise exception using errcode = 'P0002', message = 'PROJECT_CHANGE_REQUEST_NOT_FOUND'; end if;
  if p_expected_version is null or p_expected_version <> v_request.version then
    raise exception using errcode = 'PT409', message = 'PROJECT_CHANGE_REQUEST_VERSION_CONFLICT';
  end if;
  if v_request.status <> 'proposed' then
    raise exception using errcode = '23514', message = 'PROJECT_CHANGE_REQUEST_NOT_PROPOSED';
  end if;

  update public.project_change_requests
  set status = v_decision, decided_by_user_id = p_actor_user_id,
      decided_at = now(), decision_reason = btrim(coalesce(p_decision_reason, '')),
      version = version + 1, updated_at = now()
  where project_id = p_project_id and id = p_change_request_id
  returning * into v_request;

  if v_decision = 'rejected' then
    update public.project_configuration_versions
    set status = 'rejected', rejected_by_user_id = p_actor_user_id,
        rejected_at = now(), version = version + 1
    where project_id = p_project_id
      and id = v_request.proposed_configuration_version_id
      and status = 'proposed';
  end if;

  v_result := jsonb_build_object(
    'changeRequestId', v_request.id,
    'projectId', v_request.project_id,
    'status', v_request.status,
    'version', v_request.version,
    'baseConfigurationVersionId', v_request.base_configuration_version_id,
    'proposedConfigurationVersionId', v_request.proposed_configuration_version_id,
    'decisionReason', v_request.decision_reason,
    'decidedAt', v_request.decided_at
  );

  insert into public.audit_logs (
    event_type, actor_user_id, actor_name, actor_email, actor_role,
    target_type, target_id, target_label, action, before_json, after_json,
    metadata_json, ip_address, user_agent
  ) values (
    'project_change_request', p_actor_user_id,
    coalesce(p_actor->>'name', ''), coalesce(p_actor->>'email', ''), lower(btrim(p_actor_role)),
    'project_change_request', v_request.id::text, v_project.name,
    'project_change_request_' || v_decision,
    jsonb_build_object('status', 'proposed', 'version', p_expected_version), v_result,
    jsonb_build_object('projectId', p_project_id),
    coalesce(p_actor->>'ipAddress', ''), coalesce(p_actor->>'userAgent', '')
  );

  if v_key is not null then
    insert into public.project_command_receipts (
      project_id, actor_user_id, command_type, idempotency_key, result
    ) values (p_project_id, p_actor_user_id, p_command_type, v_key, v_result);
  end if;
  return v_result;
end;
$function$;

CREATE OR REPLACE FUNCTION public.enforce_current_project_plan_profile()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare
  v_current_profile_version integer;
  v_latest_committed_version integer;
begin
  if new.status = 'approved'
     and old.status is distinct from 'approved' then
    select version
      into v_current_profile_version
    from public.project_planning_profiles
    where project_id = new.project_id
    for key share;

    if not found
       or new.profile_version is distinct from v_current_profile_version then
      raise exception using errcode = 'PT409', message = 'PLAN_PROFILE_STALE';
    end if;

    select max(version_number)
      into v_latest_committed_version
    from public.project_plan_versions
    where project_id = new.project_id
      and id <> new.id
      and status in ('approved', 'superseded');

    if coalesce(v_latest_committed_version, 0) >= new.version_number then
      raise exception using errcode = 'PT409', message = 'PLAN_VERSION_STALE';
    end if;
  end if;

  return new;
end;
$function$;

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

CREATE OR REPLACE FUNCTION public.execute_project_site_action(p_project_id bigint, p_project_site_id bigint, p_action text, p_expected_version integer, p_quantities jsonb, p_evidence jsonb, p_public_note text, p_internal_note text, p_reason text, p_idempotency_key text, p_actor_user_id bigint, p_actor_role text, p_actor jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare
  v_action text := lower(btrim(coalesce(p_action, '')));
  v_role text := lower(btrim(coalesce(p_actor_role, '')));
  v_key text := nullif(btrim(coalesce(p_idempotency_key, '')), '');
  v_reason text := btrim(coalesce(p_reason, ''));
  v_command_type text;
  v_execution public.project_site_executions%rowtype;
  v_configuration_id bigint;
  v_target_stage text;
  v_event_id bigint;
  v_new_version integer;
  v_item jsonb;
  v_lines jsonb;
  v_evidence jsonb := coalesce(p_evidence, '[]'::jsonb);
  v_equipment_type_id bigint;
  v_delivered integer;
  v_installed integer;
  v_accepted integer;
  v_result jsonb;
  v_replayed jsonb;
  v_receipt_fingerprint text;
  v_fingerprint_payload text;
  v_command_fingerprint text;
  v_allow_incomplete_closure boolean := false;
  v_evidence_count integer;
  v_line_count integer;
begin
  if v_action not in (
    'confirm_delivery', 'record_installation', 'require_correction',
    'resubmit_correction', 'approve_inspection', 'close_site', 'admin_override'
  ) then
    raise exception using errcode = '22023', message = 'PROJECT_ACTION_INVALID';
  end if;
  if v_key is null or length(v_key) > 200 then
    raise exception using errcode = '22023', message = 'PROJECT_IDEMPOTENCY_KEY_REQUIRED';
  end if;
  if coalesce(p_actor_user_id, 0) <= 0 or v_role not in ('admin', 'operations_manager', 'technician')
     or not exists (
       select 1
       from public.users actor
       where actor.id = p_actor_user_id
         and actor.status = 'active'
         and (
           actor.role = v_role
           or exists (
             select 1 from public.user_workspace_roles workspace_role
             where workspace_role.user_id = actor.id and workspace_role.role = v_role
           )
         )
     ) then
    raise exception using errcode = '42501', message = 'PROJECT_ACTION_ROLE_DENIED';
  end if;

  v_command_type := 'execute_project_site_action:' || v_action;
  v_fingerprint_payload := jsonb_build_object(
    'projectId', p_project_id,
    'siteId', p_project_site_id,
    'action', v_action,
    'expectedVersion', p_expected_version,
    'quantities', coalesce(p_quantities, 'null'::jsonb),
    'evidence', v_evidence,
    'publicNote', coalesce(p_public_note, ''),
    'internalNote', coalesce(p_internal_note, ''),
    'reason', v_reason,
    'actorUserId', p_actor_user_id,
    'actorRole', v_role
  )::text;
  -- The receipt column requires 64 lowercase hexadecimal characters. This is
  -- a deterministic collision guard, not a credential or signature.
  v_command_fingerprint := md5(v_fingerprint_payload)
    || md5('rentit-project-action:' || v_fingerprint_payload);

  select receipt.command_fingerprint, receipt.result
    into v_receipt_fingerprint, v_replayed
  from public.project_command_receipts receipt
  where receipt.project_id = p_project_id
    and receipt.actor_user_id = p_actor_user_id
    and receipt.command_type = v_command_type
    and receipt.idempotency_key = v_key;
  if found then
    if v_receipt_fingerprint is distinct from v_command_fingerprint then
      raise exception using errcode = 'P0001', message = 'PROJECT_IDEMPOTENCY_KEY_REUSED';
    end if;
    return v_replayed;
  end if;

  if jsonb_typeof(v_evidence) <> 'array'
     or jsonb_array_length(v_evidence) > 20 then
    raise exception using errcode = '22023', message = 'PROJECT_EXECUTION_EVIDENCE_INVALID';
  end if;
  if exists (
    select 1
    from jsonb_array_elements(v_evidence) source(item)
    where jsonb_typeof(item) <> 'object'
       or coalesce(item->>'objectKey', '') not like
            ('project-execution/' || p_project_id::text || '/' || p_project_site_id::text || '/%')
       or btrim(coalesce(item->>'fileName', '')) = ''
       or coalesce(item->>'contentType', '') not in (
            'image/jpeg', 'image/png', 'image/webp', 'application/pdf'
          )
       or coalesce((item->>'sizeBytes')::integer, 0) not between 1 and 10485760
       or coalesce(item->>'sha256', '') !~ '^[0-9a-f]{64}$'
       or coalesce(item->>'evidenceKind', 'stage_proof') not in (
            'stage_proof', 'inspection_report', 'closure_document'
          )
       or coalesce(item->>'evidenceCategory', '') not in (
            'serial_number', 'installation', 'old_unit', 'issues_extra_work'
          )
       or coalesce(item->>'visibility', '') not in ('internal', 'client')
  ) or coalesce((
    select sum((item->>'sizeBytes')::bigint)
    from jsonb_array_elements(v_evidence) source(item)
  ), 0) > 83886080 then
    raise exception using errcode = '22023', message = 'PROJECT_EXECUTION_EVIDENCE_INVALID';
  end if;

  select * into v_execution
  from public.project_site_executions
  where project_id = p_project_id
    and project_site_id = p_project_site_id
  for update;
  if not found then
    raise exception using errcode = 'P0002', message = 'PROJECT_SITE_EXECUTION_NOT_FOUND';
  end if;
  if v_execution.version <> p_expected_version then
    raise exception using errcode = 'PT409', message = 'EXECUTION_VERSION_CONFLICT';
  end if;

  select configuration.id into v_configuration_id
  from public.project_configuration_versions configuration
  where configuration.project_id = p_project_id
    and configuration.status = 'published'
  for share;
  if v_configuration_id is null then
    raise exception using errcode = '23514', message = 'PROJECT_EXECUTION_BASELINE_REQUIRED';
  end if;

  if exists (
    select 1
    from public.project_site_equipment_executions equipment
    join public.project_configuration_site_targets target
      on target.project_id = equipment.project_id
     and target.configuration_version_id = v_configuration_id
     and target.project_site_id = equipment.project_site_id
     and target.equipment_type_id = equipment.equipment_type_id
     and target.source_presence_status = 'present'
    where equipment.project_id = p_project_id
      and equipment.execution_id = v_execution.id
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
    and equipment.execution_id = v_execution.id
    and target.project_id = equipment.project_id
    and target.configuration_version_id = v_configuration_id
    and target.project_site_id = equipment.project_site_id
    and target.equipment_type_id = equipment.equipment_type_id
    and target.source_presence_status = 'present'
    and (
      equipment.configuration_version_id is distinct from target.configuration_version_id
      or equipment.baseline_unit_count is distinct from target.baseline_unit_count
    );

  insert into public.project_site_equipment_executions (
    project_id, execution_id, project_site_id, configuration_version_id,
    equipment_type_id, baseline_unit_count
  )
  select
    p_project_id, v_execution.id, p_project_site_id, target.configuration_version_id,
    target.equipment_type_id, target.baseline_unit_count
  from public.project_configuration_site_targets target
  where target.project_id = p_project_id
    and target.configuration_version_id = v_configuration_id
    and target.project_site_id = p_project_site_id
    and target.source_presence_status = 'present'
  on conflict (project_id, execution_id, equipment_type_id) do nothing;

  select count(*) into v_line_count
  from public.project_site_equipment_executions equipment
  where equipment.project_id = p_project_id
    and equipment.execution_id = v_execution.id;
  if v_line_count = 0 then
    raise exception using errcode = '23514', message = 'PROJECT_EXECUTION_BASELINE_REQUIRED';
  end if;

  v_lines := case
    when v_action = 'admin_override' and jsonb_typeof(coalesce(p_quantities, 'null'::jsonb)) = 'object'
      then coalesce(p_quantities->'lines', '[]'::jsonb)
    else coalesce(p_quantities, '[]'::jsonb)
  end;
  if jsonb_typeof(v_lines) <> 'array' or jsonb_array_length(v_lines) > 200
     or exists (
       select 1 from jsonb_array_elements(v_lines) source(item)
       where jsonb_typeof(item) <> 'object'
          or coalesce((item->>'equipmentTypeId')::bigint, 0) <= 0
     )
     or (
       select count(*) from jsonb_array_elements(v_lines) source(item)
     ) <> (
       select count(distinct (item->>'equipmentTypeId')::bigint)
       from jsonb_array_elements(v_lines) source(item)
     ) then
    raise exception using errcode = '22023', message = 'PROJECT_ACTION_QUANTITIES_INVALID';
  end if;

  if v_action in ('confirm_delivery', 'record_installation', 'resubmit_correction')
     and jsonb_array_length(v_lines) <> v_line_count then
    raise exception using errcode = '22023', message = 'PROJECT_ACTION_QUANTITIES_INVALID';
  end if;

  for v_item in select value from jsonb_array_elements(v_lines)
  loop
    v_equipment_type_id := (v_item->>'equipmentTypeId')::bigint;
    select delivered_unit_count, installed_unit_count, accepted_unit_count
      into v_delivered, v_installed, v_accepted
    from public.project_site_equipment_executions equipment
    where equipment.project_id = p_project_id
      and equipment.execution_id = v_execution.id
      and equipment.equipment_type_id = v_equipment_type_id
    for update;
    if not found then
      raise exception using errcode = '22023', message = 'PROJECT_ACTION_QUANTITIES_INVALID';
    end if;

    v_delivered := case
      when v_item ? 'deliveredUnitCount' then (v_item->>'deliveredUnitCount')::integer
      else v_delivered
    end;
    v_installed := case
      when v_item ? 'installedUnitCount' then (v_item->>'installedUnitCount')::integer
      else v_installed
    end;
    v_accepted := case
      when v_item ? 'acceptedUnitCount' then (v_item->>'acceptedUnitCount')::integer
      else v_accepted
    end;

    if exists (
      select 1
      from public.project_site_equipment_executions equipment
      where equipment.project_id = p_project_id
        and equipment.execution_id = v_execution.id
        and equipment.equipment_type_id = v_equipment_type_id
        and (
          v_delivered not between 0 and equipment.baseline_unit_count
          or v_installed not between 0 and v_delivered
          or v_accepted not between 0 and v_installed
        )
    ) then
      raise exception using errcode = '23514', message = 'PROJECT_EQUIPMENT_BASELINE_EXCEEDED';
    end if;

    update public.project_site_equipment_executions equipment
    set delivered_unit_count = v_delivered,
        installed_unit_count = v_installed,
        accepted_unit_count = v_accepted,
        delivered_by_user_id = case when v_item ? 'deliveredUnitCount' then p_actor_user_id else delivered_by_user_id end,
        installed_by_user_id = case when v_item ? 'installedUnitCount' then p_actor_user_id else installed_by_user_id end,
        accepted_by_user_id = case when v_item ? 'acceptedUnitCount' then p_actor_user_id else accepted_by_user_id end,
        delivered_at = case when v_item ? 'deliveredUnitCount' then now() else delivered_at end,
        installed_at = case when v_item ? 'installedUnitCount' then now() else installed_at end,
        accepted_at = case when v_item ? 'acceptedUnitCount' then now() else accepted_at end,
        version = equipment.version + 1
    where equipment.project_id = p_project_id
      and equipment.execution_id = v_execution.id
      and equipment.equipment_type_id = v_equipment_type_id;
  end loop;

  if v_action = 'confirm_delivery' then
    if v_role <> 'technician' then
      raise exception using errcode = '42501', message = 'PROJECT_ACTION_ROLE_DENIED';
    end if;
    if v_execution.assigned_user_id is distinct from p_actor_user_id then
      raise exception using errcode = '42501', message = 'PROJECT_ACTION_ASSIGNMENT_REQUIRED';
    end if;
    if v_execution.stage <> 'assigned' then
      raise exception using errcode = '23514', message = 'PROJECT_ACTION_STAGE_INVALID';
    end if;
    if exists (
      select 1 from public.project_site_equipment_executions equipment
      where equipment.project_id = p_project_id and equipment.execution_id = v_execution.id
        and equipment.delivered_unit_count <> equipment.baseline_unit_count
    ) then
      raise exception using errcode = '23514', message = 'PROJECT_DELIVERY_NOT_COMPLETE';
    end if;
    v_target_stage := 'delivered';
  elsif v_action in ('record_installation', 'resubmit_correction') then
    if v_role <> 'technician' then
      raise exception using errcode = '42501', message = 'PROJECT_ACTION_ROLE_DENIED';
    end if;
    if v_execution.assigned_user_id is distinct from p_actor_user_id then
      raise exception using errcode = '42501', message = 'PROJECT_ACTION_ASSIGNMENT_REQUIRED';
    end if;
    if (v_action = 'record_installation' and v_execution.stage <> 'delivered')
       or (v_action = 'resubmit_correction' and v_execution.stage <> 'correction_required') then
      raise exception using errcode = '23514', message = 'PROJECT_ACTION_STAGE_INVALID';
    end if;
    if not exists (
      select 1 from jsonb_array_elements(v_evidence) source(item)
      where coalesce(item->>'evidenceKind', 'stage_proof') = 'stage_proof'
    ) then
      raise exception using errcode = '23514', message = 'PROJECT_INSTALLATION_EVIDENCE_REQUIRED';
    end if;
    if exists (
      select 1 from public.project_site_equipment_executions equipment
      where equipment.project_id = p_project_id and equipment.execution_id = v_execution.id
        and equipment.installed_unit_count <> equipment.baseline_unit_count
    ) then
      raise exception using errcode = '23514', message = 'PROJECT_INSTALLATION_NOT_COMPLETE';
    end if;
    v_target_stage := 'installed';
  elsif v_action in ('require_correction', 'approve_inspection') then
    if v_role <> 'technician'
       or not exists (
         select 1
         from public.technicians manager
         join public.project_execution_team_members member
           on member.project_id = p_project_id
          and member.team_id = v_execution.team_id
          and member.user_id = p_actor_user_id
          and member.member_role = 'lead'
          and member.status = 'active'
         where manager.user_id = p_actor_user_id
           and manager.team_role = 'manager'
           and manager.manager_technician_id is null
       ) then
      raise exception using errcode = '42501', message = 'PROJECT_ACTION_ROLE_DENIED';
    end if;
    if v_execution.stage <> 'installed' then
      raise exception using errcode = '23514', message = 'PROJECT_ACTION_STAGE_INVALID';
    end if;
    if v_action = 'require_correction' then
      if length(v_reason) < 10 then
        raise exception using errcode = '22023', message = 'PROJECT_CORRECTION_REASON_REQUIRED';
      end if;
      v_target_stage := 'correction_required';
    else
      if exists (
        select 1 from public.project_site_equipment_executions equipment
        where equipment.project_id = p_project_id and equipment.execution_id = v_execution.id
          and equipment.installed_unit_count <> equipment.baseline_unit_count
      ) or not exists (
        select 1
        from public.project_execution_evidence evidence
        join public.project_execution_events event on event.id = evidence.event_id
        where event.project_id = p_project_id
          and event.project_site_id = p_project_site_id
          and evidence.evidence_kind = 'stage_proof'
      ) or not exists (
        select 1 from jsonb_array_elements(v_evidence) source(item)
        where item->>'evidenceKind' = 'inspection_report'
      ) then
        raise exception using errcode = '23514', message = 'PROJECT_INSPECTION_EVIDENCE_REQUIRED';
      end if;
      update public.project_site_equipment_executions equipment
      set accepted_unit_count = installed_unit_count,
          accepted_by_user_id = p_actor_user_id,
          accepted_at = now(),
          version = equipment.version + 1
      where equipment.project_id = p_project_id
        and equipment.execution_id = v_execution.id;
      v_target_stage := 'inspected';
    end if;
  elsif v_action = 'close_site' then
    if v_role not in ('admin', 'operations_manager') then
      raise exception using errcode = '42501', message = 'PROJECT_ACTION_ROLE_DENIED';
    end if;
    if v_execution.stage <> 'inspected'
       or exists (
         select 1 from public.project_site_equipment_executions equipment
         where equipment.project_id = p_project_id and equipment.execution_id = v_execution.id
           and equipment.accepted_unit_count <> equipment.baseline_unit_count
       )
       or exists (
         select 1 from public.project_change_requests request
         where request.project_id = p_project_id and request.status in ('proposed', 'approved')
       )
       or (
         not exists (
           select 1 from jsonb_array_elements(v_evidence) source(item)
           where item->>'evidenceKind' = 'closure_document'
         ) and length(v_reason) < 10
       ) then
      raise exception using errcode = '23514', message = 'PROJECT_CLOSURE_NOT_READY';
    end if;
    v_target_stage := 'closed';
  else
    if v_role <> 'admin' then
      raise exception using errcode = '42501', message = 'PROJECT_ACTION_ROLE_DENIED';
    end if;
    if length(v_reason) < 20 then
      raise exception using errcode = '22023', message = 'PROJECT_OVERRIDE_REASON_REQUIRED';
    end if;
    if jsonb_typeof(coalesce(p_quantities, 'null'::jsonb)) <> 'object' then
      raise exception using errcode = '22023', message = 'PROJECT_ACTION_QUANTITIES_INVALID';
    end if;
    v_target_stage := lower(btrim(coalesce(p_quantities->>'targetStage', '')));
    v_allow_incomplete_closure := coalesce((p_quantities->>'allowIncompleteClosure')::boolean, false);
    if v_target_stage not in (
      'assigned', 'delivered', 'installed', 'correction_required', 'inspected', 'closed'
    ) then
      raise exception using errcode = '22023', message = 'PROJECT_ACTION_STAGE_INVALID';
    end if;
    if v_target_stage = 'delivered'
       and exists (
         select 1 from public.project_site_equipment_executions equipment
         where equipment.project_id = p_project_id and equipment.execution_id = v_execution.id
           and equipment.delivered_unit_count <> equipment.baseline_unit_count
       ) and not v_allow_incomplete_closure then
      raise exception using errcode = '23514', message = 'PROJECT_DELIVERY_NOT_COMPLETE';
    end if;
    if v_target_stage = 'installed'
       and exists (
         select 1 from public.project_site_equipment_executions equipment
         where equipment.project_id = p_project_id and equipment.execution_id = v_execution.id
           and equipment.installed_unit_count <> equipment.baseline_unit_count
       ) and not v_allow_incomplete_closure then
      raise exception using errcode = '23514', message = 'PROJECT_INSTALLATION_NOT_COMPLETE';
    end if;
    if v_target_stage = 'closed'
       and exists (
         select 1 from public.project_site_equipment_executions equipment
         where equipment.project_id = p_project_id and equipment.execution_id = v_execution.id
           and equipment.accepted_unit_count <> equipment.baseline_unit_count
       ) and not v_allow_incomplete_closure then
      raise exception using errcode = '23514', message = 'PROJECT_CLOSURE_NOT_READY';
    end if;
  end if;

  update public.project_site_executions
  set stage = v_target_stage,
      version = version + 1,
      delivered_at = case when v_target_stage = 'delivered' then now() else delivered_at end,
      installed_at = case when v_target_stage = 'installed' then now() else installed_at end,
      inspected_at = case when v_target_stage = 'inspected' then now() else inspected_at end,
      closed_at = case when v_target_stage = 'closed' then now() else closed_at end,
      correction_reason = case
        when v_target_stage = 'correction_required' then v_reason
        else correction_reason
      end,
      correction_requested_at = case
        when v_target_stage = 'correction_required' then now()
        else correction_requested_at
      end,
      correction_requested_by_user_id = case
        when v_target_stage = 'correction_required' then p_actor_user_id
        else correction_requested_by_user_id
      end,
      correction_resubmitted_at = case
        when v_action = 'resubmit_correction' then now()
        else correction_resubmitted_at
      end,
      correction_resubmitted_by_user_id = case
        when v_action = 'resubmit_correction' then p_actor_user_id
        else correction_resubmitted_by_user_id
      end,
      updated_by_user_id = p_actor_user_id
  where id = v_execution.id
  returning version into v_new_version;

  insert into public.project_execution_events (
    project_id, project_area_id, project_site_id, execution_id, team_id,
    assigned_user_id, event_type, from_stage, to_stage, public_note,
    internal_note, actor_user_id, request_metadata
  ) values (
    p_project_id, v_execution.project_area_id, p_project_site_id,
    v_execution.id, v_execution.team_id, v_execution.assigned_user_id,
    v_action, v_execution.stage, v_target_stage,
    left(btrim(coalesce(p_public_note, '')), 2000),
    left(btrim(coalesce(p_internal_note, '')), 4000),
    p_actor_user_id,
    coalesce(p_actor->'requestMetadata', '{}'::jsonb)
      || jsonb_build_object('action', v_action, 'idempotencyKey', v_key)
  ) returning id into v_event_id;

  insert into public.project_execution_evidence (
    project_id, event_id, object_key, file_name, content_type, size_bytes,
    content_sha256, evidence_kind, evidence_category, visibility, uploaded_by_user_id
  )
  select p_project_id, v_event_id,
    item->>'objectKey', item->>'fileName', item->>'contentType',
    (item->>'sizeBytes')::integer, item->>'sha256',
    coalesce(item->>'evidenceKind', 'stage_proof'),
    coalesce(item->>'evidenceCategory', 'installation'), item->>'visibility',
    p_actor_user_id
  from jsonb_array_elements(v_evidence) source(item);

  v_evidence_count := jsonb_array_length(v_evidence);
  v_result := jsonb_build_object(
    'projectId', p_project_id,
    'siteId', p_project_site_id,
    'executionId', v_execution.id,
    'eventId', v_event_id,
    'action', v_action,
    'stage', v_target_stage,
    'version', v_new_version,
    'equipment', (
      select coalesce(jsonb_agg(jsonb_build_object(
        'equipmentTypeId', equipment.equipment_type_id,
        'baselineUnitCount', equipment.baseline_unit_count,
        'deliveredUnitCount', equipment.delivered_unit_count,
        'installedUnitCount', equipment.installed_unit_count,
        'acceptedUnitCount', equipment.accepted_unit_count,
        'version', equipment.version
      ) order by equipment.equipment_type_id), '[]'::jsonb)
      from public.project_site_equipment_executions equipment
      where equipment.project_id = p_project_id and equipment.execution_id = v_execution.id
    )
  );

  insert into public.audit_logs (
    event_type, actor_user_id, actor_name, actor_email, actor_role,
    target_type, target_id, target_label, action, before_json, after_json,
    metadata_json, ip_address, user_agent
  ) values (
    'project_execution', p_actor_user_id,
    coalesce(p_actor->>'name', ''), coalesce(p_actor->>'email', ''), v_role,
    'project_site', p_project_site_id::text, p_project_site_id::text,
    'project_site_action_executed',
    jsonb_build_object('stage', v_execution.stage, 'version', v_execution.version),
    v_result,
    jsonb_build_object(
      'projectId', p_project_id, 'action', v_action,
      'reason', v_reason, 'evidenceCount', v_evidence_count,
      'idempotencyKey', v_key, 'requestId', left(coalesce(p_actor->>'requestId', ''), 100)
    ),
    coalesce(p_actor->>'ipAddress', ''), coalesce(p_actor->>'userAgent', '')
  );

  insert into public.project_command_receipts (
    project_id, actor_user_id, command_type, idempotency_key,
    command_fingerprint, result
  ) values (
    p_project_id, p_actor_user_id, v_command_type, v_key,
    v_command_fingerprint, v_result
  );

  return v_result;
end;
$function$;

CREATE OR REPLACE FUNCTION public.propose_project_change_request(p_project_id bigint, p_change_request_id bigint, p_expected_version integer, p_actor_user_id bigint, p_actor_role text, p_actor jsonb, p_idempotency_key text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  p_command_type constant text := 'propose_project_change_request';
  v_project public.projects%rowtype;
  v_base public.project_configuration_versions%rowtype;
  v_proposed public.project_configuration_versions%rowtype;
  v_request public.project_change_requests%rowtype;
  v_replayed jsonb;
  v_result jsonb;
  v_key text := nullif(btrim(coalesce(p_idempotency_key, '')), '');
begin
  if v_key is null then
    raise exception using errcode = '22023', message = 'PROJECT_IDEMPOTENCY_KEY_REQUIRED';
  end if;
  if coalesce(p_actor_user_id, 0) <= 0
     or lower(btrim(coalesce(p_actor_role, ''))) not in ('admin', 'operations_manager')
     or not exists (
       select 1 from public.users actor
       where actor.id = p_actor_user_id
         and actor.status = 'active'
         and (
           actor.role = lower(btrim(p_actor_role))
           or exists (
             select 1 from public.user_workspace_roles role
             where role.user_id = actor.id and role.role = lower(btrim(p_actor_role))
           )
         )
     ) then
    raise exception using errcode = '42501', message = 'PROJECT_CONFIGURATION_ACCESS_DENIED';
  end if;

  select * into v_project
  from public.projects
  where id = p_project_id
  for update;
  if not found then
    raise exception using errcode = 'P0002', message = 'PROJECT_NOT_FOUND';
  end if;

  select result into v_replayed
  from public.project_command_receipts
  where project_id = p_project_id
    and actor_user_id = p_actor_user_id
    and command_type = p_command_type
    and idempotency_key = v_key;
  if found then return v_replayed; end if;

  select * into v_request
  from public.project_change_requests
  where project_id = p_project_id and id = p_change_request_id
  for update;
  if not found then
    raise exception using errcode = 'P0002', message = 'PROJECT_CHANGE_REQUEST_NOT_FOUND';
  end if;
  if p_expected_version is null or p_expected_version <> v_request.version then
    raise exception using errcode = 'PT409', message = 'PROJECT_CHANGE_REQUEST_VERSION_CONFLICT';
  end if;
  if v_request.status <> 'draft' then
    raise exception using errcode = '23514', message = 'PROJECT_CHANGE_REQUEST_NOT_DRAFT';
  end if;

  perform 1
  from public.project_configuration_versions configuration
  where configuration.id in (
    v_request.base_configuration_version_id,
    v_request.proposed_configuration_version_id
  )
  order by configuration.id
  for update;

  select * into v_base
  from public.project_configuration_versions
  where id = v_request.base_configuration_version_id;
  select * into v_proposed
  from public.project_configuration_versions
  where id = v_request.proposed_configuration_version_id;

  if v_base.id is null
     or v_proposed.id is null
     or v_base.project_id <> p_project_id
     or v_proposed.project_id <> p_project_id
     or v_base.status <> 'published'
     or v_proposed.status <> 'proposed'
     or v_proposed.source_revision <> v_project.source_revision then
    raise exception using errcode = '23514', message = 'PROJECT_CHANGE_REQUEST_NOT_READY';
  end if;

  update public.project_change_requests
  set status = 'proposed', proposed_at = now(), version = version + 1,
      updated_at = now()
  where project_id = p_project_id and id = p_change_request_id
  returning * into v_request;

  v_result := jsonb_build_object(
    'changeRequestId', v_request.id,
    'projectId', v_request.project_id,
    'requestType', v_request.request_type,
    'baseConfigurationVersionId', v_request.base_configuration_version_id,
    'proposedConfigurationVersionId', v_request.proposed_configuration_version_id,
    'status', v_request.status,
    'version', v_request.version,
    'proposedAt', v_request.proposed_at
  );

  insert into public.audit_logs (
    event_type, actor_user_id, actor_name, actor_email, actor_role,
    target_type, target_id, target_label, action, before_json, after_json,
    metadata_json, ip_address, user_agent
  ) values (
    'project_change_request', p_actor_user_id,
    coalesce(p_actor->>'name', ''), coalesce(p_actor->>'email', ''), lower(btrim(p_actor_role)),
    'project_change_request', v_request.id::text, v_project.name,
    'project_change_request_proposed',
    jsonb_build_object('status', 'draft', 'version', p_expected_version), v_result,
    jsonb_build_object('projectId', p_project_id),
    coalesce(p_actor->>'ipAddress', ''), coalesce(p_actor->>'userAgent', '')
  );

  insert into public.project_command_receipts (
    project_id, actor_user_id, command_type, idempotency_key, result
  ) values (p_project_id, p_actor_user_id, p_command_type, v_key, v_result);

  return v_result;
end;
$function$;

CREATE OR REPLACE FUNCTION public.propose_project_configuration(p_project_id bigint, p_configuration_version_id bigint, p_expected_version integer, p_change_request_type text, p_change_reason text, p_expected_impact text, p_before jsonb, p_after jsonb, p_actor_user_id bigint, p_actor_role text, p_actor jsonb, p_idempotency_key text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  p_command_type constant text := 'propose_project_configuration';
  v_project public.projects%rowtype;
  v_configuration public.project_configuration_versions%rowtype;
  v_base_configuration_id bigint;
  v_change_request_id bigint;
  v_has_delivery boolean;
  v_replayed jsonb;
  v_result jsonb;
  v_key text := nullif(btrim(coalesce(p_idempotency_key, '')), '');
begin
  if coalesce(p_actor_user_id, 0) <= 0
     or lower(btrim(coalesce(p_actor_role, ''))) not in ('admin', 'operations_manager')
     or not exists (
       select 1 from public.users actor
       where actor.id = p_actor_user_id and actor.status = 'active'
         and (
           actor.role = lower(btrim(p_actor_role))
           or exists (select 1 from public.user_workspace_roles role
                      where role.user_id = actor.id and role.role = lower(btrim(p_actor_role)))
         )
     ) then
    raise exception using errcode = '42501', message = 'PROJECT_CONFIGURATION_ACCESS_DENIED';
  end if;

  select * into v_project from public.projects
  where id = p_project_id for update;
  if not found then raise exception using errcode = 'P0002', message = 'PROJECT_NOT_FOUND'; end if;

  if v_key is not null then
    select result into v_replayed
    from public.project_command_receipts
    where project_id = p_project_id and actor_user_id = p_actor_user_id
      and command_type = p_command_type and idempotency_key = v_key;
    if found then return v_replayed; end if;
  end if;

  select * into v_configuration
  from public.project_configuration_versions
  where project_id = p_project_id and id = p_configuration_version_id
  for update;
  if not found then raise exception using errcode = 'P0002', message = 'PROJECT_CONFIGURATION_NOT_FOUND'; end if;
  if p_expected_version is null or p_expected_version <> v_configuration.version then
    raise exception using errcode = 'PT409', message = 'PROJECT_CONFIGURATION_VERSION_CONFLICT';
  end if;
  if v_configuration.status <> 'draft' then
    raise exception using errcode = '23514', message = 'PROJECT_CONFIGURATION_NOT_DRAFT';
  end if;
  if v_configuration.source_revision <> v_project.source_revision then
    raise exception using errcode = 'PT409', message = 'PROJECT_SOURCE_REVISION_CONFLICT';
  end if;

  perform public.assert_project_configuration_ready(p_project_id, p_configuration_version_id);

  select exists (
    select 1 from public.project_site_executions execution
    where execution.project_id = p_project_id
      and execution.stage in ('delivered', 'installed', 'inspected', 'closed')
  ) into v_has_delivery;

  select id into v_base_configuration_id
  from public.project_configuration_versions
  where project_id = p_project_id and status = 'published'
  for update;

  if nullif(lower(btrim(coalesce(p_change_request_type, ''))), '') is not null then
    raise exception using errcode = '23514', message = 'PROJECT_CHANGE_REQUEST_DRAFT_REQUIRED';
  end if;

  select request.id into v_change_request_id
  from public.project_change_requests request
  where request.project_id = p_project_id
    and request.base_configuration_version_id = v_base_configuration_id
    and request.proposed_configuration_version_id = p_configuration_version_id
    and request.status = 'draft'
  order by request.id desc
  limit 1
  for update;

  if v_has_delivery and (v_base_configuration_id is null or v_change_request_id is null) then
    raise exception using errcode = '23514', message = 'PROJECT_CHANGE_REQUEST_REQUIRED';
  end if;

  update public.project_configuration_versions
  set status = 'proposed', proposed_by_user_id = p_actor_user_id,
      proposed_at = now(), version = version + 1
  where project_id = p_project_id and id = p_configuration_version_id
  returning * into v_configuration;

  v_result := jsonb_build_object(
    'configurationVersionId', v_configuration.id,
    'projectId', v_configuration.project_id,
    'versionNumber', v_configuration.version_number,
    'sourceRevision', v_configuration.source_revision,
    'status', v_configuration.status,
    'version', v_configuration.version,
    'proposedAt', v_configuration.proposed_at,
    'changeRequestId', v_change_request_id
  );

  insert into public.audit_logs (
    event_type, actor_user_id, actor_name, actor_email, actor_role,
    target_type, target_id, target_label, action, before_json, after_json,
    metadata_json, ip_address, user_agent
  ) values (
    'project_configuration', p_actor_user_id,
    coalesce(p_actor->>'name', ''), coalesce(p_actor->>'email', ''), lower(btrim(p_actor_role)),
    'project_configuration', v_configuration.id::text, v_project.name,
    'project_configuration_proposed',
    jsonb_build_object('status', 'draft', 'version', p_expected_version), v_result,
    jsonb_build_object('projectId', p_project_id, 'changeRequestId', v_change_request_id),
    coalesce(p_actor->>'ipAddress', ''), coalesce(p_actor->>'userAgent', '')
  );

  if v_key is not null then
    insert into public.project_command_receipts (
      project_id, actor_user_id, command_type, idempotency_key, result
    ) values (p_project_id, p_actor_user_id, p_command_type, v_key, v_result);
  end if;
  return v_result;
end;
$function$;

CREATE OR REPLACE FUNCTION public.provision_project_eastern_area(p_project_id bigint, p_expected_catalog_version integer, p_expected_geography_version integer, p_area jsonb, p_actor_user_id bigint, p_actor_role text, p_actor jsonb, p_idempotency_key text, p_command_fingerprint text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  p_command_type constant text := 'provision_project_eastern_area';
  v_project public.projects%rowtype;
  v_existing public.project_areas%rowtype;
  v_result jsonb;
  v_before jsonb;
  v_area_snapshot jsonb;
  v_replayed jsonb;
  v_receipt_fingerprint text;
  v_command jsonb;
  v_area_existed boolean;
  v_key text := nullif(btrim(coalesce(p_idempotency_key, '')), '');
  v_fingerprint text := lower(btrim(coalesce(p_command_fingerprint, '')));
  v_name text := btrim(coalesce(p_area->>'name', ''));
  v_status text := lower(btrim(coalesce(p_area->>'status', '')));
  v_planned_start_date date;
  v_target_completion_date date;
  v_team_count integer;
  v_parallel_group_code text := btrim(coalesce(p_area->>'parallelGroupCode', ''));
  v_sort_order integer;
begin
  if coalesce(p_project_id, 0) <= 0
     or coalesce(p_actor_user_id, 0) <= 0
     or lower(btrim(coalesce(p_actor_role, ''))) <> 'admin'
     or not exists (
       select 1
       from public.users actor
       where actor.id = p_actor_user_id
         and actor.status = 'active'
         and (
           actor.role = 'admin'
           or exists (
             select 1
             from public.user_workspace_roles actor_role
             where actor_role.user_id = actor.id
               and actor_role.role = 'admin'
           )
         )
     ) then
    raise exception using errcode = '42501', message = 'PROJECT_EASTERN_AREA_ACCESS_DENIED';
  end if;

  if jsonb_typeof(coalesce(p_area, 'null'::jsonb)) is distinct from 'object'
     or not (p_area ?& array[
       'code', 'name', 'status', 'plannedStartDate', 'targetCompletionDate',
       'teamCount', 'parallelGroupCode', 'sortOrder'
     ])
     or p_area - array[
       'code', 'name', 'status', 'plannedStartDate', 'targetCompletionDate',
       'teamCount', 'parallelGroupCode', 'sortOrder'
     ] <> '{}'::jsonb
     or jsonb_typeof(p_area->'code') is distinct from 'string'
     or upper(btrim(p_area->>'code')) <> 'EST'
     or jsonb_typeof(p_area->'name') is distinct from 'string'
     or char_length(v_name) not between 1 and 160
     or jsonb_typeof(p_area->'status') is distinct from 'string'
     or v_status not in ('draft', 'planned', 'active', 'on_hold')
     or jsonb_typeof(p_area->'plannedStartDate') not in ('string', 'null')
     or jsonb_typeof(p_area->'targetCompletionDate') not in ('string', 'null')
     or (jsonb_typeof(p_area->'plannedStartDate') = 'string' and (p_area->>'plannedStartDate') !~ '^\d{4}-\d{2}-\d{2}$')
     or (jsonb_typeof(p_area->'targetCompletionDate') = 'string' and (p_area->>'targetCompletionDate') !~ '^\d{4}-\d{2}-\d{2}$')
     or jsonb_typeof(p_area->'teamCount') is distinct from 'number'
     or (p_area->>'teamCount')::numeric <> trunc((p_area->>'teamCount')::numeric)
     or (p_area->>'teamCount')::numeric not between 0 and 1000000
     or jsonb_typeof(p_area->'parallelGroupCode') is distinct from 'string'
     or char_length(v_parallel_group_code) > 40
     or jsonb_typeof(p_area->'sortOrder') is distinct from 'number'
     or (p_area->>'sortOrder')::numeric <> trunc((p_area->>'sortOrder')::numeric)
     or (p_area->>'sortOrder')::numeric not between 0 and 2147483647
     or v_key is null
     or char_length(v_key) > 200
     or v_fingerprint !~ '^[0-9a-f]{64}$' then
    raise exception using errcode = '22023', message = 'PROJECT_EASTERN_AREA_PAYLOAD_INVALID';
  end if;
  v_planned_start_date := case when jsonb_typeof(p_area->'plannedStartDate') = 'string' then (p_area->>'plannedStartDate')::date else null end;
  v_target_completion_date := case when jsonb_typeof(p_area->'targetCompletionDate') = 'string' then (p_area->>'targetCompletionDate')::date else null end;
  v_team_count := (p_area->>'teamCount')::integer;
  v_sort_order := (p_area->>'sortOrder')::integer;
  if v_planned_start_date is not null
     and v_target_completion_date is not null
     and v_target_completion_date < v_planned_start_date then
    raise exception using errcode = '22023', message = 'PROJECT_EASTERN_AREA_PAYLOAD_INVALID';
  end if;

  -- Version pins must never become SQL NULL comparisons that silently pass.
  if coalesce(p_expected_catalog_version, 0) <= 0
     or coalesce(p_expected_geography_version, 0) <= 0 then
    raise exception using errcode = 'PT409', message = 'PROJECT_EASTERN_AREA_VERSION_CONFLICT';
  end if;
  v_command := jsonb_build_object(
    'expectedCatalogVersion', p_expected_catalog_version,
    'expectedGeographyVersion', p_expected_geography_version,
    'area', jsonb_build_object(
      'code', 'EST', 'name', v_name, 'status', v_status,
      'plannedStartDate', v_planned_start_date,
      'targetCompletionDate', v_target_completion_date,
      'teamCount', v_team_count, 'parallelGroupCode', v_parallel_group_code,
      'sortOrder', v_sort_order
    )
  );

  select *
  into v_project
  from public.projects
  where id = p_project_id
  for update;
  if not found or upper(btrim(v_project.project_code)) <> 'SCHOOL-AC-2026' then
    raise exception using errcode = 'P0002', message = 'PROJECT_EASTERN_AREA_PROJECT_NOT_FOUND';
  end if;

  select receipt.command_fingerprint, receipt.result
  into v_receipt_fingerprint, v_replayed
  from public.project_command_receipts receipt
  where receipt.project_id = p_project_id
    and receipt.actor_user_id = p_actor_user_id
    and receipt.command_type = p_command_type
    and receipt.idempotency_key = v_key
  for update;
  if found then
    if v_receipt_fingerprint is distinct from v_fingerprint
       or v_replayed->'command' is distinct from v_command then
      raise exception using errcode = 'P0001', message = 'PROJECT_IDEMPOTENCY_KEY_REUSED';
    end if;
    return v_replayed;
  end if;

  if v_project.configuration_catalog_version <> p_expected_catalog_version
     or v_project.geography_version <> p_expected_geography_version then
    raise exception using errcode = 'PT409', message = 'PROJECT_EASTERN_AREA_VERSION_CONFLICT';
  end if;

  select *
  into v_existing
  from public.project_areas area
  where area.project_id = p_project_id
    and lower(btrim(area.code)) = 'est'
  for update;
  v_area_existed := found;

  if v_area_existed then
    if v_existing.code <> 'EST'
       or v_existing.name <> v_name
       or v_existing.status <> v_status
       or v_existing.planned_start_date is distinct from v_planned_start_date
       or v_existing.target_completion_date is distinct from v_target_completion_date
       or v_existing.allocated_team_count <> v_team_count
       or v_existing.parallel_group_code <> v_parallel_group_code
       or v_existing.sort_order <> v_sort_order then
      raise exception using errcode = '23514', message = 'PROJECT_EASTERN_AREA_CONFLICT';
    end if;
  else
    insert into public.project_areas (
      project_id, code, name, status, planned_start_date,
      target_completion_date, allocated_team_count, parallel_group_code, sort_order
    ) values (
      p_project_id, 'EST', v_name, v_status, v_planned_start_date,
      v_target_completion_date, v_team_count, v_parallel_group_code, v_sort_order
    ) returning * into v_existing;
  end if;

  v_area_snapshot := jsonb_build_object(
    'id', v_existing.id,
    'code', v_existing.code,
    'name', v_existing.name,
    'status', v_existing.status,
    'plannedStartDate', v_existing.planned_start_date,
    'targetCompletionDate', v_existing.target_completion_date,
    'teamCount', v_existing.allocated_team_count,
    'parallelGroupCode', v_existing.parallel_group_code,
    'sortOrder', v_existing.sort_order
  );
  v_before := jsonb_build_object(
    'projectId', p_project_id,
    'catalogVersion', v_project.configuration_catalog_version,
    'geographyVersion', v_project.geography_version,
    'area', case when v_area_existed then v_area_snapshot else null end
  );
  v_result := jsonb_build_object(
    'command', v_command,
    'outcome', case when v_before->'area' = 'null'::jsonb then 'created' else 'already_exists' end,
    'projectId', p_project_id,
    'catalogVersion', v_project.configuration_catalog_version,
    'geographyVersion', v_project.geography_version,
    'area', v_area_snapshot
  );

  insert into public.audit_logs (
    event_type, actor_user_id, actor_name, actor_email, actor_role,
    target_type, target_id, target_label, action,
    before_json, after_json, metadata_json, ip_address, user_agent
  ) values (
    'project_eastern_area', p_actor_user_id,
    coalesce(p_actor->>'name', ''), coalesce(p_actor->>'email', ''), 'admin',
    'project', p_project_id::text, v_project.name, 'project_eastern_area_provisioned',
    v_before, v_result,
    jsonb_build_object(
      'projectId', p_project_id,
      'idempotencyKey', v_key,
      'requestId', left(coalesce(p_actor->>'requestId', ''), 100),
      'commandFingerprint', v_fingerprint
    ),
    coalesce(p_actor->>'ipAddress', ''), coalesce(p_actor->>'userAgent', '')
  );

  insert into public.project_command_receipts (
    project_id, actor_user_id, command_type, idempotency_key,
    command_fingerprint, result
  ) values (
    p_project_id, p_actor_user_id, p_command_type, v_key,
    v_fingerprint, v_result
  );

  return v_result;
end;
$function$;

CREATE OR REPLACE FUNCTION public.save_project_change_request_draft(p_project_id bigint, p_change_request_id bigint, p_expected_version integer, p_request_type text, p_base_configuration_version_id bigint, p_proposed_configuration_version_id bigint, p_reason text, p_expected_impact text, p_before jsonb, p_after jsonb, p_actor_user_id bigint, p_actor_role text, p_actor jsonb, p_idempotency_key text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  p_command_type constant text := 'save_project_change_request_draft';
  v_project public.projects%rowtype;
  v_base public.project_configuration_versions%rowtype;
  v_proposed public.project_configuration_versions%rowtype;
  v_request public.project_change_requests%rowtype;
  v_before jsonb := '{}'::jsonb;
  v_replayed jsonb;
  v_result jsonb;
  v_key text := nullif(btrim(coalesce(p_idempotency_key, '')), '');
  v_request_type text := lower(btrim(coalesce(p_request_type, '')));
begin
  if coalesce(p_actor_user_id, 0) <= 0
     or lower(btrim(coalesce(p_actor_role, ''))) not in ('admin', 'operations_manager')
     or not exists (
       select 1 from public.users actor
       where actor.id = p_actor_user_id
         and actor.status = 'active'
         and (
           actor.role = lower(btrim(p_actor_role))
           or exists (
             select 1 from public.user_workspace_roles role
             where role.user_id = actor.id and role.role = lower(btrim(p_actor_role))
           )
         )
     ) then
    raise exception using errcode = '42501', message = 'PROJECT_CONFIGURATION_ACCESS_DENIED';
  end if;

  select * into v_project
  from public.projects
  where id = p_project_id
  for update;
  if not found then
    raise exception using errcode = 'P0002', message = 'PROJECT_NOT_FOUND';
  end if;

  if v_key is not null then
    select result into v_replayed
    from public.project_command_receipts
    where project_id = p_project_id
      and actor_user_id = p_actor_user_id
      and command_type = p_command_type
      and idempotency_key = v_key;
    if found then return v_replayed; end if;
  end if;

  if v_request_type not in ('area', 'equipment', 'quantity', 'date', 'capacity', 'site', 'grouped')
     or btrim(coalesce(p_reason, '')) = ''
     or jsonb_typeof(coalesce(p_before, 'null'::jsonb)) <> 'object'
     or jsonb_typeof(coalesce(p_after, 'null'::jsonb)) <> 'object'
     or p_base_configuration_version_id is null
     or p_proposed_configuration_version_id is null
     or p_base_configuration_version_id = p_proposed_configuration_version_id then
    raise exception using errcode = '22023', message = 'PROJECT_CHANGE_REQUEST_INVALID';
  end if;

  if p_change_request_id is null then
    if coalesce(p_expected_version, -1) <> 0 then
      raise exception using errcode = 'PT409', message = 'PROJECT_CHANGE_REQUEST_VERSION_CONFLICT';
    end if;
  else
    select * into v_request
    from public.project_change_requests
    where project_id = p_project_id and id = p_change_request_id
    for update;
    if not found then
      raise exception using errcode = 'P0002', message = 'PROJECT_CHANGE_REQUEST_NOT_FOUND';
    end if;
    if p_expected_version is null or p_expected_version <> v_request.version then
      raise exception using errcode = 'PT409', message = 'PROJECT_CHANGE_REQUEST_VERSION_CONFLICT';
    end if;
    if v_request.status <> 'draft' then
      raise exception using errcode = '23514', message = 'PROJECT_CHANGE_REQUEST_NOT_DRAFT';
    end if;

    v_before := jsonb_build_object(
      'requestType', v_request.request_type,
      'baseConfigurationVersionId', v_request.base_configuration_version_id,
      'proposedConfigurationVersionId', v_request.proposed_configuration_version_id,
      'reason', v_request.reason,
      'expectedImpact', v_request.expected_impact,
      'before', v_request.before_json,
      'after', v_request.after_json,
      'status', v_request.status,
      'version', v_request.version
    );
  end if;

  -- Lock both versions in deterministic identity order before validating them.
  perform 1
  from public.project_configuration_versions configuration
  where configuration.id in (
    p_base_configuration_version_id,
    p_proposed_configuration_version_id
  )
  order by configuration.id
  for update;

  select * into v_base
  from public.project_configuration_versions
  where id = p_base_configuration_version_id;
  select * into v_proposed
  from public.project_configuration_versions
  where id = p_proposed_configuration_version_id;

  if v_base.id is null
     or v_proposed.id is null
     or v_base.project_id <> p_project_id
     or v_proposed.project_id <> p_project_id
     or v_base.status <> 'published'
     or v_proposed.status not in ('draft', 'proposed') then
    raise exception using errcode = '23514', message = 'PROJECT_CHANGE_REQUEST_CONFIGURATION_INVALID';
  end if;

  if p_change_request_id is null then
    insert into public.project_change_requests (
      project_id, request_type, base_configuration_version_id,
      proposed_configuration_version_id, reason, expected_impact,
      before_json, after_json, status, requested_by_user_id
    ) values (
      p_project_id, v_request_type, p_base_configuration_version_id,
      p_proposed_configuration_version_id, btrim(p_reason),
      btrim(coalesce(p_expected_impact, '')), p_before, p_after,
      'draft', p_actor_user_id
    ) returning * into v_request;
  else
    update public.project_change_requests
    set request_type = v_request_type,
        base_configuration_version_id = p_base_configuration_version_id,
        proposed_configuration_version_id = p_proposed_configuration_version_id,
        reason = btrim(p_reason),
        expected_impact = btrim(coalesce(p_expected_impact, '')),
        before_json = p_before,
        after_json = p_after,
        version = version + 1,
        updated_at = now()
    where project_id = p_project_id and id = p_change_request_id
    returning * into v_request;
  end if;

  v_result := jsonb_build_object(
    'changeRequestId', v_request.id,
    'projectId', v_request.project_id,
    'requestType', v_request.request_type,
    'baseConfigurationVersionId', v_request.base_configuration_version_id,
    'proposedConfigurationVersionId', v_request.proposed_configuration_version_id,
    'reason', v_request.reason,
    'expectedImpact', v_request.expected_impact,
    'before', v_request.before_json,
    'after', v_request.after_json,
    'status', v_request.status,
    'version', v_request.version,
    'createdAt', v_request.created_at,
    'updatedAt', v_request.updated_at
  );

  insert into public.audit_logs (
    event_type, actor_user_id, actor_name, actor_email, actor_role,
    target_type, target_id, target_label, action, before_json, after_json,
    metadata_json, ip_address, user_agent
  ) values (
    'project_change_request', p_actor_user_id,
    coalesce(p_actor->>'name', ''), coalesce(p_actor->>'email', ''), lower(btrim(p_actor_role)),
    'project_change_request', v_request.id::text, v_project.name,
    'project_change_request_draft_saved', v_before, v_result,
    jsonb_build_object('projectId', p_project_id, 'idempotencyKey', v_key),
    coalesce(p_actor->>'ipAddress', ''), coalesce(p_actor->>'userAgent', '')
  );

  if v_key is not null then
    insert into public.project_command_receipts (
      project_id, actor_user_id, command_type, idempotency_key, result
    ) values (p_project_id, p_actor_user_id, p_command_type, v_key, v_result);
  end if;

  return v_result;
end;
$function$;

CREATE OR REPLACE FUNCTION public.save_project_configuration_catalog(p_project_id bigint, p_expected_catalog_version integer, p_areas jsonb, p_equipment_types jsonb, p_actor_user_id bigint, p_actor_role text, p_actor jsonb, p_idempotency_key text, p_command_fingerprint text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  p_command_type constant text := 'save_project_configuration_catalog';
  v_project public.projects%rowtype;
  v_item jsonb;
  v_id bigint;
  v_before jsonb;
  v_after jsonb;
  v_result jsonb;
  v_replayed jsonb;
  v_receipt_fingerprint text;
  v_key text := nullif(btrim(coalesce(p_idempotency_key, '')), '');
  v_fingerprint text := lower(btrim(coalesce(p_command_fingerprint, '')));
begin
  if coalesce(p_project_id, 0) <= 0
     or coalesce(p_actor_user_id, 0) <= 0
     or lower(btrim(coalesce(p_actor_role, ''))) <> 'admin'
     or not exists (
       select 1
       from public.users actor
       where actor.id = p_actor_user_id
         and actor.status = 'active'
         and (
           actor.role = 'admin'
           or exists (
             select 1 from public.user_workspace_roles role
             where role.user_id = actor.id and role.role = 'admin'
           )
         )
     ) then
    raise exception using errcode = '42501', message = 'PROJECT_CONFIGURATION_ACCESS_DENIED';
  end if;

  if jsonb_typeof(coalesce(p_areas, 'null'::jsonb)) <> 'array'
     or jsonb_typeof(coalesce(p_equipment_types, 'null'::jsonb)) <> 'array'
     or jsonb_array_length(p_areas) > 200
     or jsonb_array_length(p_equipment_types) > 200
     or v_fingerprint !~ '^[0-9a-f]{64}$' then
    raise exception using errcode = '22023', message = 'PROJECT_CONFIGURATION_CATALOG_PAYLOAD_INVALID';
  end if;

  select * into v_project
  from public.projects
  where id = p_project_id
  for update;
  if not found then
    raise exception using errcode = 'P0002', message = 'PROJECT_NOT_FOUND';
  end if;

  if v_key is not null then
    select command_fingerprint, result into v_receipt_fingerprint, v_replayed
    from public.project_command_receipts
    where project_id = p_project_id
      and actor_user_id = p_actor_user_id
      and command_type = p_command_type
      and idempotency_key = v_key;
    if found then
      if v_receipt_fingerprint is distinct from v_fingerprint then
        raise exception using errcode = 'P0001', message = 'PROJECT_IDEMPOTENCY_KEY_REUSED';
      end if;
      return v_replayed;
    end if;
  end if;

  if p_expected_catalog_version is null
     or p_expected_catalog_version <> v_project.configuration_catalog_version then
    raise exception using errcode = 'PT409', message = 'PROJECT_CONFIGURATION_CATALOG_VERSION_CONFLICT';
  end if;

  if exists (select 1 from jsonb_array_elements(p_areas) source(item) where jsonb_typeof(item) <> 'object')
     or exists (select 1 from jsonb_array_elements(p_equipment_types) source(item) where jsonb_typeof(item) <> 'object') then
    raise exception using errcode = '22023', message = 'PROJECT_CONFIGURATION_CATALOG_PAYLOAD_INVALID';
  end if;

  -- Validate the bounded scalar contract before any catalog row is touched.
  if exists (
    select 1 from jsonb_array_elements(p_areas) source(item)
    where jsonb_typeof(item->'code') <> 'string'
       or char_length(btrim(item->>'code')) not between 1 and 80
       or jsonb_typeof(item->'name') <> 'string'
       or char_length(btrim(item->>'name')) not between 1 and 160
       or jsonb_typeof(item->'status') <> 'string'
       or lower(btrim(item->>'status')) not in ('draft','planned','active','on_hold','completed','canceled')
       or jsonb_typeof(item->'teamCount') <> 'number'
       or (item->>'teamCount')::numeric <> trunc((item->>'teamCount')::numeric)
       or (item->>'teamCount')::numeric not between 0 and 2147483647
       or jsonb_typeof(item->'sortOrder') <> 'number'
       or (item->>'sortOrder')::numeric <> trunc((item->>'sortOrder')::numeric)
       or (item->>'sortOrder')::numeric not between 0 and 2147483647
       or (item ? 'parallelGroupCode' and jsonb_typeof(item->'parallelGroupCode') not in ('string','null'))
       or char_length(btrim(coalesce(item->>'parallelGroupCode',''))) > 40
       or (item ? 'projectAreaId' and jsonb_typeof(item->'projectAreaId') not in ('number','null'))
       or (jsonb_typeof(item->'projectAreaId') = 'number' and ((item->>'projectAreaId')::numeric <> trunc((item->>'projectAreaId')::numeric) or (item->>'projectAreaId')::numeric <= 0))
       or (item ? 'startDate' and jsonb_typeof(item->'startDate') not in ('string','null'))
       or (item ? 'targetCompletionDate' and jsonb_typeof(item->'targetCompletionDate') not in ('string','null'))
       or (item ? 'startDate' and item->>'startDate' is not null and item->>'startDate' !~ '^\d{4}-\d{2}-\d{2}$')
       or (item ? 'targetCompletionDate' and item->>'targetCompletionDate' is not null and item->>'targetCompletionDate' !~ '^\d{4}-\d{2}-\d{2}$')
  ) or exists (
    select 1 from jsonb_array_elements(p_equipment_types) source(item)
    where item ? 'metadata'
       or item ? 'metadataJson'
       or jsonb_typeof(item->'code') <> 'string'
       or char_length(btrim(item->>'code')) not between 1 and 80
       or jsonb_typeof(item->'nameAr') <> 'string'
       or char_length(btrim(item->>'nameAr')) not between 1 and 160
       or jsonb_typeof(item->'nameEn') <> 'string'
       or char_length(btrim(item->>'nameEn')) not between 1 and 160
       or jsonb_typeof(item->'unitName') <> 'string'
       or char_length(btrim(item->>'unitName')) not between 1 and 40
       or jsonb_typeof(item->'status') <> 'string'
       or lower(btrim(item->>'status')) not in ('active','inactive')
       or jsonb_typeof(item->'sortOrder') <> 'number'
       or (item->>'sortOrder')::numeric <> trunc((item->>'sortOrder')::numeric)
       or (item->>'sortOrder')::numeric not between 0 and 2147483647
       or (item ? 'equipmentTypeId' and jsonb_typeof(item->'equipmentTypeId') not in ('number','null'))
       or (jsonb_typeof(item->'equipmentTypeId') = 'number' and ((item->>'equipmentTypeId')::numeric <> trunc((item->>'equipmentTypeId')::numeric) or (item->>'equipmentTypeId')::numeric <= 0))
  ) then
    raise exception using errcode = '22023', message = 'PROJECT_CONFIGURATION_CATALOG_PAYLOAD_INVALID';
  end if;

  if exists (
    select 1 from jsonb_array_elements(p_areas) source(item)
    where item->>'projectAreaId' is not null
      and not exists (
        select 1 from public.project_areas area
        where area.project_id = p_project_id and area.id = (item->>'projectAreaId')::bigint
      )
  ) or exists (
    select 1 from jsonb_array_elements(p_equipment_types) source(item)
    where item->>'equipmentTypeId' is not null
      and not exists (
        select 1 from public.project_equipment_types equipment
        where equipment.project_id = p_project_id and equipment.id = (item->>'equipmentTypeId')::bigint
      )
  ) then
    raise exception using errcode = 'P0002', message = 'PROJECT_CONFIGURATION_CATALOG_ITEM_NOT_FOUND';
  end if;

  if exists (
    select 1 from jsonb_array_elements(p_areas) source(item)
    group by item->>'projectAreaId' having item->>'projectAreaId' is not null and count(*) > 1
  ) or exists (
    select 1 from jsonb_array_elements(p_areas) source(item)
    group by lower(btrim(item->>'code')) having count(*) > 1
  ) or exists (
    select 1 from jsonb_array_elements(p_areas) source(item)
    group by lower(btrim(item->>'name')) having count(*) > 1
  ) or exists (
    select 1 from jsonb_array_elements(p_equipment_types) source(item)
    group by item->>'equipmentTypeId' having item->>'equipmentTypeId' is not null and count(*) > 1
  ) or exists (
    select 1 from jsonb_array_elements(p_equipment_types) source(item)
    group by lower(btrim(item->>'code')) having count(*) > 1
  ) then
    raise exception using errcode = '22023', message = 'PROJECT_CONFIGURATION_CATALOG_PAYLOAD_INVALID';
  end if;

  if (select count(*) from public.project_areas where project_id = p_project_id)
       <> (select count(*) from jsonb_array_elements(p_areas) source(item) where item->>'projectAreaId' is not null)
     or (select count(*) from public.project_equipment_types where project_id = p_project_id)
       <> (select count(*) from jsonb_array_elements(p_equipment_types) source(item) where item->>'equipmentTypeId' is not null) then
    raise exception using errcode = 'P0001', message = 'PROJECT_CONFIGURATION_CATALOG_INCOMPLETE';
  end if;

  -- A referenced equipment identity is part of historical/source meaning. Its
  -- semantic fields cannot drift; status and ordering remain current catalog state.
  if exists (
    select 1
    from jsonb_array_elements(p_equipment_types) source(item)
    join public.project_equipment_types equipment
      on equipment.project_id = p_project_id
     and equipment.id = (item->>'equipmentTypeId')::bigint
    where item->>'equipmentTypeId' is not null
      and (
        equipment.code is distinct from btrim(item->>'code')
        or equipment.name_ar is distinct from btrim(item->>'nameAr')
        or equipment.name_en is distinct from btrim(item->>'nameEn')
        or equipment.unit_name is distinct from btrim(item->>'unitName')
      )
      and (
        exists (select 1 from public.project_configuration_targets target where target.project_id = p_project_id and target.equipment_type_id = equipment.id)
        or exists (select 1 from public.project_configuration_site_targets target where target.project_id = p_project_id and target.equipment_type_id = equipment.id)
        or exists (select 1 from public.project_site_equipment_targets target where target.project_id = p_project_id and target.equipment_type_id = equipment.id)
      )
  ) then
    raise exception using errcode = 'P0001', message = 'PROJECT_CONFIGURATION_CATALOG_ITEM_REFERENCED';
  end if;

  select jsonb_build_object(
    'catalogVersion', v_project.configuration_catalog_version,
    'areas', coalesce((select jsonb_agg(jsonb_build_object(
      'projectAreaId', area.id, 'code', area.code, 'name', area.name,
      'status', area.status, 'startDate', area.planned_start_date,
      'targetCompletionDate', area.target_completion_date,
      'teamCount', area.allocated_team_count, 'parallelGroupCode', area.parallel_group_code,
      'sortOrder', area.sort_order
    ) order by area.sort_order, area.id) from public.project_areas area where area.project_id = p_project_id), '[]'::jsonb),
    'equipmentTypes', coalesce((select jsonb_agg(jsonb_build_object(
      'equipmentTypeId', equipment.id, 'code', equipment.code,
      'nameAr', equipment.name_ar, 'nameEn', equipment.name_en,
      'unitName', equipment.unit_name, 'status', equipment.status,
      'sortOrder', equipment.sort_order
    ) order by equipment.sort_order, equipment.id) from public.project_equipment_types equipment where equipment.project_id = p_project_id), '[]'::jsonb)
  ) into v_before;

  begin
    for v_item in select item from jsonb_array_elements(p_areas) source(item)
    loop
      if v_item->>'projectAreaId' is null then
        insert into public.project_areas (
          project_id, code, name, status, planned_start_date,
          target_completion_date, allocated_team_count, parallel_group_code, sort_order
        ) values (
          p_project_id, btrim(v_item->>'code'), btrim(v_item->>'name'), lower(btrim(v_item->>'status')),
          nullif(v_item->>'startDate','')::date, nullif(v_item->>'targetCompletionDate','')::date,
          (v_item->>'teamCount')::integer, btrim(coalesce(v_item->>'parallelGroupCode','')),
          (v_item->>'sortOrder')::integer
        ) returning id into v_id;
      else
        update public.project_areas
        set code = btrim(v_item->>'code'),
            name = btrim(v_item->>'name'),
            status = lower(btrim(v_item->>'status')),
            planned_start_date = nullif(v_item->>'startDate','')::date,
            target_completion_date = nullif(v_item->>'targetCompletionDate','')::date,
            allocated_team_count = (v_item->>'teamCount')::integer,
            parallel_group_code = btrim(coalesce(v_item->>'parallelGroupCode','')),
            sort_order = (v_item->>'sortOrder')::integer,
            updated_at = now()
        where project_id = p_project_id and id = (v_item->>'projectAreaId')::bigint;
      end if;
    end loop;

    for v_item in select item from jsonb_array_elements(p_equipment_types) source(item)
    loop
      if v_item->>'equipmentTypeId' is null then
        insert into public.project_equipment_types (
          project_id, code, name_ar, name_en, unit_name, status, sort_order
        ) values (
          p_project_id, btrim(v_item->>'code'), btrim(v_item->>'nameAr'), btrim(v_item->>'nameEn'),
          btrim(v_item->>'unitName'), lower(btrim(v_item->>'status')), (v_item->>'sortOrder')::integer
        ) returning id into v_id;
      else
        update public.project_equipment_types
        set code = btrim(v_item->>'code'),
            name_ar = btrim(v_item->>'nameAr'),
            name_en = btrim(v_item->>'nameEn'),
            unit_name = btrim(v_item->>'unitName'),
            status = lower(btrim(v_item->>'status')),
            sort_order = (v_item->>'sortOrder')::integer,
            updated_at = now()
        where project_id = p_project_id and id = (v_item->>'equipmentTypeId')::bigint;
      end if;
    end loop;
  exception
    when data_exception or integrity_constraint_violation then
      raise exception using errcode = '22023', message = 'PROJECT_CONFIGURATION_CATALOG_PAYLOAD_INVALID';
  end;

  update public.projects
  set configuration_catalog_version = configuration_catalog_version + 1,
      updated_at = now()
  where id = p_project_id
  returning * into v_project;

  select jsonb_build_object(
    'catalogVersion', v_project.configuration_catalog_version,
    'areas', coalesce((select jsonb_agg(jsonb_build_object(
      'projectAreaId', area.id, 'code', area.code, 'name', area.name,
      'status', area.status, 'startDate', area.planned_start_date,
      'targetCompletionDate', area.target_completion_date,
      'teamCount', area.allocated_team_count, 'parallelGroupCode', area.parallel_group_code,
      'sortOrder', area.sort_order
    ) order by area.sort_order, area.id) from public.project_areas area where area.project_id = p_project_id), '[]'::jsonb),
    'equipmentTypes', coalesce((select jsonb_agg(jsonb_build_object(
      'equipmentTypeId', equipment.id, 'code', equipment.code,
      'nameAr', equipment.name_ar, 'nameEn', equipment.name_en,
      'unitName', equipment.unit_name, 'status', equipment.status,
      'sortOrder', equipment.sort_order
    ) order by equipment.sort_order, equipment.id) from public.project_equipment_types equipment where equipment.project_id = p_project_id), '[]'::jsonb)
  ) into v_result;

  v_after := v_result;
  insert into public.audit_logs (
    event_type, actor_user_id, actor_name, actor_email, actor_role,
    target_type, target_id, target_label, action, before_json, after_json,
    metadata_json, ip_address, user_agent
  ) values (
    'project_configuration_catalog', p_actor_user_id,
    coalesce(p_actor->>'name',''), coalesce(p_actor->>'email',''), 'admin',
    'project_configuration_catalog', p_project_id::text, v_project.name,
    'project_configuration_catalog_saved', v_before, v_after,
    jsonb_build_object(
      'projectId', p_project_id,
      'idempotencyKey', v_key,
      'requestId', left(coalesce(p_actor->>'requestId',''), 100)
    ),
    coalesce(p_actor->>'ipAddress',''), coalesce(p_actor->>'userAgent','')
  );

  if v_key is not null then
    insert into public.project_command_receipts (
      project_id, actor_user_id, command_type, idempotency_key,
      command_fingerprint, result
    ) values (
      p_project_id, p_actor_user_id, p_command_type, v_key,
      v_fingerprint, v_result
    );
  end if;

  return v_result;
end;
$function$;

CREATE OR REPLACE FUNCTION public.save_project_configuration_draft_registry_legacy(p_project_id bigint, p_configuration_version_id bigint, p_expected_version integer, p_expected_source_revision integer, p_reason text, p_impact_summary text, p_areas jsonb, p_targets jsonb, p_site_targets jsonb, p_actor_user_id bigint, p_actor_role text, p_actor jsonb, p_idempotency_key text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  p_command_type constant text := 'save_project_configuration_draft';
  v_project public.projects%rowtype;
  v_configuration public.project_configuration_versions%rowtype;
  v_replayed jsonb;
  v_result jsonb;
  v_before jsonb := '{}'::jsonb;
  v_key text := nullif(btrim(coalesce(p_idempotency_key, '')), '');
begin
  if coalesce(p_project_id, 0) <= 0
     or coalesce(p_actor_user_id, 0) <= 0
     or lower(btrim(coalesce(p_actor_role, ''))) not in ('admin', 'operations_manager')
     or not exists (
       select 1
       from public.users actor
       where actor.id = p_actor_user_id
         and actor.status = 'active'
         and (
           actor.role = lower(btrim(p_actor_role))
           or exists (
             select 1 from public.user_workspace_roles role
             where role.user_id = actor.id and role.role = lower(btrim(p_actor_role))
           )
         )
     ) then
    raise exception using errcode = '42501', message = 'PROJECT_CONFIGURATION_ACCESS_DENIED';
  end if;

  if jsonb_typeof(coalesce(p_areas, 'null'::jsonb)) <> 'array'
     or jsonb_typeof(coalesce(p_targets, 'null'::jsonb)) <> 'array'
     or jsonb_typeof(coalesce(p_site_targets, 'null'::jsonb)) <> 'array'
     or jsonb_array_length(p_areas) not between 1 and 500
     or jsonb_array_length(p_targets) not between 1 and 5000
     or jsonb_array_length(p_site_targets) not between 1 and 20000 then
    raise exception using errcode = '22023', message = 'PROJECT_CONFIGURATION_PAYLOAD_INVALID';
  end if;

  select * into v_project
  from public.projects
  where id = p_project_id
  for update;
  if not found then
    raise exception using errcode = 'P0002', message = 'PROJECT_NOT_FOUND';
  end if;

  if v_key is not null then
    select result into v_replayed
    from public.project_command_receipts
    where project_id = p_project_id
      and actor_user_id = p_actor_user_id
      and command_type = p_command_type
      and idempotency_key = v_key;
    if found then return v_replayed; end if;
  end if;

  if v_project.source_revision is distinct from p_expected_source_revision then
    raise exception using errcode = 'PT409', message = 'PROJECT_SOURCE_REVISION_CONFLICT';
  end if;

  if p_configuration_version_id is null then
    if coalesce(p_expected_version, -1) <> 0 then
      raise exception using errcode = 'PT409', message = 'PROJECT_CONFIGURATION_VERSION_CONFLICT';
    end if;

    insert into public.project_configuration_versions (
      project_id, version_number, source_revision, status, reason,
      impact_summary, created_by_user_id
    ) values (
      p_project_id,
      (select coalesce(max(existing.version_number), 0) + 1
       from public.project_configuration_versions existing
       where existing.project_id = p_project_id),
      p_expected_source_revision,
      'draft',
      btrim(coalesce(p_reason, '')),
      btrim(coalesce(p_impact_summary, '')),
      p_actor_user_id
    ) returning * into v_configuration;
  else
    select * into v_configuration
    from public.project_configuration_versions
    where id = p_configuration_version_id
      and project_id = p_project_id
    for update;
    if not found then
      raise exception using errcode = 'P0002', message = 'PROJECT_CONFIGURATION_NOT_FOUND';
    end if;
    if p_expected_version is null or p_expected_version <> v_configuration.version then
      raise exception using errcode = 'PT409', message = 'PROJECT_CONFIGURATION_VERSION_CONFLICT';
    end if;
    if v_configuration.status <> 'draft' then
      raise exception using errcode = '23514', message = 'PROJECT_CONFIGURATION_NOT_DRAFT';
    end if;
    if v_configuration.source_revision <> p_expected_source_revision then
      raise exception using errcode = 'PT409', message = 'PROJECT_SOURCE_REVISION_CONFLICT';
    end if;

    v_before := jsonb_build_object(
      'configurationVersionId', v_configuration.id,
      'version', v_configuration.version,
      'reason', v_configuration.reason,
      'impactSummary', v_configuration.impact_summary
    );

    update public.project_configuration_versions
    set reason = btrim(coalesce(p_reason, '')),
        impact_summary = btrim(coalesce(p_impact_summary, '')),
        version = version + 1
    where id = v_configuration.id
      and project_id = p_project_id
    returning * into v_configuration;
  end if;

  begin
    delete from public.project_configuration_site_targets
    where configuration_version_id = v_configuration.id;
    delete from public.project_configuration_targets
    where configuration_version_id = v_configuration.id;
    delete from public.project_configuration_areas
    where configuration_version_id = v_configuration.id;

    insert into public.project_configuration_areas (
      project_id, configuration_version_id, project_area_id, code, name,
      status, start_date, target_completion_date, team_count, daily_capacity,
      parallel_group_code, sort_order, change_status
    )
    select
      p_project_id,
      v_configuration.id,
      (item->>'projectAreaId')::bigint,
      btrim(item->>'code'),
      btrim(item->>'name'),
      coalesce(nullif(lower(btrim(item->>'status')), ''), 'active'),
      nullif(item->>'startDate', '')::date,
      nullif(item->>'targetCompletionDate', '')::date,
      coalesce((item->>'teamCount')::integer, 0),
      coalesce((item->>'dailyCapacity')::integer, 0),
      btrim(coalesce(item->>'parallelGroupCode', '')),
      coalesce((item->>'sortOrder')::integer, 0),
      coalesce(nullif(lower(btrim(item->>'changeStatus')), ''), 'unchanged')
    from jsonb_array_elements(p_areas) source(item);

    insert into public.project_configuration_targets (
      project_id, configuration_version_id, project_area_id, equipment_type_id,
      target_unit_count, target_school_count, units_per_team_day,
      risk_buffer_percent, schedule_constraints_json
    )
    select
      p_project_id,
      v_configuration.id,
      (item->>'projectAreaId')::bigint,
      (item->>'equipmentTypeId')::bigint,
      coalesce((item->>'targetUnitCount')::integer, 0),
      coalesce((item->>'targetSchoolCount')::integer, 0),
      coalesce((item->>'unitsPerTeamDay')::numeric, 0),
      coalesce((item->>'riskBufferPercent')::numeric, 0),
      coalesce(item->'scheduleConstraints', '{}'::jsonb)
    from jsonb_array_elements(p_targets) source(item);

    insert into public.project_configuration_site_targets (
      project_id, configuration_version_id, project_area_id, project_site_id,
      equipment_type_id, baseline_unit_count, source_revision,
      source_import_id, source_presence_status
    )
    select
      p_project_id,
      v_configuration.id,
      (item->>'projectAreaId')::bigint,
      (item->>'projectSiteId')::bigint,
      (item->>'equipmentTypeId')::bigint,
      coalesce((item->>'baselineUnitCount')::integer, 0),
      coalesce((item->>'sourceRevision')::integer, p_expected_source_revision),
      nullif(item->>'sourceImportId', '')::uuid,
      coalesce(nullif(lower(btrim(item->>'sourcePresenceStatus')), ''), 'present')
    from jsonb_array_elements(p_site_targets) source(item);
  exception
    when data_exception or integrity_constraint_violation then
      raise exception using errcode = '22023', message = 'PROJECT_CONFIGURATION_PAYLOAD_INVALID';
  end;

  v_result := jsonb_build_object(
    'configurationVersionId', v_configuration.id,
    'projectId', v_configuration.project_id,
    'versionNumber', v_configuration.version_number,
    'sourceRevision', v_configuration.source_revision,
    'status', v_configuration.status,
    'version', v_configuration.version,
    'reason', v_configuration.reason,
    'impactSummary', v_configuration.impact_summary,
    'areaCount', jsonb_array_length(p_areas),
    'targetCount', jsonb_array_length(p_targets),
    'siteTargetCount', jsonb_array_length(p_site_targets)
  );

  insert into public.audit_logs (
    event_type, actor_user_id, actor_name, actor_email, actor_role,
    target_type, target_id, target_label, action, before_json, after_json,
    metadata_json, ip_address, user_agent
  ) values (
    'project_configuration', p_actor_user_id,
    coalesce(p_actor->>'name', ''), coalesce(p_actor->>'email', ''), lower(btrim(p_actor_role)),
    'project_configuration', v_configuration.id::text, v_project.name,
    'project_configuration_draft_saved', v_before, v_result,
    jsonb_build_object('projectId', p_project_id, 'idempotencyKey', v_key),
    coalesce(p_actor->>'ipAddress', ''), coalesce(p_actor->>'userAgent', '')
  );

  if v_key is not null then
    insert into public.project_command_receipts (
      project_id, actor_user_id, command_type, idempotency_key, result
    ) values (p_project_id, p_actor_user_id, p_command_type, v_key, v_result);
  end if;

  return v_result;
end;
$function$;

CREATE OR REPLACE FUNCTION public.save_project_configuration_draft(p_project_id bigint, p_configuration_version_id bigint, p_expected_version integer, p_expected_source_revision integer, p_reason text, p_impact_summary text, p_areas jsonb, p_targets jsonb, p_site_targets jsonb, p_actor_user_id bigint, p_actor_role text, p_actor jsonb, p_idempotency_key text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_project public.projects%rowtype;
  v_targets jsonb;
  v_site_targets jsonb;
  v_key text := nullif(btrim(coalesce(p_idempotency_key, '')), '');
  v_replayed jsonb;
begin
  if coalesce(p_project_id, 0) <= 0
     or coalesce(p_actor_user_id, 0) <= 0
     or lower(btrim(coalesce(p_actor_role, ''))) not in ('admin', 'operations_manager')
     or not exists (
       select 1
       from public.users actor
       where actor.id = p_actor_user_id
         and actor.status = 'active'
         and (
           actor.role = lower(btrim(p_actor_role))
           or exists (
             select 1 from public.user_workspace_roles actor_role
             where actor_role.user_id = actor.id
               and actor_role.role = lower(btrim(p_actor_role))
           )
         )
     ) then
    raise exception using errcode = '42501', message = 'PROJECT_CONFIGURATION_ACCESS_DENIED';
  end if;

  if jsonb_typeof(coalesce(p_areas, 'null'::jsonb)) <> 'array'
     or jsonb_typeof(coalesce(p_targets, 'null'::jsonb)) <> 'array'
     or jsonb_typeof(coalesce(p_site_targets, 'null'::jsonb)) <> 'array'
     or jsonb_array_length(p_areas) not between 1 and 500
     or jsonb_array_length(p_targets) not between 1 and 5000
     or jsonb_array_length(p_site_targets) not between 1 and 20000 then
    raise exception using errcode = '22023', message = 'PROJECT_CONFIGURATION_PAYLOAD_INVALID';
  end if;

  select * into v_project
  from public.projects
  where id = p_project_id
  for update;
  if not found then
    raise exception using errcode = 'P0002', message = 'PROJECT_NOT_FOUND';
  end if;

  select result into v_replayed
  from public.project_command_receipts
  where project_id = p_project_id
    and actor_user_id = p_actor_user_id
    and command_type = 'save_project_configuration_draft'
    and idempotency_key = v_key;
  if found then return v_replayed; end if;

  if v_project.source_revision is distinct from p_expected_source_revision then
    raise exception using errcode = 'PT409', message = 'PROJECT_SOURCE_REVISION_CONFLICT';
  end if;

  select coalesce(jsonb_agg(
    jsonb_build_object(
      'projectAreaId', totals.project_area_id,
      'equipmentTypeId', totals.equipment_type_id,
      'targetUnitCount', totals.target_units,
      'targetSchoolCount', totals.target_schools,
      'unitsPerTeamDay', coalesce(nullif(browser.item->>'unitsPerTeamDay', '')::numeric, 0),
      'riskBufferPercent', coalesce(nullif(browser.item->>'riskBufferPercent', '')::numeric, 0),
      'scheduleConstraints', coalesce(browser.item->'scheduleConstraints', '{}'::jsonb)
    ) order by totals.project_area_id, totals.equipment_type_id
  ), '[]'::jsonb)
  into v_targets
  from (
    select area.id as project_area_id,
           equipment.id as equipment_type_id,
           coalesce(sum(coalesce(source.baseline_unit_count, source.planned_unit_count, 0)), 0)::integer as target_units,
           count(distinct site.id) filter (
             where coalesce(source.baseline_unit_count, source.planned_unit_count, 0) > 0
           )::integer as target_schools
    from public.project_areas area
    join public.project_equipment_types equipment
      on equipment.project_id = area.project_id
     and equipment.status = 'active'
    left join public.project_sites site
      on site.project_id = area.project_id
     and site.project_area_id = area.id
     and site.site_type = 'school'
     and site.status = 'active'
     and site.source_presence_status = 'present'
     and exists (
       select 1
       from public.project_site_imports latest_import
       where latest_import.project_id = p_project_id
         and latest_import.id = site.last_seen_import_id
         and latest_import.status = 'committed'
     )
    left join public.project_site_equipment_targets source
      on source.project_id = site.project_id
     and source.project_site_id = site.id
     and source.equipment_type_id = equipment.id
     and source.source_presence_status = 'present'
    where area.project_id = p_project_id
      and area.status in ('planned', 'active', 'on_hold')
      and exists (
        select 1
        from jsonb_array_elements(p_areas) submitted_area(item)
        where (submitted_area.item->>'projectAreaId')::bigint = area.id
          and coalesce(nullif(lower(btrim(submitted_area.item->>'status')), ''), 'active') <> 'inactive'
      )
    group by area.id, equipment.id
  ) totals
  left join lateral (
    select item
    from jsonb_array_elements(p_targets) submitted(item)
    where (item->>'projectAreaId')::bigint = totals.project_area_id
      and (item->>'equipmentTypeId')::bigint = totals.equipment_type_id
    order by item->>'projectAreaId', item->>'equipmentTypeId'
    limit 1
  ) browser on true;

  select coalesce(jsonb_agg(
    jsonb_build_object(
      'projectAreaId', site.project_area_id,
      'projectSiteId', site.id,
      'equipmentTypeId', equipment.id,
      'baselineUnitCount', coalesce(source.baseline_unit_count, source.planned_unit_count, 0),
      'sourceRevision', site.source_revision,
      'sourceImportId', coalesce(source.source_import_id, site.last_seen_import_id),
      'sourcePresenceStatus', 'present'
    ) order by site.id, equipment.id
  ), '[]'::jsonb)
  into v_site_targets
  from public.project_sites site
  cross join public.project_equipment_types equipment
  left join public.project_site_equipment_targets source
    on source.project_id = site.project_id
   and source.project_site_id = site.id
   and source.equipment_type_id = equipment.id
   and source.source_presence_status = 'present'
  where site.project_id = p_project_id
    and site.site_type = 'school'
    and site.status = 'active'
    and site.source_presence_status = 'present'
    and exists (
      select 1
      from public.project_site_imports latest_import
      where latest_import.project_id = p_project_id
        and latest_import.id = site.last_seen_import_id
        and latest_import.status = 'committed'
    )
    and equipment.project_id = p_project_id
    and equipment.status = 'active';

  return public.save_project_configuration_draft_registry_legacy(
    p_project_id, p_configuration_version_id, p_expected_version,
    p_expected_source_revision, p_reason, p_impact_summary, p_areas,
    v_targets, v_site_targets, p_actor_user_id, p_actor_role, p_actor,
    p_idempotency_key
  );
end;
$function$;

CREATE OR REPLACE FUNCTION public.set_project_uploader_access(p_project_id bigint, p_user_id bigint, p_status text, p_expected_version integer, p_actor_user_id bigint, p_actor_role text, p_actor jsonb DEFAULT '{}'::jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  normalized_status text := lower(btrim(coalesce(p_status, '')));
  previous_access public.project_uploader_access%rowtype;
  current_access public.project_uploader_access%rowtype;
  uploader public.users%rowtype;
begin
  if coalesce(p_project_id, 0) <= 0
     or coalesce(p_user_id, 0) <= 0
     or coalesce(p_actor_user_id, 0) <= 0
     or normalized_status not in ('active', 'revoked')
     or lower(btrim(coalesce(p_actor_role, ''))) <> 'admin'
     or not exists (
       select 1
       from public.users actor
       where actor.id = p_actor_user_id
         and actor.status = 'active'
         and (
           actor.role = 'admin'
           or exists (
             select 1
             from public.user_workspace_roles actor_role
             where actor_role.user_id = actor.id and actor_role.role = 'admin'
           )
         )
     ) then
    raise exception using errcode = '42501', message = 'PROJECT_UPLOADER_ACCESS_DENIED';
  end if;

  perform 1
  from public.projects
  where id = p_project_id
  for update;

  if not found then
    raise exception using errcode = '42501', message = 'PROJECT_UPLOADER_ACCESS_DENIED';
  end if;

  select * into uploader
  from public.users
  where id = p_user_id;

  if not found then
    raise exception using errcode = '42501', message = 'PROJECT_UPLOADER_ACCESS_DENIED';
  end if;

  select * into previous_access
  from public.project_uploader_access
  where project_id = p_project_id and user_id = p_user_id
  for update;

  if (previous_access.id is null and coalesce(p_expected_version, -1) <> 0)
     or (previous_access.id is not null and p_expected_version is distinct from previous_access.version) then
    raise exception using errcode = 'PT409', message = 'PROJECT_UPLOADER_ACCESS_VERSION_CONFLICT';
  end if;

  if previous_access.id is null and normalized_status = 'revoked' then
    raise exception using errcode = '42501', message = 'PROJECT_UPLOADER_ACCESS_DENIED';
  end if;

  if normalized_status = 'active' and (
    uploader.status <> 'active'
    or not (
      uploader.role = 'excel_uploader'
      or exists (
        select 1
        from public.user_workspace_roles workspace_role
        where workspace_role.user_id = uploader.id
          and workspace_role.role = 'excel_uploader'
      )
    )
  ) then
    raise exception using errcode = '42501', message = 'PROJECT_UPLOADER_ACCESS_DENIED';
  end if;

  insert into public.project_uploader_access (
    project_id, user_id, status, granted_by_user_id, revoked_by_user_id,
    granted_at, revoked_at, version
  ) values (
    p_project_id,
    p_user_id,
    normalized_status,
    p_actor_user_id,
    case when normalized_status = 'revoked' then p_actor_user_id else null end,
    now(),
    case when normalized_status = 'revoked' then now() else null end,
    1
  )
  on conflict (project_id, user_id) do update set
    status = excluded.status,
    granted_by_user_id = case
      when excluded.status = 'active' then excluded.granted_by_user_id
      else public.project_uploader_access.granted_by_user_id
    end,
    granted_at = case
      when excluded.status = 'active' then excluded.granted_at
      else public.project_uploader_access.granted_at
    end,
    revoked_by_user_id = excluded.revoked_by_user_id,
    revoked_at = excluded.revoked_at,
    version = public.project_uploader_access.version + 1,
    updated_at = now()
  returning * into current_access;

  insert into public.audit_logs (
    event_type, actor_user_id, actor_name, actor_email, actor_role,
    target_type, target_id, target_label, action,
    before_json, after_json, metadata_json, ip_address, user_agent
  ) values (
    'project_uploader_access_changed',
    p_actor_user_id,
    coalesce(p_actor->>'name', ''),
    coalesce(p_actor->>'email', ''),
    'admin',
    'project_uploader_access',
    current_access.id::text,
    uploader.email,
    case when normalized_status = 'active' then 'grant' else 'revoke' end,
    case
      when previous_access.id is null then '{}'::jsonb
      else jsonb_build_object('status', previous_access.status, 'version', previous_access.version)
    end,
    jsonb_build_object('status', current_access.status, 'version', current_access.version),
    jsonb_build_object(
      'projectId', p_project_id,
      'userId', p_user_id,
      'requestMetadata', coalesce(p_actor->'requestMetadata', '{}'::jsonb)
    ),
    coalesce(p_actor->>'ipAddress', ''),
    coalesce(p_actor->>'userAgent', '')
  );

  return jsonb_build_object(
    'id', current_access.id,
    'projectId', current_access.project_id,
    'userId', current_access.user_id,
    'status', current_access.status,
    'version', current_access.version,
    'grantedAt', current_access.granted_at,
    'revokedAt', current_access.revoked_at,
    'updatedAt', current_access.updated_at
  );
end;
$function$;

CREATE OR REPLACE FUNCTION public.submit_project_customer_school(p_project_id bigint, p_site_id bigint, p_customer_user_id bigint, p_kind text, p_details text, p_phone text, p_key uuid, p_fingerprint text, p_files jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare
  v_site public.project_sites%rowtype;
  v_customer public.users%rowtype;
  v_previous public.project_customer_submissions%rowtype;
  v_complaint_id bigint;
  v_id bigint;
begin
  select * into v_customer from public.users where id=p_customer_user_id and status='active';
  if not found or not (v_customer.role='customer' or exists(select 1 from public.user_workspace_roles where user_id=p_customer_user_id and role='customer')) then
    raise exception 'CUSTOMER_ACCESS_REQUIRED' using errcode='42501';
  end if;
  perform 1 from public.project_customer_access a join public.projects p on p.id=a.project_id
    where a.project_id=p_project_id and a.user_id=p_customer_user_id and a.status='active' and p.status <> 'canceled' for share of a, p;
  if not found then raise exception 'CUSTOMER_ACCESS_REQUIRED' using errcode='42501'; end if;
  select * into v_site from public.project_sites where project_id=p_project_id and id=p_site_id
    and site_type='school' and status='active' and source_presence_status='present' for share;
  if not found then raise exception 'SCHOOL_NOT_FOUND' using errcode='P0002'; end if;
  if p_kind not in ('photos','installation_complaint','other_complaint') or p_kind is null
    or coalesce(length(btrim(p_details)),0) not between 1 and 4000
    or p_key is null or coalesce(length(p_fingerprint),0) <> 64
    or jsonb_typeof(p_files) is distinct from 'array' or jsonb_array_length(p_files)>5
    or (p_kind='photos' and jsonb_array_length(p_files)=0)
    or (p_kind<>'photos' and (length(btrim(p_details))<10 or coalesce(p_phone,'') !~ '^\+?[0-9]{9,15}$')) then
    raise exception 'INVALID_CUSTOMER_SUBMISSION' using errcode='22023';
  end if;
  perform pg_advisory_xact_lock(hashtextextended(p_customer_user_id::text || ':' || p_key::text,0));
  select * into v_previous from public.project_customer_submissions where customer_user_id=p_customer_user_id and idempotency_key=p_key;
  if found then
    if v_previous.fingerprint <> p_fingerprint or v_previous.project_id <> p_project_id or v_previous.project_site_id <> p_site_id then
      raise exception 'IDEMPOTENCY_CONFLICT' using errcode='PT409';
    end if;
    return jsonb_build_object('id',v_previous.id,'complaintId',v_previous.complaint_case_id,'replayed',true);
  end if;
  if p_kind<>'photos' then
    insert into public.complaint_cases(reference,customer_name,customer_phone,city,address_text,category,channel,details,created_by_user_id,created_by_role,project_id,project_site_id)
    values('SCH-'||p_key::text,coalesce(nullif(v_customer.name,''),'Customer'),p_phone,'',v_site.address,p_kind,'customer_portal',p_details,p_customer_user_id,'customer',p_project_id,p_site_id)
    returning id into v_complaint_id;
    insert into public.complaint_events(complaint_case_id,event_type,actor_user_id,actor_role,to_status,to_stage,note,metadata_json)
    values(v_complaint_id,'created',p_customer_user_id,'customer','open','customer_service','School complaint submitted',jsonb_build_object('projectId',p_project_id,'siteId',p_site_id));
  end if;
  insert into public.project_customer_submissions(project_id,project_site_id,customer_user_id,kind,details,complaint_case_id,idempotency_key,fingerprint)
  values(p_project_id,p_site_id,p_customer_user_id,p_kind,btrim(p_details),v_complaint_id,p_key,p_fingerprint) returning id into v_id;
  insert into public.project_customer_submission_files(submission_id,object_key,file_name,content_type,size_bytes,sha256)
  select v_id,f->>'objectKey',f->>'fileName',f->>'contentType',(f->>'sizeBytes')::integer,f->>'sha256' from jsonb_array_elements(p_files) f;
  insert into public.audit_logs(event_type,actor_user_id,actor_role,target_type,target_id,action,after_json,metadata_json)
  values('project_customer_submission',p_customer_user_id,'customer','project_site',p_site_id::text,'customer_school_submission_created',jsonb_build_object('submissionId',v_id,'complaintId',v_complaint_id,'kind',p_kind),jsonb_build_object('projectId',p_project_id));
  return jsonb_build_object('id',v_id,'complaintId',v_complaint_id,'replayed',false);
end;
$function$;

CREATE OR REPLACE FUNCTION public.upsert_project_execution_team(p_project_id bigint, p_team_id bigint, p_expected_version integer, p_team_code text, p_name text, p_project_area_id bigint, p_status text, p_member_user_ids bigint[], p_lead_user_id bigint, p_actor_user_id bigint, p_actor jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare
  v_team public.project_execution_teams%rowtype;
  v_team_id bigint;
  v_version integer;
  v_member_ids bigint[] := coalesce(p_member_user_ids, '{}'::bigint[]);
  v_project_name text;
begin
  select name into v_project_name
  from public.projects
  where id = p_project_id
  for update;
  if not found then raise exception using errcode = 'P0002', message = 'PROJECT_NOT_FOUND'; end if;

  if btrim(coalesce(p_team_code, '')) = '' or btrim(coalesce(p_name, '')) = '' then
    raise exception using errcode = '22023', message = 'TEAM_CODE_AND_NAME_REQUIRED';
  end if;
  if coalesce(p_status, 'active') not in ('active', 'inactive') then
    raise exception using errcode = '22023', message = 'INVALID_TEAM_STATUS';
  end if;
  if p_project_area_id is not null and not exists (
    select 1 from public.project_areas where project_id = p_project_id and id = p_project_area_id
  ) then
    raise exception using errcode = '23503', message = 'PROJECT_AREA_NOT_FOUND';
  end if;

  if p_lead_user_id is not null and not (p_lead_user_id = any(v_member_ids)) then
    v_member_ids := array_append(v_member_ids, p_lead_user_id);
  end if;
  v_member_ids := array(select distinct member_id from unnest(v_member_ids) member_id where member_id > 0 order by member_id);
  if exists (
    select 1
    from unnest(v_member_ids) candidate(user_id)
    where not exists (
      select 1
      from public.users u
      join public.user_workspace_roles uwr on uwr.user_id = u.id and uwr.role = 'technician'
      where u.id = candidate.user_id and u.status = 'active'
    )
  ) then
    raise exception using errcode = '23514', message = 'INVALID_TEAM_MEMBER';
  end if;

  if p_team_id is null then
    if coalesce(p_expected_version, 0) <> 0 then
      raise exception using errcode = 'PT409', message = 'EXECUTION_VERSION_CONFLICT';
    end if;
    insert into public.project_execution_teams (
      project_id, project_area_id, team_code, name, status,
      created_by_user_id, updated_by_user_id
    ) values (
      p_project_id, p_project_area_id, btrim(p_team_code), btrim(p_name), coalesce(p_status, 'active'),
      p_actor_user_id, p_actor_user_id
    ) returning id, version into v_team_id, v_version;
  else
    select * into v_team
    from public.project_execution_teams
    where project_id = p_project_id and id = p_team_id
    for update;
    if not found then raise exception using errcode = 'P0002', message = 'EXECUTION_TEAM_NOT_FOUND'; end if;
    if v_team.version <> p_expected_version then
      raise exception using errcode = 'PT409', message = 'EXECUTION_VERSION_CONFLICT';
    end if;
    update public.project_execution_teams
    set project_area_id = p_project_area_id,
        team_code = btrim(p_team_code),
        name = btrim(p_name),
        status = coalesce(p_status, 'active'),
        version = version + 1,
        updated_by_user_id = p_actor_user_id
    where project_id = p_project_id and id = p_team_id
    returning id, version into v_team_id, v_version;
  end if;

  update public.project_execution_team_members
  set status = 'inactive'
  where project_id = p_project_id and team_id = v_team_id and status = 'active';

  insert into public.project_execution_team_members (
    project_id, team_id, user_id, member_role, status, created_by_user_id
  )
  select p_project_id, v_team_id, member_id,
         case when member_id = p_lead_user_id then 'lead' else 'member' end,
         'active', p_actor_user_id
  from unnest(v_member_ids) member_id
  on conflict (team_id, user_id) do update
  set member_role = excluded.member_role, status = 'active', updated_at = now();

  insert into public.audit_logs (
    event_type, actor_user_id, actor_name, actor_email, actor_role,
    target_type, target_id, target_label, action, before_json, after_json,
    metadata_json, ip_address, user_agent
  ) values (
    'project_execution', p_actor_user_id,
    coalesce(p_actor->>'name', ''), coalesce(p_actor->>'email', ''), coalesce(p_actor->>'role', ''),
    'project_execution_team', v_team_id::text, btrim(p_name),
    case when p_team_id is null then 'project_execution_team_created' else 'project_execution_team_updated' end,
    case when p_team_id is null then '{}'::jsonb else jsonb_build_object('version', v_team.version) end,
    jsonb_build_object('projectId', p_project_id, 'version', v_version, 'status', coalesce(p_status, 'active')),
    jsonb_build_object('memberCount', cardinality(v_member_ids), 'projectAreaId', p_project_area_id),
    coalesce(p_actor->>'ipAddress', ''), coalesce(p_actor->>'userAgent', '')
  );

  return jsonb_build_object('teamId', v_team_id, 'projectId', p_project_id, 'version', v_version);
end;
$function$;

do $verify$
begin
  if exists (
    select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.prosrc ~ 'errcode\s*=\s*''40001''' and p.proname <> 'repair_service_order_city_codes'
  ) then
    raise exception 'R06 verification failed: a public business RPC still raises 40001';
  end if;
end
$verify$;
