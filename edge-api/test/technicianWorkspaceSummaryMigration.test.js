import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";

const migration = readFileSync(
  new URL("../../supabase/migrations/20260828084035_technician_workspace_summary.sql", import.meta.url),
  "utf8"
).toLowerCase();
const actorScopeFix = readFileSync(
  new URL("../../supabase/migrations/20260828101500_fix_technician_workspace_summary_actor_scope.sql", import.meta.url),
  "utf8"
).toLowerCase();

describe("technician workspace summary migration", () => {
  it("is invoker-only, actor-scoped, and unavailable to browser database roles", () => {
    assert.match(migration, /create or replace function public\.get_technician_workspace_summary/);
    assert.match(migration, /security invoker/);
    assert.match(migration, /where t\.user_id = p_user_id/);
    assert.match(migration, /if not exists \([\s\S]*from public\.technicians[\s\S]*raise exception 'technician profile not found'/);
    assert.doesNotMatch(migration, /if not exists \(select 1 from actor\)/);
    assert.match(migration, /t\.manager_technician_id = a\.id/);
    assert.match(migration, /revoke all on function[\s\S]*public\.get_technician_workspace_summary[\s\S]*from public, anon, authenticated/);
    assert.match(migration, /grant execute on function[\s\S]*public\.get_technician_workspace_summary[\s\S]*to service_role/);
    assert.doesNotMatch(migration, /security definer/);
  });

  it("repairs already-migrated environments without referencing a completed CTE", () => {
    assert.match(actorScopeFix, /create or replace function public\.get_technician_workspace_summary/);
    assert.match(actorScopeFix, /if not exists \([\s\S]*from public\.technicians[\s\S]*raise exception 'technician profile not found'/);
    assert.doesNotMatch(actorScopeFix, /if not exists \(select 1 from actor\)/);
    assert.match(actorScopeFix, /grant execute on function[\s\S]*to service_role/);
  });
});
