import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { describe, it } from "node:test";

const migrationUrl = new URL(
  "../../supabase/migrations/20260919225313_allow_team_lead_evidence_and_issues_extra_work_category.sql",
  import.meta.url,
);

describe("project evidence lead authorization and category migration", () => {
  it("adds issues_extra_work to the table and both evidence RPC validators", async () => {
    const sql = (await readFile(migrationUrl, "utf8")).toLowerCase();

    assert.match(sql, /add constraint project_execution_evidence_evidence_category_check[\s\S]*'issues_extra_work'/);
    assert.equal((sql.match(/'issues_extra_work'/g) || []).length, 3);
  });

  it("allows only an active lead from the execution team to bypass direct assignment", async () => {
    const sql = (await readFile(migrationUrl, "utf8")).toLowerCase();
    const standaloneFunction = sql.slice(
      sql.indexOf("create or replace function public.add_project_site_evidence"),
      sql.indexOf("create or replace function public.execute_project_site_action"),
    );

    assert.match(standaloneFunction, /v_role = 'technician'[\s\S]*assigned_user_id is distinct from p_actor_user_id[\s\S]*not exists/);
    assert.match(standaloneFunction, /member\.project_id = p_project_id/);
    assert.match(standaloneFunction, /member\.team_id = v_execution\.team_id/);
    assert.match(standaloneFunction, /member\.user_id = p_actor_user_id/);
    assert.match(standaloneFunction, /member\.member_role = 'lead'/);
    assert.match(standaloneFunction, /member\.status = 'active'/);
  });

  it("keeps operations managers and admins outside the technician assignment restriction", async () => {
    const sql = (await readFile(migrationUrl, "utf8")).toLowerCase();
    const standaloneFunction = sql.slice(
      sql.indexOf("create or replace function public.add_project_site_evidence"),
      sql.indexOf("create or replace function public.execute_project_site_action"),
    );

    assert.match(standaloneFunction, /v_role not in \('admin', 'operations_manager', 'technician'\)/);
    assert.match(standaloneFunction, /if v_role = 'technician'[\s\S]*project_action_assignment_required/);
  });

  it("keeps evidence RPC execution backend-only", async () => {
    const sql = (await readFile(migrationUrl, "utf8")).toLowerCase();

    assert.match(sql, /revoke all on function public\.add_project_site_evidence\([\s\S]*from public, anon, authenticated/);
    assert.match(sql, /grant execute on function public\.add_project_site_evidence\([\s\S]*to service_role/);
    assert.match(sql, /revoke all on function public\.execute_project_site_action\([\s\S]*from public, anon, authenticated/);
    assert.match(sql, /grant execute on function public\.execute_project_site_action\([\s\S]*to service_role/);
  });
});
