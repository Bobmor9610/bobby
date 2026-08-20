import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const migrationUrl = new URL(
  "../../supabase/migrations/20260818160000_project_planning_versions.sql",
  import.meta.url,
);

test("planning schema stores constrained immutable plan snapshots without altering service orders", async () => {
  const sql = await readFile(migrationUrl, "utf8");

  for (const table of ["project_planning_profiles", "project_plan_versions", "project_area_plan_items"]) {
    assert.match(sql, new RegExp(`create table public\\.${table}`, "i"));
  }
  assert.match(sql, /window_units_per_team_day[\s\S]*between 7 and 8/i);
  assert.match(sql, /split_units_per_team_day[\s\S]*between 4 and 5/i);
  assert.match(sql, /status[\s\S]*draft[\s\S]*proposed[\s\S]*approved[\s\S]*superseded/i);
  assert.match(sql, /where status = 'approved'/i);
  assert.match(sql, /unique\s*\(project_id,\s*id\)/i);
  assert.match(sql, /foreign key \(project_id, plan_version_id\)[\s\S]*references public\.project_plan_versions\(project_id, id\)/i);
  assert.match(sql, /foreign key \(project_id, project_area_id\)[\s\S]*references public\.project_areas\(project_id, id\)/i);
  assert.doesNotMatch(sql, /alter table\s+(?:if exists\s+)?public\.service_orders/i);
});

test("planning tables deny browser roles and expose only service role storage access", async () => {
  const sql = await readFile(migrationUrl, "utf8");

  for (const table of ["project_planning_profiles", "project_plan_versions", "project_area_plan_items"]) {
    assert.match(sql, new RegExp(`alter table public\\.${table} enable row level security`, "i"));
    assert.match(sql, new RegExp(`revoke all on table public\\.${table} from anon, authenticated`, "i"));
    assert.match(sql, new RegExp(`grant select(?:, insert, update)? on table public\\.${table} to service_role`, "i"));
  }
  assert.doesNotMatch(sql, /create policy/i);
});
