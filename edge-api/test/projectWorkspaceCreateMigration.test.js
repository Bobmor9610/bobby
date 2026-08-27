import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";

const migration = readFileSync(
  new URL("../../supabase/migrations/20260818120000_create_project_workspace_rpc.sql", import.meta.url),
  "utf8"
);

describe("project workspace creation migration", () => {
  it("creates the project hierarchy inside one transactional function", () => {
    assert.match(migration, /create or replace function public\.create_project_workspace/);
    assert.match(migration, /insert into public\.projects/);
    assert.match(migration, /insert into public\.project_areas/);
    assert.match(migration, /insert into public\.project_area_targets/);
    assert.doesNotMatch(migration, /exception[\s\S]*when[\s\S]*then/i);
  });

  it("keeps the RPC service-role-only and uses an empty search path", () => {
    assert.match(migration, /security invoker/);
    assert.match(migration, /set search_path = ''/);
    assert.match(migration, /revoke all on function[\s\S]*from public/);
    assert.match(migration, /revoke all on function[\s\S]*from anon, authenticated/);
    assert.match(migration, /grant execute on function[\s\S]*to service_role/);
  });
});
