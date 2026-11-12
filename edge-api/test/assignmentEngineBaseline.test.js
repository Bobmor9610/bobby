import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  applyTechnicianOrderLoadToContext,
  createEmptyAutoAssignmentContext,
  resolveSmartTechnicianForImportedOrder,
} from "../src/modules/autoAssignment.js";

// Characterization only: these assertions expose existing gaps, not desired policy.
// Replace each assertion with its target invariant when implementing the linked audit item.
const deps = {
  normalizeTechnicianCoverageKey: (value) => String(value || "").toLowerCase(),
  doesTechnicianCoverCity: () => true,
  isRegionalLeadTechnician: () => false,
};
const order = { city: "Dammam", district: "A", taskDate: "2026-10-31", deviceCount: 1 };
function manager(id, capacity = 10) {
  return {
    id, numericId: id, name: `Manager ${id}`, teamRole: "manager", status: "available",
    coverageKeys: ["east"],
    coverageAvailability: { east: { isAvailable: true, dailyAcCapacity: capacity } },
  };
}
function context(managers) {
  const result = createEmptyAutoAssignmentContext(managers);
  result.assignmentSettings = { smartCoverageEnabled: false, respectDailyCapacity: true };
  return result;
}
function load(ctx, technicianId, overrides = {}) {
  applyTechnicianOrderLoadToContext(ctx, { ...order, technicianId, ...overrides }, [], deps);
}
function choose(ctx, overrides = {}, dependencies = deps) {
  return resolveSmartTechnicianForImportedOrder({ ...order, ...overrides }, ctx, dependencies);
}

describe("assignment engine baseline gaps (current behavior, not acceptance criteria)", () => {
  it("A01: yesterday's open load changes today's lowest-load winner", () => {
    const ctx = context([manager(1), manager(2)]);
    ctx.assignmentSettings.priorityOrder = ["lowest_load"];
    assert.equal(choose(ctx).technician.id, 1);
    load(ctx, 1, { taskDate: "2026-10-30" });
    assert.equal(choose(ctx).technician.id, 2);
  });

  it("A02: configured daily order count is not enforced", () => {
    const first = manager(1);
    first.coverageAvailability.east.dailyOrderCapacity = 1;
    const ctx = context([first]);
    load(ctx, 1);
    assert.equal(choose(ctx).technician.id, 1);
  });

  it("A03: a full regional lead excludes another available top-level manager", () => {
    const ctx = context([manager(1, 0), manager(2)]);
    assert.equal(choose(ctx).technician.id, 2);
    assert.equal(choose(ctx, {}, { ...deps, isRegionalLeadTechnician: (tech) => tech.id === 1 }).technician, null);
  });

  it("A04: missing task date bypasses an explicit zero device limit", () => {
    const ctx = context([manager(1, 0)]);
    assert.equal(choose(ctx).technician, null);
    assert.equal(choose(ctx, { taskDate: "" }).technician.id, 1);
  });

  it("A05: missing, zero, and invalid device quantities are treated as one device", () => {
    for (const deviceCount of [undefined, 0, "invalid", -5]) {
      assert.equal(choose(context([manager(1, 1)]), { deviceCount }).technician.id, 1);
    }
  });

  it("A06: member workload does not consume the manager's device capacity", () => {
    const member = { ...manager(2), teamRole: "member", managerTechnicianId: 1 };
    const ctx = context([manager(1, 1), member]);
    load(ctx, 2);
    assert.equal(choose(ctx).technician.id, 1);
    load(ctx, 1);
    assert.equal(choose(ctx).technician, null);
  });

  it("A07: over-capacity fallback allows an order even at zero capacity", () => {
    const ctx = context([manager(1, 0)]);
    assert.equal(choose(ctx).technician, null);
    ctx.assignmentSettings.allowOverCapacityFallback = true;
    assert.equal(choose(ctx).technician.id, 1);
  });

  it("A08: selected_city alone does not balance otherwise eligible city managers", () => {
    const ctx = context([manager(1), manager(2)]);
    load(ctx, 1);
    ctx.assignmentSettings.priorityOrder = ["selected_city"];
    assert.equal(choose(ctx).technician.id, 1);
    ctx.assignmentSettings.priorityOrder = ["lowest_load"];
    assert.equal(choose(ctx).technician.id, 2);
  });
});
