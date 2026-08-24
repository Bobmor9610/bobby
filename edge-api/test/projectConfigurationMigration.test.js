import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { constants } from "node:fs";
import { access, mkdtemp, readFile, readdir, rm } from "node:fs/promises";
import { delimiter, join } from "node:path";
import { tmpdir } from "node:os";
import test from "node:test";

const sql = await readFile(
  new URL(
    "../../supabase/migrations/20260825100000_project_configuration_domain.sql",
    import.meta.url,
  ),
  "utf8",
);

const tables = [
  "project_equipment_types",
  "project_configuration_versions",
  "project_configuration_areas",
  "project_configuration_targets",
  "project_configuration_site_targets",
  "project_change_requests",
  "project_uploader_access",
  "project_command_receipts",
];

async function findPostgresBin() {
  const candidates = [];
  if (process.env.POSTGRES_BIN) candidates.push(process.env.POSTGRES_BIN);
  for (const pathEntry of String(process.env.PATH || "").split(delimiter)) {
    if (pathEntry) candidates.push(pathEntry);
  }
  try {
    const versions = await readdir("/usr/lib/postgresql");
    versions.sort((a, b) => Number(b) - Number(a));
    for (const version of versions) candidates.push(`/usr/lib/postgresql/${version}/bin`);
  } catch {
    // The explicit error below names the missing local integration dependency.
  }

  for (const candidate of candidates) {
    try {
      await Promise.all(
        ["initdb", "pg_ctl", "psql"].map((name) =>
          access(join(candidate, name), constants.X_OK),
        ),
      );
      return candidate;
    } catch {
      // Continue until one directory supplies a complete PostgreSQL toolchain.
    }
  }
  throw new Error(
    "PostgreSQL initdb, pg_ctl, and psql are required for the configuration migration test",
  );
}

function run(command, args, { input } = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, {
      env: { ...process.env, LC_ALL: "C" },
      stdio: ["pipe", "pipe", "pipe"],
    });
    let stdout = "";
    let stderr = "";
    child.stdout.setEncoding("utf8");
    child.stderr.setEncoding("utf8");
    child.stdout.on("data", (chunk) => {
      stdout += chunk;
    });
    child.stderr.on("data", (chunk) => {
      stderr += chunk;
    });
    child.on("error", reject);
    child.on("close", (code) => {
      if (code === 0) resolve({ stdout, stderr });
      else reject(new Error(`${command} exited ${code}\n${stdout}${stderr}`));
    });
    child.stdin.end(input || "");
  });
}

test("configuration domain is immutable, private, and migrates fixed equipment codes", () => {
  for (const table of tables) {
    assert.match(
      sql,
      new RegExp(`alter table public\\.${table} enable row level security`, "i"),
    );
    assert.match(
      sql,
      new RegExp(
        `revoke all on table public\\.${table} from public, anon, authenticated`,
        "i",
      ),
    );
  }

  assert.match(
    sql,
    /create unique index idx_project_equipment_types_project_code\s+on public\.project_equipment_types \(project_id, lower\(btrim\(code\)\)\)/i,
  );
  assert.match(
    sql,
    /create unique index idx_project_configuration_one_published[\s\S]*where status = 'published'/i,
  );
  assert.match(sql, /equipment_type_code\s*=\s*'window'/i);
  assert.match(sql, /equipment_type_code\s*=\s*'split'/i);
  assert.match(sql, /equipment_type_id is not null/i);
  assert.match(sql, /on delete restrict/i);

  assert.match(
    sql,
    /unique \(configuration_version_id, project_area_id, equipment_type_id\)/i,
  );
  assert.match(
    sql,
    /unique \(configuration_version_id, project_site_id, equipment_type_id\)/i,
  );
  assert.match(
    sql,
    /foreign key \(project_id, source_import_id\)[\s\S]*references public\.project_site_imports\(project_id, id\) on delete restrict/i,
  );
  assert.match(sql, /PROJECT_CONFIGURATION_PUBLISHED_IMMUTABLE/);
  assert.match(sql, /PROJECT_CONFIGURATION_SNAPSHOT_IMMUTABLE/);
  assert.match(sql, /project_change_requests_status_coherent/i);
});

