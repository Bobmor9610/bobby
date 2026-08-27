import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const sql = readFileSync(
  new URL("../../supabase/migrations/20260820074429_project_execution_lifecycle.sql", import.meta.url),
  "utf8"
);
const technicianAssignmentSql = readFileSync(
  new URL("../../supabase/migrations/20260820095534_add_project_site_technician_assignment.sql", import.meta.url),
  "utf8"
);

test("project execution stores current state, append-only history, and private evidence metadata", () => {
  for (const table of [
    "project_execution_teams",
    "project_execution_team_members",
    "project_site_executions",
    "project_execution_events",
    "project_execution_evidence",
  ]) {
    assert.match(sql, new RegExp(`create table public\\.${table}`, "i"));
    assert.match(sql, new RegExp(`alter table public\\.${table} enable row level security`, "i"));
    assert.match(sql, new RegExp(`revoke all on table public\\.${table} from anon, authenticated`, "i"));
  }
  assert.match(sql, /stage[\s\S]*unassigned[\s\S]*assigned[\s\S]*delivered[\s\S]*installed[\s\S]*inspected[\s\S]*closed/i);
  assert.match(sql, /visibility[\s\S]*internal[\s\S]*client/i);
  assert.match(sql, /content_sha256[\s\S]*\^\[0-9a-f\]\{64\}\$/i);
  assert.match(sql, /unique\s*\(project_id, id\)/i);
  assert.match(sql, /unique\s*\(project_id, project_site_id\)/i);
  assert.doesNotMatch(sql, /on delete cascade[\s\S]*project_execution_events/i);
});

test("project execution RPCs lock and reject stale or out-of-order writes atomically", () => {
  for (const routine of [
    "upsert_project_execution_team",
    "assign_project_sites_to_team",
    "transition_project_site_execution",
  ]) {
    assert.match(sql, new RegExp(`create or replace function public\\.${routine}`, "i"));
    assert.match(sql, new RegExp(`revoke all on function public\\.${routine}[\\s\\S]*from public, anon, authenticated`, "i"));
    assert.match(sql, new RegExp(`grant execute on function public\\.${routine}[\\s\\S]*to service_role`, "i"));
  }
  assert.equal((sql.match(/security invoker/gi) || []).length >= 3, true);
  assert.equal((sql.match(/set search_path = ''/gi) || []).length >= 3, true);
  assert.match(sql, /for update/i);
  assert.match(sql, /EXECUTION_VERSION_CONFLICT/i);
  assert.match(sql, /INVALID_EXECUTION_TRANSITION/i);
  assert.match(sql, /EXECUTION_EVIDENCE_REQUIRED/i);
  assert.match(sql, /jsonb_array_length\(p_evidence\)[\s\S]*between 1 and 5/i);
  assert.match(sql, /insert into public\.project_execution_events/i);
  assert.match(sql, /insert into public\.project_execution_evidence/i);
  assert.match(sql, /insert into public\.audit_logs/i);
});

test("project execution indexes measured project and stage access paths", () => {
  assert.match(sql, /on public\.project_execution_teams \(project_id, status, id\)/i);
  assert.match(sql, /on public\.project_execution_team_members \(project_id, user_id, status, team_id\)/i);
  assert.match(sql, /on public\.project_site_executions \(project_id, stage, project_area_id, project_site_id\)/i);
  assert.match(sql, /on public\.project_execution_events \(project_id, project_site_id, occurred_at desc, id desc\)/i);
  assert.match(sql, /on public\.project_execution_evidence \(project_id, event_id, visibility, id\)/i);
});

test("technician manager assignment is versioned, team-scoped, and service-role-only", () => {
  assert.match(technicianAssignmentSql, /add column assigned_user_id bigint references public\.users\(id\) on delete set null/i);
  assert.match(technicianAssignmentSql, /create or replace function public\.assign_project_site_technician/i);
  assert.match(technicianAssignmentSql, /team_role = 'manager'[\s\S]*manager_technician_id is null/i);
  assert.match(technicianAssignmentSql, /member_role = 'lead'[\s\S]*status = 'active'/i);
  assert.match(technicianAssignmentSql, /v_execution\.version <> p_expected_version/i);
  assert.match(technicianAssignmentSql, /v_execution\.stage <> 'assigned'/i);
  assert.match(technicianAssignmentSql, /security invoker/i);
  assert.match(technicianAssignmentSql, /revoke all on function public\.assign_project_site_technician[\s\S]*from public, anon, authenticated/i);
  assert.match(technicianAssignmentSql, /grant execute on function public\.assign_project_site_technician[\s\S]*to service_role/i);
});
