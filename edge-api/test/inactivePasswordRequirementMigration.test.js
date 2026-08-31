import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";

const sql = fs.readFileSync(
  new URL("../../supabase/migrations/20260827073000_preserve_inactive_password_requirement.sql", import.meta.url),
  "utf8",
).toLowerCase();

test("password rotation remains pending while a managed account is inactive", () => {
  assert.match(sql, /create or replace function public\.require_user_password_change/);
  assert.match(sql, /where id = p_user_id\s+and auth_user_id = p_auth_user_id/);
  assert.doesNotMatch(sql, /status\s*=\s*'active'/);
  assert.match(sql, /revoke all on function public\.require_user_password_change[\s\S]*from public, anon, authenticated/);
  assert.match(sql, /grant execute on function public\.require_user_password_change[\s\S]*to service_role/);
});
