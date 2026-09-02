import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { constants, readFileSync } from "node:fs";
import { access, mkdtemp, readFile, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import test from "node:test";

const sql = readFileSync(
  new URL(
    "../../supabase/migrations/20260825103000_project_execution_action_contract.sql",
    import.meta.url
  ),
  "utf8"
);

test("project execution actions enforce the role and stage matrix", () => {
  for (const action of [
    "confirm_delivery",
    "record_installation",
    "require_correction",
    "resubmit_correction",
    "approve_inspection",
    "close_site",
    "admin_override",
  ]) {
    assert.match(sql, new RegExp(`'${action}'`, "i"));
  }

  for (const errorCode of [
    "PROJECT_ACTION_ROLE_DENIED",
    "PROJECT_ACTION_ASSIGNMENT_REQUIRED",
    "PROJECT_EQUIPMENT_BASELINE_EXCEEDED",
    "PROJECT_INSPECTION_EVIDENCE_REQUIRED",
    "PROJECT_CLOSURE_NOT_READY",
    "PROJECT_OVERRIDE_REASON_REQUIRED",
  ]) {
    assert.match(sql, new RegExp(errorCode));
  }

  assert.match(sql, /correction_required/i);
  assert.match(sql, /p_actor_role[\s\S]*operations_manager[\s\S]*technician/i);
  assert.match(sql, /assigned_user_id\s+is\s+distinct\s+from\s+p_actor_user_id/i);
});

test("equipment execution quantities preserve the published school baseline", () => {
  assert.match(sql, /create table public\.project_site_equipment_executions/i);
  assert.match(sql, /baseline_unit_count\s+integer\s+not null/i);
  assert.match(sql, /delivered_unit_count\s+integer\s+not null/i);
  assert.match(sql, /installed_unit_count\s+integer\s+not null/i);
  assert.match(sql, /accepted_unit_count\s+integer\s+not null/i);
  assert.match(sql, /baseline_unit_count\s*>=\s*0/i);
  assert.match(sql, /delivered_unit_count\s+between\s+0\s+and\s+baseline_unit_count/i);
  assert.match(sql, /installed_unit_count\s+between\s+0\s+and\s+delivered_unit_count/i);
  assert.match(sql, /accepted_unit_count\s+between\s+0\s+and\s+installed_unit_count/i);
  assert.match(sql, /unique\s*\(project_id, execution_id, equipment_type_id\)/i);
  assert.match(sql, /insert into public\.project_site_equipment_executions[\s\S]*project_configuration_site_targets/i);
  assert.match(sql, /alter table public\.project_site_equipment_executions enable row level security/i);
  assert.match(sql, /revoke all on table public\.project_site_equipment_executions from anon, authenticated/i);
});

test("execution action command is atomic, idempotent, and auditable", () => {
  assert.match(sql, /create or replace function public\.execute_project_site_action/i);
  assert.match(sql, /security invoker/i);
  assert.match(sql, /set search_path = ''/i);
  assert.match(sql, /for update/i);
  assert.match(sql, /EXECUTION_VERSION_CONFLICT/i);
  assert.match(sql, /project_command_receipts/i);
  assert.match(sql, /command_fingerprint/i);
  assert.match(sql, /PROJECT_IDEMPOTENCY_KEY_REUSED/);
  assert.match(sql, /insert into public\.project_execution_events/i);
  assert.match(sql, /insert into public\.project_execution_evidence/i);
  assert.match(sql, /insert into public\.audit_logs/i);
  assert.match(sql, /version\s*=\s*version\s*\+\s*1/i);
  assert.match(sql, /revoke all on function public\.execute_project_site_action[\s\S]*from public, anon, authenticated/i);
  assert.match(sql, /grant execute on function public\.execute_project_site_action[\s\S]*to service_role/i);
});

test("team and technician assignment are database-authorized and baseline-bound", () => {
  assert.match(sql, /create or replace function public\.assign_project_sites_to_team/i);
  assert.match(sql, /PROJECT_ASSIGNMENT_ROLE_DENIED/);
  assert.match(sql, /PROJECT_ASSIGNMENT_BASELINE_REQUIRED/);
  assert.match(sql, /create or replace function public\.assign_project_site_technician/i);
  assert.match(sql, /p_actor_user_id\s+is\s+distinct\s+from\s+p_manager_user_id/i);
  assert.match(sql, /PROJECT_MANAGER_ACTOR_MISMATCH/);
  assert.match(sql, /assigned_user_id\s*=\s*null/i);
});

test("legacy transition wrapper maps only adjacent compatible actions", () => {
  assert.match(sql, /create or replace function public\.transition_project_site_execution/i);
  assert.match(sql, /when 'delivered' then 'confirm_delivery'/i);
  assert.match(sql, /when 'installed' then 'record_installation'/i);
  assert.match(sql, /when 'inspected' then 'approve_inspection'/i);
  assert.match(sql, /when 'closed' then 'close_site'/i);
  assert.match(sql, /INVALID_EXECUTION_TRANSITION/i);
  assert.match(sql, /public\.execute_project_site_action/i);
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
    // The explicit error below identifies the missing local dependency.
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
      // Continue until one directory supplies the complete toolchain.
    }
  }
  throw new Error("PostgreSQL initdb, pg_ctl, and psql are required for the execution action test");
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
    child.stdout.on("data", (chunk) => { stdout += chunk; });
    child.stderr.on("data", (chunk) => { stderr += chunk; });
    child.on("error", reject);
    child.on("close", (code) => {
      if (code === 0) resolve({ stdout, stderr });
      else reject(new Error(`${command} exited ${code}\n${stdout}${stderr}`));
    });
    child.stdin.end(input || "");
  });
}

