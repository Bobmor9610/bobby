import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";

const migration = readFileSync(
  new URL("../../supabase/migrations/20260909150000_national_project_creation.sql", import.meta.url),
  "utf8",
);

describe("national project creation migration", () => {
  it("replaces the creation RPC additively with national defaults and canonical region ownership", () => {
    assert.match(migration, /create or replace function public\.create_project_workspace/);
    assert.match(migration, /scope_type/);
    assert.match(migration, /country_code/);
    assert.match(migration, /scope_region_code/);
    assert.match(migration, /region_code/);
    assert.match(migration, /operational_regions/);
    assert.match(migration, /is_active/);
    assert.match(migration, /regional.*scope/i);
  });

  it("keeps zero target placeholders and service-role-only execution", () => {
    assert.match(migration, /unitCount.*0|unit_count.*0/s);
    assert.match(migration, /siteAllocationCount.*0|site_allocation_count.*0/s);
    assert.match(migration, /security invoker/);
    assert.match(migration, /set search_path = ''/);
    assert.match(migration, /revoke all on function[\s\S]*from public/);
    assert.match(migration, /grant execute on function[\s\S]*to service_role/);
  });
});
