import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const sql = readFileSync(
  new URL("../../supabase/migrations/20260903104500_customer_engagement_commands.sql", import.meta.url),
  "utf8"
);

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

test("engagement commands are callable only by the backend role", () => {
  for (const routine of ["record_customer_interaction", "update_customer_follow_up"]) {
    assert.match(sql, new RegExp(`revoke all on function public\\.${routine}[\\s\\S]*from public, anon, authenticated`, "i"));
    assert.match(sql, new RegExp(`grant execute on function public\\.${routine}[\\s\\S]*to service_role`, "i"));
  }
});
