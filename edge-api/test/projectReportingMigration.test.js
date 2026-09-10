import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { accessSync, constants, readFileSync, readdirSync, mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

const sql = readFileSync(
  new URL("../../supabase/migrations/20260825104500_project_reporting_reads.sql", import.meta.url),
  "utf8",
);
const geographySql = readFileSync(
  new URL("../../supabase/migrations/20260909163000_project_geography_read_models.sql", import.meta.url),
  "utf8",
);
const filteredReadsSql = readFileSync(
  new URL("../../supabase/migrations/20260910051500_project_geography_filtered_reads.sql", import.meta.url),
  "utf8",
);

test("project reporting read model enriches server-projected rows with canonical city and office", () => {
  assert.match(geographySql, /alter function public\.read_project_progress\(bigint, jsonb\)[\s\S]+rename to read_project_progress_legacy/i);
  assert.match(geographySql, /join public\.project_area_cities[\s\S]+join public\.operational_cities/i);
  assert.match(geographySql, /'city'[\s\S]+'cityCode'[\s\S]+'cityNameAr'[\s\S]+'cityNameEn'[\s\S]+'educationOffice'/i);
  assert.match(geographySql, /idx_project_sites_reporting_area_city_status/i);
  assert.match(geographySql, /revoke all on function public\.read_project_progress\(bigint, jsonb\)[\s\S]+grant execute[\s\S]+service_role/i);
});

test("filtered customer reads search canonical city and office before pagination with one shared predicate", () => {
  assert.match(filteredReadsSql, /create or replace function public\.read_project_customer_sites/i);
  assert.match(filteredReadsSql, /join public\.project_site_imports committed_import[\s\S]+committed_import\.status = 'committed'/i);
  assert.match(filteredReadsSql, /left join public\.project_area_cities[\s\S]+left join public\.operational_cities/i);
  assert.match(filteredReadsSql, /education_office[\s\S]+city_code[\s\S]+name_ar[\s\S]+name_en/i);
  assert.match(filteredReadsSql, /filtered_sites as materialized[\s\S]+limit v_limit offset v_offset/i);
  assert.match(filteredReadsSql, /v_stage = 'unassigned'[\s\S]+execution_id is null[\s\S]+execution_stage = 'unassigned'/i);
  assert.match(filteredReadsSql, /idx_project_sites_project_site_code/i);
  assert.match(filteredReadsSql, /idx_project_execution_events_project_occurred_id/i);
  assert.doesNotMatch(filteredReadsSql, /for\s+v_row\s+in\s+select/i);
  assert.doesNotMatch(filteredReadsSql, /select\s+site\.education_office[\s\S]{0,100}from public\.project_sites site/i);
});

function findPostgresBin() {
  const candidates = [process.env.POSTGRES_BIN].filter(Boolean);
  try {
    for (const version of readdirSync("/usr/lib/postgresql").sort((a, b) => Number(b) - Number(a))) {
      candidates.push(`/usr/lib/postgresql/${version}/bin`);
    }
  } catch { /* use explicit PATH candidate below */ }
  for (const pathEntry of String(process.env.PATH || "").split(":")) candidates.push(pathEntry);
  for (const candidate of candidates) {
    try {
      for (const binary of ["initdb", "pg_ctl", "psql"]) {
        accessSync(join(candidate, binary), constants.X_OK);
      }
      return candidate;
    } catch { /* continue */ }
  }
  throw new Error("PostgreSQL initdb, pg_ctl, and psql are required for the project reporting test");
}

test("project reporting uses one published baseline and bounded execution facts", () => {
  assert.match(sql, /create or replace function public\.read_project_progress/i);
  assert.match(sql, /status\s*=\s*'published'/i);
  assert.match(sql, /closed_school_count[\s\S]+baseline_school_count/i);
  assert.match(sql, /accepted_unit_count[\s\S]+baseline_unit_count/i);
  assert.match(sql, /least\([\s\S]*accepted_unit_count[\s\S]*baseline_unit_count/i);
  assert.match(sql, /nullif\([\s\S]*baseline_school_count[\s\S]*0/i);
  assert.match(sql, /nullif\([\s\S]*baseline_unit_count[\s\S]*0/i);
});

test("project reporting supports reconciled scopes and bounded pages", () => {
  assert.match(sql, /project_area_id/i);
  assert.match(sql, /team_id/i);
  assert.match(sql, /equipment_type_id/i);
  assert.match(sql, /v_limit\s*:=\s*least\(100(?:::\w+)?,\s*greatest\(1(?:::\w+)?/i);
  assert.match(sql, /jsonb_build_object\(\s*'areas'/i);
  assert.match(sql, /'teams'/i);
  assert.match(sql, /'equipmentTypes'/i);
  assert.match(sql, /'rows'/i);
  assert.match(sql, /'total'/i);
});

test("customer reporting is access checked and the function is backend only", () => {
  assert.match(sql, /project_customer_access[\s\S]*status\s*=\s*'active'/i);
  assert.match(sql, /PROJECT_CUSTOMER_ACCESS_REQUIRED/i);
  assert.match(sql, /security invoker/i);
  assert.match(sql, /set search_path\s*=\s*''/i);
  assert.match(sql, /revoke all on function public\.read_project_progress[\s\S]*from public, anon, authenticated/i);
  assert.match(sql, /grant execute on function public\.read_project_progress[\s\S]*to service_role/i);
  assert.doesNotMatch(sql, /internal_note|actor_user_id|technician_name|object_key/i);
});

test("project reporting formulas, groupings, zero denominators, and customer access reconcile in PostgreSQL", { timeout: 30_000 }, () => {
  const postgresBin = findPostgresBin();
  const root = mkdtempSync(join(tmpdir(), "project-reporting-"));
  const data = join(root, "data");
  const socket = join(root, "socket");
  const port = 55_000 + (process.pid % 1_000);
  mkdirSync(socket);

  const run = (name, args, options = {}) => execFileSync(join(postgresBin, name), args, {
    encoding: "utf8",
    stdio: options.input ? ["pipe", "pipe", "pipe"] : "pipe",
    ...options,
  });
  const psql = (input) => run("psql", ["-X", "-q", "-t", "-A", "-v", "ON_ERROR_STOP=1", "-h", socket, "-p", String(port), "-U", "postgres", "postgres"], { input });

  try {
    run("initdb", ["-D", data, "-A", "trust", "-U", "postgres"]);
    run("pg_ctl", ["-D", data, "-o", `-F -p ${port} -k ${socket}`, "-w", "start"], { stdio: "ignore" });
    psql(`
      create role anon; create role authenticated; create role service_role;
      create table public.users (id bigint primary key);
      create table public.projects (id bigint primary key, project_code text, name text);
      create table public.project_configuration_versions (id bigint primary key, project_id bigint, status text);
      create table public.project_areas (id bigint primary key, project_id bigint, code text, name text);
      create table public.project_sites (
        id bigint primary key, project_id bigint, project_area_id bigint, site_code text, name text,
        status text, source_presence_status text, updated_at timestamptz,
        project_area_city_id bigint, education_office text, site_type text, last_seen_import_id bigint
      );
      create table public.project_site_imports (id bigint primary key, project_id bigint, status text);
      create table public.operational_cities (
        code text primary key, name_ar text, name_en text
      );
      create table public.project_area_cities (
        id bigint primary key, project_id bigint, project_area_id bigint, city_code text, status text
      );
      create table public.project_equipment_types (
        id bigint primary key, project_id bigint, code text, name_ar text, name_en text
      );
      create table public.project_configuration_site_targets (
        id bigint primary key, project_id bigint, configuration_version_id bigint, project_area_id bigint,
        project_site_id bigint, equipment_type_id bigint, baseline_unit_count integer,
        source_presence_status text, created_at timestamptz
      );
      create table public.project_execution_teams (
        id bigint primary key, project_id bigint, team_code text, name text
      );
      create table public.project_site_executions (
        id bigint primary key, project_id bigint, project_site_id bigint, team_id bigint, stage text, updated_at timestamptz,
        assigned_at timestamptz, delivered_at timestamptz, installed_at timestamptz, inspected_at timestamptz, closed_at timestamptz
      );
      create table public.project_execution_events (id bigint primary key, project_id bigint, occurred_at timestamptz);
      create table public.project_site_equipment_executions (
        id bigint primary key, project_id bigint, project_site_id bigint, configuration_version_id bigint,
        equipment_type_id bigint, delivered_unit_count integer, installed_unit_count integer,
        accepted_unit_count integer, updated_at timestamptz
      );
      create table public.project_customer_access (
        id bigint primary key, project_id bigint, user_id bigint, status text
      );
    `);
    psql(sql);
    psql(geographySql);
    psql(filteredReadsSql);
    psql(`
      insert into public.projects values (5, 'SCHOOLS-1', 'Schools');
      insert into public.project_configuration_versions values (100, 5, 'published');
      insert into public.project_areas values (2, 5, 'RYD', 'Riyadh');
      insert into public.operational_cities values ('riyadh', 'الرياض', 'Riyadh'), ('jeddah', 'جدة', 'Jeddah');
      insert into public.project_area_cities values (21, 5, 2, 'riyadh'), (22, 5, 2, 'jeddah');
      insert into public.project_site_imports values (500, 5, 'committed');
      insert into public.project_sites (id, project_id, project_area_id, site_code, name, status, source_presence_status, updated_at, project_area_city_id, education_office, site_type, last_seen_import_id) values
        (12, 5, 2, 'S-12', 'School 12', 'active', 'present', '2026-08-25T10:00:00Z', 21, 'North Riyadh', 'school', 500),
        (13, 5, 2, 'S-13', 'School 13', 'active', 'present', '2026-08-25T10:00:00Z', 21, 'North Riyadh', 'school', 500),
        (14, 5, 2, 'S-14', 'A Jeddah school', 'active', 'present', '2026-08-25T10:00:00Z', 22, 'Jeddah office', 'school', 500);
      insert into public.project_equipment_types values
        (9, 5, 'window', 'شباك', 'Window'), (10, 5, 'split', 'سبليت', 'Split');
      insert into public.project_configuration_site_targets values
        (1, 5, 100, 2, 12, 9, 10, 'present', '2026-08-25T09:00:00Z'),
        (2, 5, 100, 2, 13, 10, 0, 'present', '2026-08-25T09:00:00Z');
      insert into public.project_execution_teams values (4, 5, 'T-1', 'Team 1');
      insert into public.project_site_executions values
        (30, 5, 12, 4, 'closed', '2026-08-25T12:00:00Z', null, null, null, null, '2026-08-25T12:00:00Z'),
        (31, 5, 13, null, 'unassigned', '2026-08-25T12:00:00Z', null, null, null, null, null),
        (32, 5, 14, null, 'unassigned', '2026-08-25T12:00:00Z', null, null, null, null, null);
      insert into public.project_site_equipment_executions values
        (40, 5, 12, 100, 9, 99, 99, 99, '2026-08-25T12:00:00Z');
      insert into public.project_customer_access values
        (1, 5, 17, 'active'), (2, 5, 18, 'revoked');
    `);

    const report = JSON.parse(psql("select public.read_project_progress(5, '{\"customerUserId\":17}'::jsonb)::text;").trim());
    assert.deepEqual(report.schools, { baseline: 2, closed: 1, percentage: 50 });
    assert.deepEqual(report.equipment, { baseline: 10, delivered: 10, installed: 10, accepted: 10, percentage: 100 });
    assert.equal(report.page.limit, 50);
    assert.equal(report.page.total, 2);
    assert.deepEqual(report.rows[0].city, { code: 'riyadh', nameAr: 'الرياض', nameEn: 'Riyadh' });
    assert.equal(report.rows[0].educationOffice, 'North Riyadh');
    assert.equal(report.breakdowns.areas.reduce((sum, row) => sum + row.equipment.baseline, 0), report.equipment.baseline);
    assert.equal(report.breakdowns.teams.reduce((sum, row) => sum + row.schools.baseline, 0), report.schools.baseline);
    assert.equal(report.breakdowns.equipmentTypes.reduce((sum, row) => sum + row.accepted, 0), report.equipment.accepted);

    const zero = JSON.parse(psql("select public.read_project_progress(5, '{\"equipmentTypeId\":10,\"limit\":500}'::jsonb)::text;").trim());
    assert.equal(zero.equipment.baseline, 0);
    assert.equal(zero.equipment.percentage, 0);
    assert.equal(zero.page.limit, 100);

    const customerRead = JSON.parse(psql("select public.read_project_customer_sites(5, 17, 'الرياض', 'unassigned', 1, 0)::text;").trim());
    assert.equal(customerRead.page.total, 1);
    assert.equal(customerRead.stageCounts.unassigned, 1);
    assert.equal(customerRead.stageCounts.closed, 1);
    assert.equal(customerRead.rows.length, 1);
    assert.equal(customerRead.rows[0].school_code, 'S-13');
    assert.deepEqual(customerRead.rows[0].city, { code: 'riyadh', nameAr: 'الرياض', nameEn: 'Riyadh' });

    psql(`
      do $$
      declare denied boolean := false;
      begin
        begin
          perform public.read_project_progress(5, '{"customerUserId":18}'::jsonb);
        exception when others then
          if sqlerrm <> 'PROJECT_CUSTOMER_ACCESS_REQUIRED' then raise; end if;
          denied := true;
        end;
        if not denied then raise exception 'EXPECTED_CUSTOMER_ACCESS_DENIAL'; end if;
      end $$;
    `);
  } finally {
    try { run("pg_ctl", ["-D", data, "-m", "fast", "-w", "stop"], { stdio: "ignore" }); } catch { /* server may not have started */ }
    rmSync(root, { recursive: true, force: true });
  }
});
