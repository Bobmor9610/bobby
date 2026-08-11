import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { createOperationsReadService } from "../src/services/operationsReadService.js";

function json(data, status) {
  return { data, status };
}

function createService(overrides = {}) {
  const analytics = overrides.analytics || {
    totals: { orders: 4, devices: 6, completed: 1, canceled: 0, unassigned: 2, slaRisk: 1 },
    byStatus: [{ status: "pending", count: 3 }],
    byDate: [{ date: "2026-08-09", total: 4, actionable: 3, historical: 1, canceled: 0 }],
    byTechnician: Array.from({ length: 25 }, (_, index) => ({ technicianId: index + 1, technicianName: `T${index + 1}`, count: 1, phone: "secret" })),
    byArea: Array.from({ length: 25 }, (_, index) => ({ area: `A${index + 1}`, count: 1, customerName: "secret" })),
    orders: [{ id: 99, customerName: "must not leak" }],
    updatedAt: "2026-08-09T12:00:00.000Z",
  };
  const calls = [];
  const service = createOperationsReadService({
    json,
    requireRoles: overrides.requireRoles || (async () => ({ id: 7, role: "operations_manager" })),
    getDatabase: () => ({
      operations: {
        getDashboardAnalytics: async (query) => {
          calls.push(query);
          return analytics;
        },
      },
    }),
    readTechnicians: overrides.readTechnicians || (async () => [
      {
        id: "7", name: "Technician", status: "available",
        coverageKeys: Array.from({ length: 30 }, (_, index) => `coverage-${index}`),
        teamRole: "manager", managerTechnicianId: null,
        phone: "0500000000", email: "private@example.test", notes: "private",
      },
      {
        id: "8", name: "Team member", status: "available", coverageKeys: [],
        teamRole: "member", managerTechnicianId: "7",
      },
    ]),
    readInternalAreaClusters: overrides.readInternalAreaClusters || (async () => [
      { areaKey: "riyadh-central", label: "Riyadh Central", arLabel: "وسط الرياض", city: "Riyadh", district: "Central", sortOrder: 1, internal: "private" },
    ]),
    readServiceOrderById: overrides.readServiceOrderById || (async (_env, id) => ({ id: `ORD-${id}`, numericId: id, customerName: "Customer" })),
    now: () => "2026-08-09T13:00:00.000Z",
  });
  return { service, calls };
}