function actionCall({
  action,
  expectedVersion,
  quantities = "'[]'::jsonb",
  evidence = "'[]'::jsonb",
  reason = "",
  key,
  actorId,
  actorRole,
}) {
  return `public.execute_project_site_action(
    10, 30, '${action}', ${expectedVersion}, ${quantities}, ${evidence},
    '', '', '${reason}', '${key}', ${actorId}, '${actorRole}',
    jsonb_build_object('name', 'Runtime actor', 'email', 'actor@example.test')
  )`;
}

function expectDomainError(callSql, expectedMessage) {
  return `
    do $$
    declare rejected boolean := false;
    begin
      begin
        perform ${callSql};
      exception when others then
        if sqlerrm <> '${expectedMessage}' then raise; end if;
        rejected := true;
      end;
      if not rejected then raise exception 'EXPECTED_${expectedMessage}'; end if;
    end;
    $$;
  `;
}

test("execution action migration runs atomically through delivery, installation, inspection, and closure", async () => {
  const postgresBin = await findPostgresBin();
  const dataDir = await mkdtemp(join(tmpdir(), "rentit-project-execution-actions-"));
  const port = String(56000 + (process.pid % 500));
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
  const migration = async (name) => readFile(
    new URL(`../../supabase/migrations/${name}`, import.meta.url),
    "utf8",
  );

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
      create table public.technicians (
        id bigint generated by default as identity primary key,
        user_id bigint not null unique references public.users(id) on delete cascade,
        name text not null,
        phone text not null default '',
        zone text not null default '',
        status text not null default 'available',
        manager_technician_id bigint references public.technicians(id) on delete restrict,
        team_role text not null check (team_role in ('manager', 'member'))
      );
      create or replace function public.set_updated_at()
      returns trigger language plpgsql as $$
      begin new.updated_at = now(); return new; end;
      $$;
    `);

    for (const name of [
      "20260612000000_audit_logs.sql",
      "20260818090000_project_workspace_foundation.sql",
      "20260818150000_project_school_registry.sql",
      "20260820074429_project_execution_lifecycle.sql",
      "20260820095534_add_project_site_technician_assignment.sql",
    ]) {
      await execute(await migration(name));
    }

    await execute(`
      insert into public.users (id, name, email, password_hash, role, status) values
        (1, 'Admin', 'admin@example.test', 'x', 'admin', 'active'),
        (2, 'Manager', 'manager@example.test', 'x', 'technician', 'active'),
        (3, 'Technician', 'technician@example.test', 'x', 'technician', 'active'),
        (4, 'Operations', 'operations@example.test', 'x', 'operations_manager', 'active');
      insert into public.user_workspace_roles (user_id, role) values
        (1, 'admin'), (2, 'technician'), (3, 'technician'), (4, 'operations_manager');
      grant select on table public.users, public.user_workspace_roles, public.technicians to service_role;
      grant select, insert on table public.audit_logs to service_role;
      grant usage on sequence public.audit_logs_id_seq to service_role;
      insert into public.technicians (id, user_id, name, team_role) values
        (20, 2, 'Manager', 'manager'),
        (21, 3, 'Technician', 'member');
      update public.technicians set manager_technician_id = 20 where id = 21;
      insert into public.projects (id, project_code, name, status, source_revision)
      values (10, 'P-10', 'Project 10', 'active', 1);
      insert into public.project_areas (id, project_id, code, name, status)
      values (20, 10, 'A-20', 'Area 20', 'active');
      insert into public.project_area_targets (
        project_id, project_area_id, equipment_type_code, equipment_type_name,
        unit_count, site_allocation_count
      ) values
        (10, 20, 'window', 'Window AC', 2, 1),
        (10, 20, 'split', 'Split AC', 1, 1);
      insert into public.project_site_imports (
        id, project_id, file_name, content_sha256, status, source_revision
      ) values (
        '00000000-0000-0000-0000-000000000001', 10,
        'schools.xlsx', repeat('a', 64), 'committed', 1
      );
      insert into public.project_sites (
        id, project_id, project_area_id, site_code, name, status,
        last_seen_import_id, source_revision, source_presence_status
      ) values (
        30, 10, 20, 'S-30', 'School 30', 'active',
        '00000000-0000-0000-0000-000000000001', 1, 'present'
      );
      insert into public.project_site_equipment_targets (
        project_id, project_site_id, equipment_type_code,
        planned_unit_count, source_import_id
      ) values
        (10, 30, 'window', 2, '00000000-0000-0000-0000-000000000001'),
        (10, 30, 'split', 1, '00000000-0000-0000-0000-000000000001');
    `);

    await execute(await migration("20260825100000_project_configuration_domain.sql"));
    await execute(`
      insert into public.project_execution_teams (
        id, project_id, project_area_id, team_code, name, created_by_user_id
      ) values (40, 10, 20, 'T-40', 'Team 40', 1);
      insert into public.project_execution_team_members (
        project_id, team_id, user_id, member_role, status, created_by_user_id
      ) values
        (10, 40, 2, 'lead', 'active', 1),
        (10, 40, 3, 'member', 'active', 2);
    `);
    await execute(await migration("20260825102500_project_configuration_catalog_command.sql"));
    await execute(await migration("20260825103000_project_execution_action_contract.sql"));

    const assignmentPayload = `jsonb_build_array(jsonb_build_object(
      'siteId', 30, 'expectedVersion', 0
    ))`;
    await executeAsService(expectDomainError(
      `public.assign_project_sites_to_team(
        10, 40, ${assignmentPayload}, 3,
        jsonb_build_object('role', 'technician')
      )`,
      "PROJECT_ASSIGNMENT_ROLE_DENIED",
    ));
    {
      const { stdout } = await executeAsService(`
        select count(*) from public.project_site_executions where project_site_id = 30;
      `);
      assert.equal(stdout.trim(), "0");
    }
    await readJson(`public.assign_project_sites_to_team(
      10, 40, ${assignmentPayload}, 4,
      jsonb_build_object('role', 'operations_manager')
    )`);
    await executeAsService(expectDomainError(
      `public.assign_project_site_technician(
        10, 30, 1, 2, 3, 3, jsonb_build_object('role', 'technician')
      )`,
      "PROJECT_MANAGER_ACTOR_MISMATCH",
    ));
    const technicianAssignment = await readJson(`public.assign_project_site_technician(
      10, 30, 1, 2, 3, 2, jsonb_build_object('role', 'technician')
    )`);
    assert.equal(technicianAssignment.version, 2);

    const quantities = `jsonb_build_array(
      jsonb_build_object('equipmentTypeId',
        (select id from public.project_equipment_types where project_id = 10 and code = 'window'),
        'deliveredUnitCount', 2),
      jsonb_build_object('equipmentTypeId',
        (select id from public.project_equipment_types where project_id = 10 and code = 'split'),
        'deliveredUnitCount', 1)
    )`;
    await executeAsService(expectDomainError(actionCall({
      action: "confirm_delivery",
      expectedVersion: 2,
      quantities,
      key: "wrong-assignee",
      actorId: 2,
      actorRole: "technician",
    }), "PROJECT_ACTION_ASSIGNMENT_REQUIRED"));
    {
      const { stdout } = await executeAsService(`
        select stage || ':' || version from public.project_site_executions where project_site_id = 30;
        select sum(delivered_unit_count) from public.project_site_equipment_executions;
      `);
      assert.deepEqual(stdout.trim().split("\n"), ["assigned:2", "0"]);
    }

    const delivered = await readJson(actionCall({
      action: "confirm_delivery",
      expectedVersion: 2,
      quantities,
      key: "delivery-1",
      actorId: 3,
      actorRole: "technician",
    }));
    const replayed = await readJson(actionCall({
      action: "confirm_delivery",
      expectedVersion: 2,
      quantities,
      key: "delivery-1",
      actorId: 3,
      actorRole: "technician",
    }));
    assert.deepEqual(replayed, delivered);
    await executeAsService(expectDomainError(actionCall({
      action: "confirm_delivery",
      expectedVersion: 2,
      quantities: "'[]'::jsonb",
      key: "delivery-1",
      actorId: 3,
      actorRole: "technician",
    }), "PROJECT_IDEMPOTENCY_KEY_REUSED"));
    assert.equal(delivered.stage, "delivered");

    const installedQuantities = quantities.replaceAll("deliveredUnitCount", "installedUnitCount");
    const installationEvidence = `jsonb_build_array(jsonb_build_object(
      'objectKey', 'project-execution/10/30/install.jpg', 'fileName', 'install.jpg',
      'contentType', 'image/jpeg', 'sizeBytes', 1024,
      'sha256', repeat('b', 64), 'evidenceKind', 'stage_proof', 'visibility', 'internal'
    ))`;
    const installed = await readJson(actionCall({
      action: "record_installation",
      expectedVersion: 3,
      quantities: installedQuantities,
      evidence: installationEvidence,
      key: "installation-1",
      actorId: 3,
      actorRole: "technician",
    }));
    assert.equal(installed.stage, "installed");

    const inspectionEvidence = `jsonb_build_array(jsonb_build_object(
      'objectKey', 'project-execution/10/30/inspection.pdf', 'fileName', 'inspection.pdf',
      'contentType', 'application/pdf', 'sizeBytes', 2048,
      'sha256', repeat('c', 64), 'evidenceKind', 'inspection_report', 'visibility', 'client'
    ))`;
    const inspected = await readJson(actionCall({
      action: "approve_inspection",
      expectedVersion: 4,
      evidence: inspectionEvidence,
      key: "inspection-1",
      actorId: 2,
      actorRole: "technician",
    }));
    assert.equal(inspected.stage, "inspected");

    const closed = await readJson(actionCall({
      action: "close_site",
      expectedVersion: 5,
      reason: "Closure approved after complete inspection",
      key: "closure-1",
      actorId: 4,
      actorRole: "operations_manager",
    }));
    assert.equal(closed.stage, "closed");
    assert.equal(closed.version, 6);

    const { stdout: finalState } = await executeAsService(`
      select stage || ':' || version from public.project_site_executions where project_site_id = 30;
      select count(*) from public.project_execution_events where project_site_id = 30;
      select count(*) from public.audit_logs where target_type = 'project_site' and target_id = '30';
      select count(*) from public.project_command_receipts where project_id = 10;
      select count(*) from public.project_site_equipment_executions
        where accepted_unit_count = baseline_unit_count;
    `);
    assert.deepEqual(finalState.trim().split("\n"), ["closed:6", "6", "5", "4", "2"]);
  } finally {
    if (started) {
      await run(postgres("pg_ctl"), ["-D", dataDir, "-m", "fast", "-w", "stop"]);
    }
    await rm(dataDir, { recursive: true, force: true });
  }
});
