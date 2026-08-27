import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { before, describe, it } from "node:test";
import { setTimeout as delay } from "node:timers/promises";

const containerName = process.env.PROJECT_SCHOOL_IMPORT_TEST_CONTAINER;

assert.ok(
  containerName,
  "PROJECT_SCHOOL_IMPORT_TEST_CONTAINER is required; run npm run test:project-school-import-concurrency",
);

const psqlArguments = [
  "exec",
  "-i",
  containerName,
  "psql",
  "-X",
  "-qAt",
  "-v",
  "ON_ERROR_STOP=1",
  "-U",
  "postgres",
  "-d",
  "postgres",
];

function startPsql(sql) {
  const child = spawn("docker", psqlArguments, {
    stdio: ["pipe", "pipe", "pipe"],
  });
  let stdout = "";
  let stderr = "";
  let settled = false;

  child.stdout.setEncoding("utf8");
  child.stderr.setEncoding("utf8");
  child.stdout.on("data", (chunk) => {
    stdout += chunk;
  });
  child.stderr.on("data", (chunk) => {
    stderr += chunk;
  });
  child.stdin.end(sql);

  const completion = new Promise((resolve, reject) => {
    child.once("error", reject);
    child.once("close", (code, signal) => {
      settled = true;
      resolve({ code, signal, stdout, stderr });
    });
  });

  return {
    completion,
    isSettled: () => settled,
    output: () => ({ stdout, stderr }),
  };
}

async function runPsql(sql) {
  return startPsql(sql).completion;
}

async function waitForOutput(session, marker, timeoutMs = 5000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const { stdout, stderr } = session.output();
    if (stdout.includes(marker)) return;
    if (session.isSettled()) {
      assert.fail(`psql exited before ${marker}: ${stderr || stdout}`);
    }
    await delay(25);
  }
  assert.fail(`timed out waiting for psql marker ${marker}`);
}

async function waitForQueryValue(sql, expectedValue, timeoutMs = 5000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const result = await runPsql(sql);
    assertPsqlSuccess(result, "concurrency-state query");
    if (result.stdout.trim() === expectedValue) return;
    await delay(25);
  }
  assert.fail(`timed out waiting for query value ${expectedValue}`);
}

function assertPsqlSuccess(result, context) {
  assert.equal(
    result.code,
    0,
    `${context} failed: ${result.stderr || result.stdout}`,
  );
}

before(async () => {
  const seed = await runPsql(`
    insert into public.users (id) values (101);
    insert into public.projects (id, project_code, name)
    values (201, 'P-201', 'Project 201');
    insert into public.project_areas (id, project_id, code, name)
    values (301, 201, 'A-1', 'Area 1');
    insert into public.project_area_targets (
      project_id, project_area_id, equipment_type_code,
      equipment_type_name, unit_count
    ) values
      (201, 301, 'window', 'Window', 1),
      (201, 301, 'split', 'Split', 0);
    insert into public.project_site_imports (
      id, project_id, file_name, content_sha256, status, source_revision,
      row_count, valid_row_count, previewed_by_user_id, expires_at
    ) values (
      '00000000-0000-0000-0000-000000000501',
      201,
      'schools.xlsx',
      'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
      'preview',
      0,
      2,
      2,
      101,
      now() + interval '24 hours'
    );
    insert into public.project_site_import_rows (
      import_id, row_number, school_code, school_name, project_area_id,
      area_code, window_units, split_units, row_fingerprint
    ) values (
      '00000000-0000-0000-0000-000000000501',
      2,
      'SCH-1',
      'School 1',
      301,
      'A-1',
      1,
      0,
      '${"a".repeat(64)}'
    );
    insert into public.project_site_import_issues (
      import_id, row_number, severity, code, message, safe_value
    ) values (
      '00000000-0000-0000-0000-000000000501',
      2,
      'warning',
      'TEST_WARNING',
      'Original warning',
      'original'
    );
    grant insert on public.audit_logs to service_role;
    grant usage, select on sequence public.audit_logs_id_seq to service_role;
  `);
  assertPsqlSuccess(seed, "fixture seed");
});

