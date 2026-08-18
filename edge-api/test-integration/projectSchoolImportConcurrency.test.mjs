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
      'fingerprint-1'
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
        'fingerprint-2'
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
