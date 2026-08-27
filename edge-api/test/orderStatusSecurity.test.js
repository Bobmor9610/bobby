import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { createServiceOrdersService } from "../src/services/ordersService.js";

function createStatusService({
  technicianId,
  assignedTechnicianId,
  currentStatus = "scheduled",
  requestedStatus = "in_transit",
  suspensionReason = "",
  suspensionNote = "",
}) {
  let updateCalled = false;
  let updateInput = null;
  const service = createServiceOrdersService({
    requireRoles: async () => ({ role: "technician", sub: "user-42" }),
    readJson: async () => ({
      status: requestedStatus,
      suspensionReason,
      suspensionNote,
    }),
    json: (data, status) => ({ data, status }),
    getDatabase: () => ({
      provider: "supabase",
      operations: {
        getTechnicianRowForUser: async () => ({ id: technicianId, user_id: "user-42" }),
        getOrderStatusContext: async () => ({
          id: "123",
          currentTechnicianId: assignedTechnicianId,
          status: currentStatus,
        }),
        updateOrderStatus: async (...args) => {
          updateCalled = true;
          updateInput = args;
          return null;
        },
      },
    }),
  });
  return {
    update: service.updateServiceOrderStatus,
    wasUpdateCalled: () => updateCalled,
    updateInput: () => updateInput,
  };
}

describe("technician order status authorization", () => {
  it("rejects a Supabase status update when the order belongs to another technician", async () => {
    const service = createStatusService({ technicianId: 7, assignedTechnicianId: 8 });
    const request = new Request("https://api.example.test/api/operations/orders/ORD-123/status", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ status: "in_transit" }),
    });

    const response = await service.update(request, "ORD-123", {});

    assert.equal(response.status, 403);
    assert.equal(response.data.message, "This order is not assigned to you");
    assert.equal(service.wasUpdateCalled(), false);
  });

  it("normalizes the Android order id before checking ownership", async () => {
    let checkedOrderId = "";
    const service = createServiceOrdersService({
      requireRoles: async () => ({ role: "technician", sub: "user-42" }),
      readJson: async () => ({ status: "in_transit" }),
      json: (data, status) => ({ data, status }),
      getDatabase: () => ({
        provider: "supabase",
        operations: {
          getTechnicianRowForUser: async () => ({ id: 7, user_id: "user-42" }),
          getOrderStatusContext: async (orderId) => {
            checkedOrderId = orderId;
            return null;
          },
          updateOrderStatus: async () => null,
        },
      }),
    });

    await service.updateServiceOrderStatus(
      new Request("https://api.example.test", { method: "PUT" }),
      "ORD-123",
      {},
    );

    assert.equal(checkedOrderId, "123");
  });

  it("rejects starting a trip unless the assigned order is scheduled", async () => {
    const service = createStatusService({
      technicianId: 7,
      assignedTechnicianId: 7,
      currentStatus: "pending",
    });

    const response = await service.update(
      new Request("https://api.example.test", { method: "PUT" }),
      "ORD-123",
      {},
    );

    assert.equal(response.status, 409);
    assert.equal(response.data.message, "Invalid technician status transition");
    assert.equal(service.wasUpdateCalled(), false);
  });

  it("stores a technician reschedule request as a suspended exception in Supabase metadata", async () => {
    const service = createStatusService({
      technicianId: 7,
      assignedTechnicianId: 7,
      currentStatus: "in_transit",
      requestedStatus: "rescheduled",
      suspensionReason: "الموقع غير جاهز",
      suspensionNote: "طلب العميل موعداً آخر",
    });

    await service.update(
      new Request("https://api.example.test", { method: "PUT" }),
      "ORD-123",
      {},
    );

    assert.equal(service.wasUpdateCalled(), true);
    assert.equal(service.updateInput()[1], "in_transit");
    assert.equal(service.updateInput()[2].suspension_reason, "الموقع غير جاهز");
    assert.equal(service.updateInput()[2].suspension_note, "طلب العميل موعداً آخر");
    assert.equal(service.updateInput()[2].exception_status, "rescheduled");
    assert.ok(service.updateInput()[2].suspended_at);
  });

  it("rejects direct technician completion and requires the OTP closure route", async () => {
    const service = createStatusService({
      technicianId: 7,
      assignedTechnicianId: 7,
      currentStatus: "in_transit",
      requestedStatus: "completed",
    });

    const response = await service.update(
      new Request("https://api.example.test", { method: "PUT" }),
      "ORD-123",
      {},
    );

    assert.equal(response.status, 409);
    assert.match(response.data.message, /OTP closure flow/);
    assert.equal(service.wasUpdateCalled(), false);
  });
});
