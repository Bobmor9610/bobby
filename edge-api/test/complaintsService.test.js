import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { createComplaintsService } from "../src/services/complaintsService.js";

describe("complaints service", () => {
  it("maps independent complaint rows to the existing customer-service DTO", async () => {
    const service = createComplaintsService({
      store: {
        listCases: async () => ({ results: [{
          id: 7,
          reference: "CMP-7",
          customer_name: "Customer",
          customer_phone: "966500000001",
          city: "Riyadh",
          address_text: "Al Wizarat",
          category: "delay",
          channel: "phone",
          urgency: "urgent",
          contact_preference: "whatsapp",
          preferred_resolution: "reschedule",
          details: "Installation was delayed",
          status: "open",
          stage: "customer_service",
          follow_up_date: "2026-08-25",
          linked_service_order_id: 91,
          version: 3,
          created_at: "2026-08-24T10:00:00Z",
          updated_at: "2026-08-24T11:00:00Z",
        }] }),
      },
    });

    const complaints = await service.list({ phone: "966500000001", limit: 25 });

    assert.deepEqual(complaints, [{
      id: "CMP-7",
      numericId: 7,
      requestNumber: "CMP-7",
      customerName: "Customer",
      phone: "966500000001",
      customerPhone: "966500000001",
      city: "Riyadh",
      addressText: "Al Wizarat",
      category: "delay",
      channel: "phone",
      urgency: "urgent",
      contactPreference: "whatsapp",
      preferredResolution: "reschedule",
      details: "Installation was delayed",
      status: "open",
      complaintStatus: "open",
      complaintStage: "customer_service",
      stage: "customer_service",
      followUpDate: "2026-08-25",
      linkedOrderId: "91",
      linkedOrderReference: "",
      assignedManagerTechnicianId: "",
      assignedTechnicianId: "",
      assignedTechnicianName: "",
      technicianName: "",
      version: 3,
      createdAt: "2026-08-24T10:00:00Z",
      updatedAt: "2026-08-24T11:00:00Z",
    }]);
  });

  it("creates a complaint and preserves an atomic initial event result", async () => {
    const calls = [];
    const service = createComplaintsService({
      store: {
        createCase: async (payload) => {
          calls.push(payload);
          return { outcome: "created", complaint: { id: 8, reference: "CMP-8", status: "open", stage: "customer_service", version: 1 } };
        },
      },
    });
    const caseData = { reference: "CMP-8", customer_name: "Customer" };

    const result = await service.create({ caseData, actor: { id: 4, role: "customer_service" } });

    assert.equal(result.outcome, "created");
    assert.equal(result.complaint.id, "CMP-8");
    assert.deepEqual(calls, [{ caseData, actor: { id: 4, role: "customer_service" } }]);
  });

  it("requires the observed version when changing workflow", async () => {
    const service = createComplaintsService({ store: { transitionCase: async () => ({}) } });

    await assert.rejects(
      service.transition({ complaintId: 8, expectedVersion: 0, status: "assigned_to_technician", stage: "technician" }),
      /version is required/i
    );
  });

});

