import {fixtureCaptureRpc} from './helpers/zamilCaptureFixture.js';
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { createServiceOrdersService } from "../src/services/ordersService.js";

const FIXED_NOW = () => new Date("2026-10-02T09:00:00.000Z");
const TODAY = "2026-10-02";

function requestFor(path, body) {
  return new Request(`https://api.example.test${path}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
}

describe("technician order closure security", () => {
  it("requests the provider OTP without photos or closure metadata", async () => {
    let providerBody = null;
    let readCount = 0;
    const order = {
      id: 12,
      status: "in_transit",
      technician_user_id: 42,
      photo_count: 0,
      external_work_order_id: "52216241355",
      closure_policy: "provider_otp",
      scheduled_date: TODAY,
      work_started_at: "2020-01-01T00:00:00.000Z",
      standard_duration_minutes: 1,
      audit_log_json: "[]",
    };
    const service = createServiceOrdersService({
      requireRoles: async () => ({ role: "technician", sub: "42" }),
      readJson: async () => ({}),
      readInternalAreaClusters: async () => [],
      parseJsonArray: (value) => JSON.parse(value || "[]"),
      normalizeAuditLogEntries: (entries) => entries.filter(Boolean),
      json: (data, status) => ({ data, status }),
      now: FIXED_NOW,
      requestProvider: async (_env, _path, options) => {
        if (options.method === "GET") return { body: { workOrder: { id:52216241355,selectedInstallationDate: TODAY } } };
        providerBody = options.body;
        return {};
      },
      getDatabase: () => ({
        serviceOrders: {
          getById: async () => (++readCount === 1 ? order : null),
          updateById: async () => order,
        },
      }),
    });
    const env = {};

    const response = await service.requestServiceOrderClosure(
      requestFor("/api/operations/orders/12/close-request", {}),
      "12",
      env,
    );

    assert.equal(response.status, 200);
    assert.deepEqual(providerBody, { status: "installed", notes: "" });
  });

  it("normalizes localized OTP digits and never stores them when the provider result is unknown", async () => {
    const writes=[];
    const current={id:12,technician_user_id:42,zamil_closure_status:'requested',external_work_order_id:'52216241355',closure_policy:'provider_otp',scheduled_date:TODAY};
    let providerBody = null;
    const retryableError = Object.assign(new Error("network unavailable"), { retryable: true });
    const service = createServiceOrdersService({
      requireRoles: async () => ({ role: "technician", sub: "42" }),
      readJson: async () => ({ otpCode: "١۲3٤۵6" }),
      json: (data, status) => ({ data, status }),
      now: FIXED_NOW,
      requestProvider: async (_env, _path, options) => {
        if(options.method==='GET')return {body:{workOrder:{id:'52216241355',selectedInstallationDate:TODAY,status:'installed'}}};
        if (options.body) providerBody = options.body;
        throw retryableError;
      },
      getDatabase: () => ({
        serviceOrders: {
          getById: async () => ({
            id: 12,
            technician_user_id: 42,
            zamil_closure_status: "requested",
            external_work_order_id: "52216241355",
            closure_policy: "provider_otp",
            scheduled_date: TODAY,
          }),
          updateById: async (_id,patch) => {writes.push(patch);Object.assign(current,patch);return current;},
        },
      }),
    });
    const env = {};

    const response = await service.submitServiceOrderClosureOtp(
      requestFor("/api/operations/orders/12/close-otp", { otpCode: "١۲3٤۵6" }),
      "12",
      env,
    );

    assert.deepEqual(providerBody, { otp: "123456" });
    assert.equal(response.status, 503);
    assert.equal(response.data.outcomeUnknown, true);
    assert.equal(writes.some(patch=>Object.hasOwn(patch,'zamil_otp_code')||patch.status==='completed'),false);
  });

  it("rejects the provider OTP flow for an internal-direct order", async () => {
    let providerCalled = false;
    const service = createServiceOrdersService({
      requireRoles: async () => ({ role: "technician", sub: "42" }),
      readJson: async () => ({}),
      json: (data, status) => ({ data, status }),
      requestProvider: async () => { providerCalled = true; },
      getDatabase: () => ({
        serviceOrders: {
          getById: async () => ({
            id: 12,
            technician_user_id: 42,
            closure_policy: "internal_direct",
            status: "scheduled",
          }),
        },
      }),
    });

    const response = await service.requestServiceOrderClosure(
      requestFor("/api/operations/orders/12/close-request", {}),
      "12",
      {},
    );

    assert.equal(response.status, 409);
    assert.equal(response.data.message, "This order must use direct internal completion");
    assert.equal(providerCalled, false);
  });

  it("completes an assigned internal order for an active busy technician through the atomic adapter operation", async () => {
    let input = null;
    const service = createServiceOrdersService({
      requireRoles: async () => ({ role: "technician", sub: "42" }),
      json: (data, status) => ({ data, status }),
      now: FIXED_NOW,
      getDatabase: () => ({
        provider: "supabase",
        requestRpc:fixtureCaptureRpc(()=>order,async patch=>{Object.assign(order,patch);}),
        serviceOrders: {
          getById: async () => ({ id: 12, technician_user_id: 42, closure_policy: "internal_direct", scheduled_date: TODAY }),
        },
        operations: {
          getTechnicianRowForUser: async () => ({ id: 7, user_id: 42, status: "busy" }),
          completeInternalOrder: async (value) => {
            input = value;
            return { outcome: "completed", order: { id: 12, status: "completed", closure_policy: "internal_direct" } };
          },
        },
      }),
    });
    const request = requestFor("/api/operations/orders/12/complete-internal", {});
    request.headers.set("x-request-id", "request-123");

    const response = await service.completeInternalServiceOrder(request, "12", {});

    assert.equal(response.status, 200);
    assert.equal(response.data.order.status, "completed");
    assert.deepEqual(input, {
      orderId: 12,
      actorUserId: 42,
      actorTechnicianId: 7,
      requestId: "request-123",
    });
  });

  it("maps direct-completion policy and ownership failures without writing", async () => {
    for (const [outcome, expectedStatus] of [
      ["not_found", 404],
      ["wrong_policy", 409],
      ["not_assigned", 403],
      ["inactive", 409],
    ]) {
      const service = createServiceOrdersService({
        requireRoles: async () => ({ role: "technician", sub: "42" }),
        json: (data, status) => ({ data, status }),
        now: FIXED_NOW,
        getDatabase: () => ({
          provider: "supabase",
        requestRpc:fixtureCaptureRpc(()=>order,async patch=>{Object.assign(order,patch);}),
          serviceOrders: {
            getById: async () => ({ id: 12, technician_user_id: 42, closure_policy: "internal_direct", scheduled_date: TODAY }),
          },
          operations: {
            getTechnicianRowForUser: async () => ({ id: 7, user_id: 42, status: "available" }),
            completeInternalOrder: async () => ({ outcome }),
          },
        }),
      });
      const response = await service.completeInternalServiceOrder(
        requestFor("/api/operations/orders/12/complete-internal", {}),
        "12",
        {},
      );
      assert.equal(response.status, expectedStatus, outcome);
    }
  });
});
