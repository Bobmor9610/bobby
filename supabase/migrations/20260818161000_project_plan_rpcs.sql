-- Atomic proposal creation and approval for versioned project plans.

create or replace function public.create_project_plan_proposal(
  p_project_id bigint,
  p_expected_source_revision integer,
  p_expected_profile_version integer,
  p_source_import_id uuid,
  p_plan jsonb,
  p_area_items jsonb,
  p_actor_user_id bigint,
  p_actor jsonb
)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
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
    raise exception using errcode = '40001', message = 'PROJECT_SOURCE_REVISION_CONFLICT';
  end if;

  select version into v_profile_version
  from public.project_planning_profiles
  where project_id = p_project_id
  for update;

  if not found then
    raise exception using errcode = 'P0002', message = 'PROJECT_PLANNING_PROFILE_NOT_FOUND';
  end if;
  if v_profile_version is distinct from p_expected_profile_version then
    raise exception using errcode = '40001', message = 'PROJECT_PROFILE_VERSION_CONFLICT';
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
$$;

create or replace function public.approve_project_plan(
  p_project_id bigint,
  p_plan_version_id bigint,
  p_expected_source_revision integer,
  p_overrides jsonb,
  p_approval_reason text,
  p_actor_user_id bigint,
  p_actor jsonb
)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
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
    raise exception using errcode = '40001', message = 'PLAN_SOURCE_STALE';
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
    raise exception using errcode = '40001', message = 'PLAN_SOURCE_STALE';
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
$$;

revoke all on function public.create_project_plan_proposal(bigint, integer, integer, uuid, jsonb, jsonb, bigint, jsonb)
  from public, anon, authenticated;
revoke all on function public.approve_project_plan(bigint, bigint, integer, jsonb, text, bigint, jsonb)
  from public, anon, authenticated;

grant execute on function public.create_project_plan_proposal(bigint, integer, integer, uuid, jsonb, jsonb, bigint, jsonb)
  to service_role;
grant execute on function public.approve_project_plan(bigint, bigint, integer, jsonb, text, bigint, jsonb)
  to service_role;
