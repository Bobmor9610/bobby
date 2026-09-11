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
  "20260910201000_project_site_import_commit_internal_privileges.sql",
  "20260910202000_project_site_import_committed_baseline_backfill.sql",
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

async function withDatabase(callback, { deferFinalMigration = false } = {}) {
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
    for (const migration of migrations.slice(6, deferFinalMigration ? -1 : undefined)) await execute(migration);
    await execute(`
      update public.project_areas set region_code = 'eastern' where id in (20, 21);
      insert into public.project_area_cities (id, project_id, project_area_id, city_code, status)
      values (101, 10, 20, 'dammam', 'active');
      -- A genuine published configuration predates the next source import.
      -- Its immutable snapshot intentionally has different quantities and an
      -- older provenance so the test can catch an accidental snapshot rewrite.
      insert into public.project_site_imports (
        id, project_id, file_name, content_sha256, status, source_revision, committed_at
      ) values (
        '00000000-0000-0000-0000-000000000010', 10, 'published-baseline.xlsx', repeat('b', 64), 'committed', 0, now()
      );
      insert into public.project_sites (
        project_id, project_area_id, site_code, name, last_seen_import_id,
        source_fingerprint, source_revision, source_presence_status
      ) values (
        10, 20, 'S-1', 'School One', '00000000-0000-0000-0000-000000000010',
        repeat('d', 64), 0, 'present'
      );
      insert into public.project_site_equipment_targets (
        project_id, project_site_id, equipment_type_code, planned_unit_count,
        baseline_unit_count, source_import_id, source_presence_status
      ) values
        (10, (select id from public.project_sites where project_id = 10 and site_code = 'S-1'), 'window', 8, 8, '00000000-0000-0000-0000-000000000010', 'present'),
        (10, (select id from public.project_sites where project_id = 10 and site_code = 'S-1'), 'split', 9, 9, '00000000-0000-0000-0000-000000000010', 'present');
      insert into public.project_configuration_versions (
        project_id, version_number, source_revision, status, reason, impact_summary,
        created_by_user_id
      ) values (
        10, 1, 0, 'draft', 'Published baseline fixture', 'Immutable baseline before next source import.', 1
      );
      insert into public.project_configuration_areas (
        project_id, configuration_version_id, project_area_id, code, name, status
      ) values (
        10, (select id from public.project_configuration_versions where project_id = 10 and version_number = 1), 20, 'EST', 'Eastern', 'active'
      );
      insert into public.project_configuration_targets (
        project_id, configuration_version_id, project_area_id, equipment_type_id,
        target_unit_count, target_school_count
      )
      select 10, configuration.id, 20, equipment.id,
        case equipment.code when 'window' then 8 else 9 end, 1
      from public.project_configuration_versions configuration
      join public.project_equipment_types equipment on equipment.project_id = configuration.project_id
      where configuration.project_id = 10
        and configuration.version_number = 1
        and equipment.code in ('window', 'split');
      insert into public.project_configuration_site_targets (
        project_id, configuration_version_id, project_area_id, project_site_id,
        equipment_type_id, baseline_unit_count, source_revision, source_import_id,
        source_presence_status
      )
      select 10, configuration.id, 20, site.id, equipment.id,
        case equipment.code when 'window' then 8 else 9 end,
        0, '00000000-0000-0000-0000-000000000010', 'present'
      from public.project_configuration_versions configuration
      join public.project_sites site on site.project_id = configuration.project_id and site.site_code = 'S-1'
      join public.project_equipment_types equipment on equipment.project_id = configuration.project_id
      where configuration.project_id = 10
        and configuration.version_number = 1
        and equipment.code in ('window', 'split');
      update public.project_configuration_versions
      set status = 'published', proposed_by_user_id = 1, published_by_user_id = 1,
          proposed_at = now() - interval '1 minute', published_at = now()
      where project_id = 10 and version_number = 1;
      update public.project_site_equipment_targets
      set configuration_version_id = (
        select id from public.project_configuration_versions
        where project_id = 10 and version_number = 1 and status = 'published'
      )
      where project_id = 10;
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
    await callback({
      execute,
      executeAs,
      applyDeferredMigration: async () => {
        if (!deferFinalMigration) throw new Error("No migration was deferred for this test");
        await execute(migrations.at(-1));
      },
    });
  } finally {
    if (started) await run(pg("pg_ctl"), ["-D", dataDir, "-m", "fast", "-w", "stop"]).catch(() => {});
    await rm(dataDir, { recursive: true, force: true });
  }
}

const importId = "00000000-0000-0000-0000-000000000021";
const commitSignature = "bigint,uuid,bigint,text,integer,jsonb";
const internalCommitEntrypoints = [
  "commit_project_site_import_legacy",
  "commit_project_site_import_city_validated",
  "commit_project_site_import_city_locked",
];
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
    const readPublishedConfiguration = () => execute(`
      select jsonb_build_object(
        'version', (
          select to_jsonb(configuration)
          from public.project_configuration_versions configuration
          where configuration.project_id = 10 and configuration.status = 'published'
        ),
        'areas', coalesce((
          select jsonb_agg(to_jsonb(area) order by area.project_area_id)
          from public.project_configuration_areas area
          where area.project_id = 10
            and area.configuration_version_id = (
              select id from public.project_configuration_versions
              where project_id = 10 and status = 'published'
            )
        ), '[]'::jsonb),
        'targets', coalesce((
          select jsonb_agg(to_jsonb(target) order by equipment.code)
          from public.project_configuration_targets target
          join public.project_equipment_types equipment
            on equipment.project_id = target.project_id
           and equipment.id = target.equipment_type_id
          where target.project_id = 10
            and target.configuration_version_id = (
              select id from public.project_configuration_versions
              where project_id = 10 and status = 'published'
            )
        ), '[]'::jsonb),
        'siteTargets', coalesce((
          select jsonb_agg(to_jsonb(snapshot) order by equipment.code)
          from public.project_configuration_site_targets snapshot
          join public.project_equipment_types equipment
            on equipment.project_id = snapshot.project_id
           and equipment.id = snapshot.equipment_type_id
          where snapshot.project_id = 10
            and snapshot.configuration_version_id = (
              select id from public.project_configuration_versions
              where project_id = 10 and status = 'published'
            )
        ), '[]'::jsonb)
      )::text;
    `);
    const publishedConfigurationBefore = (await readPublishedConfiguration()).stdout.trim();
    assert.match(publishedConfigurationBefore, /Published baseline fixture/i);

    await executeAs("service_role", `select ${previewCall};`);
    await assert.rejects(
      () => executeAs("service_role", `select public.commit_project_site_import_legacy(10, '${importId}', 1, 'fixture variance', 0, '{}'::jsonb);`),
      /permission denied for function commit_project_site_import_legacy/,
    );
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
    const sourceAndSnapshotAfter = JSON.parse((await execute(`
      select jsonb_agg(jsonb_build_object(
        'equipment', equipment.code,
        'sourcePlanned', target.planned_unit_count,
        'sourceBaseline', target.baseline_unit_count,
        'sourceImportId', target.source_import_id,
        'sourcePresence', target.source_presence_status,
        'sourceConfigurationVersionId', target.configuration_version_id,
        'snapshotBaseline', snapshot.baseline_unit_count,
        'snapshotImportId', snapshot.source_import_id,
        'snapshotPresence', snapshot.source_presence_status
      ) order by equipment.code)::text
      from public.project_site_equipment_targets target
      join public.project_equipment_types equipment
        on equipment.project_id = target.project_id
       and equipment.id = target.equipment_type_id
      join public.project_configuration_site_targets snapshot
        on snapshot.project_id = target.project_id
       and snapshot.project_site_id = target.project_site_id
       and snapshot.equipment_type_id = target.equipment_type_id
       and snapshot.configuration_version_id = (
         select id from public.project_configuration_versions
         where project_id = 10 and status = 'published'
      )
      where target.project_id = 10
      ;
    `)).stdout.trim());
    assert.deepEqual(sourceAndSnapshotAfter, [
      {
        equipment: "split",
        sourcePlanned: 3,
        sourceBaseline: 3,
        sourceImportId: importId,
        sourcePresence: "present",
        sourceConfigurationVersionId: 1,
        snapshotBaseline: 9,
        snapshotImportId: "00000000-0000-0000-0000-000000000010",
        snapshotPresence: "present",
      },
      {
        equipment: "window",
        sourcePlanned: 2,
        sourceBaseline: 2,
        sourceImportId: importId,
        sourcePresence: "present",
        sourceConfigurationVersionId: 1,
        snapshotBaseline: 8,
        snapshotImportId: "00000000-0000-0000-0000-000000000010",
        snapshotPresence: "present",
      },
    ]);
    const publishedConfigurationAfter = (await readPublishedConfiguration()).stdout.trim();
    assert.equal(publishedConfigurationAfter, publishedConfigurationBefore);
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
    for (const functionName of internalCommitEntrypoints) {
      const procedure = `public.${functionName}(${commitSignature})`;
      for (const role of ["service_role", "anon", "authenticated"]) {
        assert.equal(
          (await execute(`select has_function_privilege('${role}', '${procedure}'::regprocedure, 'execute');`)).stdout.trim(),
          "f",
          `${role} must not execute ${functionName}`,
        );
      }
      assert.equal(
        (await execute(`
          select not exists (
            select 1
            from pg_proc procedure
            cross join lateral aclexplode(coalesce(procedure.proacl, acldefault('f', procedure.proowner))) privilege
            where procedure.oid = '${procedure}'::regprocedure
              and privilege.grantee = 0
              and privilege.privilege_type = 'EXECUTE'
          );
        `)).stdout.trim(),
        "t",
        `PUBLIC must not execute ${functionName}`,
      );
    }
    const publicProcedure = `public.commit_project_site_import(${commitSignature})`;
    assert.equal(
      (await execute(`select has_function_privilege('service_role', '${publicProcedure}'::regprocedure, 'execute');`)).stdout.trim(),
      "t",
    );
    for (const role of ["anon", "authenticated"]) {
      assert.equal(
        (await execute(`select has_function_privilege('${role}', '${publicProcedure}'::regprocedure, 'execute');`)).stdout.trim(),
        "f",
        `${role} must not execute the public import commit RPC`,
      );
    }
    assert.equal(
      (await execute(`
        select not exists (
          select 1
          from pg_proc procedure
          cross join lateral aclexplode(coalesce(procedure.proacl, acldefault('f', procedure.proowner))) privilege
          where procedure.oid = '${publicProcedure}'::regprocedure
            and privilege.grantee = 0
            and privilege.privilege_type = 'EXECUTE'
        );
      `)).stdout.trim(),
      "t",
      "PUBLIC must not execute the public import commit RPC",
    );
    await assert.rejects(
      () => executeAs("service_role", `select public.commit_project_site_import(10, '${importId}', 1, 'fixture variance', 1, '{}'::jsonb);`),
      /PROJECT_SITE_IMPORT_NOT_PREVIEW/,
    );
  });
});

test("backfills only legacy committed source targets whose baseline was never stamped", async () => {
  await withDatabase(async ({ execute, applyDeferredMigration }) => {
    await execute(`
      -- Simulate a previously committed fixture that skipped the new wrapper
      -- because a prior failed release had already committed its import.
      update public.project_site_equipment_targets
      set baseline_unit_count = null
      where project_id = 10
        and project_site_id = (select id from public.project_sites where project_id = 10 and site_code = 'S-1')
        and equipment_type_code = 'window';

      -- A preview and rejected/manual-like source reference are deliberately
      -- not eligible; source_import_id is non-null by schema contract.
      insert into public.project_site_imports (
        id, project_id, file_name, content_sha256, status, source_revision
      ) values
        ('00000000-0000-0000-0000-000000000031', 10, 'preview.xlsx', repeat('e', 64), 'preview', 0),
        ('00000000-0000-0000-0000-000000000032', 10, 'manual.xlsx', repeat('f', 64), 'rejected', 0);
      insert into public.project_sites (
        project_id, project_area_id, site_code, name, last_seen_import_id,
        source_revision, source_presence_status
      ) values
        (10, 20, 'PREVIEW-1', 'Preview School', '00000000-0000-0000-0000-000000000031', 0, 'present'),
        (10, 20, 'MANUAL-1', 'Manual School', '00000000-0000-0000-0000-000000000032', 0, 'present');
      insert into public.project_site_equipment_targets (
        project_id, project_site_id, equipment_type_code, planned_unit_count,
        baseline_unit_count, source_import_id, source_presence_status
      ) values
        (10, (select id from public.project_sites where project_id = 10 and site_code = 'PREVIEW-1'), 'window', 71, null, '00000000-0000-0000-0000-000000000031', 'present'),
        (10, (select id from public.project_sites where project_id = 10 and site_code = 'MANUAL-1'), 'split', 55, null, '00000000-0000-0000-0000-000000000032', 'present');
      update public.project_site_imports
      set status = 'rejected'
      where id = '00000000-0000-0000-0000-000000000099';
    `);
    const publishedSnapshotBefore = (await execute(`
      select jsonb_agg(to_jsonb(snapshot) order by snapshot.id)::text
      from public.project_configuration_site_targets snapshot
      where snapshot.project_id = 10;
    `)).stdout.trim();

    await applyDeferredMigration();
    const targetRows = (await execute(`
      select target.project_id || ':' || site.site_code || ':' || equipment.code || ':' ||
        target.planned_unit_count || ':' || coalesce(target.baseline_unit_count::text, 'NULL') || ':' || source_import.status
      from public.project_site_equipment_targets target
      join public.project_sites site
        on site.project_id = target.project_id and site.id = target.project_site_id
      join public.project_equipment_types equipment
        on equipment.project_id = target.project_id and equipment.id = target.equipment_type_id
      join public.project_site_imports source_import
        on source_import.id = target.source_import_id and source_import.project_id = target.project_id
      where (target.project_id = 10 and site.site_code in ('S-1', 'PREVIEW-1', 'MANUAL-1'))
         or (target.project_id = 11 and site.site_code = 'CONTROL-1')
      order by target.project_id, site.site_code, equipment.code;
    `)).stdout.trim().split("\n");
    assert.deepEqual(targetRows, [
      "10:MANUAL-1:split:55:NULL:rejected",
      "10:PREVIEW-1:window:71:NULL:preview",
      "10:S-1:split:9:9:committed",
      "10:S-1:window:8:8:committed",
      "11:CONTROL-1:window:9:NULL:rejected",
    ]);
    assert.equal(
      (await execute(`
        select jsonb_agg(to_jsonb(snapshot) order by snapshot.id)::text
        from public.project_configuration_site_targets snapshot
        where snapshot.project_id = 10;
      `)).stdout.trim(),
      publishedSnapshotBefore,
    );
    const firstBackfill = targetRows.join("\n");
    await applyDeferredMigration();
    const secondBackfill = (await execute(`
      select target.project_id || ':' || site.site_code || ':' || equipment.code || ':' ||
        target.planned_unit_count || ':' || coalesce(target.baseline_unit_count::text, 'NULL') || ':' || source_import.status
      from public.project_site_equipment_targets target
      join public.project_sites site
        on site.project_id = target.project_id and site.id = target.project_site_id
      join public.project_equipment_types equipment
        on equipment.project_id = target.project_id and equipment.id = target.equipment_type_id
      join public.project_site_imports source_import
        on source_import.id = target.source_import_id and source_import.project_id = target.project_id
      where (target.project_id = 10 and site.site_code in ('S-1', 'PREVIEW-1', 'MANUAL-1'))
         or (target.project_id = 11 and site.site_code = 'CONTROL-1')
      order by target.project_id, site.site_code, equipment.code;
    `)).stdout.trim();
    assert.equal(secondBackfill, firstBackfill);
  }, { deferFinalMigration: true });
});
