create or replace function public.record_customer_interaction(
  p_service_order_id bigint,
  p_complaint_case_id bigint,
  p_project_id bigint,
  p_project_site_id bigint,
  p_channel text,
  p_direction text,
  p_outcome text,
  p_contact_person_name text,
  p_contact_phone_last4 text,
  p_internal_note text,
  p_public_note text,
  p_occurred_at timestamptz,
  p_actor_user_id bigint,
  p_actor_role text,
  p_idempotency_key text,
  p_request_fingerprint text,
  p_complete_follow_up_id bigint,
  p_complete_follow_up_version bigint,
  p_next_follow_up_due_at timestamptz,
  p_next_follow_up_reason text,
  p_next_follow_up_priority text,
  p_request_metadata jsonb
)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_actor public.users%rowtype;
  v_actor_role text := lower(btrim(coalesce(p_actor_role, '')));
  v_idempotency_key text := btrim(coalesce(p_idempotency_key, ''));
  v_request_fingerprint text := lower(btrim(coalesce(p_request_fingerprint, '')));
  v_request_metadata jsonb := coalesce(p_request_metadata, '{}'::jsonb);
  v_subject_key text;
  v_subject_found boolean;
  v_existing public.customer_interactions%rowtype;
  v_replay_metadata jsonb := '{}'::jsonb;
  v_completed_follow_up public.customer_follow_ups%rowtype;
  v_superseded_follow_up public.customer_follow_ups%rowtype;
  v_interaction_id bigint;
  v_completed_follow_up_id bigint;
  v_next_follow_up_id bigint;
  v_before_json jsonb := '{}'::jsonb;
  v_after_json jsonb;
