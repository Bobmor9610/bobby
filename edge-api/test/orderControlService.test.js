import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { createOrderControlService } from "../src/services/orderControlService.js";

function request(body = {}) {
  return new Request("https://api.example.test/api/admin/orders/42/control-actions", {
    method: "POST",
    headers: { "content-type": "application/json", "CF-Ray": "ray-1" },
    body: JSON.stringify(body),
  });
}

function createHarness(overrides = {}) {
  const calls = [];
  const actor = { sub: "52", id: 52, role: "admin", name: "Owner", email: "owner@example.test" };
  const rawOrder = {
    id: 42,
    request_number: "SO-42",
    external_order_id: "SO-42",
    closure_policy: "provider_otp",
    status: "scheduled",
    proof_status: "pending_review",
    control_version: 3,
  };
  const database = {
    serviceOrders: { getById: async () => overrides.order === undefined ? rawOrder : overrides.order },
    orderControl: {
      applyCommand: async (command) => {
        calls.push(command);
        if (overrides.error) throw overrides.error;
        return overrides.result || { outcome: "updated", order_id: 42, control_version: 4, event_id: 8 };
      },
    },
  };
  const service = createOrderControlService({
    json: (data, status) => ({ data, status }),
    readJson: async (req) => await req.json(),
    requireRoles: async (_request, _env, roles) => {
      assert.deepEqual(roles, ["admin"]);
      return overrides.actor === undefined ? actor : overrides.actor;
    },
    readActiveUser: async () => overrides.actor === null ? null : actor,
    getDatabase: () => database,
    systemAuthority: {
      listOrderCapabilities: async () => overrides.capabilities || [
        "order.edit_core", "order.assign", "order.change_status", "order.cancel",
        "order.approve_proof", "order.override_closure", "order.correct_references",
      ],
    },
    readServiceOrderById: async () => ({ id: "ORD-42", requestNumber: "SO-42", controlVersion: 4 }),
  });
  return { service, calls, actor, rawOrder };
}

describe("system-owner order control service", () => {
  it("executes a validated command with the observed version and server actor", async () => {
    const { service, calls } = createHarness();
    const response = await service.executeOrderControlCommand(request({
      action: "order.cancel",
      reason: "Customer cancellation approved by owner",
      confirmationReference: "SO-42",
      expectedVersion: 3,
      payload: {},
    }), "42", {});

    assert.equal(response.status, 200);
    assert.deepEqual(response.data.order, { id: "ORD-42", requestNumber: "SO-42", controlVersion: 4 });
    assert.deepEqual(calls, [{
      orderId: 42,
      action: "order.cancel",
      expectedVersion: 3,
      actorUserId: 52,
      reason: "Customer cancellation approved by owner",
      confirmationReference: "SO-42",
      payload: {},
      actor: { id: 52, name: "Owner", email: "owner@example.test", role: "admin" },
      requestMetadata: { requestId: "ray-1" },
    }]);
  });

  it("rejects an ordinary admin before invoking the command adapter", async () => {
    const { service, calls } = createHarness({ capabilities: [] });
    const response = await service.executeOrderControlCommand(request({
      action: "order.cancel", reason: "A sufficiently detailed reason", confirmationReference: "SO-42", expectedVersion: 3,
    }), "42", {});
    assert.equal(response.status, 403);
    assert.equal(response.data.code, "ORDER_CONTROL_ACTION_FORBIDDEN");
    assert.equal(calls.length, 0);
  });

  it("rejects stale writes and requires the caller to refresh", async () => {
    const { service } = createHarness({ result: { outcome: "version_conflict", control_version: 5 } });
    const response = await service.executeOrderControlCommand(request({
      action: "order.cancel", reason: "A sufficiently detailed reason", confirmationReference: "SO-42", expectedVersion: 3,
    }), "42", {});
    assert.equal(response.status, 409);
    assert.deepEqual(response.data, {
      message: "Order changed in another session; refresh and retry",
      code: "ORDER_CONTROL_VERSION_CONFLICT",
      controlVersion: 5,
    });
  });

  it("keeps archive and restore unavailable until dependency-safe persistence exists", async () => {
    const { service, calls } = createHarness({ capabilities: ["order.archive"] });
    const response = await service.executeOrderControlCommand(request({
      action: "order.archive", reason: "Archive after operational review", confirmationReference: "SO-42", expectedVersion: 3,
    }), "42", {});
    assert.equal(response.status, 409);
    assert.equal(response.data.code, "ORDER_CONTROL_ARCHIVE_NOT_READY");
    assert.equal(calls.length, 0);
  });

  it("normalizes action payloads and rejects attempts to smuggle protected fields", async () => {
    const { service, calls } = createHarness();
    const response = await service.executeOrderControlCommand(request({
      action: "order.edit_core",
      reason: "Correcting customer contact information",
      confirmationReference: "SO-42",
      expectedVersion: 3,
      payload: { customerName: "Updated Customer", proofStatus: "approved" },
    }), "42", {});
    assert.equal(response.status, 400);
    assert.equal(response.data.code, "ORDER_CONTROL_PAYLOAD_INVALID");
    assert.equal(calls.length, 0);
  });

  it("rejects an unsupported priority before invoking the database command", async () => {
    const { service, calls } = createHarness();
    const response = await service.executeOrderControlCommand(request({
      action: "order.edit_core",
      reason: "Correcting the operational order priority",
      confirmationReference: "SO-42",
      expectedVersion: 3,
      payload: { priority: "critical" },
    }), "42", {});
    assert.equal(response.status, 400);
    assert.equal(response.data.code, "ORDER_CONTROL_PAYLOAD_INVALID");
    assert.equal(calls.length, 0);
  });
});

