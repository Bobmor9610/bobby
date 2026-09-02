import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { constants } from "node:fs";
import { access, mkdtemp, readFile, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import test from "node:test";

const migrationUrl = new URL("../../supabase/migrations/20260825102500_project_configuration_catalog_command.sql", import.meta.url);

test("catalog migration exposes one guarded service-role RPC", async () => {
  const sql = await readFile(migrationUrl, "utf8");
  assert.match(sql, /add column configuration_catalog_version integer not null default 1/i);
  assert.match(sql, /create or replace function public\.save_project_configuration_catalog/i);
  assert.match(sql, /security definer[\s\S]+set search_path = ''/i);
  assert.match(sql, /PROJECT_CONFIGURATION_ACCESS_DENIED/);
  assert.match(sql, /PROJECT_CONFIGURATION_CATALOG_VERSION_CONFLICT/);
  assert.match(sql, /PROJECT_CONFIGURATION_CATALOG_INCOMPLETE/);
  assert.match(sql, /PROJECT_CONFIGURATION_CATALOG_ITEM_REFERENCED/);
  assert.match(sql, /PROJECT_IDEMPOTENCY_KEY_REUSED/);
  assert.match(sql, /command_fingerprint text/i);
  assert.match(sql, /p_command_fingerprint text/i);
  assert.match(sql, /metadata_json[\s\S]+requestId/i);
  assert.match(sql, /insert into public\.audit_logs/i);
  assert.match(sql, /project_command_receipts/i);
  assert.match(sql, /revoke all on function public\.save_project_configuration_catalog[\s\S]+from public, anon, authenticated/i);
  assert.match(sql, /grant execute on function public\.save_project_configuration_catalog[\s\S]+to service_role/i);
  assert.doesNotMatch(sql, /delete\s+from\s+public\.(project_areas|project_equipment_types)/i);
});

async function findPostgresBin() {
  const candidates = [];
  if (process.env.POSTGRES_BIN) candidates.push(process.env.POSTGRES_BIN);
  for (const entry of String(process.env.PATH || "").split(delimiter)) if (entry) candidates.push(entry);
  try {
    const versions = await readdir("/usr/lib/postgresql");
    versions.sort((a, b) => Number(b) - Number(a));
    for (const version of versions) candidates.push(`/usr/lib/postgresql/${version}/bin`);
  } catch {}
  for (const candidate of candidates) {
    try {
      await Promise.all(["initdb", "pg_ctl", "psql"].map((name) => access(join(candidate, name), constants.X_OK)));
      return candidate;
    } catch {}
  }
  throw new Error("PostgreSQL initdb, pg_ctl, and psql are required for the catalog command test");
}

function run(command, args, { input } = {}) {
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
    child.stdin.end(input || "");
  });
}

function expectDomainError(callSql, expectedMessage) {
  return `do $$ declare rejected boolean := false; begin begin perform ${callSql}; exception when others then if sqlerrm <> '${expectedMessage}' then raise; end if; rejected := true; end; if not rejected then raise exception 'EXPECTED_${expectedMessage}'; end if; end; $$;`;
}

function catalogCall({ version = 1, actorId = 1, role = "admin", key = "catalog-save", fingerprint = "a".repeat(64), requestId = "req-catalog-10", areas, equipmentTypes } = {}) {
  const defaultAreas = `jsonb_build_array(
    jsonb_build_object('projectAreaId', 20, 'code', 'A-20', 'name', 'Area 20 updated', 'status', 'active', 'teamCount', 3, 'dailyCapacity', 12, 'parallelGroupCode', 'G1', 'sortOrder', 10),
    jsonb_build_object('code', 'A-NEW', 'name', 'Canceled placeholder', 'status', 'canceled', 'teamCount', 0, 'dailyCapacity', 0, 'sortOrder', 20)
  )`;
  const defaultTypes = `jsonb_build_array(
    jsonb_build_object('equipmentTypeId', (select id from public.project_equipment_types where project_id = 10 and code = 'window'), 'code', 'window', 'nameAr', 'مكيف شباك', 'nameEn', 'Window AC', 'unitName', 'unit', 'status', 'active', 'sortOrder', 10),
    jsonb_build_object('equipmentTypeId', (select id from public.project_equipment_types where project_id = 10 and code = 'split'), 'code', 'split', 'nameAr', 'مكيف سبليت', 'nameEn', 'Split AC', 'unitName', 'unit', 'status', 'active', 'sortOrder', 20),
    jsonb_build_object('code', 'package', 'nameAr', 'باكج', 'nameEn', 'Package', 'unitName', 'unit', 'status', 'inactive', 'sortOrder', 30)
  )`;
  return `public.save_project_configuration_catalog(10, ${version}, ${areas || defaultAreas}, ${equipmentTypes || defaultTypes}, ${actorId}, '${role}', jsonb_build_object('requestId','${requestId}'), '${key}', '${fingerprint}')`;
}