begin
  if coalesce(p_actor_user_id, 0) <= 0
     or v_actor_role not in ('admin', 'customer_service')
     or char_length(v_idempotency_key) not between 16 and 160
     or v_request_fingerprint !~ '^[0-9a-f]{64}$'
     or p_occurred_at is null
     or lower(btrim(coalesce(p_channel, ''))) not in ('call', 'whatsapp', 'sms', 'email', 'onsite', 'other')
     or lower(btrim(coalesce(p_direction, ''))) not in ('outbound', 'inbound')
     or lower(btrim(coalesce(p_outcome, ''))) not in (
       'answered', 'no_answer', 'busy', 'wrong_number', 'confirmed',
       'reschedule_requested', 'information_provided', 'escalated', 'other'
     )
     or char_length(coalesce(p_contact_person_name, '')) > 200
     or (
       coalesce(p_contact_phone_last4, '') <> ''
       and coalesce(p_contact_phone_last4, '') !~ '^[0-9]{4}$'
     )
     or char_length(coalesce(p_internal_note, '')) > 4000
     or char_length(coalesce(p_public_note, '')) > 2000
     or jsonb_typeof(v_request_metadata) <> 'object'
     or octet_length(v_request_metadata::text) > 4096 then
    raise exception using errcode = '22023', message = 'CUSTOMER_INTERACTION_REQUEST_INVALID';
  end if;

  if (p_project_id is null) <> (p_project_site_id is null)
     or (
       (p_service_order_id is not null)::integer
       + (p_complaint_case_id is not null)::integer
       + (p_project_site_id is not null)::integer
     ) <> 1
     or coalesce(p_service_order_id, 1) <= 0
     or coalesce(p_complaint_case_id, 1) <= 0
     or coalesce(p_project_id, 1) <= 0
     or coalesce(p_project_site_id, 1) <= 0 then
    raise exception using errcode = '22023', message = 'CUSTOMER_INTERACTION_SUBJECT_INVALID';
  end if;

  if (p_complete_follow_up_id is null) <> (p_complete_follow_up_version is null)
     or coalesce(p_complete_follow_up_id, 1) <= 0
     or coalesce(p_complete_follow_up_version, 0) < 0 then
    raise exception using errcode = '22023', message = 'CUSTOMER_INTERACTION_FOLLOW_UP_INVALID';
  end if;

  select actor.* into v_actor
  from public.users actor
  where actor.id = p_actor_user_id
    and actor.status = 'active'
    and (
      actor.role = v_actor_role
      or exists (
        select 1
        from public.user_workspace_roles workspace_role
        where workspace_role.user_id = actor.id
          and workspace_role.role = v_actor_role
      )
    )
  for update of actor;

  if not found then
    raise exception using errcode = '42501', message = 'CUSTOMER_ENGAGEMENT_ACCESS_DENIED';
  end if;

  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended(p_actor_user_id::text || ':' || v_idempotency_key, 0)
  );

  if p_service_order_id is not null then
    v_subject_key := 'service_order:' || p_service_order_id::text;
  elsif p_complaint_case_id is not null then
    v_subject_key := 'complaint_case:' || p_complaint_case_id::text;
  else
    v_subject_key := 'project_site:' || p_project_id::text || ':' || p_project_site_id::text;
  end if;

  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('customer_engagement:' || v_subject_key, 0)
  );

  if p_service_order_id is not null then
    select true into v_subject_found
    from public.service_orders
    where id = p_service_order_id
    for key share;
  elsif p_complaint_case_id is not null then
    select true into v_subject_found
    from public.complaint_cases
    where id = p_complaint_case_id
    for key share;
  else
    select true into v_subject_found
    from public.project_sites
    where id = p_project_site_id
      and project_id = p_project_id
      and site_type = 'school'
    for key share;
  end if;

  if not coalesce(v_subject_found, false) then
    raise exception using errcode = 'P0002', message = 'CUSTOMER_ENGAGEMENT_SUBJECT_NOT_FOUND';
  end if;

  select existing.* into v_existing
  from public.customer_interactions existing
  where existing.actor_user_id = p_actor_user_id
    and existing.idempotency_key = v_idempotency_key;

  if found then
    if v_existing.request_fingerprint <> v_request_fingerprint then
      raise exception using errcode = 'P0001', message = 'INTERACTION_IDEMPOTENCY_CONFLICT';
    end if;

    select audit.metadata_json into v_replay_metadata
    from public.audit_logs audit
    where audit.event_type = 'customer_engagement'
      and audit.action = 'customer_interaction_recorded'
      and audit.target_type = 'customer_interaction'
      and audit.target_id = v_existing.id::text
      and audit.actor_user_id = p_actor_user_id
    order by audit.id desc
    limit 1;

    return jsonb_build_object(
      'outcome', 'replayed',
      'interaction_id', v_existing.id,
      'completed_follow_up_id', nullif(v_replay_metadata->>'completedFollowUpId', '')::bigint,
      'next_follow_up_id', nullif(v_replay_metadata->>'nextFollowUpId', '')::bigint
    );
  end if;

  if p_next_follow_up_due_at is not null
     and (
       p_next_follow_up_due_at <= now()
       or btrim(coalesce(p_next_follow_up_reason, '')) = ''
       or char_length(btrim(coalesce(p_next_follow_up_reason, ''))) > 2000
       or lower(btrim(coalesce(p_next_follow_up_priority, ''))) not in ('normal', 'urgent')
     ) then
    raise exception using errcode = '22023', message = 'CUSTOMER_INTERACTION_NEXT_FOLLOW_UP_INVALID';
  end if;

  if p_complete_follow_up_id is not null then
    select follow_up.* into v_completed_follow_up
    from public.customer_follow_ups follow_up
    where follow_up.id = p_complete_follow_up_id
    for update;

    if not found then
      raise exception using errcode = 'P0002', message = 'CUSTOMER_FOLLOW_UP_NOT_FOUND';
    end if;
    if v_completed_follow_up.service_order_id is distinct from p_service_order_id
       or v_completed_follow_up.complaint_case_id is distinct from p_complaint_case_id
       or v_completed_follow_up.project_id is distinct from p_project_id
       or v_completed_follow_up.project_site_id is distinct from p_project_site_id then
      raise exception using errcode = '22023', message = 'CUSTOMER_FOLLOW_UP_SUBJECT_MISMATCH';
    end if;
    if v_completed_follow_up.version is distinct from p_complete_follow_up_version then
      raise exception using errcode = '40001', message = 'FOLLOW_UP_VERSION_CONFLICT';
    end if;
    if v_completed_follow_up.status <> 'open' then
      raise exception using errcode = '23514', message = 'FOLLOW_UP_STATUS_TRANSITION_INVALID';
    end if;

    v_before_json := jsonb_build_object(
      'completedFollowUp', jsonb_build_object(
        'id', v_completed_follow_up.id,
        'status', v_completed_follow_up.status,
        'version', v_completed_follow_up.version
      )
    );

    update public.customer_follow_ups
    set status = 'completed',
        completed_by_user_id = p_actor_user_id,
        completed_at = now(),
        version = version + 1
    where id = p_complete_follow_up_id
      and version = p_complete_follow_up_version
      and status = 'open'
    returning id into v_completed_follow_up_id;

    if not found then
      raise exception using errcode = '40001', message = 'FOLLOW_UP_VERSION_CONFLICT';
    end if;
  end if;

  insert into public.customer_interactions (
    service_order_id, complaint_case_id, project_id, project_site_id,
    channel, direction, outcome, contact_person_name, contact_phone_last4,
    internal_note, public_note, actor_user_id, idempotency_key,
    request_fingerprint, occurred_at
  ) values (
    p_service_order_id, p_complaint_case_id, p_project_id, p_project_site_id,
    lower(btrim(p_channel)), lower(btrim(p_direction)), lower(btrim(p_outcome)),
    coalesce(p_contact_person_name, ''), coalesce(p_contact_phone_last4, ''),
    coalesce(p_internal_note, ''), coalesce(p_public_note, ''), p_actor_user_id,
    v_idempotency_key, v_request_fingerprint, p_occurred_at
  )
  returning id into v_interaction_id;

  if p_next_follow_up_due_at is not null then
    select follow_up.* into v_superseded_follow_up
    from public.customer_follow_ups follow_up
    where follow_up.status = 'open'
      and follow_up.service_order_id is not distinct from p_service_order_id
      and follow_up.complaint_case_id is not distinct from p_complaint_case_id
      and follow_up.project_id is not distinct from p_project_id
      and follow_up.project_site_id is not distinct from p_project_site_id
    order by follow_up.id
    limit 1
    for update;

    if found then
      update public.customer_follow_ups
      set status = 'canceled',
          completed_by_user_id = null,
          completed_at = null,
          version = version + 1
      where id = v_superseded_follow_up.id
        and status = 'open';

      v_before_json := v_before_json || jsonb_build_object(
        'supersededFollowUp', jsonb_build_object(
          'id', v_superseded_follow_up.id,
          'status', v_superseded_follow_up.status,
          'version', v_superseded_follow_up.version
        )
      );
    end if;

    insert into public.customer_follow_ups (
      service_order_id, complaint_case_id, project_id, project_site_id,
      due_at, reason, priority, status, assigned_user_id, created_by_user_id
    ) values (
      p_service_order_id, p_complaint_case_id, p_project_id, p_project_site_id,
      p_next_follow_up_due_at, btrim(p_next_follow_up_reason),
      lower(btrim(p_next_follow_up_priority)), 'open', p_actor_user_id, p_actor_user_id
    )
    returning id into v_next_follow_up_id;
  end if;

  v_after_json := jsonb_build_object(
    'interactionId', v_interaction_id,
    'completedFollowUpId', v_completed_follow_up_id,
    'nextFollowUpId', v_next_follow_up_id
  );

  insert into public.audit_logs (
    event_type, actor_user_id, actor_name, actor_email, actor_role,
    target_type, target_id, target_label, action, before_json, after_json,
    metadata_json, ip_address, user_agent
  ) values (
    'customer_engagement', p_actor_user_id, v_actor.name, v_actor.email, v_actor_role,
    'customer_interaction', v_interaction_id::text, v_subject_key,
    'customer_interaction_recorded', v_before_json, v_after_json,
    jsonb_build_object(
      'requestId', left(coalesce(v_request_metadata->>'requestId', ''), 100),
      'source', left(coalesce(v_request_metadata->>'source', ''), 50),
      'completedFollowUpId', v_completed_follow_up_id,
      'nextFollowUpId', v_next_follow_up_id
    ),
    left(coalesce(v_request_metadata->>'ipAddress', ''), 64),
    left(coalesce(v_request_metadata->>'userAgent', ''), 500)
  );

  return jsonb_build_object(
    'outcome', 'created',
    'interaction_id', v_interaction_id,
    'completed_follow_up_id', v_completed_follow_up_id,
    'next_follow_up_id', v_next_follow_up_id
  );
