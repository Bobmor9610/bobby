// Disposable local PostgreSQL only. No remote URLs, credentials or operational data.
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { randomBytes, createHash } from 'node:crypto';
import assert from 'node:assert/strict';

const root = new URL('../', import.meta.url);
const read = (name) => readFileSync(new URL(name, root), 'utf8');
const release = JSON.parse(read('docs/handoffs/2026-11-04-assignment-release-package.json'));
const snapshot = JSON.parse(read('docs/migration-provenance/production-2026-11-04/history-versions.json'));
assert.equal(snapshot.projectRef, 'ebpdlfweiojtqwrragzc');
assert.equal(release.readyForActivation, false);
assert.equal(release.requiredAssignmentMigrations.length, 8);
const database = `assignment_history_${randomBytes(6).toString('hex')}`;
const docker = (args, input) => execFileSync('docker', ['exec', '-i', 'supabase_db_rentit', ...args],
  { input, encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe'] });
const sql = (input) => docker(['psql', '-X', '-qAt', '-U', 'postgres', '-d', database,
  '-v', 'ON_ERROR_STOP=1'], input).trim();
const literal = (value) => "'" + String(value).replaceAll("'", "''") + "'";
let checks = 0;
const check = (name, fn) => { fn(); checks++; console.log('PASS ' + name); };
try {
  docker(['createdb', '-U', 'postgres', database]);
  sql(`create schema supabase_migrations;
    create table supabase_migrations.schema_migrations(version text primary key,name text,statements text[]);
    create table users(id bigint primary key,role text,status text,name text,email text);
    create table technicians(id bigint primary key,user_id bigint references users(id),team_role text,
      manager_technician_id bigint,excel_technician_code text,status text,coverage_json jsonb,notes text,name text);
    create table operational_cities(code text primary key,is_active boolean,name_ar text,name_en text,aliases text[]);
    create table service_orders(id bigint primary key,technician_id bigint,scheduled_date date not null default current_date,preferred_date date not null default current_date,
      city text,city_code text,district text,ac_count integer,status text,control_version bigint default 0,
      request_number text,audit_log_json jsonb,updated_at timestamptz default now());
    create table assignment_settings(id bigint primary key,settings_json text);
    create table audit_logs(id bigint generated always as identity primary key,event_type text,actor_user_id bigint,
      actor_name text,actor_email text,actor_role text,target_type text,target_id text,target_label text,action text,
      before_json jsonb,after_json jsonb,metadata_json jsonb,ip_address text,user_agent text);
    create function public.apply_auto_assignment_batch(jsonb,jsonb,jsonb,jsonb) returns jsonb
      language sql as 'select ''{}''::jsonb';
    insert into users values(1,'admin','active','Synthetic','invalid@example.invalid');
    insert into technicians values(10,1,'manager',null,'','available','["jeddah"]','','Synthetic');
    insert into operational_cities values('jeddah',true,'جدة','Jeddah','{}');
    insert into service_orders(id,technician_id,scheduled_date,city,district,ac_count,status)
      values(1,10,'2026-11-04','Jeddah','',2,'assigned');
    insert into assignment_settings values(1,'{"enabled":false}');`);
  // Names/versions only. These are synthetic history rows, not a clone of Production SQL arrays.
  for (const row of snapshot.migrations) {
    sql(`insert into supabase_migrations.schema_migrations(version,name) values(${literal(row.version)},${literal(row.name)});`);
  }
  const oldHistory = () => sql(`select jsonb_agg(to_jsonb(h) order by version) from
    supabase_migrations.schema_migrations h where version <= '20261022225854';`);
  const baseline = oldHistory();
  const order = () => sql('select to_jsonb(o) from service_orders o where id=1;');
  const originalOrder = order();
  const legacy = () => sql("select pg_get_functiondef('public.apply_auto_assignment_batch(jsonb,jsonb,jsonb,jsonb)'::regprocedure);");
  const originalLegacy = legacy();
  const first = release.requiredAssignmentMigrations[0];
  const migrationSql = (entry) => {
    const data = read(entry.path);
    assert.equal(createHash('sha256').update(data).digest('hex'), entry.sha256);
    return data;
  };
  const register = (entry) => `insert into supabase_migrations.schema_migrations(version,name,statements)
    values(${literal(entry.version)},${literal(entry.path.split('/').at(-1).replace(/^\d+_|\.sql$/g,''))},
    ARRAY[${literal(migrationSql(entry))}]);`;
  check('failed migration transaction leaves neither DDL nor history entry', () => {
    assert.throws(() => sql('begin;\n' + migrationSql(first) + '\n' + register(first) +
      "\nselect 1/0; commit;"));
    assert.equal(sql("select to_regclass('public.assignment_policy_state') is null;"), 't');
    assert.equal(oldHistory(), baseline);
    assert.equal(sql('select count(*) from supabase_migrations.schema_migrations;'), String(snapshot.migrations.length));
  });
  for (const entry of release.requiredAssignmentMigrations) {
    sql('begin;\n' + migrationSql(entry) + '\n' + register(entry) + '\ncommit;');
  }
  check('appends exactly eight reviewed migrations without repairing historical versions', () => {
    assert.equal(oldHistory(), baseline);
    assert.equal(sql('select count(*) from supabase_migrations.schema_migrations;'), String(snapshot.migrations.length + 8));
    for (const entry of release.requiredAssignmentMigrations) {
      assert.equal(sql(`select md5(statements[1]) from supabase_migrations.schema_migrations where version=${literal(entry.version)};`),
        createHash('md5').update(migrationSql(entry)).digest('hex'));
    }
  });
  check('historical assigned order and legacy writer are preserved', () => {
    assert.equal(order(), originalOrder);
    assert.equal(legacy(), originalLegacy);
  });
  check('schema install does not activate policies or delegate automation', () => {
    assert.equal(sql('select write_guard_enabled from assignment_policy_state where id=1;'), 'f');
    assert.equal(sql('select enabled from assignment_automation_identity where id=1;'), 'f');
    assert.equal(sql('select count(*) from assignment_area_policies;'), '0');
    assert.equal(sql('select count(*) from assignment_automation_runs;'), '0');
  });
  check('future known city receives canonical code without changing historical rows', () => {
    sql("insert into service_orders(id,city,status) values(2,'Jeddah','pending');");
    assert.equal(sql('select city_code from service_orders where id=2;'), 'jeddah');
    assert.equal(order(), originalOrder);
  });
  check('unrelated school migrations and alias versions remain absent', () => {
    assert.equal(sql(`select count(*) from supabase_migrations.schema_migrations
      where version in ('20260921125344','20260921193000','20260919225313','20260919231838');`), '0');
    assert.equal(sql("select to_regclass('public.school_operation_visits') is null;"), 't');
  });
  console.log(`PASS ${checks} local PostgreSQL release/history checks; no remote mutation.`);
} finally {
  docker(['dropdb', '-U', 'postgres', '--if-exists', '--force', database]);
}
