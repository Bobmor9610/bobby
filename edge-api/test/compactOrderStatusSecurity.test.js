import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { createServiceOrdersService } from "../src/services/ordersService.js";

function fixture(overrides = {}, { loseRace = false, owner = false } = {}) {
  const order = { id: 12, status: "scheduled", closure_policy: "internal_direct",
    scheduled_date: "2026-11-13", technician_id: 7, audit_log_json: "[]", ...overrides };
  const writes = [];
  const attempts = [];
  const notifications = [];
  const audits = [];
  let reads = 0;
  const service = createServiceOrdersService({
    requireRoles: async () => ({ role: owner ? "admin" : "operations_manager", sub: "42" }),
    readJson: async (request) => request.json(),
    json: (data, status) => ({ data, status }),
    now: () => new Date("2026-11-13T09:00:00Z"),
    readInternalAreaClusters: async () => [],
    parseJsonArray: JSON.parse,
    normalizeAuditLogEntries: (entries) => entries,
    mapOrderStatusLabel: (status) => status,
    notifyUsersByRoles: async () => notifications.push(true),
    isSystemOwner: async () => owner,
    writeAuditLog: async (_env, _request, entry) => audits.push(entry),
    getDatabase: () => ({ provider: "supabase", serviceOrders: {
      getById: async () => ++reads === 1 ? order : null,
      updateById: async (_id, changes, options) => {
        attempts.push(options);
        if (loseRace) return null;
        writes.push(changes);
        return { ...order, ...changes };
      },
    } }),
  });
  const call = (status) => service.quickUpdateCompactOrderStatus(new Request("https://local.test/api/orders/12", {
    method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify({ status }),
  }), "12", {});
  return { call, writes, attempts, notifications, audits };
}

describe("compact order updates preserve closure boundaries", () => {
  it("cannot reopen a completed order through rescheduled", async () => {
    const f = fixture({ status: "completed" });
    assert.equal((await f.call("rescheduled")).status, 409);
    assert.equal(f.writes.length, 0);
  });

  it("cannot complete a provider order without the provider closure flow", async () => {
    const f = fixture({ closure_policy: "provider_otp" });
    assert.equal((await f.call("completed")).status, 409);
    assert.equal(f.writes.length, 0);
  });

  it("cannot close an internal order dated tomorrow", async () => {
    const f = fixture({ scheduled_date: "2026-11-14" });
    const r = await f.call("completed");
    assert.equal(r.status, 409);
    assert.equal(r.data.code, "ORDER_SCHEDULE_DATE_NOT_TODAY");
    assert.equal(f.writes.length, 0);
  });

  it("cannot turn an open return into completed", async () => {
    const f = fixture({ status: "return_request" });
    assert.equal((await f.call("completed")).status, 409);
    assert.equal(f.writes.length, 0);
  });

  it("preserves the existing operations shortcut for today's internal order", async () => {
    const f = fixture();
    assert.equal((await f.call("completed")).status, 200);
    assert.equal(f.writes.length, 1);
    assert.equal(f.writes[0].status, "completed");
  });

  it("rejects a changed snapshot before notifications when the conditional write loses", async () => {
    const f = fixture({}, { loseRace: true });
    const r = await f.call("completed");
    assert.equal(r.status, 409);
    assert.equal(r.data.code, "ORDER_STATUS_CONFLICT");
    assert.equal(f.attempts[0].expect.status, "scheduled");
    assert.equal(f.attempts[0].expect.scheduled_date, "2026-11-13");
    assert.equal(f.writes.length, 0);
    assert.equal(f.notifications.length, 0);
  });

  it("preserves the system owner's dated internal-order override and its audit", async () => {
    const f = fixture({ scheduled_date: "2026-11-14" }, { owner: true });
    assert.equal((await f.call("completed")).status, 200);
    assert.ok(f.writes[0].audit_log_json.some((entry) => entry.type === "closure_date_override"));
    assert.equal(f.audits[0].action, "order_closure_date_override");
  });
  it("does not repeat a scheduled status write or its notifications", async () => {
    const f = fixture();
    assert.equal((await f.call("rescheduled")).status, 200);
    assert.equal(f.writes.length, 0);
    assert.equal(f.notifications.length, 0);
  });
});
