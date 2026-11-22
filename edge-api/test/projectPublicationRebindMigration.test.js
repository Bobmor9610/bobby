import assert from 'node:assert/strict';
import test from 'node:test';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';

const signature = 'public.execute_project_configuration_publication(bigint,bigint,integer,bigint,bigint,text,jsonb)';
const reviewed = readFileSync(new URL('../../supabase/migrations/20261116093000_project_business_conflicts_nonretryable.sql', import.meta.url), 'utf8');
const start = reviewed.indexOf('CREATE OR REPLACE FUNCTION public.execute_project_configuration_publication(');
const originalRoutine = reviewed.slice(start, reviewed.indexOf('CREATE OR REPLACE FUNCTION', start + 10));
const migration = readFileSync(new URL('../../supabase/migrations/20261116212606_project_publication_rebinds_execution_facts.sql', import.meta.url), 'utf8');

test('publishing a new baseline re-binds execution facts and refuses a baseline below them', () => {
  const version = readdirSync('/usr/lib/postgresql').sort((a, b) => Number(b) - Number(a))[0];
  const bin = process.env.POSTGRES_BIN || `/usr/lib/postgresql/${version}/bin`;
  const temp = mkdtempSync(join(tmpdir(), 'rentit-publication-rebind-'));
  const data = join(temp, 'data');
  const socket = join(temp, 'socket');
  mkdirSync(socket);
  const run = (name, args) => execFileSync(join(bin, name), args, { encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe'] });
  const sql = (query) => run('psql', ['-h', socket, '-p', '55462', '-U', 'postgres', '-d', 'postgres', '-Atq', '-v', 'ON_ERROR_STOP=1', '-c', query]).trim();
  const publish = (project, configuration, expected, changeRequest) => sql(`select ${signature.split('(')[0]}(${project}, ${configuration}, ${expected}, ${changeRequest}, 1, 'admin', '{}'::jsonb)->>'status'`);
  const factVersion = (project) => sql(`select configuration_version_id || ':' || baseline_unit_count from public.project_site_equipment_executions where project_id = ${project}`);
  try {
    run('initdb', ['-D', data, '-A', 'trust', '-U', 'postgres']);
    run('pg_ctl', ['-D', data, '-l', join(temp, 'server.log'), '-o', `-F -p 55462 -k ${socket} -h ''`, '-w', 'start']);
    sql(`create table public.projects(id bigint primary key, name text, source_revision integer);
      create table public.project_configuration_versions(id bigint primary key, project_id bigint, status text, version integer, version_number integer, source_revision integer, published_by_user_id bigint, published_at timestamptz);
      create table public.project_change_requests(id bigint primary key, project_id bigint, status text, proposed_configuration_version_id bigint, base_configuration_version_id bigint);
      create table public.project_site_executions(project_id bigint, stage text);
      create table public.project_site_equipment_targets(project_id bigint, project_site_id bigint, equipment_type_id bigint, equipment_type_code text, planned_unit_count integer, source_import_id uuid, configuration_version_id bigint, baseline_unit_count integer, source_presence_status text, unique(project_site_id, equipment_type_id));
      create table public.project_configuration_site_targets(project_id bigint, project_site_id bigint, equipment_type_id bigint, source_import_id uuid, configuration_version_id bigint, baseline_unit_count integer, source_presence_status text);
      create table public.project_site_equipment_executions(project_id bigint, project_site_id bigint, equipment_type_id bigint, configuration_version_id bigint, baseline_unit_count integer, delivered_unit_count integer, installed_unit_count integer, accepted_unit_count integer, version integer);
      create table public.audit_logs(event_type text, actor_user_id bigint, actor_name text, actor_email text, actor_role text, target_type text, target_id text, target_label text, action text, before_json jsonb, after_json jsonb, metadata_json jsonb, ip_address text, user_agent text);
      create function public.assert_project_configuration_ready(bigint, bigint) returns void language sql as $$ select $$;
      -- project 1: delivered facts recorded under published v1; v2 proposed with an approved change request
      insert into public.projects values (1, 'P1', 1), (2, 'P2', 1);
      insert into public.project_configuration_versions values (1, 1, 'published', 3, 1, 1, null, now()), (2, 1, 'proposed', 1, 2, 1, null, null),
        (3, 2, 'superseded', 4, 1, 1, null, now()), (4, 2, 'published', 4, 2, 1, null, now());
      insert into public.project_change_requests values (5, 1, 'approved', 2, 1);
      insert into public.project_site_executions values (1, 'closed');
      insert into public.project_configuration_site_targets values (1, 10, 1, null, 2, 3, 'present'), (2, 20, 1, null, 4, 6, 'present');
      insert into public.project_site_equipment_executions values (1, 10, 1, 1, 4, 4, 4, 4, 1),
        -- project 2: already orphaned on superseded v3 by an earlier publication
        (2, 20, 1, 3, 6, 5, 5, 5, 1);`);
    sql(originalRoutine);

    // Red on the reviewed routine: publication succeeds yet facts stay on the superseded version.
    const red = run('psql', ['-h', socket, '-p', '55462', '-U', 'postgres', '-d', 'postgres', '-Atq', '-v', 'ON_ERROR_STOP=1',
      '-c', 'begin', '-c', `select (${signature.split('(')[0]}(1, 2, 1, 5, 1, 'admin', '{}'::jsonb))->>'status'`,
      '-c', 'select configuration_version_id || \':\' || baseline_unit_count from public.project_site_equipment_executions where project_id = 1',
      '-c', 'rollback']).trim().split('\n');
    assert.deepEqual(red, ['published', '1:4']);

    const before = sql(`select coalesce(array_to_string(proacl, ','), '') || '|' || prosecdef || '|' || coalesce(array_to_string(proconfig, ','), '') from pg_proc where oid = '${signature}'::regprocedure`);
    sql(migration);
    const after = sql(`select coalesce(array_to_string(proacl, ','), '') || '|' || prosecdef || '|' || coalesce(array_to_string(proconfig, ','), '') from pg_proc where oid = '${signature}'::regprocedure`);
    assert.equal(after, before);

    // One-time repair re-bound the orphaned project 2 fact; counts are untouched.
    assert.equal(factVersion(2), '4:6');
    assert.equal(sql('select delivered_unit_count::text || installed_unit_count::text || accepted_unit_count::text from public.project_site_equipment_executions where project_id = 2'), '555');

    // A baseline below recorded facts is refused and nothing changes.
    assert.throws(() => publish(1, 2, 1, 5), /PROJECT_EQUIPMENT_BASELINE_EXCEEDED/);
    assert.equal(factVersion(1), '1:4');
    assert.equal(sql('select status from public.project_configuration_versions where id = 2'), 'proposed');

    // A covering baseline publishes and re-binds the facts to it.
    sql('update public.project_configuration_site_targets set baseline_unit_count = 5 where configuration_version_id = 2');
    assert.equal(publish(1, 2, 1, 5), 'published');
    assert.equal(factVersion(1), '2:5');
    assert.equal(sql('select delivered_unit_count::text || installed_unit_count::text || accepted_unit_count::text from public.project_site_equipment_executions where project_id = 1'), '444');
  } finally {
    try { run('pg_ctl', ['-D', data, '-m', 'immediate', 'stop']); } catch { /* already stopped */ }
    rmSync(temp, { recursive: true, force: true });
  }
});
