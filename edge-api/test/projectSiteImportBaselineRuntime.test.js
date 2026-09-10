import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { constants, readFileSync } from "node:fs";
import { access, mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import test from "node:test";

// This is deliberately a real migration-chain test.  The configuration-domain
// migration backfills targets that existed at migration time; the defect was
// that a later school import took the old commit path and created targets with
// a null operational baseline.
const migrationNames = [
  "20260612000000_audit_logs.sql",
  "20260818090000_project_workspace_foundation.sql",
  "20260818150000_project_school_registry.sql",
  "20260818151000_project_school_import_rpcs.sql",
  "20260818152000_narrow_project_school_import_privileges.sql",
  "20260825100000_project_configuration_domain.sql",
  "20260909143000_project_geography.sql",
  "20260909153000_project_site_city_import.sql",
  "20260909160000_project_site_city_import_concurrency.sql",
  "20260910180437_secure_project_site_import_preview_city_update.sql",
  "20260910190000_project_site_import_commit_privilege.sql",
  "20260910200000_project_site_import_commit_baseline.sql",
];
const migrations = migrationNames.map((name) => readFileSync(
  new URL(`../../supabase/migrations/${name}`, import.meta.url),
  "utf8",
));

async function postgresBin() {
  const candidates = process.env.POSTGRES_BIN ? [process.env.POSTGRES_BIN] : [];
  for (const entry of String(process.env.PATH || "").split(delimiter)) if (entry) candidates.push(entry);
  try {
    for (const version of await readdir("/usr/lib/postgresql")) candidates.push(`/usr/lib/postgresql/${version}/bin`);
  } catch {}
  for (const candidate of candidates) {
    try {
      await Promise.all(["initdb", "pg_ctl", "psql"].map((name) => access(join(candidate, name), constants.X_OK)));
      return candidate;
    } catch {}
  }
  throw new Error("PostgreSQL binaries are required for project import baseline runtime tests");
}

function run(command, args, input = "") {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { env: { ...process.env, LC_ALL: "C" }, stdio: ["pipe", "pipe", "pipe"] });
    let stdout = "";
    let stderr = "";
    child.stdout.setEncoding("utf8");
    child.stderr.setEncoding("utf8");
    child.stdout.on("data", (chunk) => { stdout += chunk; });
    child.stderr.on("data", (chunk) => { stderr += chunk; });
    child.on("error", reject);
    child.on("close", (code) => code === 0 ? resolve({ stdout, stderr }) : reject(new Error(`${command} exited ${code}\n${stdout}${stderr}`)));
    child.stdin.end(input);
  });
}

function literal(value) {
  return `'${String(value).replaceAll("'", "''")}'`;
}

async function withDatabase(callback) {
  const bin = await postgresBin();
  const dataDir = await mkdtemp(join(tmpdir(), "rentit-import-baseline-"));
  const port = String(59200 + (process.pid % 400));
  const pg = (name) => join(bin, name);
  const args = ["-X", "-h", dataDir, "-p", port, "-U", "postgres", "-d", "postgres", "-v", "ON_ERROR_STOP=1", "-q", "-A", "-t"];
  const execute = (sql) => run(pg("psql"), args, sql);
  const executeAs = (role, sql) => execute(`set role ${role};\n${sql}`);
  let started = false;
  try {
    await run(pg("initdb"), ["-D", dataDir, "-A", "trust", "-U", "postgres", "--no-sync"]);
    await run(pg("pg_ctl"), ["-D", dataDir, "-l", join(dataDir, "postgres.log"), "-o", `-F -p ${port} -k ${dataDir} -c listen_addresses=`, "-w", "start"]);
    started = true;
    await execute(`
      create role anon;
      create role authenticated;
      create role service_role bypassrls;
      create table public.users (
        id bigint primary key, name text not null, email text not null unique,
        password_hash text not null, role text not null default 'member',
        status text not null default 'active'
      );
      create table public.user_workspace_roles (
        user_id bigint not null references public.users(id) on delete cascade,
        role text not null, primary key (user_id, role)
      );
      create table public.operational_regions (
        code text primary key, name_ar text not null, name_en text not null,
        is_active boolean not null default true, sort_order integer not null default 0
      );
      create table public.operational_cities (
        code text primary key, region_code text not null references public.operational_regions(code),
        name_ar text not null, name_en text not null, is_active boolean not null default true,
        sort_order integer not null default 0
      );
      create or replace function public.set_updated_at()
      returns trigger language plpgsql as $$ begin new.updated_at := now(); return new; end; $$;
      insert into public.users values (1, 'Admin', 'admin@example.test', 'x', 'admin', 'active');
      insert into public.user_workspace_roles values (1, 'admin');
      insert into public.operational_regions values ('eastern', 'الشرقية', 'Eastern', true, 1);
      insert into public.operational_cities values ('dammam', 'eastern', 'الدمام', 'Dammam', true, 1);
    `);
    for (const migration of migrations.slice(0, 5)) await execute(migration);
    await execute(`
      insert into public.projects (id, project_code, name, status, source_revision)
      values (10, 'P-10', 'Baseline Project', 'active', 0),
             (11, 'P-11', 'Control Project', 'active', 0);
      insert into public.project_areas (id, project_id, code, name, status)
      values (20, 10, 'EST', 'Eastern', 'active'),
             (21, 11, 'CTL', 'Control', 'active');
    `);
    // This is the crucial temporal ordering: configuration exists before the
    // import being committed below, so its historical backfill cannot repair it.
    await execute(migrations[5]);
    for (const migration of migrations.slice(6)) await execute(migration);
    await execute(`
      update public.project_areas set region_code = 'eastern' where id in (20, 21);
      insert into public.project_area_cities (id, project_id, project_area_id, city_code, status)
      values (101, 10, 20, 'dammam', 'active');
      insert into public.project_site_imports (
        id, project_id, file_name, content_sha256, status, source_revision, committed_at
      ) values (
        '00000000-0000-0000-0000-000000000099', 11, 'control.xlsx', repeat('c', 64), 'committed', 0, now()
      );
      insert into public.project_sites (
        project_id, project_area_id, site_code, name, last_seen_import_id, source_revision, source_presence_status
      ) values (11, 21, 'CONTROL-1', 'Control School', '00000000-0000-0000-0000-000000000099', 0, 'present');
      insert into public.project_site_equipment_targets (
        project_id, project_site_id, equipment_type_code, planned_unit_count, source_import_id
      ) values (
        11,
        (select id from public.project_sites where project_id = 11 and site_code = 'CONTROL-1'),
        'window', 9, '00000000-0000-0000-0000-000000000099'
      );
      grant select, insert on public.audit_logs to service_role;
      grant usage, select on sequence public.audit_logs_id_seq to service_role;
    `);
    await callback({ execute, executeAs });
  } finally {
    if (started) await run(pg("pg_ctl"), ["-D", dataDir, "-m", "fast", "-w", "stop"]).catch(() => {});
    await rm(dataDir, { recursive: true, force: true });
  }
}