describe("project school import preview concurrency", () => {
  it("blocks a concurrent child insert until the commit parent lock releases", async () => {
    const downstreamBlocker = startPsql(`
      begin;
      lock table public.project_area_targets in access exclusive mode;
      \\echo DOWNSTREAM_TABLE_LOCK_ACQUIRED
      select pg_sleep(2);
      commit;
    `);

    await waitForOutput(downstreamBlocker, "DOWNSTREAM_TABLE_LOCK_ACQUIRED");

    const commitSession = startPsql(`
      set application_name = 'project_school_commit_concurrency_test';
      set role service_role;
      select public.commit_project_site_import(
        201,
        '00000000-0000-0000-0000-000000000501',
        101,
        '',
        0,
        '{"name":"Concurrency Test","role":"admin"}'::jsonb
      );
    `);

    await waitForQueryValue(`
      select coalesce(bool_or(wait_event_type = 'Lock'), false)
      from pg_stat_activity
      where application_name = 'project_school_commit_concurrency_test';
    `, "t");

    const insertStartedAt = Date.now();
    const insertSession = startPsql(`
      set role service_role;
      insert into public.project_site_import_rows (
        import_id, row_number, school_code, school_name, project_area_id,
        area_code, window_units, split_units, row_fingerprint
      ) values (
        '00000000-0000-0000-0000-000000000501',
        3,
        'SCH-2',
        'School 2',
        301,
        'A-1',
        0,
        1,
        '${"b".repeat(64)}'
      );
    `);

    await delay(250);
    assert.equal(
      insertSession.isSettled(),
      false,
      "child insert completed while the parent import row was still locked",
    );

    const blockerResult = await downstreamBlocker.completion;
    assertPsqlSuccess(blockerResult, "downstream blocker session");

    const commitResult = await commitSession.completion;
    assertPsqlSuccess(commitResult, "commit RPC session");

    const insertResult = await insertSession.completion;
    assertPsqlSuccess(insertResult, "blocked child insert");
    assert.ok(Date.now() - insertStartedAt >= 250);
  });

  it("denies service_role updates to existing preview rows and issues", async () => {
    const rowUpdate = await runPsql(`
      set role service_role;
      update public.project_site_import_rows
      set school_name = 'Mutated school'
      where import_id = '00000000-0000-0000-0000-000000000501'
        and row_number = 2;
    `);
    assert.notEqual(rowUpdate.code, 0, "service_role unexpectedly updated a preview row");
    assert.match(rowUpdate.stderr, /permission denied for table project_site_import_rows/i);

    const issueUpdate = await runPsql(`
      set role service_role;
      update public.project_site_import_issues
      set safe_value = 'mutated'
      where import_id = '00000000-0000-0000-0000-000000000501';
    `);
    assert.notEqual(issueUpdate.code, 0, "service_role unexpectedly updated a preview issue");
    assert.match(issueUpdate.stderr, /permission denied for table project_site_import_issues/i);

    const unchanged = await runPsql(`
      select
        (select school_name
         from public.project_site_import_rows
         where import_id = '00000000-0000-0000-0000-000000000501'
           and row_number = 2),
        (select safe_value
         from public.project_site_import_issues
         where import_id = '00000000-0000-0000-0000-000000000501');
    `);
    assertPsqlSuccess(unchanged, "immutability verification");
    assert.equal(unchanged.stdout.trim(), "School 1|original");
  });
});

