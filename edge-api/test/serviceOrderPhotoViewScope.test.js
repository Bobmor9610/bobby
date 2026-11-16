import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { createServiceOrdersService } from "../src/services/ordersService.js";

function fixture(userId, { reassigned = false } = {}) {
  let storageReads = 0;
  const order = { id: 12, technician_id: reassigned ? 9 : 7, technician_user_id: reassigned ? 55 : 42 };
  const service = createServiceOrdersService({
    requireRoles: async () => ({ role: "technician", sub: String(userId) }),
    json: (data, status) => Response.json(data, { status }),
    getDatabase: () => ({ serviceOrders: {
      getPhoto: async () => ({ id: 1, order_id: 12, technician_user_id: 42,
        image_url: "https://local-r2.invalid/local-files/service-photos/fixture.png" }),
      getById: async () => order,
    }, operations: {
      getTechnicianRowForUser: async () => ({ id: userId === 41 ? 6 : 8, team_role: "manager", manager_technician_id: null }),
      listTeamTechnicianRows: async () => ({ results: userId === 41
        ? [{ id: 7, team_role: "member", manager_technician_id: 6 }] : [] }),
    } }),
  });
  const env = { CLOUDFLARE_R2_ENDPOINT: "https://local-r2.invalid", CLOUDFLARE_R2_BUCKET: "local-files",
    FILES_BUCKET: { put: async () => {}, delete: async () => {}, get: async () => {
      storageReads += 1;
      return { body: new Uint8Array([1, 2, 3]), writeHttpMetadata: (headers) => headers.set("content-type", "image/png") };
    } } };
  return { read: () => service.viewServiceOrderPhoto(new Request("https://local.test/api/operations/order-photos/1/view"), "1", env),
    storageReads: () => storageReads };
}

describe("service photo access follows current direct-team order scope", () => {
  it("allows the assigned technician", async () => {
    const f = fixture(42);
    assert.equal((await f.read()).status, 200);
    assert.equal(f.storageReads(), 1);
  });
  it("allows the top-level manager of the assigned direct member", async () => {
    const f = fixture(41);
    assert.equal((await f.read()).status, 200);
    assert.equal(f.storageReads(), 1);
  });
  it("denies another team's manager before reading storage", async () => {
    const f = fixture(99);
    assert.equal((await f.read()).status, 403);
    assert.equal(f.storageReads(), 0);
  });
  it("does not trust a stale photo join after the order changes teams", async () => {
    const f = fixture(42, { reassigned: true });
    assert.equal((await f.read()).status, 403);
    assert.equal(f.storageReads(), 0);
  });
});