test("published snapshots reject inserts and draft-to-published reassignment", async () => {
  const postgresBin = await findPostgresBin();
  const tempPrefix = join(tmpdir(), "rentit-project-config-");
  const dataDir = await mkdtemp(tempPrefix);
  const port = "55439";
  let started = false;
  const postgres = (name) => join(postgresBin, name);
  const psqlArgs = [
    "-X",
    "-h",
    dataDir,
    "-p",
    port,
    "-U",
    "postgres",
    "-d",
    "postgres",
    "-v",
    "ON_ERROR_STOP=1",
    "-q",
  ];
  const execute = (input) => run(postgres("psql"), psqlArgs, { input });

  try {
    await run(postgres("initdb"), [
      "-D",
      dataDir,
      "-A",
      "trust",
      "-U",
      "postgres",
      "--no-sync",
    ]);
    await run(postgres("pg_ctl"), [
      "-D",
      dataDir,
      "-l",
      join(dataDir, "postgres.log"),
      "-o",
      `-F -p ${port} -k ${dataDir} -c listen_addresses=`,
      "-w",
      "start",
    ]);
    started = true;

    await execute(`
      create role anon;
      create role authenticated;
      create role service_role bypassrls;
      create table public.users (
        id bigint generated by default as identity primary key,
        name text not null,
        email text not null unique,
        password_hash text not null,
        role text not null default 'member',
        status text not null default 'active',
        created_at timestamptz not null default now()
      );
      create table public.user_workspace_roles (
        user_id bigint not null references public.users(id) on delete cascade,
        role text not null,
        created_at timestamptz not null default now(),
        primary key (user_id, role)
      );
      create or replace function public.set_updated_at()
      returns trigger language plpgsql as $$
      begin new.updated_at = now(); return new; end;
      $$;
    `);

    for (const migration of [
      "20260612000000_audit_logs.sql",
      "20260818090000_project_workspace_foundation.sql",
      "20260818150000_project_school_registry.sql",
    ]) {
      const migrationSql = await readFile(
        new URL(`../../supabase/migrations/${migration}`, import.meta.url),
        "utf8",
      );
      await execute(migrationSql);
    }

    await execute(`
      insert into public.projects (id, project_code, name, source_revision)
      values (10, 'P-10', 'Project 10', 4);
      insert into public.project_areas (id, project_id, code, name, status)
      values (20, 10, 'A-20', 'Area 20', 'active');
      insert into public.project_site_imports (
        id, project_id, file_name, content_sha256, status, source_revision
      ) values (
        '00000000-0000-0000-0000-000000000001', 10,
        'schools.xlsx', repeat('a', 64), 'committed', 4
      );
      insert into public.project_sites (
        id, project_id, project_area_id, site_code, name, last_seen_import_id,
        source_revision, source_presence_status
      ) values (
        30, 10, 20, 'S-30', 'School 30',
        '00000000-0000-0000-0000-000000000001', 4, 'present'
      );
      insert into public.project_site_equipment_targets (
        project_id, project_site_id, equipment_type_code,
        planned_unit_count, source_import_id
      ) values (
        10, 30, 'window', 5,
        '00000000-0000-0000-0000-000000000001'
      );
    `);
    await execute(sql);

    await execute(`
      set role service_role;
      insert into public.project_areas (id, project_id, code, name, status)
      values (21, 10, 'A-21', 'Area 21', 'active');
      insert into public.project_sites (
        id, project_id, project_area_id, site_code, name,
        source_revision, source_presence_status
      ) values (31, 10, 20, 'S-31', 'School 31', 4, 'present');
      insert into public.project_equipment_types (
        project_id, code, name_ar, name_en, unit_name, status, sort_order
      ) values (10, 'cassette', 'كاسيت', 'Cassette', 'unit', 'active', 30);
      insert into public.project_configuration_versions (
        project_id, version_number, source_revision, status, reason
      ) values (10, 2, 4, 'draft', 'Draft immutability fixture');
      insert into public.project_configuration_areas (
        project_id, configuration_version_id, project_area_id,
        code, name, status
      ) values
        (10, 2, 20, 'A-20', 'Area 20', 'active'),
        (10, 2, 21, 'A-21', 'Area 21', 'active');
      insert into public.project_configuration_targets (
        project_id, configuration_version_id, project_area_id,
        equipment_type_id, target_unit_count, target_school_count
      ) values (
        10, 2, 20,
        (select id from public.project_equipment_types where project_id = 10 and code = 'cassette'),
        2, 1
      );
      insert into public.project_configuration_site_targets (
        project_id, configuration_version_id, project_area_id, project_site_id,
        equipment_type_id, baseline_unit_count, source_revision
      ) values (
        10, 2, 20, 31,
        (select id from public.project_equipment_types where project_id = 10 and code = 'cassette'),
        2, 4
      );

      do $$
      declare
        published_id bigint := (
          select id from public.project_configuration_versions
          where project_id = 10 and status = 'published'
        );
        cassette_id bigint := (
          select id from public.project_equipment_types
          where project_id = 10 and code = 'cassette'
        );
      begin
        begin
          insert into public.project_configuration_areas (
            project_id, configuration_version_id, project_area_id,
            code, name, status
          ) values (10, published_id, 21, 'A-21', 'Area 21', 'active');
          raise exception 'EXPECTED_PUBLISHED_AREA_INSERT_REJECTION';
        exception when raise_exception then
          if sqlerrm <> 'PROJECT_CONFIGURATION_SNAPSHOT_IMMUTABLE' then raise; end if;
        end;

        begin
          insert into public.project_configuration_targets (
            project_id, configuration_version_id, project_area_id,
            equipment_type_id, target_unit_count, target_school_count
          ) values (10, published_id, 20, cassette_id, 2, 1);
          raise exception 'EXPECTED_PUBLISHED_TARGET_INSERT_REJECTION';
        exception when raise_exception then
          if sqlerrm <> 'PROJECT_CONFIGURATION_SNAPSHOT_IMMUTABLE' then raise; end if;
        end;

        begin
          insert into public.project_configuration_site_targets (
            project_id, configuration_version_id, project_area_id, project_site_id,
            equipment_type_id, baseline_unit_count, source_revision
          ) values (10, published_id, 20, 31, cassette_id, 2, 4);
          raise exception 'EXPECTED_PUBLISHED_SITE_TARGET_INSERT_REJECTION';
        exception when raise_exception then
          if sqlerrm <> 'PROJECT_CONFIGURATION_SNAPSHOT_IMMUTABLE' then raise; end if;
        end;

        begin
          update public.project_configuration_areas
          set configuration_version_id = published_id
          where configuration_version_id = 2 and project_area_id = 21;
          raise exception 'EXPECTED_AREA_REASSIGNMENT_REJECTION';
        exception when raise_exception then
          if sqlerrm <> 'PROJECT_CONFIGURATION_SNAPSHOT_IMMUTABLE' then raise; end if;
        end;

        begin
          update public.project_configuration_targets
          set configuration_version_id = published_id
          where configuration_version_id = 2 and equipment_type_id = cassette_id;
          raise exception 'EXPECTED_TARGET_REASSIGNMENT_REJECTION';
        exception when raise_exception then
          if sqlerrm <> 'PROJECT_CONFIGURATION_SNAPSHOT_IMMUTABLE' then raise; end if;
        end;

        begin
          update public.project_configuration_site_targets
          set configuration_version_id = published_id
          where configuration_version_id = 2 and equipment_type_id = cassette_id;
          raise exception 'EXPECTED_SITE_TARGET_REASSIGNMENT_REJECTION';
        exception when raise_exception then
          if sqlerrm <> 'PROJECT_CONFIGURATION_SNAPSHOT_IMMUTABLE' then raise; end if;
        end;
      end;
      $$;
    `);
  } finally {
    if (started) {
      await run(postgres("pg_ctl"), ["-D", dataDir, "stop", "-m", "fast"]);
    }
    assert.ok(dataDir.startsWith(tempPrefix));
    await rm(dataDir, { recursive: true, force: true });
  }
});

