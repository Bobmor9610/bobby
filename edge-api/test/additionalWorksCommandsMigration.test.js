import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const migrationUrl = new URL(
  "../../supabase/migrations/20261111140000_additional_works_commands.sql",
  import.meta.url,
);
const behaviourTestUrl = new URL("../../supabase/tests/additional_works_commands.sql", import.meta.url);

const COMMANDS = [
  "submit_additional_work_request",
  "resubmit_additional_work_request",
  "decide_additional_work_request",
  "void_additional_work_request",
  "attach_additional_work_request_file",
  "save_additional_work_catalog",
  "read_additional_work_catalog",
  "read_additional_work_requests",
  "read_additional_work_request",
];

const functionBody = (sql, name) => {
  const start = sql.indexOf(`create or replace function public.${name}(`);
  assert.notEqual(start, -1, `${name} is defined`);
  const end = sql.indexOf("\n$$;", start);
  return sql.slice(start, end);
};

test("every command is security invoker with an empty search path and no definer rights", async () => {
  const sql = await readFile(migrationUrl, "utf8");
  assert.doesNotMatch(sql, /security definer/i);
  for (const name of COMMANDS) {
    const body = functionBody(sql, name);
    assert.match(body, /security invoker/i, name);
    assert.match(body, /set search_path = ''/i, name);
    assert.match(sql, new RegExp(`'${name}'`), `${name} is in the privilege loop`);
  }
  assert.match(sql, /revoke all on function %s from public, anon, authenticated/);
  assert.match(sql, /grant execute on function %s to service_role/);
});

test("commands lock, version-check, and enforce separation of duties", async () => {
  const sql = await readFile(migrationUrl, "utf8");
  for (const name of ["resubmit_additional_work_request", "decide_additional_work_request", "void_additional_work_request"]) {
    const body = functionBody(sql, name);
    assert.match(body, /for update/i, `${name} locks the request`);
    assert.match(body, /ADDITIONAL_WORK_VERSION_CONFLICT/, `${name} checks the version`);
  }
  const decide = functionBody(sql, "decide_additional_work_request");
  assert.match(decide, /submitted_by_user_id = p_actor_user_id[\s\S]*ADDITIONAL_WORK_SELF_DECISION_FORBIDDEN/);
  assert.match(decide, /ADDITIONAL_WORK_ADJUSTMENT_REASON_REQUIRED/);
  assert.match(decide, /ADDITIONAL_WORK_PHOTO_REQUIRED/);
  assert.match(functionBody(sql, "void_additional_work_request"), /additional_work_actor_has_role\(p_actor_user_id, 'admin'\)/);
  const submit = functionBody(sql, "submit_additional_work_request");
  assert.match(submit, /from public\.service_orders[\s\S]*for update/);
  assert.match(submit, /ADDITIONAL_WORK_IDEMPOTENCY_KEY_REUSED/);
  assert.match(submit, /state\.vat_rate/);
});

test("prices are validated server-side and catalog snapshots never come from the client", async () => {
  const sql = await readFile(migrationUrl, "utf8");
  const normalize = functionBody(sql, "normalize_additional_work_lines");
  assert.match(normalize, /custom_only_keys/);
  assert.match(normalize, /ADDITIONAL_WORK_OVERRIDE_REASON_REQUIRED/);
  assert.match(normalize, /label_ar := item\.label_ar/);
  assert.match(functionBody(sql, "additional_work_parse_amount"), /parsed <> round\(parsed, 2\)/);
});

test("behavioural SQL checks exist, run as service_role, and always roll back", async () => {
  const sql = await readFile(behaviourTestUrl, "utf8");
  assert.match(sql, /^begin;$/m);
  assert.match(sql, /^rollback;$/m);
  assert.doesNotMatch(sql, /^commit;$/im);
  assert.match(sql, /set local role service_role;/);
});