test("catalog command is atomic, admin-only, idempotent, scoped, and non-destructive", async (t) => {
  const postgresBin = await findPostgresBin();
  const dataDir = await mkdtemp(join(tmpdir(), "rentit-project-catalog-"));
  const port = "55450";
  let started = false;
  const postgres = (name) => join(postgresBin, name);
  const args = ["-X", "-h", dataDir, "-p", port, "-U", "postgres", "-d", "postgres", "-v", "ON_ERROR_STOP=1", "-q", "-A", "-t"];
  const execute = (input) => run(postgres("psql"), args, { input });
  const executeAsService = (input) => execute(`set role service_role;\n${input}`);
  const readJson = async (sql) => JSON.parse((await executeAsService(`select ${sql};`)).stdout.trim());

  try {
    await run(postgres("initdb"), ["-D", dataDir, "-A", "trust", "-U", "postgres", "--no-sync"]);
    await run(postgres("pg_ctl"), ["-D", dataDir, "-l", join(dataDir, "postgres.log"), "-o", `-F -p ${port} -k ${dataDir} -c listen_addresses=`, "-w", "start"]);
    started = true;
    await execute(`
      create role anon; create role authenticated; create role service_role bypassrls;
      create table public.users (id bigint generated by default as identity primary key, name text not null, email text not null unique, password_hash text not null, role text not null default 'member', status text not null default 'active', created_at timestamptz not null default now());
      create table public.user_workspace_roles (user_id bigint not null references public.users(id) on delete cascade, role text not null, created_at timestamptz not null default now(), primary key (user_id, role));
      create or replace function public.set_updated_at() returns trigger language plpgsql as $$ begin new.updated_at = now(); return new; end; $$;
    `);
    for (const migration of ["20260612000000_audit_logs.sql", "20260818090000_project_workspace_foundation.sql", "20260818150000_project_school_registry.sql", "20260820074429_project_execution_lifecycle.sql"]) {
      await execute(await readFile(new URL(`../../supabase/migrations/${migration}`, import.meta.url), "utf8"));
    }
    await execute(`
      insert into public.users (id,name,email,password_hash,role,status) values (1,'Admin','admin@example.test','x','admin','active'), (2,'Ops','ops@example.test','x','operations_manager','active');
      insert into public.user_workspace_roles (user_id,role) values (1,'admin'),(2,'operations_manager');
      insert into public.projects (id,project_code,name,status,source_revision) values (10,'P-10','Project 10','active',4),(11,'P-11','Project 11','active',0);
      insert into public.project_areas (id,project_id,code,name,status) values (20,10,'A-20','Area 20','active'),(21,11,'A-21','Other area','active');
      insert into public.project_area_targets (project_id,project_area_id,equipment_type_code,equipment_type_name,unit_count,site_allocation_count) values (10,20,'window','Window AC',5,1),(10,20,'split','Split AC',3,1),(11,21,'other','Other AC',1,1);
      insert into public.project_site_imports (id,project_id,file_name,content_sha256,status,source_revision) values ('00000000-0000-0000-0000-000000000001',10,'schools.xlsx',repeat('a',64),'committed',4);
      insert into public.project_sites (id,project_id,project_area_id,site_code,name,status,last_seen_import_id,source_revision,source_presence_status) values (30,10,20,'S-30','School 30','active','00000000-0000-0000-0000-000000000001',4,'present');
      insert into public.project_site_equipment_targets (project_id,project_site_id,equipment_type_code,planned_unit_count,source_import_id) values (10,30,'window',5,'00000000-0000-0000-0000-000000000001'),(10,30,'split',3,'00000000-0000-0000-0000-000000000001');
    `);
    for (const migration of ["20260825100000_project_configuration_domain.sql", "20260825101500_project_configuration_commands.sql", "20260825102500_project_configuration_catalog_command.sql"]) {
      await execute(await readFile(new URL(`../../supabase/migrations/${migration}`, import.meta.url), "utf8"));
    }

    await t.test("operations manager is denied", async () => {
      await executeAsService(expectDomainError(catalogCall({ actorId: 2, role: "operations_manager", key: "ops-denied" }), "PROJECT_CONFIGURATION_ACCESS_DENIED"));
    });

    const saved = await readJson(catalogCall());
    assert.equal(saved.catalogVersion, 2);
    assert.equal(saved.areas.length, 2);
    assert.equal(saved.equipmentTypes.length, 3);
    assert.ok(saved.areas.every((row) => Number(row.projectAreaId) > 0));
    assert.ok(saved.equipmentTypes.every((row) => Number(row.equipmentTypeId) > 0));
    assert.deepEqual(await readJson(catalogCall({ version: 1 })), saved);
    const differentAreas = `jsonb_build_array(
      jsonb_build_object('projectAreaId', 20, 'code', 'A-20', 'name', 'Different replay payload', 'status', 'active', 'teamCount', 3, 'dailyCapacity', 12, 'parallelGroupCode', 'G1', 'sortOrder', 10),
      jsonb_build_object('code', 'A-NEW', 'name', 'Canceled placeholder', 'status', 'canceled', 'teamCount', 0, 'dailyCapacity', 0, 'sortOrder', 20)
    )`;
    await executeAsService(expectDomainError(catalogCall({ version: 1, fingerprint: "b".repeat(64), areas: differentAreas }), "PROJECT_IDEMPOTENCY_KEY_REUSED"));
    const replayState = (await execute(`select configuration_catalog_version || ':' ||
      (select count(*) from public.audit_logs where target_type='project_configuration_catalog' and target_id='10') || ':' ||
      (select count(*) from public.project_command_receipts where command_type='save_project_configuration_catalog') || ':' ||
      (select command_fingerprint from public.project_command_receipts where command_type='save_project_configuration_catalog') || ':' ||
      (select metadata_json->>'requestId' from public.audit_logs where target_type='project_configuration_catalog' and target_id='10')
      from public.projects where id=10;`)).stdout.trim();
    assert.equal(replayState, `2:1:1:${"a".repeat(64)}:req-catalog-10`);

    await t.test("referenced equipment labels and units cannot drift", async () => {
      const allAreas = `(select jsonb_agg(jsonb_build_object('projectAreaId',id,'code',code,'name',name,'status',status,'startDate',planned_start_date,'targetCompletionDate',target_completion_date,'teamCount',allocated_team_count,'parallelGroupCode',parallel_group_code,'sortOrder',sort_order) order by id) from public.project_areas where project_id=10)`;
      const changedLabelTypes = `(select jsonb_agg(jsonb_build_object('equipmentTypeId',id,'code',code,'nameAr',name_ar,'nameEn',case when code='window' then 'Drifted Window' else name_en end,'unitName',unit_name,'status',status,'sortOrder',sort_order) order by id) from public.project_equipment_types where project_id=10)`;
      const changedUnitTypes = `(select jsonb_agg(jsonb_build_object('equipmentTypeId',id,'code',code,'nameAr',name_ar,'nameEn',name_en,'unitName',case when code='window' then 'box' else unit_name end,'status',status,'sortOrder',sort_order) order by id) from public.project_equipment_types where project_id=10)`;
      await executeAsService(expectDomainError(catalogCall({ version: 2, key: "referenced-label-drift", areas: allAreas, equipmentTypes: changedLabelTypes }), "PROJECT_CONFIGURATION_CATALOG_ITEM_REFERENCED"));
      await executeAsService(expectDomainError(catalogCall({ version: 2, key: "referenced-unit-drift", areas: allAreas, equipmentTypes: changedUnitTypes }), "PROJECT_CONFIGURATION_CATALOG_ITEM_REFERENCED"));
      const stable = (await execute(`select equipment.id || ':' || equipment.name_en || ':' || equipment.unit_name || ':' || target.equipment_type_id from public.project_equipment_types equipment join public.project_configuration_targets target on target.project_id=equipment.project_id and target.equipment_type_id=equipment.id where equipment.project_id=10 and equipment.code='window' limit 1;`)).stdout.trim();
      assert.match(stable, /^(\d+):Window AC:unit:\1$/);
    });

    await t.test("stale, incomplete, duplicate, and cross-project payloads fail without mutation", async () => {
      await executeAsService(expectDomainError(catalogCall({ version: 1, key: "stale" }), "PROJECT_CONFIGURATION_CATALOG_VERSION_CONFLICT"));
      await executeAsService(expectDomainError(catalogCall({ version: 2, key: "incomplete", areas: `jsonb_build_array(jsonb_build_object('projectAreaId',20,'code','A-20','name','Area 20 updated','status','active','teamCount',3,'dailyCapacity',12,'sortOrder',10))` }), "PROJECT_CONFIGURATION_CATALOG_INCOMPLETE"));
      await executeAsService(expectDomainError(catalogCall({ version: 2, key: "duplicate", areas: `jsonb_build_array(jsonb_build_object('projectAreaId',20,'code','A-20','name','Area 20 updated','status','active','teamCount',3,'dailyCapacity',12,'sortOrder',10),jsonb_build_object('projectAreaId',20,'code','A-DUP','name','Duplicate','status','canceled','teamCount',0,'dailyCapacity',0,'sortOrder',20))` }), "PROJECT_CONFIGURATION_CATALOG_PAYLOAD_INVALID"));
      await executeAsService(expectDomainError(catalogCall({ version: 2, key: "cross-project", areas: `jsonb_build_array(jsonb_build_object('projectAreaId',20,'code','A-20','name','Area 20 updated','status','active','teamCount',3,'dailyCapacity',12,'sortOrder',10),jsonb_build_object('projectAreaId',21,'code','A-21','name','Other area','status','active','teamCount',0,'dailyCapacity',0,'sortOrder',20))` }), "PROJECT_CONFIGURATION_CATALOG_ITEM_NOT_FOUND"));
      const state = (await executeAsService("select configuration_catalog_version || ':' || count(*) over () from public.projects where id=10;")).stdout.trim();
      assert.equal(state, "2:1");
    });

    await t.test("explicit inactivation preserves referenced historical and execution rows", async () => {
      const allAreas = `(select jsonb_agg(jsonb_build_object('projectAreaId',id,'code',code,'name',name,'status',status,'startDate',planned_start_date,'targetCompletionDate',target_completion_date,'teamCount',allocated_team_count,'parallelGroupCode',parallel_group_code,'sortOrder',sort_order) order by id) from public.project_areas where project_id=10)`;
      const allTypes = `(select jsonb_agg(jsonb_build_object('equipmentTypeId',id,'code',code,'nameAr',name_ar,'nameEn',case when code='package' then 'Package corrected' else name_en end,'unitName',unit_name,'status',case when code='window' then 'inactive' else status end,'sortOrder',case when code='window' then 99 else sort_order end) order by id) from public.project_equipment_types where project_id=10)`;
      const result = await readJson(catalogCall({ version: 2, key: "explicit-inactivate", areas: allAreas, equipmentTypes: allTypes }));
      assert.equal(result.catalogVersion, 3);
      assert.equal(result.equipmentTypes.find((item) => item.code === "window").status, "inactive");
      assert.equal(result.equipmentTypes.find((item) => item.code === "window").sortOrder, 99);
      assert.equal(result.equipmentTypes.find((item) => item.code === "package").nameEn, "Package corrected");
      const counts = (await execute(`select (select count(*) from public.project_equipment_types where project_id=10) || ':' || (select count(*) from public.project_configuration_targets where project_id=10) || ':' || (select count(*) from public.project_site_equipment_targets where project_id=10) || ':' || (select count(*) from public.audit_logs where target_type='project_configuration_catalog' and target_id='10') || ':' || (select count(*) from public.project_command_receipts where command_type='save_project_configuration_catalog');`)).stdout.trim();
      assert.equal(counts, "3:2:2:2:2");
    });
  } finally {
    if (started) await run(postgres("pg_ctl"), ["-D", dataDir, "-m", "fast", "-w", "stop"]);
    await rm(dataDir, { recursive: true, force: true });
  }
});
