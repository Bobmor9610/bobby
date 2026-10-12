import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { createProjectSchoolService } from "../src/services/projectSchoolService.js";

const KEY = "3f1c2a9e-8f33-4b3a-9c1d-5e6f7a8b9c0d";
const json = (data, status = 200) => ({ data, status });
const reason = "تعديل الكمية حسب تحديث الميدان";

function setup({ role = "admin", store = {} } = {}) {
  const calls = [];
  const fakeStore = {
    getFormOptions: async () => ({ equipmentTypes: [{ id: 14, code: "split", name_ar: "سبلت", name_en: "Split" }], areas: [] }),
    getSchool: async () => ({ id: 902, project_id: 10, version: 2, name: "مدرسة", status: "active", project_site_equipment_targets: [] }),
    manage: async (payload) => { calls.push(payload); return { siteId: 902, siteCode: "55167", siteCodeProvisional: false, status: "active", version: 3, configurationVersionId: 12, changeRequestId: 7 }; },
    ...store,
  };
  const service = createProjectSchoolService({
    getDatabase: () => ({ projectSchools: fakeStore }),
    json,
    requireRoles: async (_request, _env, roles) => (roles.includes(role) ? { sub: 87, role, name: "Bob", email: "b@example.test" } : null),
  });
  return { service, calls };
}

function write(body, { method = "POST", headers = {} } = {}) {
  return new Request("https://api.test/api/projects/10/sites", {
    method,
    headers: { "content-type": "application/json", "idempotency-key": KEY, "x-request-id": "req-1", ...headers },
    body: JSON.stringify(body),
  });
}

describe("project school service", () => {
  it("returns form options to managers", async () => {
    const { service } = setup({ role: "operations_manager" });
    const response = await service.getFormOptions(new Request("https://api.test"), "10", {});
    assert.equal(response.status, 200);
    assert.equal(response.data.equipmentTypes[0].code, "split");
  });

  it("returns a mapped school or 404", async () => {
    const { service } = setup();
    const found = await service.getSchool(new Request("https://api.test"), "10", "902", {});
    assert.equal(found.status, 200);
    assert.equal(found.data.version, 2);
    const missing = setup({ store: { getSchool: async () => null } });
    assert.equal((await missing.service.getSchool(new Request("https://api.test"), "10", "902", {})).status, 404);
  });

  it("creates a school as admin and forwards the audit actor", async () => {
    const { service, calls } = setup();
    const response = await service.createSchool(write({ name: "مدرسة جديدة", projectAreaId: 16, quantities: [{ equipmentTypeId: 14, units: 4 }], reason }), "10", {});
    assert.equal(response.status, 200);
    assert.equal(calls[0].p_project_id, 10);
    assert.equal(calls[0].p_site_id, null);
    assert.equal(calls[0].p_expected_version, null);
    assert.equal(calls[0].p_command.type, "create");
    assert.equal(calls[0].p_actor_user_id, 87);
    assert.equal(calls[0].p_actor_role, "admin");
    assert.equal(calls[0].p_idempotency_key, KEY);
    assert.equal(calls[0].p_actor.requestMetadata.requestId, "req-1");
    assert.equal(response.data.changeRequestId, 7);
  });

  it("lets operations managers edit details but not quantities or create", async () => {
    const { service, calls } = setup({ role: "operations_manager" });
    const update = await service.updateSchool(write({ expectedVersion: 2, name: "اسم مصحح" }, { method: "PATCH" }), "10", "902", {});
    assert.equal(update.status, 200);
    assert.equal(calls[0].p_command.type, "update_details");
    assert.equal(calls[0].p_site_id, 902);
    assert.equal(calls[0].p_expected_version, 2);
    assert.equal((await service.setSchoolQuantities(write({ expectedVersion: 2, quantities: [{ equipmentTypeId: 14, units: 1 }], reason }, { method: "PUT" }), "10", "902", {})).status, 403);
    assert.equal((await service.createSchool(write({ name: "م", projectAreaId: 16, quantities: [{ equipmentTypeId: 14, units: 1 }], reason }), "10", {})).status, 403);
    assert.equal((await service.deactivateSchool(write({ expectedVersion: 2, reason }), "10", "902", {})).status, 403);
  });

  it("rejects technicians entirely", async () => {
    const { service } = setup({ role: "technician" });
    assert.equal((await service.getSchool(new Request("https://api.test"), "10", "902", {})).status, 403);
  });

  it("validates ids, idempotency key and payload before calling the database", async () => {
    const { service, calls } = setup();
    assert.equal((await service.getSchool(new Request("https://api.test"), "abc", "902", {})).status, 400);
    assert.equal((await service.updateSchool(write({ expectedVersion: 2, name: "م" }, { method: "PATCH" }), "10", "x", {})).status, 400);
    assert.equal((await service.deactivateSchool(write({ expectedVersion: 2, reason }, { headers: { "idempotency-key": "" } }), "10", "902", {})).status, 400);
    assert.equal((await service.deactivateSchool(write({ expectedVersion: 2, reason: "short" }), "10", "902", {})).status, 400);
    assert.equal(calls.length, 0);
  });

  it("maps database conflicts to 409", async () => {
    const { service } = setup({ store: { manage: async () => { throw Object.assign(new Error("PROJECT_SCHOOL_HAS_EXECUTION"), { code: "23514" }); } } });
    const response = await service.deactivateSchool(write({ expectedVersion: 2, reason }), "10", "902", {});
    assert.equal(response.status, 409);
    assert.equal(response.data.code, "PROJECT_SCHOOL_HAS_EXECUTION");
  });

  it("forwards reactivate and set_quantities payloads", async () => {
    const { service, calls } = setup();
    await service.setSchoolQuantities(write({ expectedVersion: 2, quantities: [{ equipmentTypeId: 14, units: 13 }], reason }, { method: "PUT" }), "10", "902", {});
    await service.reactivateSchool(write({ expectedVersion: 3, quantities: [{ equipmentTypeId: 14, units: 2 }], reason }), "10", "902", {});
    assert.deepEqual(calls.map((call) => call.p_command.type), ["set_quantities", "reactivate"]);
  });
});