describe("project school import least privileges", () => {
  it("grants service_role only the table operations used by the adapter and RPCs", async () => {
    const result = await runPsql(`
      select table_name, privilege, has_table_privilege('service_role', 'public.' || table_name, privilege)
      from (values
        ('project_site_imports', 'SELECT'),
        ('project_site_imports', 'INSERT'),
        ('project_site_imports', 'UPDATE'),
        ('project_site_imports', 'DELETE'),
        ('project_site_import_rows', 'SELECT'),
        ('project_site_import_rows', 'INSERT'),
        ('project_site_import_rows', 'UPDATE'),
        ('project_site_import_rows', 'DELETE'),
        ('project_site_import_issues', 'SELECT'),
        ('project_site_import_issues', 'INSERT'),
        ('project_site_import_issues', 'UPDATE'),
        ('project_site_import_issues', 'DELETE'),
        ('project_site_equipment_targets', 'SELECT'),
        ('project_site_equipment_targets', 'INSERT'),
        ('project_site_equipment_targets', 'UPDATE'),
        ('project_site_equipment_targets', 'DELETE')
      ) expected(table_name, privilege)
      order by table_name, privilege;
    `);
    assertPsqlSuccess(result, "service_role table privilege matrix");
    assert.equal(result.stdout.trim(), [
      "project_site_equipment_targets|DELETE|f",
      "project_site_equipment_targets|INSERT|t",
      "project_site_equipment_targets|SELECT|t",
      "project_site_equipment_targets|UPDATE|t",
      "project_site_import_issues|DELETE|f",
      "project_site_import_issues|INSERT|t",
      "project_site_import_issues|SELECT|t",
      "project_site_import_issues|UPDATE|f",
      "project_site_import_rows|DELETE|f",
      "project_site_import_rows|INSERT|t",
      "project_site_import_rows|SELECT|t",
      "project_site_import_rows|UPDATE|f",
      "project_site_imports|DELETE|f",
      "project_site_imports|INSERT|t",
      "project_site_imports|SELECT|t",
      "project_site_imports|UPDATE|t",
    ].join("\n"));
  });

  it("keeps both RPCs executable only by service_role", async () => {
    const result = await runPsql(`
      select
        p.proname,
        has_function_privilege('service_role', p.oid, 'EXECUTE'),
        has_function_privilege('anon', p.oid, 'EXECUTE'),
        has_function_privilege('authenticated', p.oid, 'EXECUTE'),
        coalesce(array_to_string(p.proacl, ','), '') !~ '(^|,)=.*X'
      from pg_proc p
      join pg_namespace n on n.oid = p.pronamespace
      where n.nspname = 'public'
        and p.proname in ('create_project_site_import_preview', 'commit_project_site_import')
      order by p.proname;
    `);
    assertPsqlSuccess(result, "school import RPC execute privilege matrix");
    assert.equal(result.stdout.trim(), [
      "commit_project_site_import|t|f|f|t",
      "create_project_site_import_preview|t|f|f|t",
    ].join("\n"));
  });
});

describe("project school import variance reason", () => {
  it("rejects nine trimmed characters and commits with ten", async () => {
    const seed = await runPsql(`
      insert into public.projects (id, project_code, name)
      values (204, 'P-204', 'Project 204');
      insert into public.project_areas (id, project_id, code, name)
      values (306, 204, 'A-204', 'Area 204');
      insert into public.project_area_targets (
        project_id, project_area_id, equipment_type_code, equipment_type_name, unit_count
      ) values (204, 306, 'window', 'Window', 1);
      insert into public.project_site_imports (
        id, project_id, file_name, content_sha256, status, source_revision,
        row_count, valid_row_count, previewed_by_user_id, expires_at
      ) values (
        '00000000-0000-0000-0000-000000000701', 204, 'variance.xlsx',
        '${"7".repeat(64)}', 'preview', 0, 1, 1, 101, now() + interval '24 hours'
      );
      insert into public.project_site_import_rows (
        import_id, row_number, school_code, school_name, project_area_id,
        area_code, window_units, split_units, row_fingerprint
      ) values (
        '00000000-0000-0000-0000-000000000701', 2, 'SCH-204', 'School 204', 306,
        'A-204', 2, 0, '${"8".repeat(64)}'
      );
    `);
    assertPsqlSuccess(seed, "variance reason fixture seed");

    const shortReason = await runPsql(`
      set role service_role;
      select public.commit_project_site_import(
        204, '00000000-0000-0000-0000-000000000701', 101,
        ' 123456789 ', 0, '{"name":"Variance Test","role":"admin"}'::jsonb
      );
    `);
    assert.notEqual(shortReason.code, 0);
    assert.match(shortReason.stderr, /PROJECT_SITE_IMPORT_VARIANCE_REASON_REQUIRED/);

    const accepted = await runPsql(`
      set role service_role;
      select public.commit_project_site_import(
        204, '00000000-0000-0000-0000-000000000701', 101,
        ' 1234567890 ', 0, '{"name":"Variance Test","role":"admin"}'::jsonb
      );
    `);
    assertPsqlSuccess(accepted, "ten-character variance commit");
  });
});

