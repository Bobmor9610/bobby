-- Prevent any code path from approving a proposal built from superseded
-- planning assumptions. The profile row lock closes the approval/update race.
create or replace function public.enforce_current_project_plan_profile()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_current_profile_version integer;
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
  end if;

  return new;
end;
$$;

drop trigger if exists trg_project_plan_current_profile
  on public.project_plan_versions;
create trigger trg_project_plan_current_profile
before update of status on public.project_plan_versions
for each row execute function public.enforce_current_project_plan_profile();

revoke all on function public.enforce_current_project_plan_profile()
  from public, anon, authenticated;
grant execute on function public.enforce_current_project_plan_profile()
  to service_role;
