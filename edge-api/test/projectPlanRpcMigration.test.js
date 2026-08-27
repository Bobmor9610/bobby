import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const migrationUrl = new URL(
  "../../supabase/migrations/20260820070700_project_plan_rpcs.sql",
  import.meta.url,
);
const staleApprovalMigrationUrl = new URL(
  "../../supabase/migrations/20260820090334_prevent_stale_project_plan_approval.sql",
  import.meta.url,
);
const versionRollbackMigrationUrl = new URL(
  "../../supabase/migrations/20260820091603_prevent_project_plan_version_rollback.sql",
  import.meta.url,
);

test("project plan RPCs lock revisions and supersede approval atomically", async () => {
  const sql = await readFile(migrationUrl, "utf8");

  assert.match(sql, /create or replace function public\.create_project_plan_proposal/i);
  assert.match(sql, /create or replace function public\.approve_project_plan/i);
  assert.match(sql, /from public\.projects[\s\S]*for update/i);
  assert.match(sql, /from public\.project_planning_profiles[\s\S]*for update/i);
  assert.match(sql, /PROJECT_SOURCE_REVISION_CONFLICT/i);
  assert.match(sql, /PROJECT_PROFILE_VERSION_CONFLICT/i);
  assert.match(sql, /set status = 'superseded'/i);
  assert.match(sql, /set status = 'approved'/i);
  assert.match(sql, /insert into public\.audit_logs/i);
});

test("project plan RPCs are bounded service-role-only invoker functions", async () => {
  const sql = await readFile(migrationUrl, "utf8");

  assert.equal((sql.match(/security invoker/gi) || []).length, 2);
  assert.equal((sql.match(/set search_path = ''/gi) || []).length, 2);
  assert.match(sql, /jsonb_array_length\(p_area_items\)[\s\S]*> 200/i);
  assert.match(sql, /jsonb_array_length\(p_overrides\)[\s\S]*> 200/i);
  assert.match(sql, /revoke all on function public\.create_project_plan_proposal[\s\S]*from public, anon, authenticated/i);
  assert.match(sql, /revoke all on function public\.approve_project_plan[\s\S]*from public, anon, authenticated/i);
  assert.match(sql, /grant execute on function public\.create_project_plan_proposal[\s\S]*to service_role/i);
  assert.match(sql, /grant execute on function public\.approve_project_plan[\s\S]*to service_role/i);
});

test("approval requires a reason for overrides and updates only candidate area items", async () => {
  const sql = await readFile(migrationUrl, "utf8");

  assert.match(sql, /jsonb_array_length\(p_overrides\) > 0[\s\S]*char_length\(btrim\(coalesce\(p_approval_reason, ''\)\)\) < 10/i);
  assert.match(sql, /where plan_version_id = p_plan_version_id[\s\S]*and project_area_id = \(v_override->>'projectAreaId'\)::bigint/i);
  assert.match(sql, /PLAN_SOURCE_STALE/i);
  assert.match(sql, /PLAN_NOT_PROPOSED/i);
});

test("approval locks the current planning profile and rejects an outdated proposal", async () => {
  const sql = await readFile(staleApprovalMigrationUrl, "utf8");

  assert.match(sql, /create trigger trg_project_plan_current_profile/i);
  assert.match(sql, /before update of status on public\.project_plan_versions/i);
  assert.match(sql, /from public\.project_planning_profiles[\s\S]*for key share/i);
  assert.match(sql, /new\.profile_version[\s\S]*v_current_profile_version/i);
  assert.match(sql, /PLAN_PROFILE_STALE/i);
});

test("approval rejects a candidate older than an approved or superseded plan", async () => {
  const sql = await readFile(versionRollbackMigrationUrl, "utf8");

  assert.match(sql, /status in \('approved', 'superseded'\)/i);
  assert.match(sql, /max\(version_number\)/i);
  assert.match(sql, /PLAN_VERSION_STALE/i);
});
