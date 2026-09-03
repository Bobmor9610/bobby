import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const sql = readFileSync(
  new URL("../../supabase/migrations/20260903104500_customer_engagement_commands.sql", import.meta.url),
  "utf8"
);

function routineSql(name) {
  const routine = sql.match(new RegExp(`create or replace function public\\.${name}\\([\\s\\S]*?\\n\\$\\$;`, "i"))?.[0];
  assert.ok(routine, `missing ${name} routine`);
  return routine;
}

test("record interaction is idempotent, subject-safe, and atomic", () => {
  assert.match(sql, /create or replace function public\.record_customer_interaction/i);
  assert.match(sql, /security invoker/i);
  assert.match(sql, /set search_path = ''/i);
  assert.match(sql, /for update/i);
  assert.match(sql, /INTERACTION_IDEMPOTENCY_CONFLICT/i);
  assert.match(sql, /insert into public\.customer_interactions/i);
  assert.match(sql, /insert into public\.customer_follow_ups/i);
  assert.match(sql, /insert into public\.audit_logs/i);
});

test("follow-up mutation rejects stale versions", () => {
  assert.match(sql, /create or replace function public\.update_customer_follow_up/i);
  assert.match(sql, /FOLLOW_UP_VERSION_CONFLICT/i);
  assert.match(sql, /where id = p_follow_up_id[\s\S]*version = p_expected_version/i);
});

test("interaction replay precedes time-relative next follow-up validation", () => {
  const routine = routineSql("record_customer_interaction");
  const replayOutcome = routine.indexOf("'outcome', 'replayed'");
  const futureDueValidation = routine.indexOf("p_next_follow_up_due_at <= now()");

  assert.notEqual(replayOutcome, -1);
  assert.notEqual(futureDueValidation, -1);
  assert.ok(replayOutcome < futureDueValidation, "a valid replay must return before future-due validation");
});

test("follow-up identity outcomes precede proposed-state validation", () => {
  const routine = routineSql("update_customer_follow_up");
  const notFoundOutcome = routine.indexOf("'outcome', 'not_found'");
  const versionConflictOutcome = routine.indexOf("'outcome', 'version_conflict'");
  const proposedStatusValidation = routine.indexOf("v_status not in ('open', 'completed', 'canceled')");
  const futureDueValidation = routine.indexOf("v_status = 'open' and p_due_at <= now()");
  const assigneeValidation = routine.indexOf("CUSTOMER_FOLLOW_UP_ASSIGNEE_INVALID");

  for (const position of [
    notFoundOutcome,
    versionConflictOutcome,
    proposedStatusValidation,
    futureDueValidation,
    assigneeValidation,
  ]) {
    assert.notEqual(position, -1);
  }
  assert.ok(notFoundOutcome < proposedStatusValidation);
  assert.ok(versionConflictOutcome < proposedStatusValidation);
  assert.ok(versionConflictOutcome < futureDueValidation);
  assert.ok(versionConflictOutcome < assigneeValidation);
});

test("engagement commands are callable only by the backend role", () => {
  for (const routine of ["record_customer_interaction", "update_customer_follow_up"]) {
    assert.match(sql, new RegExp(`revoke all on function public\\.${routine}[\\s\\S]*from public, anon, authenticated`, "i"));
    assert.match(sql, new RegExp(`grant execute on function public\\.${routine}[\\s\\S]*to service_role`, "i"));
  }
});