test("site target migration snapshots every legacy row before relaxing fixed-code constraints", () => {
  assert.match(
    sql,
    /insert into public\.project_configuration_site_targets[\s\S]*from public\.project_site_equipment_targets/i,
  );
  assert.match(sql, /PROJECT_SITE_TARGET_SNAPSHOT_ROW_PARITY_FAILED/);
  assert.match(sql, /PROJECT_SITE_TARGET_SNAPSHOT_COUNT_PARITY_FAILED/);

  const parityGuard = sql.indexOf("PROJECT_SITE_TARGET_SNAPSHOT_ROW_PARITY_FAILED");
  const fixedConstraintRemoval = sql.indexOf(
    "drop constraint project_site_equipment_targets_equipment_type_code_check",
  );
  assert.ok(parityGuard >= 0 && parityGuard < fixedConstraintRemoval);

  assert.match(
    sql,
    /alter column equipment_type_code drop not null[\s\S]*add constraint project_site_equipment_targets_site_equipment_unique\s+unique \(project_site_id, equipment_type_id\)/i,
  );
  assert.doesNotMatch(sql, /set equipment_type_code\s*=\s*null/i);
});

test("uploader access mutation is versioned, audited, and backend-only", () => {
  assert.match(
    sql,
    /unique \(project_id, user_id\)/i,
  );
  assert.match(sql, /'excel_uploader'/i);
  assert.match(sql, /status = 'active'/i);
  assert.match(
    sql,
    /create or replace function public\.set_project_uploader_access\([\s\S]*security definer/i,
  );
  assert.match(sql, /PROJECT_UPLOADER_ACCESS_VERSION_CONFLICT/);
  assert.match(sql, /PROJECT_UPLOADER_ACCESS_DENIED/);
  assert.match(
    sql,
    /perform 1[\s\S]*from public\.projects[\s\S]*where id = p_project_id[\s\S]*for update/i,
  );
  assert.match(
    sql,
    /insert into public\.audit_logs[\s\S]*project_uploader_access_changed/i,
  );
  assert.match(
    sql,
    /revoke all on function public\.set_project_uploader_access[\s\S]*from public, anon, authenticated/i,
  );
  assert.match(
    sql,
    /grant execute on function public\.set_project_uploader_access[\s\S]*to service_role/i,
  );
  assert.match(
    sql,
    /grant select on table public\.project_uploader_access to service_role/i,
  );
});