describe("operations read service", () => {
  for (const role of ["technician", "customer_service"]) {
    it(`rejects ${role} from every focused read`, async () => {
      const { service } = createService({ requireRoles: async (_request, _env, roles) => {
        assert.deepEqual(roles, ["admin", "operations_manager"]);
        assert.equal(roles.includes(role), false);
        return null;
      } });
      const request = new Request("https://example.test/api/operations/analytics?dateFrom=2026-08-01&dateTo=2026-08-09");
      assert.equal((await service.getOperationsAnalytics(request, new URL(request.url), {})).status, 403);
      assert.equal((await service.getOperationsReferenceData(request, {})).status, 403);
      assert.equal((await service.getOperationsOrderById(request, "42", {})).status, 403);
    });
  }

  it("rejects analytics ranges beyond 31 days", async () => {
    const { service } = createService();
    const request = new Request("https://example.test/api/operations/analytics?dateFrom=2026-08-01&dateTo=2026-09-01");
    await assert.rejects(
      () => service.getOperationsAnalytics(request, new URL(request.url), {}),
      (error) => error?.status === 400 && /date range/i.test(error.message)
    );
  });

  it("rejects non-allowlisted analytics query fields", async () => {
    const { service } = createService();
    const request = new Request("https://example.test/api/operations/analytics?dateFrom=2026-08-01&dateTo=2026-08-09&search=customer");
    await assert.rejects(
      () => service.getOperationsAnalytics(request, new URL(request.url), {}),
      (error) => error?.status === 400 && /filter/i.test(error.message)
    );
  });

  it("requests only the admin and operations manager roles", async () => {
    let requestedRoles = null;
    const { service } = createService({ requireRoles: async (_request, _env, roles) => {
      requestedRoles = roles;
      return { id: 1, role: "admin" };
    } });
    const request = new Request("https://example.test/api/operations/reference-data");
    assert.equal((await service.getOperationsReferenceData(request, {})).status, 200);
    assert.deepEqual(requestedRoles, ["admin", "operations_manager"]);
  });

  it("delegates normalized aggregate filters and returns only bounded analytics", async () => {
    const { service, calls } = createService();
    const request = new Request("https://example.test/api/operations/analytics?dateFrom=2026-08-01&dateTo=2026-08-09&status=pending,completed&technicianId=unassigned&city=Riyadh&slaRisk=true");
    const response = await service.getOperationsAnalytics(request, new URL(request.url), {});
    assert.equal(response.status, 200);
    assert.deepEqual(calls, [{
      dateFrom: "2026-08-01", dateTo: "2026-08-09", statuses: ["pending", "completed"],
      technicianId: null, unassigned: true, cityValues: ["Riyadh"], slaRisk: true,
    }]);
    assert.equal(response.data.byTechnician.length, 20);
    assert.equal(response.data.byArea.length, 20);
    assert.deepEqual(Object.keys(response.data).sort(), ["byArea", "byDate", "byStatus", "byTechnician", "totals", "updatedAt"]);
    assert.deepEqual(response.data.byTechnician[0], { technicianId: 1, technicianName: "T1", count: 1 });
    assert.deepEqual(response.data.byArea[0], { area: "A1", count: 1 });
    assert.equal("orders" in response.data, false);
  });

  it("returns an actionable 503 instead of a generic 500 when analytics migration is missing", async () => {
    const missingMigrationService = createOperationsReadService({
      json,
      requireRoles: async () => ({ id: 7, role: "operations_manager" }),
      getDatabase: () => ({
        operations: {
          getDashboardAnalytics: async () => {
            const error = new Error("Supabase operations analytics RPC is required");
            error.code = "SUPABASE_OPERATIONS_ANALYTICS_RPC_MISSING";
            error.status = 503;
            throw error;
          },
        },
      }),
    });
    const request = new Request("https://example.test/api/operations/analytics?dateFrom=2026-08-10&dateTo=2026-08-11");
    const response = await missingMigrationService.getOperationsAnalytics(request, new URL(request.url), {});
    assert.equal(response.status, 503);
    assert.equal(response.data.code, "SUPABASE_OPERATIONS_ANALYTICS_RPC_MISSING");
    assert.equal(response.data.migration, "20260809040920_operations_dashboard_analytics.sql");
  });

  it("returns bounded filter-only reference data", async () => {
    const { service } = createService();
    const request = new Request("https://example.test/api/operations/reference-data");
    const response = await service.getOperationsReferenceData(request, {});
    assert.equal(response.status, 200);
    assert.deepEqual(response.data.technicians, [{
      id: "7", name: "Technician", status: "available",
      coverageKeys: Array.from({ length: 20 }, (_, index) => `coverage-${index}`),
      assignmentEligible: true,
    }, {
      id: "8", name: "Team member", status: "available", coverageKeys: [], assignmentEligible: false,
    }]);
    assert.deepEqual(response.data.areas, [{ key: "riyadh-central", label: "Riyadh Central", arLabel: "وسط الرياض", city: "Riyadh", district: "Central" }]);
    assert.equal(response.data.updatedAt, "2026-08-09T13:00:00.000Z");
  });

  it("returns an existing order through the canonical reader", async () => {
    let requestedId = null;
    const { service } = createService({ readServiceOrderById: async (_env, id) => {
      requestedId = id;
      return { id: "ORD-42", numericId: 42, customerName: "Canonical" };
    } });
    const request = new Request("https://example.test/api/operations/orders/ORD-42");
    const response = await service.getOperationsOrderById(request, "ORD-42", {});
    assert.equal(requestedId, 42);
    assert.deepEqual(response, { status: 200, data: { order: { id: "ORD-42", numericId: 42, customerName: "Canonical" } } });
  });

  it("returns 404 when the canonical order reader finds no order", async () => {
    const { service } = createService({ readServiceOrderById: async () => null });
    const request = new Request("https://example.test/api/operations/orders/42");
    assert.deepEqual(await service.getOperationsOrderById(request, "42", {}), {
      status: 404, data: { message: "Order not found" },
    });
  });
});
