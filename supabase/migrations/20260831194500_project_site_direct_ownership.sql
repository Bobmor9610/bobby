-- project_sites already derives project ownership through project_areas, but
-- project task reads also need an explicit direct relationship for bounded
-- PostgREST embedding. Validate existing rows before exposing the relation.

alter table public.project_sites
  add constraint project_sites_project_fkey
  foreign key (project_id)
  references public.projects(id)
  on delete restrict
  not valid;

alter table public.project_sites
  validate constraint project_sites_project_fkey;

notify pgrst, 'reload schema';
