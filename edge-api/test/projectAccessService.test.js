import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { createProjectAccessService } from "../src/services/projectAccessService.js";

const json = (data, status = 200) => ({ data, status });

function setup({ role = "admin", store = {} } = {}) {
  const actor = { sub: "9", role, name: "Project Admin", email: "admin@example.test" };
  return createProjectAccessService({
    getDatabase: () => ({ projectAccess: store }),
    json,
    readJson: async (request) => request.json(),
    requireRoles: async (_request, _env, roles) => roles.includes(role) ? actor : null,
  });
}

describe("project access service", () => {
  it("keeps uploader grants and project audit admin-only", async () => {
    const service = setup({ role: "operations_manager" });
    const request = new Request("https://example.test/api/projects/5/uploader-access");

    assert.equal((await service.listUploaderAccess(request, "5", {})).status, 403);
    assert.equal((await service.setUploaderAccess(request, "5", {})).status, 403);
    assert.equal((await service.listProjectAudit(request, "5", new URL(request.url), {})).status, 403);
  });

  it("uses the atomic uploader grant command with optimistic version and actor context", async () => {
    const calls = [];
    const service = setup({ store: {
      setUploaderAccess: async (payload) => (calls.push(payload), { body: { id: 4, projectId: 5, version: 2 } }),
    } });
    const request = new Request("https://example.test/api/projects/5/uploader-access", {
      method: "PUT",
      headers: { "content-type": "application/json", "x-request-id": "req-5" },
      body: JSON.stringify({ userId: 51, status: "active", expectedVersion: 1 }),
    });

    const response = await service.setUploaderAccess(request, "5", {});

    assert.equal(response.status, 200);
    assert.equal(response.data.access.version, 2);
    assert.deepEqual(calls[0], {
      p_project_id: 5,
      p_user_id: 51,
      p_status: "active",
      p_expected_version: 1,
      p_actor_user_id: 9,
      p_actor_role: "admin",
      p_actor: {
        name: "Project Admin",
        email: "admin@example.test",
        role: "admin",
        ipAddress: "",
        userAgent: "",
        requestMetadata: { requestId: "req-5" },
      },
    });
  });

  it("caps audit pages at 100 and forwards only structured project and action filters", async () => {
    const calls = [];
    const service = setup({ store: {
      listProjectAudit: async (filters) => (calls.push(filters), {
        results: [{ id: 7, action: "publish" }],
        total: 121,
      }),
    } });
    const request = new Request("https://example.test/api/projects/5/audit?page=2&pageSize=900&action=publish");

    const response = await service.listProjectAudit(request, "5", new URL(request.url), {});

    assert.equal(response.status, 200);
    assert.deepEqual(calls, [{ projectId: 5, action: "publish", limit: 100, offset: 100 }]);
    assert.deepEqual(response.data, {
      auditEntries: [{ id: 7, action: "publish" }],
      page: 2,
      pageSize: 100,
      total: 121,
      totalPages: 2,
    });
  });

  it("returns a stable conflict when an uploader grant uses a stale version", async () => {
    const service = setup({ store: {
      setUploaderAccess: async () => { throw new Error("PROJECT_UPLOADER_ACCESS_VERSION_CONFLICT"); },
    } });
    const request = new Request("https://example.test/api/projects/5/uploader-access", {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ userId: 51, status: "revoked", expectedVersion: 1 }),
    });

    const response = await service.setUploaderAccess(request, "5", {});

    assert.equal(response.status, 409);
  });
});
