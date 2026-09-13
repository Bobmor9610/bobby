-- Lets staff correct an evidence file's client-visibility after upload,
-- instead of it being fixed forever at the moment it was set during a site
-- action. No moderation queue: this is an immediate, auditable write by a
-- manager/admin, matching the "decide now, correct later" product call.

grant update (visibility) on table public.project_execution_evidence to service_role;

create or replace function public.set_project_execution_evidence_visibility(
  p_project_id bigint,
  p_evidence_id bigint,
  p_visibility text,
  p_actor_user_id bigint,
  p_actor_role text,
  p_actor jsonb default '{}'::jsonb
)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  normalized_visibility text := btrim(coalesce(p_visibility, ''));
  previous_evidence public.project_execution_evidence%rowtype;
  current_evidence public.project_execution_evidence%rowtype;
begin
  if coalesce(p_project_id, 0) <= 0 or coalesce(p_evidence_id, 0) <= 0
    or normalized_visibility not in ('internal', 'client')
    or coalesce(p_actor_user_id, 0) <= 0
    or lower(btrim(coalesce(p_actor_role, ''))) not in ('admin', 'operations_manager') then
    raise exception 'INVALID_EVIDENCE_VISIBILITY_REQUEST';
  end if;

  select * into previous_evidence
  from public.project_execution_evidence
  where id = p_evidence_id and project_id = p_project_id
  for update;
  if not found then
    raise exception 'EVIDENCE_NOT_FOUND';
  end if;

  update public.project_execution_evidence
  set visibility = normalized_visibility
  where id = p_evidence_id and project_id = p_project_id
  returning * into current_evidence;

  insert into public.audit_logs (
    event_type, actor_user_id, actor_name, actor_email, actor_role,
    target_type, target_id, target_label, action,
    before_json, after_json, metadata_json, ip_address, user_agent
  ) values (
    'project_execution_evidence_visibility_changed', p_actor_user_id,
    coalesce(p_actor->>'name', ''), coalesce(p_actor->>'email', ''), lower(btrim(coalesce(p_actor_role, ''))),
    'project_execution_evidence', current_evidence.id::text, current_evidence.file_name,
    'visibility_changed',
    jsonb_build_object('visibility', previous_evidence.visibility),
    jsonb_build_object('visibility', current_evidence.visibility),
    jsonb_build_object('projectId', p_project_id, 'eventId', current_evidence.event_id),
    coalesce(p_actor->>'ipAddress', ''), coalesce(p_actor->>'userAgent', '')
  );

  return jsonb_build_object(
    'id', current_evidence.id,
    'visibility', current_evidence.visibility
  );
end;
$$;

revoke all on function public.set_project_execution_evidence_visibility(bigint, bigint, text, bigint, text, jsonb)
  from public, anon, authenticated;
grant execute on function public.set_project_execution_evidence_visibility(bigint, bigint, text, bigint, text, jsonb)
  to service_role;
