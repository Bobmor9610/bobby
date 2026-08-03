import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { createServiceOrdersService } from "../src/services/ordersService.js";

function requestFor(path, body) {
  return new Request(`https://api.example.test${path}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
}

describe("technician order closure security", () => {
  it("requires an uploaded photo before contacting the provider", async () => {
    let providerCalled = false;
    const service = createServiceOrdersService({
      requireRoles: async () => ({ role: "technician", sub: "42" }),
      readJson: async () => ({ completionNote: "تم التركيب" }),
      json: (data, status) => ({ data, status }),
      requestProvider: async () => { providerCalled = true; },
    });
    const env = {
      DB: {
        prepare: () => ({
          bind: () => ({
            first: async () => ({
              id: 12,
              status: "in_transit",
              technician_user_id: 42,
              photo_count: 0,
              external_work_order_id: "52216241355",
            }),
          }),
        }),
      },
    };

    const response = await service.requestServiceOrderClosure(
      requestFor("/api/operations/orders/12/close-request", { completionNote: "تم التركيب" }),
      "12",
      env,
    );

    assert.equal(response.status, 422);
    assert.equal(providerCalled, false);
  });

  it("never queues or writes an OTP when the provider result is unknown", async () => {
    let writeCalled = false;
    let providerBody = null;
    const retryableError = Object.assign(new Error("network unavailable"), { retryable: true });
    const service = createServiceOrdersService({
      requireRoles: async () => ({ role: "technician", sub: "42" }),
      readJson: async () => ({ otpCode: "123456" }),
      json: (data, status) => ({ data, status }),
      requestProvider: async (_env, _path, options) => {
        providerBody = options.body;
        throw retryableError;
      },
    });
    const env = {
      DB: {
        prepare: () => ({
          bind: () => ({
            first: async () => ({
              id: 12,
              technician_user_id: 42,
              zamil_closure_status: "requested",
              external_work_order_id: "52216241355",
            }),
            run: async () => { writeCalled = true; },
          }),
        }),
      },
    };

    const response = await service.submitServiceOrderClosureOtp(
      requestFor("/api/operations/orders/12/close-otp", { otpCode: "123456" }),
      "12",
      env,
    );

    assert.deepEqual(providerBody, { otp: "123456" });
    assert.equal(response.status, 503);
    assert.equal(response.data.outcomeUnknown, true);
    assert.equal(writeCalled, false);
  });
});
