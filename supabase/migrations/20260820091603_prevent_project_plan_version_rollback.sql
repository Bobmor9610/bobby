-- Extend the approval guard so an abandoned older proposal cannot replace a
-- newer approved plan. The approval RPC already serializes on the project row.
create or replace function public.enforce_current_project_plan_profile()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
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
      raise exception using errcode = '40001', message = 'PLAN_PROFILE_STALE';
    end if;

    select max(version_number)
      into v_latest_committed_version
    from public.project_plan_versions
    where project_id = new.project_id
      and id <> new.id
      and status in ('approved', 'superseded');

    if coalesce(v_latest_committed_version, 0) >= new.version_number then
      raise exception using errcode = '40001', message = 'PLAN_VERSION_STALE';
    end if;
  end if;

  return new;
end;
$$;
