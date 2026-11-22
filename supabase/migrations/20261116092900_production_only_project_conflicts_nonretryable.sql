-- R12 (2026-11-22): in Production two project RPCs still raised 40001 after the repository chain:
--   commit_project_site_import_legacy (2 raise sites; Production's body came from a migration
--   applied there directly) and manage_project_school (1 site; Production-only function).
-- Both raise deterministic version conflicts as 40001, which PostgREST retries indefinitely.
-- R06 (20261116093000) converts every such site to PT409 and refuses to run while any public
-- RPC still raises 40001, so it cannot apply to Production until these two match.
-- Only the SQLSTATE changes. CREATE OR REPLACE keeps owner, ACL, security and search_path.
-- A function that is absent, or already raises no 40001 (Staging), is left unchanged.
-- Applied to Production 2026-11-22 08:33 UTC with the stricter first guard (same effect there).
do $r12$
declare
  target record;
  definition text;
  updated text;
  expected integer;
  found integer;
begin
  for target in
    select p.oid, p.proname
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public'
      and p.proname in ('commit_project_site_import_legacy', 'manage_project_school')
  loop
    expected := case target.proname when 'commit_project_site_import_legacy' then 2 else 1 end;
    definition := pg_get_functiondef(target.oid);
    found := regexp_count(definition, 'errcode\s*=\s*''40001''');
    continue when found = 0;
    if found <> expected then
      raise exception 'R12 guard: % has % 40001 raise sites, expected %', target.proname, found, expected;
    end if;
    updated := regexp_replace(definition, 'errcode\s*=\s*''40001''', 'errcode = ''PT409''', 'g');
    execute updated;
  end loop;

  if exists (
    select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public'
      and p.proname in ('commit_project_site_import_legacy', 'manage_project_school')
      and p.prosrc ~ 'errcode\s*=\s*''40001'''
  ) then
    raise exception 'R12 verification failed: a production-only project RPC still raises 40001';
  end if;
end
$r12$;
