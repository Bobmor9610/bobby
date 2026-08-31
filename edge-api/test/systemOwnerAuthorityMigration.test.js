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

test("system owner authority removes service role privileges before narrowing them", async () => {
  const names = (await readdir(path.join(root, "supabase/migrations")))
    .filter((name) => name.endsWith("_system_owner_authority.sql"));
  const sql = await readFile(path.join(root, "supabase/migrations", names[0]), "utf8");

  const tableRevoke = sql.indexOf(
    "revoke all on table public.system_authority_grants from service_role;",
  );
  const sequenceRevoke = sql.indexOf(
    "revoke all on sequence public.system_authority_grants_id_seq from service_role;",
  );
  const tableGrant = sql.indexOf(
    "grant select, insert, update on table public.system_authority_grants to service_role;",
  );
  const sequenceGrant = sql.indexOf(
    "grant usage, select on sequence public.system_authority_grants_id_seq to service_role;",
  );

  assert.ok(tableRevoke >= 0, "service_role table privileges must be revoked first");
  assert.ok(sequenceRevoke >= 0, "service_role sequence privileges must be revoked first");
  assert.ok(tableRevoke < tableGrant, "table revoke must precede the narrow grant");
  assert.ok(sequenceRevoke < sequenceGrant, "sequence revoke must precede the narrow grant");
});

test("system owner authority serializes before taking user row locks", async () => {
  const names = (await readdir(path.join(root, "supabase/migrations")))
    .filter((name) => name.endsWith("_system_owner_authority.sql"));
  const sql = await readFile(path.join(root, "supabase/migrations", names[0]), "utf8");

  const advisoryLock = sql.indexOf("perform pg_advisory_xact_lock(hashtext('system_authority:system_owner'));");
  const orderedUserLocks = sql.indexOf(
    "from public.users\n    where id in (p_user_id, p_actor_user_id)\n    order by id\n    for update\n  loop",
  );

  assert.ok(advisoryLock >= 0, "authority changes must take an advisory lock");
  assert.ok(orderedUserLocks >= 0, "actor and target users must be locked in ID order");
  assert.ok(advisoryLock < orderedUserLocks, "advisory lock must precede user row locking");
});
