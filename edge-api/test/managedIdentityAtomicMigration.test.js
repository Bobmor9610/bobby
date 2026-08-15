import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const migrationUrl = new URL(
  "../../supabase/migrations/20260815032404_atomic_managed_user_profile_update.sql",
  import.meta.url,
);

test("managed user updates replace roles and revoke sessions in one service-role-only transaction", async () => {
  const sql = await readFile(migrationUrl, "utf8");

  assert.match(sql, /create or replace function public\.update_managed_user_profile/i);
  assert.match(sql, /security invoker/i);
  assert.match(sql, /set search_path = ''/i);
  assert.match(sql, /session_version\s*=\s*greatest\(1, coalesce\(session_version, 1\)\) \+ 1/i);
  assert.match(sql, /delete from public\.user_workspace_roles where user_id = p_user_id/i);
  assert.match(sql, /insert into public\.user_workspace_roles/i);
  assert.match(sql, /primary role must be included in workspace roles/i);
  assert.match(sql, /revoke all on function public\.update_managed_user_profile[\s\S]*from public, anon, authenticated/i);
  assert.match(sql, /grant execute on function public\.update_managed_user_profile[\s\S]*to service_role/i);
  assert.doesNotMatch(sql, /security definer/i);
});
