import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  createAssignmentPolicyAdminService,
  summarizeManagerLoads,
  validateAssignmentPolicyCommand,
} from "../src/services/assignmentPolicyAdminService.js";

const managers = [
  { id: 10, userId: 100, name: "East lead", teamRole: "manager", managerTechnicianId: null, accountStatus: "active", status: "available", coverageCityCodes: ["dammam", "khobar"], contextFingerprint: "a".repeat(32) },
  { id: 11, userId: 101, name: "Member", teamRole: "member", managerTechnicianId: 10, accountStatus: "active", status: "available", coverageCityCodes: ["dammam"] },
  { id: 12, userId: 102, name: "West lead", teamRole: "manager", managerTechnicianId: null, accountStatus: "active", status: "available", coverageCityCodes: ["jeddah"] },
];

function command(overrides = {}) {
  return {
    expectedVersion: 3,
    reason: "Split Dammam between two leads",
    policy: {
      policyKey: "dammam", cityCode: "dammam", districtKey: "", validFrom: "2026-11-01", validTo: "2026-12-31",
      enabled: true, strategy: "balanced", excelMode: "disabled", unmatchedAction: "review",
    },
    managers: [{ managerId: 10, enabled: true, dailyOrders: 10, dailyDevices: 40, priority: 0 }],
    managerLimits: [{ managerId: 10, dailyOrders: 20, dailyDevices: 80 }],
    ...overrides,
  };
}

function harness({ role = "operations_manager", saveResult, saveError } = {}) {
  const calls = { saved: null, audits: [] };
  const service = createAssignmentPolicyAdminService({
    requireRoles: async () => ({ role, sub: "7" }),
    readJson: async (request) => request.json(),
    json: (body, status) => ({ body, status }),
    writeAuditLog: async (_env, _request, event) => calls.audits.push(event),
    getDatabase: () => ({
      referenceCatalogs: { listActive: async () => ({ cities: [{ code: "dammam", nameAr: "الدمام", nameEn: "Dammam", regionCode: "east", aliases: [] }] }) },
      assignmentPolicies: {
        readSnapshot: async () => ({ version: 3, writeGuardEnabled: false, policies: [], managerLimits: [] }),
        readManagerFacts: async () => managers,
        readCapacitySnapshot: async ({ dateFrom }) => ({
          loads: [
            { manager_id: 10, task_date: dateFrom, city_code: "dammam", district_key: "", used_orders: 4, used_devices: 9 },
            { manager_id: 10, task_date: dateFrom, city_code: "khobar", district_key: "", used_orders: 2, used_devices: 3 },
          ],
          incompleteCount: 1,
        }),
        saveAreaPolicy: async (input) => {
          calls.saved = input;
          if (saveError) throw saveError;
          return saveResult || { outcome: "saved", snapshot: { version: 4, policies: [] } };
        },
      },
    }),
  });
  const put = (body) => new Request("https://api.example.test/api/operations/assignment-policies", { method: "PUT", body: JSON.stringify(body) });
  return { service, calls, put };
}

