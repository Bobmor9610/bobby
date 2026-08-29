import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import test from "node:test";

const root = path.resolve(import.meta.dirname, "../..");

test("system owner authority is single, revocable, audited, and backend-only", async () => {
  const names = (await readdir(path.join(root, "supabase/migrations")))
    .filter((name) => name.endsWith("_system_owner_authority.sql"));
  assert.equal(names.length, 1);
  const sql = await readFile(path.join(root, "supabase/migrations", names[0]), "utf8");

  assert.match(sql, /create table public\.system_authority_grants/i);
  assert.match(sql, /authority\s+text\s+not null/i);
  assert.match(sql, /authority\s*=\s*'system_owner'/i);
  assert.match(sql, /where revoked_at is null/i);
  assert.match(sql, /references public\.users\(id\) on delete restrict/i);
  assert.match(sql, /enable row level security/i);
  assert.match(sql, /create or replace function public\.set_system_owner_authority/i);
  assert.match(sql, /security invoker/i);
  assert.match(sql, /insert into public\.audit_logs/i);
  assert.match(sql, /revoke all on function public\.set_system_owner_authority[\s\S]*from public, anon, authenticated/i);
  assert.match(sql, /grant execute on function public\.set_system_owner_authority[\s\S]*to service_role/i);
  assert.doesNotMatch(sql, /security definer/i);
  assert.doesNotMatch(sql, /bobmorgann1@gmail\.com|komeil9610@gmail\.com/i);
});