it('reports assignment contention as a retryable conflict, retaining unknown failures', async () => {
 const command={action:'order.assign',reason:'Manual operational reassignment',confirmationReference:'SO-42',expectedVersion:3,payload:{technicianId:10}};
 const {service}=createHarness({error:Object.assign(new Error('Supabase rpc read failed: ASSIGNMENT_WRITE_BUSY'),{code:'PT409'})});
 const response=await service.executeOrderControlCommand(request(command),'42',{});
 assert.equal(response.status,409);assert.equal(response.data.retryable,true);
 const unknown=createHarness({error:new Error('network unavailable')});
 await assert.rejects(()=>unknown.service.executeOrderControlCommand(request(command),'42',{}),/network unavailable/);
});

// Owner decision 2026-11-12: the system owner cannot override a Zamil order's appointment date locally.
describe("Zamil appointment date ownership in system-owner commands", () => {
  const base = { action: "order.edit_core", reason: "Owner schedule correction for review", confirmationReference: "SO-42", expectedVersion: 3 };
  it("refuses a local scheduled or preferred date change on a Zamil order before the database command", async () => {
    for (const payload of [{ scheduledDate: "2026-11-20" }, { preferredDate: "2026-11-20" }]) {
      const { service, calls } = createHarness({ order: { id: 42, request_number: "SO-42", closure_policy: "provider_otp", status: "scheduled", scheduled_date: "2026-11-12", preferred_date: "2026-11-12", control_version: 3 } });
      const response = await service.executeOrderControlCommand(request({ ...base, payload }), "42", {});
      assert.equal(response.status, 409);
      assert.equal(response.data.code, "ZAMIL_DATE_SOURCE_OWNED");
      assert.equal(calls.length, 0);
    }
  });
  it("still allows the time slot and coordination note, and an unchanged date, on a Zamil order", async () => {
    const { service, calls } = createHarness({ order: { id: 42, request_number: "SO-42", closure_policy: "provider_otp", status: "scheduled", scheduled_date: "2026-11-12", control_version: 3 } });
    const response = await service.executeOrderControlCommand(request({ ...base, payload: { scheduledDate: "2026-11-12", scheduledTime: "14:00", coordinationNote: "Customer asked for afternoon" } }), "42", {});
    assert.equal(response.status, 200);
    assert.equal(calls.length, 1);
  });
  it("allows the date change on a manual (non-Zamil) order", async () => {
    const { service, calls } = createHarness({ order: { id: 42, request_number: "SO-42", closure_policy: "manual", status: "scheduled", scheduled_date: "2026-11-12", control_version: 3 } });
    const response = await service.executeOrderControlCommand(request({ ...base, payload: { scheduledDate: "2026-11-20" } }), "42", {});
    assert.equal(response.status, 200);
    assert.equal(calls.length, 1);
  });
});