const importId = "00000000-0000-0000-0000-000000000021";
const previewCall = `public.create_project_site_import_preview(
  ${literal(JSON.stringify({ importId, projectId: 10, fileName: "baseline.xlsx", contentSha256: "a".repeat(64), rowCount: 1, previewedByUserId: 1 }))}::jsonb,
  ${literal(JSON.stringify([{
    rowNumber: 2, schoolCode: "S-1", schoolName: "School One", projectAreaId: 20, areaCode: "EST",
    projectAreaCityId: 101, cityCode: "dammam", educationOffice: "Dammam Office",
    windowUnits: 2, splitUnits: 3, address: "", latitude: null, longitude: null,
    contactName: "", contactPhone: "", notes: "", rowFingerprint: "b".repeat(64),
  }]))}::jsonb,
  '[]'::jsonb
)`;
const commitCall = `public.commit_project_site_import(10, '${importId}', 1, 'fixture variance', 0, '{}'::jsonb)`;

test("a post-configuration import commits operational target baselines and stable identities", async () => {
  await withDatabase(async ({ execute, executeAs }) => {
    await executeAs("service_role", `select ${previewCall};`);
    await executeAs("service_role", `select ${commitCall};`);

    const { stdout } = await execute(`
      select equipment.code || ':' || target.planned_unit_count || ':' ||
        coalesce(target.baseline_unit_count::text, 'NULL') || ':' ||
        target.source_import_id || ':' || target.source_presence_status
      from public.project_site_equipment_targets target
      join public.project_equipment_types equipment
        on equipment.project_id = target.project_id and equipment.id = target.equipment_type_id
      where target.project_id = 10
      order by equipment.code;
    `);
    assert.deepEqual(stdout.trim().split("\n"), [
      `split:3:3:${importId}:present`,
      `window:2:2:${importId}:present`,
    ]);
    assert.equal(
      (await execute(`
        select planned_unit_count || ':' || coalesce(baseline_unit_count::text, 'NULL') || ':' || source_import_id || ':' || source_presence_status
        from public.project_site_equipment_targets where project_id = 11;
      `)).stdout.trim(),
      "9:NULL:00000000-0000-0000-0000-000000000099:present",
    );
    assert.equal(
      (await execute(`select has_table_privilege('service_role', 'public.project_site_import_rows', 'update');`)).stdout.trim(),
      "f",
    );
    assert.equal(
      (await execute(`select has_function_privilege('service_role', 'public.commit_project_site_import_city_locked(bigint,uuid,bigint,text,integer,jsonb)'::regprocedure, 'execute');`)).stdout.trim(),
      "f",
    );
    assert.equal(
      (await execute(`select has_function_privilege('authenticated', 'public.commit_project_site_import(bigint,uuid,bigint,text,integer,jsonb)'::regprocedure, 'execute');`)).stdout.trim(),
      "f",
    );
    await assert.rejects(
      () => executeAs("service_role", `select public.commit_project_site_import(10, '${importId}', 1, 'fixture variance', 1, '{}'::jsonb);`),
      /PROJECT_SITE_IMPORT_NOT_PREVIEW/,
    );
    assert.equal(
      (await execute(`select count(*) from public.project_configuration_site_targets where project_id = 10;`)).stdout.trim(),
      "0",
    );
  });
});
