import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { createServiceOrdersService } from "../src/services/ordersService.js";

describe("technician installation photo authorization", () => {
  it("rejects uploads when the order has no technician user binding", async () => {
    const service = createServiceOrdersService({
      requireRoles: async () => ({ role: "technician", sub: "42" }),
      json: (data, status) => ({ data, status }),
      getDatabase: () => ({
        serviceOrders: {
          getById: async () => ({ id: 12, technician_user_id: null }),
        },
      }),
    });
    const env = {};

    const response = await service.uploadTechnicianInstallationPhotos(
      new Request("https://api.example.test/api/technician/work-orders/12/installation-photos", { method: "POST" }),
      "12",
      env,
    );

    assert.equal(response.status, 403);
    assert.equal(response.data.message, "This order is assigned to another technician");
  });
});
