import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";

const migration = readFileSync(
  new URL("../../supabase/migrations/20260818090000_project_workspace_foundation.sql", import.meta.url),
  "utf8"
);

describe("project workspace migration", () => {
  it("creates the project planning hierarchy without changing service orders", () => {
    for (const table of ["projects", "project_areas", "project_area_targets", "project_sites"]) {
      assert.match(migration, new RegExp(`create table if not exists public\\.${table}`));
    }
    assert.match(migration, /foreign key \(project_id, project_area_id\)[\s\S]*references public\.project_areas\(project_id, id\)/);
    assert.doesNotMatch(migration, /alter table\s+(?:if exists\s+)?public\.service_orders/i);
  });

  it("keeps direct client access deny-by-default and indexes project foreign keys", () => {
    assert.match(migration, /alter table public\.projects enable row level security/);
    assert.match(migration, /revoke all on table public\.project_sites from anon, authenticated/);
    assert.doesNotMatch(migration, /create policy/i);
    assert.match(migration, /idx_project_areas_project_sort/);
    assert.match(migration, /idx_project_area_targets_project_area/);
    assert.match(migration, /idx_project_sites_project_area/);
  });

  it("stores planning inputs needed for logistics, dates, teams, and parallel work", () => {
    assert.match(migration, /transport_methodology text/);
    assert.match(migration, /installation_start_date date/);
    assert.match(migration, /allocated_team_count integer/);
    assert.match(migration, /parallel_group_code text/);
    assert.match(migration, /equipment_type_code text/);
    assert.match(migration, /site_allocation_count integer/);
  });
});