describe("assignment policy admin service", () => {
  it("validates the command strictly and rejects unknown or unsafe fields", () => {
    assert.equal(validateAssignmentPolicyCommand(command()), "");
    assert.equal(validateAssignmentPolicyCommand({ ...command(), actorUserId: 1 }), "INVALID_POLICY_COMMAND");
    assert.equal(validateAssignmentPolicyCommand(command({ reason: " " })), "POLICY_REASON_REQUIRED");
    assert.equal(validateAssignmentPolicyCommand(command({ policy: { ...command().policy, validTo: "2026-10-01" } })), "INVALID_POLICY_PERIOD");
    assert.equal(validateAssignmentPolicyCommand(command({ managers: [...command().managers, command().managers[0]] })), "DUPLICATE_POLICY_MANAGER");
    assert.equal(validateAssignmentPolicyCommand(command({ managerLimits: [] })), "ASSIGNMENT_POLICY_LIMITS_REQUIRED");
    assert.equal(validateAssignmentPolicyCommand(command({ managers: [{ ...command().managers[0], enabled: false }] })), "ASSIGNMENT_POLICY_MANAGER_REQUIRED");
    assert.equal(validateAssignmentPolicyCommand(command({ managers: [{ ...command().managers[0], dailyOrders: -1 }] })), "INVALID_POLICY_MANAGER");
  });

  it("sums one day's load per manager across areas", () => {
    const loads = summarizeManagerLoads([
      { manager_id: 10, task_date: "2026-11-01", city_code: "dammam", district_key: "", used_orders: 4, used_devices: 9 },
      { manager_id: 10, task_date: "2026-11-01", city_code: "khobar", district_key: "", used_orders: 2, used_devices: 3 },
      { manager_id: 10, task_date: "2026-11-02", city_code: "dammam", district_key: "", used_orders: 7, used_devices: 7 },
    ], "2026-11-01");
    assert.deepEqual(loads.map(({ managerId, usedOrders, usedDevices }) => ({ managerId, usedOrders, usedDevices })), [
      { managerId: 10, usedOrders: 6, usedDevices: 12 },
    ]);
    assert.equal(loads[0].areas.length, 2);
  });

  it("reads policies, top-level managers only, and the day's load", async () => {
    const { service } = harness();
    const response = await service.read(new Request("https://x.test"), {}, new URL("https://x.test/?date=2026-11-01"));
    assert.equal(response.status, 200);
    assert.deepEqual(response.body.managers.map((manager) => manager.id), [10, 12]);
    assert.equal(response.body.capacity.loads[0].usedOrders, 6);
    assert.equal(response.body.capacity.incompleteCount, 1);
    assert.deepEqual(response.body.cities, [{ code: "dammam", nameAr: "الدمام", nameEn: "Dammam" }]);
    assert.deepEqual(response.body.engine, { httpEnabled: false, writesEnabled: false });
  });

  it("rejects a missing date and a role outside operations", async () => {
    const { service } = harness();
    assert.equal((await service.read(new Request("https://x.test"), {}, new URL("https://x.test/"))).status, 400);
    const denied = harness({ role: "technician" });
    assert.equal((await denied.service.read(new Request("https://x.test"), {}, new URL("https://x.test/?date=2026-11-01"))).status, 403);
  });

  it("saves with the session actor and snake-case payload, then audits", async () => {
    const { service, calls, put } = harness();
    const response = await service.save(put(command()), {});
    assert.equal(response.status, 200);
    assert.equal(response.body.version, 4);
    assert.equal(calls.saved.actorUserId, 7);
    assert.equal(calls.saved.policy.city_code, "dammam");
    assert.deepEqual(calls.saved.managers[0], { manager_id: 10, enabled: true, daily_orders: 10, daily_devices: 40, priority: 0 });
    assert.equal(calls.audits[0].action, "assignment_area_policy_saved");
  });

  it("never widens coverage: an enabled manager must already cover the city", async () => {
    const { service, calls, put } = harness();
    const response = await service.save(put(command({
      managers: [{ managerId: 12, enabled: true, dailyOrders: 5, dailyDevices: 10, priority: 0 }],
      managerLimits: [{ managerId: 12, dailyOrders: 5, dailyDevices: 10 }],
    })), {});
    assert.equal(response.status, 422);
    assert.equal(response.body.code, "MANAGER_NOT_COVERING_CITY");
    assert.equal(calls.saved, null);
  });

  it("rejects a team member as a policy manager", async () => {
    const { service, put } = harness();
    const response = await service.save(put(command({
      managers: [{ managerId: 11, enabled: false, dailyOrders: 5, dailyDevices: 10, priority: 0 }],
      managerLimits: [{ managerId: 11, dailyOrders: 5, dailyDevices: 10 }],
      policy: { ...command().policy, enabled: false },
    })), {});
    assert.equal(response.body.code, "ASSIGNMENT_POLICY_MANAGER_INVALID");
  });

  it("maps a version conflict and database rejections to stable codes", async () => {
    const conflict = harness({ saveResult: { outcome: "conflict", version: 5 } });
    const conflicted = await conflict.service.save(conflict.put(command()), {});
    assert.deepEqual([conflicted.status, conflicted.body.code, conflicted.body.version], [409, "ASSIGNMENT_POLICY_VERSION_CONFLICT", 5]);

    const overlap = harness({ saveError: Object.assign(new Error("Supabase rpc/save_assignment_area_policy read failed: Overlapping area policy"), { code: "22023" }) });
    const overlapped = await overlap.service.save(overlap.put(command()), {});
    assert.deepEqual([overlapped.status, overlapped.body.code], [422, "ASSIGNMENT_POLICY_OVERLAP"]);

    const outage = harness({ saveError: Object.assign(new Error("connection reset"), { code: "" }) });
    await assert.rejects(outage.service.save(outage.put(command()), {}), /connection reset/);
  });
});

describe("assignment automation run log", () => {
  it("sums only committed pages and counts conflicted pages separately", async () => {
    const { summarizeAutomationRuns } = await import("../src/services/assignmentPolicyAdminService.js");
    const [run] = summarizeAutomationRuns({
      runs: [{ id: "r1", trigger_kind: "interval", status: "completed", date_from: "2026-11-01", date_to: "2026-11-02", page_count: 2, attempt_count: 3 }],
      pages: [
        { run_id: "r1", status: "committed", scanned: 500, review: 20, assignments: new Array(470).fill({}) },
        { run_id: "r1", status: "committed", scanned: 12, review: 2, assignments: new Array(9).fill({}) },
        { run_id: "r1", status: "conflict", scanned: 500, review: 0, assignments: [] },
        { run_id: "r1", status: "prepared", scanned: 500, review: 0, assignments: [] },
      ],
    });
    assert.deepEqual(
      [run.scannedCount, run.assignedCount, run.reviewCount, run.conflictPages, run.pageCount],
      [512, 479, 22, 1, 2],
    );
  });
});