describe("project school import preview snapshot", () => {
  it("classifies source fingerprints and reconciles exact, imported-only, planned-only, and mismatch areas", async () => {
    const seed = await runPsql(`
      insert into public.projects (id, project_code, name)
      values (202, 'P-202', 'Project 202');
      insert into public.project_areas (id, project_id, code, name, sort_order)
      values
        (302, 202, 'EXACT', 'Exact area', 1),
        (303, 202, 'PLANNED', 'Planned only area', 2),
        (304, 202, 'IMPORTED', 'Imported only area', 3),
        (305, 202, 'MISMATCH', 'Mismatch area', 4);
      insert into public.project_area_targets (
        project_id, project_area_id, equipment_type_code,
        equipment_type_name, unit_count
      ) values
        (202, 302, 'window', 'Window', 5),
        (202, 302, 'split', 'Split', 2),
        (202, 303, 'window', 'Window', 4),
        (202, 303, 'split', 'Split', 0),
        (202, 305, 'window', 'Window', 2),
        (202, 305, 'split', 'Split', 2);
      insert into public.project_sites (
        project_id, project_area_id, site_code, name,
        source_fingerprint, source_presence_status
      ) values
        (202, 302, 'SCH-UNCHANGED', 'Unchanged', '${"a".repeat(64)}', 'present'),
        (202, 302, 'SCH-RETURN', 'Returning', '${"b".repeat(64)}', 'missing_from_latest'),
        (202, 305, 'SCH-CHANGED', 'Changed', '${"c".repeat(64)}', 'present'),
        (202, 303, 'SCH-MISSING', 'Missing', '${"e".repeat(64)}', 'present');
    `);
    assertPsqlSuccess(seed, "preview snapshot fixture seed");

    const preview = await runPsql(`
      set role service_role;
      select public.create_project_site_import_preview(
        '{
          "importId":"00000000-0000-0000-0000-000000000502",
          "projectId":202,
          "fileName":"snapshot.xlsx",
          "contentSha256":"${"f".repeat(64)}",
          "rowCount":4,
          "addedCount":99,
          "updatedCount":99,
          "unchangedCount":99,
          "missingCount":99,
          "previewedByUserId":101
        }'::jsonb,
        '[
          {"rowNumber":2,"schoolCode":"SCH-UNCHANGED","schoolName":"Unchanged","projectAreaId":302,"areaCode":"EXACT","windowUnits":2,"splitUnits":1,"rowFingerprint":"${"a".repeat(64)}"},
          {"rowNumber":3,"schoolCode":"SCH-RETURN","schoolName":"Returning","projectAreaId":302,"areaCode":"EXACT","windowUnits":3,"splitUnits":1,"rowFingerprint":"${"b".repeat(64)}"},
          {"rowNumber":4,"schoolCode":"SCH-CHANGED","schoolName":"Changed","projectAreaId":305,"areaCode":"MISMATCH","windowUnits":3,"splitUnits":2,"rowFingerprint":"${"d".repeat(64)}"},
          {"rowNumber":5,"schoolCode":"SCH-ADD","schoolName":"Added","projectAreaId":304,"areaCode":"IMPORTED","windowUnits":1,"splitUnits":1,"rowFingerprint":"${"9".repeat(64)}"}
        ]'::jsonb,
        '[]'::jsonb
      );
    `);
    assertPsqlSuccess(preview, "authoritative preview RPC");
    const result = JSON.parse(preview.stdout.trim());

    assert.equal(result.addedCount, 1);
    assert.equal(result.updatedCount, 2);
    assert.equal(result.unchangedCount, 1);
    assert.equal(result.missingCount, 1);
    assert.equal(result.requiresVarianceReason, true);
    assert.equal(result.areaReconciliation.length, 4);

    const byCode = new Map(result.areaReconciliation.map((area) => [area.areaCode, area]));
    assert.deepEqual(byCode.get("EXACT"), {
      projectAreaId: 302,
      areaCode: "EXACT",
      areaName: "Exact area",
      importedWindowUnitCount: 5,
      importedSplitUnitCount: 2,
      plannedWindowUnitCount: 5,
      plannedSplitUnitCount: 2,
      windowUnitDelta: 0,
      splitUnitDelta: 0,
      status: "match",
    });
    assert.equal(byCode.get("PLANNED").importedWindowUnitCount, 0);
    assert.equal(byCode.get("PLANNED").plannedWindowUnitCount, 4);
    assert.equal(byCode.get("PLANNED").windowUnitDelta, -4);
    assert.equal(byCode.get("IMPORTED").importedWindowUnitCount, 1);
    assert.equal(byCode.get("IMPORTED").plannedWindowUnitCount, 0);
    assert.equal(byCode.get("IMPORTED").windowUnitDelta, 1);
    assert.equal(byCode.get("MISMATCH").status, "mismatch");
    assert.equal(byCode.get("MISMATCH").windowUnitDelta, 1);

    const persisted = await runPsql(`
      select added_count, updated_count, unchanged_count, missing_count
      from public.project_site_imports
      where id = '00000000-0000-0000-0000-000000000502';
    `);
    assertPsqlSuccess(persisted, "persisted preview classification query");
    assert.equal(persisted.stdout.trim(), "1|2|1|1");
  });

  it("expires stale previews and permits only one live or committed hash", async () => {
    const seed = await runPsql(`
      insert into public.projects (id, project_code, name)
      values (203, 'P-203', 'Project 203');
      insert into public.project_site_imports (
        id, project_id, file_name, content_sha256, status, expires_at
      ) values
        ('00000000-0000-0000-0000-000000000601', 203, 'expired.xlsx', '${"1".repeat(64)}', 'preview', now() - interval '1 second'),
        ('00000000-0000-0000-0000-000000000603', 203, 'committed.xlsx', '${"2".repeat(64)}', 'committed', now());
    `);
    assertPsqlSuccess(seed, "preview lifecycle fixture seed");

    const replacement = await runPsql(`
      set role service_role;
      select public.create_project_site_import_preview(
        '{"importId":"00000000-0000-0000-0000-000000000602","projectId":203,"fileName":"replacement.xlsx","contentSha256":"${"1".repeat(64)}","rowCount":0,"previewedByUserId":101}'::jsonb,
        '[]'::jsonb,
        '[]'::jsonb
      );
    `);
    assertPsqlSuccess(replacement, "expired preview replacement");

    const states = await runPsql(`
      select id, status
      from public.project_site_imports
      where project_id = 203 and content_sha256 = '${"1".repeat(64)}'
      order by id;
    `);
    assertPsqlSuccess(states, "replacement preview states");
    assert.equal(
      states.stdout.trim(),
      "00000000-0000-0000-0000-000000000601|expired\n00000000-0000-0000-0000-000000000602|preview",
    );

    const liveDuplicate = await runPsql(`
      set role service_role;
      select public.create_project_site_import_preview(
        '{"importId":"00000000-0000-0000-0000-000000000604","projectId":203,"fileName":"live-duplicate.xlsx","contentSha256":"${"1".repeat(64)}","rowCount":0,"previewedByUserId":101}'::jsonb,
        '[]'::jsonb,
        '[]'::jsonb
      );
    `);
    assert.notEqual(liveDuplicate.code, 0);
    assert.match(liveDuplicate.stderr, /PROJECT_SITE_IMPORT_PREVIEW_ALREADY_ACTIVE/);

    const committedDuplicate = await runPsql(`
      set role service_role;
      select public.create_project_site_import_preview(
        '{"importId":"00000000-0000-0000-0000-000000000605","projectId":203,"fileName":"committed-duplicate.xlsx","contentSha256":"${"2".repeat(64)}","rowCount":0,"previewedByUserId":101}'::jsonb,
        '[]'::jsonb,
        '[]'::jsonb
      );
    `);
    assert.notEqual(committedDuplicate.code, 0);
    assert.match(committedDuplicate.stderr, /PROJECT_SITE_IMPORT_HASH_ALREADY_COMMITTED/);
  });
});
