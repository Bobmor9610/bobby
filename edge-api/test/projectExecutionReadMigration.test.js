import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { accessSync, constants, readFileSync, readdirSync, mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

const sql = readFileSync(
  new URL("../../supabase/migrations/20260910060000_project_execution_filtered_reads.sql", import.meta.url),
  "utf8",
);

function findPostgresBin() {
  const candidates = [process.env.POSTGRES_BIN].filter(Boolean);
  try {
    for (const version of readdirSync("/usr/lib/postgresql").sort((a, b) => Number(b) - Number(a))) candidates.push(`/usr/lib/postgresql/${version}/bin`);
  } catch { /* explicit PATH candidates below */ }
  candidates.push(...String(process.env.PATH || "").split(":"));
  for (const candidate of candidates) {
    try {
      for (const binary of ["initdb", "pg_ctl", "psql"]) accessSync(join(candidate, binary), constants.X_OK);
      return candidate;
    } catch { /* continue */ }
  }
  throw new Error("PostgreSQL initdb, pg_ctl, and psql are required for the execution read-model test");
}

test("execution read model owns nullable execution union, filters, counts, bounds, and grants", () => {
  assert.match(sql, /create or replace function public\.read_project_execution_sites/i);
  assert.match(sql, /committed_import\.status = 'committed'/i);
  assert.match(sql, /site\.site_type = 'school'[\s\S]+site\.status = 'active'[\s\S]+site\.source_presence_status = 'present'/i);
  assert.match(sql, /v_stage = 'unassigned'[\s\S]+execution_id is null[\s\S]+execution_stage = 'unassigned'/i);
  assert.match(sql, /v_city_code = '' or project_city\.city_code = v_city_code/i);
  assert.match(sql, /limit v_limit offset v_offset/i);
  assert.match(sql, /revoke all on function public\.read_project_execution_sites[\s\S]+from public, anon, authenticated/i);
  assert.match(sql, /grant execute on function public\.read_project_execution_sites[\s\S]+to service_role/i);
  assert.doesNotMatch(sql, /project_site_executions\.is\.null|project_site_executions\.stage\.eq/i);
});

test("execution page and summary reconcile in PostgreSQL for missing/explicit unassigned, query, and city", { timeout: 30_000 }, () => {
  const postgresBin = findPostgresBin();
  const root = mkdtempSync(join(tmpdir(), "project-execution-read-"));
  const data = join(root, "data");
  const socket = join(root, "socket");
  const port = 56_000 + (process.pid % 1_000);
  mkdirSync(socket);
  const run = (name, args, options = {}) => execFileSync(join(postgresBin, name), args, { encoding: "utf8", stdio: options.input ? ["pipe", "pipe", "pipe"] : "pipe", ...options });
  const psql = (input) => run("psql", ["-X", "-q", "-t", "-A", "-v", "ON_ERROR_STOP=1", "-h", socket, "-p", String(port), "-U", "postgres", "postgres"], { input });

  try {
    run("initdb", ["-D", data, "-A", "trust", "-U", "postgres"]);
    run("pg_ctl", ["-D", data, "-o", `-F -p ${port} -k ${socket}`, "-w", "start"], { stdio: "ignore" });
    psql(`
      create role anon; create role authenticated; create role service_role;
      create table public.users (id bigint primary key, name text, email text, status text);
      create table public.project_sites (
        id bigint primary key, project_id bigint, project_area_id bigint, site_code text, name text, address text,
        status text, source_presence_status text, site_type text, last_seen_import_id bigint,
        project_area_city_id bigint, education_office text
      );
      create table public.project_site_imports (id bigint primary key, project_id bigint, status text);
      create table public.project_area_cities (id bigint primary key, project_id bigint, project_area_id bigint, city_code text);
      create table public.operational_cities (code text primary key, name_ar text, name_en text);
      create table public.project_site_executions (
        id bigint primary key, project_id bigint, project_site_id bigint, team_id bigint, assigned_user_id bigint,
        stage text, version integer, assigned_at timestamptz, delivered_at timestamptz, installed_at timestamptz,
        inspected_at timestamptz, closed_at timestamptz, correction_reason text, correction_requested_at timestamptz, updated_at timestamptz
      );
      create table public.project_equipment_types (id bigint primary key, project_id bigint, code text, name_ar text, name_en text, unit_name text);
      create table public.project_site_equipment_targets (
        id bigint primary key, project_id bigint, project_site_id bigint, equipment_type_id bigint, equipment_type_code text,
        planned_unit_count integer, baseline_unit_count integer
      );
      create table public.project_site_equipment_executions (
        id bigint primary key, project_id bigint, execution_id bigint, project_site_id bigint, equipment_type_id bigint, baseline_unit_count integer,
        delivered_unit_count integer, installed_unit_count integer, accepted_unit_count integer, version integer
      );
    `);
    psql(sql);
    psql(`
      insert into public.project_site_imports values (500, 5, 'committed'), (501, 5, 'preview');
      insert into public.operational_cities values ('dammam', 'الدمام', 'Dammam'), ('jeddah', 'جدة', 'Jeddah');
      insert into public.project_area_cities values (21, 5, 2, 'dammam'), (22, 5, 2, 'jeddah');
      insert into public.users values (9, 'Assigned technician', 'tech@example.test', 'active');
      insert into public.project_equipment_types values (71, 5, 'window', 'شباك', 'Window', 'unit');
      insert into public.project_sites values
        (1, 5, 2, 'D-1', 'Alpha Dammam', '', 'active', 'present', 'school', 500, 21, 'East'),
        (2, 5, 2, 'D-2', 'Bravo Dammam', '', 'active', 'present', 'school', 500, 21, 'West'),
        (3, 5, 2, 'D-3', 'Charlie Dammam', '', 'active', 'present', 'school', 500, 21, 'Central'),
        (4, 5, 2, 'J-1', 'Aardvark Jeddah', '', 'active', 'present', 'school', 500, 22, 'Jeddah'),
        (5, 5, 2, 'D-4', 'Dormant Dammam', '', 'inactive', 'present', 'school', 500, 21, ''),
        (6, 5, 2, 'D-5', 'Preview Dammam', '', 'active', 'present', 'school', 501, 21, '');
      insert into public.project_site_executions values
        (20, 5, 2, null, null, 'unassigned', 1, null, null, null, null, null, '', null, now()),
        (21, 5, 3, 7, 9, 'assigned', 1, now(), null, null, null, null, '', null, now()),
        (22, 5, 4, null, null, 'unassigned', 1, null, null, null, null, null, '', null, now());
      insert into public.project_site_equipment_targets values (1, 5, 3, 71, 'window', 2, 2);
      insert into public.project_site_equipment_executions values (1, 5, 21, 3, 71, 2, 0, 0, 0, 1);
    `);

    const dammamUnassigned = JSON.parse(psql("select public.read_project_execution_sites(5, null, null, null, 'unassigned', 'Dammam', 'dammam', 1, 0)::text;").trim());
    assert.deepEqual(dammamUnassigned.stageCounts, { unassigned: 2, assigned: 1, delivered: 0, installed: 0, correction_required: 0, inspected: 0, closed: 0 });
    assert.equal(dammamUnassigned.page.total, 2);
    assert.equal(dammamUnassigned.rows.length, 1);
    assert.equal(dammamUnassigned.rows[0].site_code, 'D-1');
    assert.equal(dammamUnassigned.rows[0].execution, null);

    const dammamSecond = JSON.parse(psql("select public.read_project_execution_sites(5, null, null, null, 'unassigned', 'Dammam', 'dammam', 1, 1)::text;").trim());
    assert.equal(dammamSecond.rows[0].site_code, 'D-2');
    assert.equal(dammamSecond.rows[0].execution.stage, 'unassigned');

    const jeddah = JSON.parse(psql("select public.read_project_execution_sites(5, null, null, null, 'unassigned', '', 'jeddah', 10, 0)::text;").trim());
    assert.equal(jeddah.page.total, 1);
    assert.equal(jeddah.rows[0].site_code, 'J-1');
    assert.equal(jeddah.stageCounts.unassigned, 1);

    const missing = JSON.parse(psql("select public.read_project_execution_sites(5, null, null, null, '', 'No match', '', 10, 0)::text;").trim());
    assert.equal(missing.page.total, 0);
    assert.deepEqual(missing.stageCounts, { unassigned: 0, assigned: 0, delivered: 0, installed: 0, correction_required: 0, inspected: 0, closed: 0 });
  } finally {
    try { run("pg_ctl", ["-D", data, "-m", "fast", "-w", "stop"], { stdio: "ignore" }); } catch { /* server may not have started */ }
    rmSync(root, { recursive: true, force: true });
  }
});
