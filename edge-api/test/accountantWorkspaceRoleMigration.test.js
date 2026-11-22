import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const migrationUrl = new URL(
  "../../supabase/migrations/20261111120000_accountant_workspace_role.sql",
  import.meta.url,
);

test("accountant role migration widens only the managed profile allow-list", async () => {
  const sql = await readFile(migrationUrl, "utf8");

  assert.match(sql, /create or replace function public\.update_managed_user_profile/i);
  assert.match(sql, /'excel_uploader', 'accountant', 'technician', 'customer'/);
  assert.match(sql, /security invoker/i);
  assert.match(sql, /set search_path = ''/i);
  assert.doesNotMatch(sql, /security definer/i);
  assert.match(sql, /session_version\s*=\s*greatest\(1, coalesce\(session_version, 1\)\) \+ 1/i);
  assert.match(sql, /primary role must be included in workspace roles/i);
  assert.match(sql, /accountant and technician roles are mutually exclusive/i);
  assert.match(sql, /revoke all on function public\.update_managed_user_profile[\s\S]*from public, anon, authenticated/i);
  assert.match(sql, /grant execute on function public\.update_managed_user_profile[\s\S]*to service_role/i);
  assert.doesNotMatch(sql, /grant (select|insert|update|delete)/i);
  assert.doesNotMatch(sql, /create_managed_technician_account|update_managed_technician_account/i);
});
