-- Repair environments where migration history contains the technician-team
-- migration but the underlying columns and constraints are absent.
alter table if exists public.technicians
  add column if not exists manager_technician_id bigint,
  add column if not exists team_role text not null default 'manager';

do $$
begin
  if to_regclass('public.technicians') is not null
     and not exists (
       select 1
       from pg_constraint
       where conrelid = 'public.technicians'::regclass
         and conname = 'technicians_manager_technician_id_fkey'
     ) then
    alter table public.technicians
      add constraint technicians_manager_technician_id_fkey
      foreign key (manager_technician_id)
      references public.technicians(id)
      on delete restrict;
  end if;

  if to_regclass('public.technicians') is not null
     and not exists (
       select 1
       from pg_constraint
       where conrelid = 'public.technicians'::regclass
         and conname = 'technicians_team_role_check'
     ) then
    alter table public.technicians
      add constraint technicians_team_role_check
      check (team_role in ('manager', 'member'));
  end if;
end
$$;

create index if not exists idx_technicians_manager_status
  on public.technicians(manager_technician_id, status);
