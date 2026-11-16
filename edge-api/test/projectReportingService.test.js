import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  createProjectReportingService,
  projectCustomerSafeProgress,
} from "../src/services/projectReportingService.js";

const sample = {
  scope: { projectId: 5, areaId: null, teamId: null, equipmentTypeId: null },
  project: { id: 5, code: "SCHOOLS-1", name: "Schools" },
  schools: { baseline: 2, closed: 1, percentage: 50 },
  equipment: { baseline: 10, delivered: 8, installed: 7, accepted: 6, percentage: 60 },
  breakdowns: {
    areas: [{ id: 2, code: "RYD", name: "Riyadh", schools: { baseline: 2, closed: 1 }, equipment: { baseline: 10, delivered: 8, installed: 7, accepted: 6 } }],
    teams: [{ id: 4, code: "T-1", name: "Team", schools: { baseline: 2, closed: 1 }, equipment: { baseline: 10, delivered: 8, installed: 7, accepted: 6 } }],
    equipmentTypes: [{ id: 9, code: "window", nameAr: "شباك", nameEn: "Window", baseline: 10, delivered: 8, installed: 7, accepted: 6, percentage: 60 }],
  },
  milestones: [{ stage: "closed", schools: 1 }],
  blockers: [{ siteId: 12, schoolCode: "S-12", stage: "correction_required", blocker: "correction_required", lastUpdate: "2026-08-25T12:00:00Z" }],
  rows: [{
    projectCode: "SCHOOLS-1", area: "Riyadh", schoolCode: "S-12", schoolName: "School 12",
    city: { code: "riyadh", nameAr: "الرياض", nameEn: "Riyadh" }, cityCode: "riyadh", cityNameAr: "الرياض", cityNameEn: "Riyadh", educationOffice: "North Riyadh",
    baselineSchoolState: "included", equipmentCode: "window", equipmentName: "Window",
    baselineUnits: 10, deliveredUnits: 8, installedUnits: 7, acceptedUnits: 6,
    stage: "installed", blocker: "", lastUpdate: "2026-08-25T12:00:00Z",
    internalNote: "private", actorUserId: 99, technicianName: "Private", objectKey: "private/key",
  }],
  page: { limit: 50, offset: 0, total: 1 },
  generatedAt: "2026-08-25T12:00:00.000Z",
};

function setup({ role = "admin", result = sample, customerProjectIds = [5] } = {}) {
  const calls = [];
  const actor = { id: 17, sub: 17, role, name: role, email: `${role}@example.test` };
  const service = createProjectReportingService({
    json: (data, status = 200) => new Response(JSON.stringify(data), { status, headers: { "content-type": "application/json" } }),
    requireRoles: async (_request, _env, roles) => roles.includes(role) ? actor : null,
    getDatabase: () => ({
      projectReporting: { readProgress: async (payload) => (calls.push(payload), structuredClone(result)) },
      projectCustomers: { listCustomerProjects: async () => customerProjectIds.map((id) => ({ id })) },
    }),
  });
  return { service, calls };
}

describe("project reporting service", () => {
  it("defaults page size to 50, caps it at 100, and sends customer identity for database access checks", async () => {
    const { service, calls } = setup({ role: "customer" });
    const response = await service.getProgress(
      new Request("https://example.test/api/projects/5/reports/progress?pageSize=900&areaId=2"),
      "5",
      new URL("https://example.test/api/projects/5/reports/progress?pageSize=900&areaId=2"),
      {},
    );
    assert.equal(response.status, 200);
    assert.deepEqual(calls[0], {
      projectId: 5,
      scope: { areaId: 2, teamId: null, equipmentTypeId: null, limit: 100, offset: 0, customerUserId: 17 },
    });
  });

  it("answers a customer's foreign and missing projects identically before reading the report", async () => {
    const { service, calls } = setup({ role: "customer", customerProjectIds: [5] });
    for (const projectId of ["6", "999999"]) {
      const url = new URL(`https://example.test/api/projects/${projectId}/reports/progress`);
      const response = await service.getProgress(new Request(url), projectId, url, {});
      assert.equal(response.status, 403);
      assert.deepEqual(await response.json(), { message: "Active project customer access is required" });
    }
    assert.equal(calls.length, 0);
  });

  it("rejects invalid project and scope identifiers before database access", async () => {
    const { service, calls } = setup();
    const response = await service.getProgress(
      new Request("https://example.test/api/projects/no/reports/progress?teamId=-1"),
      "no",
      new URL("https://example.test/api/projects/no/reports/progress?teamId=-1"),
      {},
    );
    assert.equal(response.status, 400);
    assert.equal(calls.length, 0);
  });

  it("uses an explicit customer-safe projection before JSON serialization", async () => {
    const projected = projectCustomerSafeProgress(sample);
    const serialized = JSON.stringify(projected);
    assert.doesNotMatch(serialized, /internalNote|actorUserId|technicianName|objectKey|private\/key/);
    assert.equal(projected.schools.percentage, 50);
    assert.equal(projected.equipment.accepted, 6);
    assert.equal(projected.rows[0].schoolCode, "S-12");
    assert.deepEqual(projected.rows[0].city, { code: "riyadh", nameAr: "الرياض", nameEn: "Riyadh" });
    assert.equal(projected.rows[0].educationOffice, "North Riyadh");
  });

  it("exports the same safe rows as bounded UTF-8 CSV", async () => {
    const { service } = setup({ role: "customer" });
    const url = new URL("https://example.test/api/projects/5/reports/progress?format=csv");
    const response = await service.getProgress(new Request(url), "5", url, {});
    const csv = await response.text();
    assert.equal(response.status, 200);
    assert.match(response.headers.get("content-type"), /text\/csv/);
    assert.match(response.headers.get("content-disposition"), /project-progress-SCHOOLS-1\.csv/);
    assert.match(csv, /Project code,Area,School code,Baseline school state/);
    assert.match(csv, /SCHOOLS-1,Riyadh,S-12,included,window,Window,10,8,7,6,installed/);
    assert.match(csv, /riyadh,الرياض,Riyadh,North Riyadh/);
    assert.doesNotMatch(csv, /private|technicianName|objectKey/);
  });

  it("maps database access failures without leaking backend details", async () => {
    const { service } = setup({ role: "customer", result: null });
    service.__test = true;
    const denied = createProjectReportingService({
      json: (data, status = 200) => new Response(JSON.stringify(data), { status }),
      requireRoles: async () => ({ id: 17, role: "customer" }),
      getDatabase: () => ({ projectReporting: { readProgress: async () => { throw new Error("PROJECT_CUSTOMER_ACCESS_REQUIRED"); } } }),
    });
    const url = new URL("https://example.test/api/projects/5/reports/progress");
    const response = await denied.getProgress(new Request(url), "5", url, {});
    assert.equal(response.status, 403);
    assert.deepEqual(await response.json(), { message: "Active project customer access is required" });
  });
});
