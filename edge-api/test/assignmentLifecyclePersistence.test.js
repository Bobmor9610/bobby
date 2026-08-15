import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { describe, it } from "node:test";

const applicationUrl = new URL("../src/services/applicationService.js", import.meta.url);
const migrationUrl = new URL("../../supabase/migrations/20260815234042_atomic_manual_assignment.sql", import.meta.url);

function functionSource(source, name, nextName) {
  const start = source.indexOf(`async function ${name}(`);
  const end = source.indexOf(nextName, start + 1);
  assert.notEqual(start, -1, `${name} must exist`);
  assert.notEqual(end, -1, `${nextName} must follow ${name}`);
  return source.slice(start, end);
}

describe("assignment lifecycle persistence", () => {
  it("keeps automatic assignment, review, rematch, and unassignment behind named adapters", async () => {
    const source = await readFile(applicationUrl, "utf8");
    const slices = [
      functionSource(source, "autoAssignServiceOrders", "async function runVpsAutomaticAssignment("),
      functionSource(source, "rematchExcelTechnicianCodes", "function buildMappedTechnicianExcelCodeLookup("),
      functionSource(source, "listAssignmentReviewOrders", "const normalizeExcelTechnicianCode"),
      functionSource(source, "autoUnassignServiceOrders", "async function createOperationsAnnouncement("),
    ];

    for (const routeSource of slices) {
      assert.doesNotMatch(routeSource, /env\.DB\.(?:prepare|batch|exec)/);
      assert.doesNotMatch(routeSource, /supabaseRest(?:Rows|Request)\(env,/);
      assert.doesNotMatch(routeSource, /execute_compat/i);
    }

    assert.match(slices[0], /operations\.listAssignmentCandidateRows/);
    assert.match(slices[0], /operations\.applyAutoAssignmentBatch/);
    assert.match(slices[1], /operations\.applyAutoAssignmentBatch/);
    assert.match(slices[2], /operations\.listAssignmentCandidateRows/);
    assert.match(slices[3], /operations\.applyAutoUnassignmentBatch/);
  });

  it("keeps manual technician and regional-manager delegation on the atomic adapter", async () => {
    const source = await readFile(applicationUrl, "utf8");
    const routeSource = functionSource(source, "updateServiceOrderAssignment", "async function updateServiceOrder(");

    assert.doesNotMatch(routeSource, /env\.DB\.(?:prepare|batch|exec)/);
    assert.doesNotMatch(routeSource, /supabaseRest(?:Rows|Request)\(env,/);
    assert.doesNotMatch(routeSource, /execute_compat/i);
    assert.match(routeSource, /operations\.applyManualOrderAssignment/);
    assert.match(routeSource, /Only regional technician managers can delegate orders/);
    assert.match(routeSource, /This order is outside your regional team scope/);
    assert.match(routeSource, /You can only delegate within your regional team/);
    assert.match(routeSource, /Regional technician managers cannot unassign orders completely/);
  });

  it("defines service-role-only invoker RPCs with optimistic assignment guards", async () => {
    const sql = await readFile(migrationUrl, "utf8");

    assert.match(sql, /create or replace function public\.list_assignment_candidate_orders/i);
    assert.match(sql, /create or replace function public\.apply_manual_order_assignment/i);
    assert.match(sql, /security invoker/gi);
    assert.match(sql, /technician_id is distinct from p_expected_technician_id/i);
    assert.match(sql, /status not in \('completed', 'canceled'\)/i);
    assert.match(sql, /revoke all on function public\.apply_manual_order_assignment[\s\S]*from public, anon, authenticated/i);
    assert.match(sql, /grant execute on function public\.apply_manual_order_assignment[\s\S]*to service_role/i);
  });
});
