import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { constants } from "node:fs";
import { access, mkdtemp, readFile, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import test from "node:test";
import * as stagingSeed from "../../scripts/seed-staging-e2e.mjs";

const migrationUrl = new URL(
  "../../supabase/migrations/20260825101500_project_configuration_commands.sql",
  import.meta.url,
);
const derivationMigrationUrl = new URL(
  "../../supabase/migrations/20260909161000_project_configuration_registry_derivation.sql",
  import.meta.url,
);
const correctiveDerivationMigrationUrl = new URL(
  "../../supabase/migrations/20260909162000_project_configuration_registry_school_source_filter.sql",
  import.meta.url,
);

test("configuration draft replacement derives aggregates and baselines from the registry", async () => {
  const sql = await readFile(derivationMigrationUrl, "utf8");
  assert.match(sql, /alter function public\.save_project_configuration_draft[\s\S]+rename to save_project_configuration_draft_registry_legacy/i);
  assert.match(sql, /for update/i);
  assert.match(sql, /project_site_equipment_targets/i);
  assert.match(sql, /sum\(coalesce\(source\.baseline_unit_count/i);
  assert.match(sql, /count\(distinct site\.id\)/i);
  assert.match(sql, /targetUnitCount', totals\.target_units/i);
  assert.match(sql, /targetSchoolCount', totals\.target_schools/i);
  assert.match(sql, /unitsPerTeamDay/i);
  assert.match(sql, /PROJECT_SOURCE_REVISION_CONFLICT/i);
  assert.match(sql, /revoke all on function public\.save_project_configuration_draft/i);
  assert.match(sql, /grant execute on function public\.save_project_configuration_draft/i);
});

test("corrective replacement keeps only committed school registry sites", async () => {
  const sql = await readFile(correctiveDerivationMigrationUrl, "utf8");
  assert.match(sql, /site\.site_type\s*=\s*'school'/i);
  assert.match(sql, /latest_import\.id\s*=\s*site\.last_seen_import_id/i);
  assert.match(sql, /latest_import\.status\s*=\s*'committed'/i);
  assert.match(sql, /project_site_equipment_targets/i);
});

test("configuration commands enforce role, versions, idempotency, and atomic publication", async () => {
  const sql = await readFile(migrationUrl, "utf8");

  for (const name of [
    "save_project_configuration_draft",
    "propose_project_configuration",
    "save_project_change_request_draft",
    "propose_project_change_request",
    "publish_project_configuration",
    "decide_project_change_request",
    "apply_project_change_request",
  ]) {
    assert.match(sql, new RegExp(`create or replace function public\\.${name}`, "i"));
    assert.match(
      sql,
      new RegExp(
        `create or replace function public\\.${name}[\\s\\S]+?security definer[\\s\\S]+?set search_path = ''`,
        "i",
      ),
    );
    assert.match(sql, new RegExp(`revoke all on function public\\.${name}[\\s\\S]+from public, anon, authenticated`, "i"));
    assert.match(sql, new RegExp(`grant execute on function public\\.${name}[\\s\\S]+to service_role`, "i"));
  }

  assert.equal((sql.match(/security definer/gi) || []).length, 7);
  assert.match(sql, /PROJECT_CONFIGURATION_ACCESS_DENIED/);
  assert.match(sql, /PROJECT_CONFIGURATION_VERSION_CONFLICT/);
  assert.match(sql, /PROJECT_CHANGE_REQUEST_VERSION_CONFLICT/);
  assert.match(sql, /PROJECT_CHANGE_REQUEST_REQUIRED/);
  assert.match(sql, /PROJECT_CONFIGURATION_NOT_READY/);
  assert.match(sql, /project_command_receipts/i);
  assert.match(sql, /insert into public\.audit_logs/i);
});

test("publication locks state, reconciles totals, and stamps an immutable baseline", async () => {
  const sql = await readFile(migrationUrl, "utf8");

  assert.match(sql, /from public\.projects[\s\S]*for update/i);
  assert.match(sql, /from public\.project_configuration_versions[\s\S]*for update/i);
  assert.match(sql, /from public\.project_change_requests[\s\S]*for update/i);
  assert.match(sql, /project_site_executions[\s\S]*stage in \('delivered', 'installed', 'inspected', 'closed'\)/i);
  assert.match(sql, /sum\(site_target\.baseline_unit_count\)/i);
  assert.match(sql, /count\(distinct site_target\.project_site_id\)/i);
  assert.match(sql, /insert into public\.project_site_equipment_targets/i);
  assert.match(sql, /configuration_version_id = excluded\.configuration_version_id/i);
  assert.match(sql, /baseline_unit_count = excluded\.baseline_unit_count/i);
  assert.match(sql, /set status = 'superseded'/i);
  assert.match(sql, /set status = 'published'/i);
});

test("applying an approved request publishes its proposal once and replays its receipt", async () => {
  const sql = await readFile(migrationUrl, "utf8");

  assert.match(sql, /PROJECT_CHANGE_REQUEST_NOT_APPROVED/);
  assert.match(sql, /:= public\.execute_project_configuration_publication/i);
  assert.match(sql, /set status = 'applied'/i);
  assert.match(sql, /p_command_type\s+constant\s+text\s*:=\s*'apply_project_change_request'/i);
  assert.match(sql, /if found then\s+return v_replayed/i);
  assert.match(sql, /PROJECT_IDEMPOTENCY_KEY_REQUIRED/);
});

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
    "PostgreSQL initdb, pg_ctl, and psql are required for the configuration command test",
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

function expectDomainError(callSql, expectedMessage) {
  return `
    do $$
    declare
      rejected boolean := false;
    begin
      begin
        perform ${callSql};
      exception when others then
        if sqlerrm <> '${expectedMessage}' then raise; end if;
        rejected := true;
      end;
      if not rejected then
        raise exception 'EXPECTED_${expectedMessage}';
      end if;
    end;
    $$;
  `;
}

function draftCall({ actorId, actorRole, idempotencyKey, windowUnits = 7, browserWindowUnits = windowUnits, browserWindowSchools = 1 }) {
  return `public.save_project_configuration_draft(
    10, null, 0, 4, 'Controlled configuration', 'Runtime contract fixture',
    jsonb_build_array(jsonb_build_object(
      'projectAreaId', 20, 'code', 'A-20', 'name', 'Area 20', 'status', 'active',
      'teamCount', 2, 'dailyCapacity', 10, 'changeStatus', 'unchanged'
    )),
    jsonb_build_array(
      jsonb_build_object('projectAreaId', 20, 'equipmentTypeId',
        (select id from public.project_equipment_types where project_id = 10 and code = 'window'),
        'targetUnitCount', ${browserWindowUnits}, 'targetSchoolCount', ${browserWindowSchools}, 'unitsPerTeamDay', 7),
      jsonb_build_object('projectAreaId', 20, 'equipmentTypeId',
        (select id from public.project_equipment_types where project_id = 10 and code = 'split'),
        'targetUnitCount', 3, 'targetSchoolCount', 1, 'unitsPerTeamDay', 4)
    ),
    jsonb_build_array(
      jsonb_build_object('projectAreaId', 20, 'projectSiteId', 30, 'equipmentTypeId',
        (select id from public.project_equipment_types where project_id = 10 and code = 'window'),
        'baselineUnitCount', ${windowUnits}, 'sourceRevision', 4,
        'sourceImportId', '00000000-0000-0000-0000-000000000001',
        'sourcePresenceStatus', 'present'),
      jsonb_build_object('projectAreaId', 20, 'projectSiteId', 30, 'equipmentTypeId',
        (select id from public.project_equipment_types where project_id = 10 and code = 'split'),
        'baselineUnitCount', 3, 'sourceRevision', 4,
        'sourceImportId', '00000000-0000-0000-0000-000000000001',
        'sourcePresenceStatus', 'present')
    ),
    ${actorId}, '${actorRole}', '{}'::jsonb, '${idempotencyKey}'
  )`;
}

function sqlString(value) {
  return `'${String(value ?? "").replaceAll("'", "''")}'`;
}

function sqlJson(value) {
  return `${sqlString(JSON.stringify(value))}::jsonb`;
}

function draftPayloadCall(payload) {
  const configurationVersionId = payload.p_configuration_version_id === null
    || payload.p_configuration_version_id === undefined
    ? "null"
    : Number(payload.p_configuration_version_id);
  return `public.save_project_configuration_draft(
    ${Number(payload.p_project_id)}, ${configurationVersionId},
    ${Number(payload.p_expected_version)}, ${Number(payload.p_expected_source_revision)},
    ${sqlString(payload.p_reason)}, ${sqlString(payload.p_impact_summary)},
    ${sqlJson(payload.p_areas)}, ${sqlJson(payload.p_targets)}, ${sqlJson(payload.p_site_targets)},
    ${Number(payload.p_actor_user_id)}, ${sqlString(payload.p_actor_role)},
    ${sqlJson(payload.p_actor)}, ${sqlString(payload.p_idempotency_key)}
  )`;
}

function changeRequestDraftCall({
  requestId = "null",
  expectedVersion,
  baseId,
  proposedId,
  actorId,
  actorRole,
  idempotencyKey,
  reason = "Increase delivered baseline by one unit",
}) {
  return `public.save_project_change_request_draft(
    10, ${requestId}, ${expectedVersion}, 'quantity', ${baseId}, ${proposedId},
    '${reason}', 'Schedule and stock impact',
    jsonb_build_object('window', 7), jsonb_build_object('window', 8),
    ${actorId}, '${actorRole}', '{}'::jsonb, '${idempotencyKey}'
  )`;
}

test("configuration command runtime enforces admin decisions and atomic request application", async (t) => {
  const postgresBin = await findPostgresBin();
  const dataDir = await mkdtemp(join(tmpdir(), "rentit-project-config-commands-"));
  const port = "55449";
  let started = false;
  const postgres = (name) => join(postgresBin, name);
  const psqlArgs = [
    "-X", "-h", dataDir, "-p", port, "-U", "postgres", "-d", "postgres",
    "-v", "ON_ERROR_STOP=1", "-q", "-A", "-t",
  ];
  const execute = (input) => run(postgres("psql"), psqlArgs, { input });
  const executeAsService = (input) => execute(`set role service_role;\n${input}`);
  const readJson = async (callSql) => {
    const { stdout } = await executeAsService(`select ${callSql};`);
    return JSON.parse(stdout.trim());
  };

  try {
    await run(postgres("initdb"), [
      "-D", dataDir, "-A", "trust", "-U", "postgres", "--no-sync",
    ]);
    await run(postgres("pg_ctl"), [
      "-D", dataDir,
      "-l", join(dataDir, "postgres.log"),
      "-o", `-F -p ${port} -k ${dataDir} -c listen_addresses=`,
      "-w", "start",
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
      "20260820074429_project_execution_lifecycle.sql",
    ]) {
      await execute(await readFile(new URL(`../../supabase/migrations/${migration}`, import.meta.url), "utf8"));
    }

    await execute(`
      insert into public.users (id, name, email, password_hash, role, status) values
        (1, 'Admin', 'admin@example.test', 'x', 'admin', 'active'),
        (2, 'Operations', 'operations@example.test', 'x', 'operations_manager', 'active'),
        (3, 'Uploader', 'uploader@example.test', 'x', 'excel_uploader', 'active');
      insert into public.user_workspace_roles (user_id, role) values
        (1, 'admin'), (2, 'operations_manager'), (3, 'excel_uploader');
      insert into public.projects (id, project_code, name, status, source_revision)
      values (10, 'P-10', 'Project 10', 'active', 4);
      insert into public.project_areas (id, project_id, code, name, status)
      values (20, 10, 'A-20', 'Area 20', 'active');
      insert into public.project_area_targets (
        project_id, project_area_id, equipment_type_code, equipment_type_name,
        unit_count, site_allocation_count
      ) values
        (10, 20, 'window', 'Window AC', 5, 1),
        (10, 20, 'split', 'Split AC', 3, 1);
      insert into public.project_site_imports (
        id, project_id, file_name, content_sha256, status, source_revision
      ) values (
        '00000000-0000-0000-0000-000000000001', 10,
        'schools.xlsx', repeat('a', 64), 'committed', 4
      ), (
        '00000000-0000-0000-0000-000000000002', 10,
        'schools-preview.xlsx', repeat('b', 64), 'preview', 5
      );
      insert into public.project_sites (
        id, project_id, project_area_id, site_code, name, status,
        last_seen_import_id, source_revision, source_presence_status
      ) values (
        30, 10, 20, 'S-30', 'School 30', 'active',
        '00000000-0000-0000-0000-000000000001', 4, 'present'
      );
      insert into public.project_site_equipment_targets (
        project_id, project_site_id, equipment_type_code,
        planned_unit_count, source_import_id
      ) values
        (10, 30, 'window', 5, '00000000-0000-0000-0000-000000000001'),
        (10, 30, 'split', 3, '00000000-0000-0000-0000-000000000001');
      insert into public.project_sites (
        id, project_id, project_area_id, site_code, name, status,
        last_seen_import_id, source_revision, source_presence_status
      ) values
        (31, 10, 20, 'S-31', 'Legacy School 31', 'active',
         null, 4, 'present'),
        (32, 10, 20, 'S-32', 'Preview School 32', 'active',
         '00000000-0000-0000-0000-000000000002', 5, 'present'),
        (33, 10, 20, 'S-33', 'Warehouse 33', 'active',
         '00000000-0000-0000-0000-000000000001', 4, 'present');
      update public.project_sites set site_type = 'warehouse' where id = 33;
      insert into public.project_site_equipment_targets (
        project_id, project_site_id, equipment_type_code,
        planned_unit_count, source_import_id
      ) values
        (10, 31, 'window', 100, '00000000-0000-0000-0000-000000000001'),
        (10, 31, 'split', 100, '00000000-0000-0000-0000-000000000001'),
        (10, 32, 'window', 200, '00000000-0000-0000-0000-000000000002'),
        (10, 32, 'split', 200, '00000000-0000-0000-0000-000000000002'),
        (10, 33, 'window', 300, '00000000-0000-0000-0000-000000000001'),
        (10, 33, 'split', 300, '00000000-0000-0000-0000-000000000001');
    `);

    for (const migration of [
      "20260825100000_project_configuration_domain.sql",
      "20260825101500_project_configuration_commands.sql",
      "20260909161000_project_configuration_registry_derivation.sql",
      "20260909162000_project_configuration_registry_school_source_filter.sql",
    ]) {
      await execute(await readFile(new URL(`../../supabase/migrations/${migration}`, import.meta.url), "utf8"));
    }
    await execute(`
      insert into public.project_uploader_access (
        project_id, user_id, status, granted_by_user_id
      ) values (10, 3, 'active', 1);
      insert into public.projects (id, project_code, name, status, source_revision)
      values (11, 'P-11', 'Other Project', 'active', 0);
      insert into public.project_configuration_versions (
        project_id, version_number, source_revision, status, reason,
        proposed_at, published_at
      ) values (11, 1, 0, 'published', 'Ownership mismatch fixture', now(), now());
    `);

    let initialDraft;
    await t.test("Eastern seed draft payload rejects the legacy shape and executes the canonical builder", async () => {
      const { stdout } = await executeAsService(`
        select coalesce(jsonb_agg(jsonb_build_object('id', id, 'code', code) order by sort_order, id), '[]'::jsonb)
        from public.project_equipment_types
        where project_id = 10 and status = 'active';
        select coalesce(jsonb_agg(jsonb_build_object(
          'id', id,
          'project_area_id', project_area_id,
          'source_revision', source_revision,
          'last_seen_import_id', last_seen_import_id
        ) order by id), '[]'::jsonb)
        from public.project_sites
        where project_id = 10
          and site_type = 'school'
          and status = 'active'
          and source_presence_status = 'present'
          and last_seen_import_id = '00000000-0000-0000-0000-000000000001';
      `);
      const [equipment, sites] = stdout.trim().split("\n").map((row) => JSON.parse(row));
      const targets = equipment.map((type) => ({
        projectAreaId: 20,
        equipmentTypeId: Number(type.id),
        targetUnitCount: 0,
        targetSchoolCount: 0,
        unitsPerTeamDay: 4,
        riskBufferPercent: 0,
        scheduleConstraints: {},
      }));
      const siteTargets = sites.flatMap((site) => equipment.map((type) => ({
        projectAreaId: Number(site.project_area_id),
        projectSiteId: Number(site.id),
        equipmentTypeId: Number(type.id),
        baselineUnitCount: 0,
        sourceRevision: Number(site.source_revision),
        sourceImportId: site.last_seen_import_id,
        sourcePresenceStatus: "present",
      })));
      const basePayload = {
        p_project_id: 10,
        p_configuration_version_id: null,
        p_expected_version: 0,
        p_expected_source_revision: 4,
        p_reason: "Deterministic Eastern E2E registry baseline.",
        p_impact_summary: "Server-derived registry totals only.",
        p_targets: targets,
        p_site_targets: siteTargets,
        p_actor_user_id: 1,
        p_actor_role: "admin",
        p_actor: { name: "[E2E] Staging Admin", email: "admin@example.test", requestId: "staging-e2e-geography-fixture" },
      };

      await executeAsService(expectDomainError(
        draftPayloadCall({
          ...basePayload,
          p_areas: [{
            projectAreaId: 20,
            status: "active",
            teamCount: 1,
            dailyCapacity: 4,
            startDate: "",
            targetCompletionDate: "",
            parallelGroupCode: "E2E-EAST",
            sortOrder: 1,
          }],
          p_idempotency_key: "legacy-eastern-draft-shape",
        }),
        "PROJECT_CONFIGURATION_PAYLOAD_INVALID",
      ));

      await executeAsService(expectDomainError(
        draftPayloadCall({
          ...basePayload,
          p_areas: [{
            projectAreaId: 20,
            code: "A-20",
            name: "Area 20",
            status: "active",
            teamCount: 1,
            dailyCapacity: 4,
            startDate: "not-a-date",
            targetCompletionDate: null,
            parallelGroupCode: "E2E-EAST",
            sortOrder: 1,
          }],
          p_idempotency_key: "invalid-eastern-draft-date",
        }),
        "PROJECT_CONFIGURATION_PAYLOAD_INVALID",
      ));

      assert.equal(typeof stagingSeed.buildEasternFixtureConfigurationDraftCommand, "function");
      const payload = stagingSeed.buildEasternFixtureConfigurationDraftCommand({
        projectId: 10,
        existing: null,
        sourceRevision: 4,
        easternArea: {
          id: 20,
          code: "A-20",
          name: "Area 20",
          planned_start_date: "",
          target_completion_date: null,
        },
        equipment,
        sites,
        admin: { id: 1, email: "admin@example.test" },
      });
      assert.deepEqual(payload.p_areas, [{
        projectAreaId: 20,
        code: "A-20",
        name: "Area 20",
        status: "active",
        teamCount: 1,
        dailyCapacity: 4,
        startDate: null,
        targetCompletionDate: null,
        parallelGroupCode: "E2E-EAST",
        sortOrder: 1,
      }]);

      initialDraft = await readJson(draftPayloadCall(payload));
      assert.equal(initialDraft.status, "draft");
      assert.equal(initialDraft.sourceRevision, 4);
    });
    const initialId = Number(initialDraft.configurationVersionId);

    await t.test("database-owned baselines win over tampered aggregate and site values", async () => {
      const { stdout } = await executeAsService(`
        select target.target_unit_count || ':' || target.target_school_count
        from public.project_configuration_targets target
        where target.configuration_version_id = ${initialId}
          and target.equipment_type_id = (select id from public.project_equipment_types where project_id = 10 and code = 'window');
        select site_target.baseline_unit_count
        from public.project_configuration_site_targets site_target
        where site_target.configuration_version_id = ${initialId}
          and site_target.equipment_type_id = (select id from public.project_equipment_types where project_id = 10 and code = 'window');
        select count(*)
        from public.project_configuration_site_targets site_target
        where site_target.configuration_version_id = ${initialId};
      `);
      assert.deepEqual(stdout.trim().split("\n"), ["5:1", "5", "2"]);
    });

    await t.test("a stale registry revision rolls back without touching the draft snapshot", async () => {
      await executeAsService("update public.projects set source_revision = 5 where id = 10;");
      await executeAsService(expectDomainError(
        draftCall({ actorId: 2, actorRole: "operations_manager", idempotencyKey: "stale-registry-draft", browserWindowUnits: 1 }),
        "PROJECT_SOURCE_REVISION_CONFLICT",
      ));
      const { stdout } = await executeAsService(`
        select source_revision || ':' || version from public.project_configuration_versions where id = ${initialId};
        select count(*) from public.project_configuration_targets where configuration_version_id = ${initialId};
      `);
      assert.deepEqual(stdout.trim().split("\n"), ["4:1", "2"]);
      await executeAsService("update public.projects set source_revision = 4 where id = 10;");
    });

    await t.test("uploader cannot save or propose configuration even with project access", async () => {
      await executeAsService(expectDomainError(
        draftCall({ actorId: 3, actorRole: "excel_uploader", idempotencyKey: "uploader-save" }),
        "PROJECT_CONFIGURATION_ACCESS_DENIED",
      ));
      await executeAsService(expectDomainError(
        `public.propose_project_configuration(
          10, ${initialId}, 1, null, null, null, '{}'::jsonb, '{}'::jsonb,
          3, 'excel_uploader', '{}'::jsonb, 'uploader-propose'
        )`,
        "PROJECT_CONFIGURATION_ACCESS_DENIED",
      ));
    });

    await readJson(`public.propose_project_configuration(
      10, ${initialId}, 1, null, null, null, '{}'::jsonb, '{}'::jsonb,
      2, 'operations_manager', '{}'::jsonb, 'initial-propose'
    )`);

    await t.test("only admin may publish and publication requires idempotency", async () => {
      await executeAsService(expectDomainError(
        `public.publish_project_configuration(
          10, ${initialId}, 2, null, 2, 'operations_manager', '{}'::jsonb, 'ops-publish'
        )`,
        "PROJECT_CONFIGURATION_ACCESS_DENIED",
      ));
      await executeAsService(expectDomainError(
        `public.publish_project_configuration(
          10, ${initialId}, 2, null, 1, 'admin', '{}'::jsonb, '   '
        )`,
        "PROJECT_IDEMPOTENCY_KEY_REQUIRED",
      ));
    });

    await t.test("a stale publication rolls back before superseding the current version", async () => {
      await executeAsService(expectDomainError(
        `public.publish_project_configuration(
          10, ${initialId}, 1, null, 1, 'admin', '{}'::jsonb, 'stale-publish'
        )`,
        "PROJECT_CONFIGURATION_VERSION_CONFLICT",
      ));
      const { stdout } = await executeAsService(`
        select status || ':' || version from public.project_configuration_versions where id = ${initialId};
        select count(*) from public.project_configuration_versions where project_id = 10 and status = 'published';
      `);
      assert.deepEqual(stdout.trim().split("\n"), ["proposed:2", "1"]);
    });

    const initialPublished = await readJson(`public.publish_project_configuration(
      10, ${initialId}, 2, null, 1, 'admin', '{}'::jsonb, 'initial-publish'
    )`);
    const initialReplay = await readJson(`public.publish_project_configuration(
      10, ${initialId}, 1, null, 1, 'admin', '{}'::jsonb, 'initial-publish'
    )`);
    assert.deepEqual(initialReplay, initialPublished);
    {
      const { stdout } = await executeAsService(`
        select count(*) from public.project_command_receipts
        where project_id = 10 and actor_user_id = 1
          and command_type = 'publish_project_configuration'
          and idempotency_key = 'initial-publish';
      `);
      assert.equal(stdout.trim(), "1");
    }

    await executeAsService(`
      insert into public.project_execution_teams (
        project_id, project_area_id, team_code, name, created_by_user_id
      ) values (10, 20, 'T-1', 'Team 1', 1);
      insert into public.project_site_executions (
        project_id, project_area_id, project_site_id, team_id, stage,
        assigned_by_user_id, assigned_at, delivered_at, updated_by_user_id
      ) values (
        10, 20, 30,
        (select id from public.project_execution_teams where project_id = 10 and team_code = 'T-1'),
        'delivered', 1, now(), now(), 1
      );
    `);

    const changeDraft = await readJson(draftCall({
      actorId: 2,
      actorRole: "operations_manager",
      idempotencyKey: "change-draft",
      windowUnits: 8,
    }));
    const changeId = Number(changeDraft.configurationVersionId);

    await t.test("uploader cannot save a change-request draft", async () => {
      await executeAsService(expectDomainError(
        changeRequestDraftCall({
          expectedVersion: 0,
          baseId: initialId,
          proposedId: changeId,
          actorId: 3,
          actorRole: "excel_uploader",
          idempotencyKey: "uploader-change-draft",
        }),
        "PROJECT_CONFIGURATION_ACCESS_DENIED",
      ));
    });

    const requestDraft = await readJson(changeRequestDraftCall({
      expectedVersion: 0,
      baseId: initialId,
      proposedId: changeId,
      actorId: 2,
      actorRole: "operations_manager",
      idempotencyKey: "create-change-draft",
    }));
    const requestId = Number(requestDraft.changeRequestId);
    assert.equal(requestDraft.status, "draft");
    assert.equal(requestDraft.version, 1);

    const editedRequestDraft = await readJson(changeRequestDraftCall({
      requestId,
      expectedVersion: 1,
      baseId: initialId,
      proposedId: changeId,
      actorId: 1,
      actorRole: "admin",
      idempotencyKey: "edit-change-draft",
      reason: "Increase delivered baseline after admin review",
    }));
    assert.equal(editedRequestDraft.version, 2);
    assert.notEqual(editedRequestDraft.updatedAt, requestDraft.updatedAt);
    {
      const { stdout: receiptCount } = await executeAsService(`
        select count(*) from public.project_command_receipts
        where project_id = 10
          and command_type = 'save_project_change_request_draft'
          and idempotency_key in ('create-change-draft', 'edit-change-draft');
      `);
      const { stdout: auditCount } = await execute(`
        select count(*) from public.audit_logs
        where target_type = 'project_change_request'
          and target_id = '${requestId}'
          and action = 'project_change_request_draft_saved';
      `);
      assert.equal(receiptCount.trim(), "2");
      assert.equal(auditCount.trim(), "2");
    }

    await t.test("draft version and project ownership failures do not partially mutate", async () => {
      await executeAsService(expectDomainError(
        changeRequestDraftCall({
          requestId,
          expectedVersion: 1,
          baseId: initialId,
          proposedId: changeId,
          actorId: 2,
          actorRole: "operations_manager",
          idempotencyKey: "stale-change-draft",
          reason: "Stale write must not persist",
        }),
        "PROJECT_CHANGE_REQUEST_VERSION_CONFLICT",
      ));
      await executeAsService(expectDomainError(
        changeRequestDraftCall({
          requestId,
          expectedVersion: 2,
          baseId: initialId,
          proposedId: "(select id from public.project_configuration_versions where project_id = 11)",
          actorId: 1,
          actorRole: "admin",
          idempotencyKey: "mismatched-change-draft",
          reason: "Cross-project write must not persist",
        }),
        "PROJECT_CHANGE_REQUEST_CONFIGURATION_INVALID",
      ));
      const { stdout } = await executeAsService(`
        select status || ':' || version || ':' || reason
        from public.project_change_requests where id = ${requestId};
      `);
      assert.equal(
        stdout.trim(),
        "draft:2:Increase delivered baseline after admin review",
      );
    });

    await t.test("change-request proposal rejects an unproposed configuration without mutation", async () => {
      await executeAsService(expectDomainError(
        `public.propose_project_change_request(
          10, ${requestId}, 2, 2, 'operations_manager', '{}'::jsonb, 'premature-request-propose'
        )`,
        "PROJECT_CHANGE_REQUEST_NOT_READY",
      ));
      const { stdout } = await executeAsService(`
        select status || ':' || version from public.project_change_requests where id = ${requestId};
      `);
      assert.equal(stdout.trim(), "draft:2");
    });

    const changeProposed = await readJson(`public.propose_project_configuration(
      10, ${changeId}, 1, null, null, null, '{}'::jsonb, '{}'::jsonb,
      2, 'operations_manager', '{}'::jsonb, 'change-propose'
    )`);
    assert.equal(Number(changeProposed.changeRequestId), requestId);

    await t.test("change-request proposal requires a key, current version, and authorized actor", async () => {
      await executeAsService(expectDomainError(
        `public.propose_project_change_request(
          10, ${requestId}, 2, 2, 'operations_manager', '{}'::jsonb, '   '
        )`,
        "PROJECT_IDEMPOTENCY_KEY_REQUIRED",
      ));
      await executeAsService(expectDomainError(
        `public.propose_project_change_request(
          10, ${requestId}, 2, 3, 'excel_uploader', '{}'::jsonb, 'uploader-request-propose'
        )`,
        "PROJECT_CONFIGURATION_ACCESS_DENIED",
      ));
      await executeAsService(expectDomainError(
        `public.propose_project_change_request(
          10, ${requestId}, 1, 2, 'operations_manager', '{}'::jsonb, 'stale-request-propose'
        )`,
        "PROJECT_CHANGE_REQUEST_VERSION_CONFLICT",
      ));
      const { stdout } = await executeAsService(`
        select status || ':' || version from public.project_change_requests where id = ${requestId};
      `);
      assert.equal(stdout.trim(), "draft:2");
    });

    const requestProposed = await readJson(`public.propose_project_change_request(
      10, ${requestId}, 2, 2, 'operations_manager', '{}'::jsonb, 'request-propose'
    )`);
    const requestProposedReplay = await readJson(`public.propose_project_change_request(
      10, ${requestId}, 1, 2, 'operations_manager', '{}'::jsonb, 'request-propose'
    )`);
    assert.deepEqual(requestProposedReplay, requestProposed);
    assert.equal(requestProposed.status, "proposed");
    assert.equal(requestProposed.version, 3);
    {
      const { stdout } = await executeAsService(`
        select count(*) from public.project_command_receipts
        where project_id = 10 and actor_user_id = 2
          and command_type = 'propose_project_change_request'
          and idempotency_key = 'request-propose';
      `);
      assert.equal(stdout.trim(), "1");
    }

    await t.test("only admin may decide and decision requires idempotency", async () => {
      await executeAsService(expectDomainError(
        `public.decide_project_change_request(
          10, ${requestId}, 3, 'approved', 'Reviewed',
          2, 'operations_manager', '{}'::jsonb, 'ops-decide'
        )`,
        "PROJECT_CONFIGURATION_ACCESS_DENIED",
      ));
      await executeAsService(expectDomainError(
        `public.decide_project_change_request(
          10, ${requestId}, 3, 'approved', 'Reviewed',
          1, 'admin', '{}'::jsonb, ''
        )`,
        "PROJECT_IDEMPOTENCY_KEY_REQUIRED",
      ));
    });

    const approved = await readJson(`public.decide_project_change_request(
      10, ${requestId}, 3, 'approved', 'Reviewed and approved',
      1, 'admin', '{}'::jsonb, 'approve-change'
    )`);
    const approvedReplay = await readJson(`public.decide_project_change_request(
      10, ${requestId}, 3, 'approved', 'Reviewed and approved',
      1, 'admin', '{}'::jsonb, 'approve-change'
    )`);
    assert.deepEqual(approvedReplay, approved);
    {
      const { stdout } = await executeAsService(`
        select count(*) from public.project_command_receipts
        where project_id = 10 and actor_user_id = 1
          and command_type = 'decide_project_change_request'
          and idempotency_key = 'approve-change';
      `);
      assert.equal(stdout.trim(), "1");
    }

    await t.test("approved requests can publish only through admin apply", async () => {
      await assert.rejects(
        () => executeAsService(`select public.execute_project_configuration_publication(
          10, ${changeId}, 2, ${requestId}, 1, 'admin', '{}'::jsonb
        );`),
        /permission denied for function execute_project_configuration_publication/,
      );
      await executeAsService(expectDomainError(
        `public.publish_project_configuration(
          10, ${changeId}, 2, ${requestId}, 1, 'admin', '{}'::jsonb, 'direct-approved-publish'
        )`,
        "PROJECT_CHANGE_REQUEST_APPLY_REQUIRED",
      ));
      await executeAsService(expectDomainError(
        `public.apply_project_change_request(
          10, ${requestId}, 4, 2, 2, 'operations_manager', '{}'::jsonb, 'ops-apply'
        )`,
        "PROJECT_CONFIGURATION_ACCESS_DENIED",
      ));
      await executeAsService(expectDomainError(
        `public.apply_project_change_request(
          10, ${requestId}, 4, 2, 1, 'admin', '{}'::jsonb, '  '
        )`,
        "PROJECT_IDEMPOTENCY_KEY_REQUIRED",
      ));
    });

    const applied = await readJson(`public.apply_project_change_request(
      10, ${requestId}, 4, 2, 1, 'admin', '{}'::jsonb, 'apply-change'
    )`);
    const appliedReplay = await readJson(`public.apply_project_change_request(
      10, ${requestId}, 1, 1, 1, 'admin', '{}'::jsonb, 'apply-change'
    )`);
    assert.deepEqual(appliedReplay, applied);
    assert.equal(applied.status, "applied");
    assert.equal(applied.publishedConfiguration.status, "published");

    const { stdout: finalState } = await executeAsService(`
      select request.status || ':' || configuration.status
      from public.project_change_requests request
      join public.project_configuration_versions configuration
        on configuration.id = request.proposed_configuration_version_id
      where request.id = ${requestId};
      select count(*) from public.project_command_receipts
      where project_id = 10 and actor_user_id = 1
        and command_type = 'apply_project_change_request'
        and idempotency_key = 'apply-change';
      select count(*) from public.project_configuration_versions
      where project_id = 10 and status = 'published';
    `);
    assert.deepEqual(finalState.trim().split("\n"), ["applied:published", "1", "1"]);
  } finally {
    if (started) {
      await run(postgres("pg_ctl"), ["-D", dataDir, "-m", "fast", "-w", "stop"]);
    }
    await rm(dataDir, { recursive: true, force: true });
  }
});
