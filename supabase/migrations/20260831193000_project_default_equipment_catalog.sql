-- Every project creation path starts with the two legacy-compatible equipment
-- identities required by the school registry importer. Administrators may add
-- further project-scoped types through the catalog command afterwards.

create or replace function public.ensure_project_default_equipment_catalog()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
begin
  insert into public.project_equipment_types (
    project_id, code, name_ar, name_en, unit_name, status, sort_order
  ) values
    (new.id, 'window', 'مكيف شباك', 'Window AC', 'unit', 'active', 10),
    (new.id, 'split', 'مكيف سبليت', 'Split AC', 'unit', 'active', 20)
  on conflict do nothing;
  return new;
end;
$$;

drop trigger if exists trg_projects_default_equipment_catalog on public.projects;
create trigger trg_projects_default_equipment_catalog
after insert on public.projects
for each row execute function public.ensure_project_default_equipment_catalog();

insert into public.project_equipment_types (
  project_id, code, name_ar, name_en, unit_name, status, sort_order
)
select project.id, seed.code, seed.name_ar, seed.name_en, 'unit', 'active', seed.sort_order
from public.projects project
cross join (values
  ('window', 'مكيف شباك', 'Window AC', 10),
  ('split', 'مكيف سبليت', 'Split AC', 20)
) as seed(code, name_ar, name_en, sort_order)
where not exists (
  select 1
  from public.project_equipment_types equipment
  where equipment.project_id = project.id
    and lower(btrim(equipment.code)) = seed.code
)
on conflict do nothing;

revoke all on function public.ensure_project_default_equipment_catalog()
  from public, anon, authenticated;
grant execute on function public.ensure_project_default_equipment_catalog()
  to service_role;