end;
$$;

create or replace function public.update_customer_follow_up(
  p_follow_up_id bigint,
  p_expected_version bigint,
  p_status text,
  p_due_at timestamptz,
  p_reason text,
  p_priority text,
  p_assigned_user_id bigint,
  p_actor_user_id bigint,
  p_actor_role text,
  p_request_metadata jsonb
)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_actor public.users%rowtype;
  v_actor_role text := lower(btrim(coalesce(p_actor_role, '')));
  v_status text := lower(btrim(coalesce(p_status, '')));
  v_priority text := lower(btrim(coalesce(p_priority, '')));
  v_reason text := btrim(coalesce(p_reason, ''));
  v_request_metadata jsonb := coalesce(p_request_metadata, '{}'::jsonb);
  v_follow_up public.customer_follow_ups%rowtype;
  v_updated public.customer_follow_ups%rowtype;
  v_subject_key text;
  v_before_json jsonb;
  v_after_json jsonb;
begin
  if coalesce(p_follow_up_id, 0) <= 0
     or coalesce(p_expected_version, -1) < 0
     or coalesce(p_actor_user_id, 0) <= 0
     or v_actor_role not in ('admin', 'customer_service')
     or jsonb_typeof(v_request_metadata) <> 'object'
     or octet_length(v_request_metadata::text) > 4096 then
    raise exception using errcode = '22023', message = 'CUSTOMER_FOLLOW_UP_REQUEST_INVALID';
  end if;

  select actor.* into v_actor
  from public.users actor
  where actor.id = p_actor_user_id
    and actor.status = 'active'
    and (
      actor.role = v_actor_role
      or exists (
        select 1
        from public.user_workspace_roles workspace_role
        where workspace_role.user_id = actor.id
          and workspace_role.role = v_actor_role
      )
    )
  for update of actor;

  if not found then
    raise exception using errcode = '42501', message = 'CUSTOMER_ENGAGEMENT_ACCESS_DENIED';
  end if;

  select follow_up.* into v_follow_up
  from public.customer_follow_ups follow_up
  where follow_up.id = p_follow_up_id
  for update;

  if not found then
    return jsonb_build_object('outcome', 'not_found');
  end if;

  if v_follow_up.version is distinct from p_expected_version then
    return jsonb_build_object(
      'outcome', 'version_conflict',
      'code', 'FOLLOW_UP_VERSION_CONFLICT',
      'follow_up_id', v_follow_up.id,
      'version', v_follow_up.version
    );
  end if;

  if coalesce(p_assigned_user_id, 0) <= 0
     or v_status not in ('open', 'completed', 'canceled')
     or v_priority not in ('normal', 'urgent')
     or v_reason = ''
     or char_length(v_reason) > 2000
     or p_due_at is null then
    raise exception using errcode = '22023', message = 'CUSTOMER_FOLLOW_UP_REQUEST_INVALID';
  end if;

  if v_status = 'open' and p_due_at <= now() then
    raise exception using errcode = '22023', message = 'CUSTOMER_FOLLOW_UP_DUE_AT_INVALID';
  end if;

  if not exists (
    select 1
    from public.users assignee
    where assignee.id = p_assigned_user_id
      and assignee.status = 'active'
  ) then
    raise exception using errcode = '22023', message = 'CUSTOMER_FOLLOW_UP_ASSIGNEE_INVALID';
  end if;

  if v_follow_up.status <> 'open' then
    raise exception using errcode = '23514', message = 'FOLLOW_UP_STATUS_TRANSITION_INVALID';
  end if;

  v_before_json := jsonb_build_object(
    'followUpId', v_follow_up.id,
    'status', v_follow_up.status,
    'dueAt', v_follow_up.due_at,
    'reason', v_follow_up.reason,
    'priority', v_follow_up.priority,
    'assignedUserId', v_follow_up.assigned_user_id,
    'version', v_follow_up.version
  );

  update public.customer_follow_ups
  set status = v_status,
      due_at = p_due_at,
      reason = v_reason,
      priority = v_priority,
      assigned_user_id = p_assigned_user_id,
      completed_by_user_id = case when v_status = 'completed' then p_actor_user_id else null end,
      completed_at = case when v_status = 'completed' then now() else null end,
      version = version + 1
  where id = p_follow_up_id
    and version = p_expected_version
    and status = 'open'
  returning * into v_updated;

  if not found then
    return jsonb_build_object(
      'outcome', 'version_conflict',
      'code', 'FOLLOW_UP_VERSION_CONFLICT',
      'follow_up_id', p_follow_up_id
    );
  end if;

  if v_updated.service_order_id is not null then
    v_subject_key := 'service_order:' || v_updated.service_order_id::text;
  elsif v_updated.complaint_case_id is not null then
    v_subject_key := 'complaint_case:' || v_updated.complaint_case_id::text;
  else
    v_subject_key := 'project_site:' || v_updated.project_id::text || ':' || v_updated.project_site_id::text;
  end if;

  v_after_json := jsonb_build_object(
    'followUpId', v_updated.id,
    'status', v_updated.status,
    'dueAt', v_updated.due_at,
    'reason', v_updated.reason,
    'priority', v_updated.priority,
    'assignedUserId', v_updated.assigned_user_id,
    'version', v_updated.version
  );

  insert into public.audit_logs (
    event_type, actor_user_id, actor_name, actor_email, actor_role,
    target_type, target_id, target_label, action, before_json, after_json,
    metadata_json, ip_address, user_agent
  ) values (
    'customer_engagement', p_actor_user_id, v_actor.name, v_actor.email, v_actor_role,
    'customer_follow_up', v_updated.id::text, v_subject_key,
    'customer_follow_up_updated', v_before_json, v_after_json,
    jsonb_build_object(
      'requestId', left(coalesce(v_request_metadata->>'requestId', ''), 100),
      'source', left(coalesce(v_request_metadata->>'source', ''), 50)
    ),
    left(coalesce(v_request_metadata->>'ipAddress', ''), 64),
    left(coalesce(v_request_metadata->>'userAgent', ''), 500)
  );

  return jsonb_build_object(
    'outcome', 'updated',
    'follow_up_id', v_updated.id,
    'version', v_updated.version
  );
end;
$$;

revoke all on function public.record_customer_interaction(
  bigint, bigint, bigint, bigint, text, text, text, text, text, text, text,
  timestamptz, bigint, text, text, text, bigint, bigint, timestamptz, text, text, jsonb
) from public, anon, authenticated;

grant execute on function public.record_customer_interaction(
  bigint, bigint, bigint, bigint, text, text, text, text, text, text, text,
  timestamptz, bigint, text, text, text, bigint, bigint, timestamptz, text, text, jsonb
) to service_role;

revoke all on function public.update_customer_follow_up(
  bigint, bigint, text, timestamptz, text, text, bigint, bigint, text, jsonb
) from public, anon, authenticated;

grant execute on function public.update_customer_follow_up(
  bigint, bigint, text, timestamptz, text, text, bigint, bigint, text, jsonb
) to service_role;
