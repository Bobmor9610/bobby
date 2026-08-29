import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import test from "node:test";

const root = path.resolve(import.meta.dirname, "../..");

async function readCompatibilityMigration() {
  const names = (await readdir(path.join(root, "supabase/migrations")))
    .filter((name) => name.endsWith("_system_owner_bootstrap_actor.sql"));
  assert.equal(names.length, 1, "one ordered bootstrap-actor compatibility migration is required");
  return readFile(path.join(root, "supabase/migrations", names[0]), "utf8");
}

test("nullable system owner actor is accepted only as explicitly unattributed bootstrap", async () => {
  const sql = await readCompatibilityMigration();

  assert.match(sql, /create or replace function public\.set_system_owner_authority/i);
  assert.match(sql, /p_actor_user_id is not null\s+and p_actor_user_id <= 0/i);
  assert.match(sql, /where id = p_user_id\s+or \(p_actor_user_id is not null and id = p_actor_user_id\)[\s\S]*for update/i);
  assert.match(sql, /p_actor_user_id is not null\s+and actor_user\.id is null/i);
  assert.match(sql, /'actorProvenance'\s*,\s*case[\s\S]*'bootstrap_unattributed'[\s\S]*'identified_user'/i);
  assert.match(sql, /granted_by_user_id, grant_reason[\s\S]*p_actor_user_id, normalized_reason/i);
  assert.match(sql, /revoked_by_user_id = p_actor_user_id/i);
  assert.match(sql, /'system_authority', p_actor_user_id,[\s\S]*coalesce\(actor_user\.name, ''\)[\s\S]*coalesce\(actor_user\.email, ''\)[\s\S]*coalesce\(actor_user\.role, ''\)/i);
  assert.doesNotMatch(sql, /coalesce\(p_actor_user_id,\s*0\)\s*<=\s*0/i);
});

test("bootstrap compatibility RPC retains locking, eligibility, idempotency, revoke, audit, and JSON contract", async () => {
  const sql = await readCompatibilityMigration();

  assert.match(sql, /security invoker/i);
  assert.match(sql, /set search_path = ''/i);
  assert.match(sql, /pg_advisory_xact_lock\(hashtext\('system_authority:system_owner'\)\)/i);
  assert.match(sql, /for update/i);
  assert.match(sql, /ACTIVE_AUTH_LINKED_ADMIN_REQUIRED/);
  assert.match(sql, /ADMIN_ROLE_REQUIRED/);
  assert.match(sql, /SYSTEM_OWNER_ALREADY_GRANTED/);
  assert.match(sql, /already_active/);
  assert.match(sql, /SYSTEM_OWNER_GRANT_NOT_FOUND/);
  assert.match(sql, /SYSTEM_OWNER_TARGET_MISMATCH/);
  assert.match(sql, /insert into public\.audit_logs/i);
  assert.match(sql, /return jsonb_build_object\([\s\S]*'outcome'[\s\S]*'userId'[\s\S]*'authority'[\s\S]*'active'[\s\S]*'grantId'/i);
  assert.match(sql, /revoke all on function public\.set_system_owner_authority[\s\S]*from public, anon, authenticated/i);
  assert.match(sql, /grant execute on function public\.set_system_owner_authority[\s\S]*to service_role/i);
  assert.doesNotMatch(sql, /security definer/i);
});
