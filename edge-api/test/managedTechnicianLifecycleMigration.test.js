import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const migrationUrl = new URL(
  "../../supabase/migrations/20260815213046_atomic_managed_technician_lifecycle.sql",
  import.meta.url,
);

test("managed technician create and update are service-role-only transactions", async () => {
  const sql = await readFile(migrationUrl, "utf8");

  assert.match(sql, /create or replace function public\.create_managed_technician_account/i);
  assert.match(sql, /create or replace function public\.update_managed_technician_account/i);
  assert.match(sql, /insert into public\.users[\s\S]*insert into public\.user_workspace_roles[\s\S]*insert into public\.technicians/i);
  assert.match(sql, /session_version\s*=\s*greatest\(1, coalesce\(session_version, 1\)\) \+ 1/i);
  assert.match(sql, /on conflict \(user_id\) do update/i);
  assert.match(sql, /p_remove_technician/i);
  assert.equal((sql.match(/security invoker/gi) || []).length, 2);
  assert.equal((sql.match(/set search_path = ''/gi) || []).length, 2);
  assert.equal((sql.match(/from public, anon, authenticated/gi) || []).length, 2);
  assert.equal((sql.match(/to service_role/gi) || []).length, 2);
  assert.doesNotMatch(sql, /security definer/i);
});
