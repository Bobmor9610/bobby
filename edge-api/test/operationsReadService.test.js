import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { createOperationsReadService } from "../src/services/operationsReadService.js";

function json(data, status) {
  return { data, status };
}

function createService(overrides = {}) {
  const calls = [];
  const service = createOperationsReadService({
    json,
    requireRoles: overrides.requireRoles || (async () => ({ id: 7, role: "operations_manager" })),
    readActiveUser: overrides.readActiveUser || (async () => ({ id: 8, role: "technician" })),
    getDatabase: () => ({
      referenceCatalogs: {
        listActive: async () => overrides.referenceCatalogs || {
          cities: [{ code: "riyadh", regionCode: "central", nameAr: "الرياض", nameEn: "Riyadh", aliases: ["riy"] }],
          orderSources: [{ code: "customer_service", nameAr: "خدمة العملاء", nameEn: "Customer service" }],
          intakeChannels: [{ code: "phone", nameAr: "هاتف", nameEn: "Phone" }],
          importMethods: [{ code: "manual", nameAr: "يدوي", nameEn: "Manual" }],
        },
      },
      operations: { getDashboardAnalytics: async (query) => {
      calls.push(query);
      return overrides.analytics || {
        totals: { orders: 4, devices: 6, completed: 1, canceled: 0, unassigned: 2, slaRisk: 1 },
        byStatus: [{ status: "pending", count: 3 }],
        byDate: [{ date: "2026-08-09", total: 4, actionable: 3, historical: 1, canceled: 0 }],
        byTechnician: Array.from({ length: 25 }, (_, index) => ({ technicianId: index + 1, technicianName: `T${index + 1}`, count: 1, secret: true })),
        byArea: Array.from({ length: 25 }, (_, index) => ({ area: `A${index + 1}`, count: 1, secret: true })),
        orders: [{ id: 99 }],
        updatedAt: "2026-08-09T12:00:00.000Z",
      };
      } },
    }),
    readTechnicians: overrides.readTechnicians || (async () => [{
      id: "7", name: "Technician", status: "available", coverageKeys: ["riyadh"],
      teamRole: "manager", managerTechnicianId: null, phone: "private",
    }]),
    readInternalAreaClusters: overrides.readInternalAreaClusters || (async () => [{
      areaKey: "riyadh-central", label: "Riyadh Central", arLabel: "وسط الرياض",
      city: "Riyadh", district: "Central", internal: "private",
    }]),
    readServiceOrderById: overrides.readServiceOrderById || (async (_env, id) => ({ id: `ORD-${id}`, numericId: id })),
    readOrderControlCapabilities: overrides.readOrderControlCapabilities,
    now: () => "2026-08-09T13:00:00.000Z",
  });
  return { service, calls };
}

describe("operations read service", () => {
  it("rejects technician access to every focused operations read", async () => {
    const { service } = createService({ requireRoles: async (_request, _env, roles) => {
      assert.ok(!roles.includes("technician"));
      return null;
    } });
    const request = new Request("https://example.test/api/operations/analytics?dateFrom=2026-08-01&dateTo=2026-08-09");
    assert.equal((await service.getOperationsAnalytics(request, new URL(request.url), {})).status, 403);
    assert.equal((await service.getOperationsReferenceData(request, {})).status, 403);
    assert.equal((await service.getOperationsOrderById(request, "42", {})).status, 403);
  });

  it("returns 401 when the focused read has no active session", async () => {
    const { service } = createService({
      requireRoles: async () => null,
      readActiveUser: async () => null,
    });
    const request = new Request("https://example.test/api/operations/reference-data");
    assert.deepEqual(await service.getOperationsReferenceData(request, {}), {
      status: 401,
      data: { message: "Authentication required" },
    });
  });

  it("returns 403 for an authenticated user with the wrong workspace role", async () => {
    const { service } = createService({
      requireRoles: async () => null,
      readActiveUser: async () => ({ id: 8, role: "technician" }),
    });
    const request = new Request("https://example.test/api/operations/reference-data");
    assert.deepEqual(await service.getOperationsReferenceData(request, {}), {
      status: 403,
      data: { message: "Operations access required" },
    });
  });

  it("delegates normalized analytics and returns only bounded aggregate fields", async () => {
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
  });

  it("returns a migration-specific 503 when the analytics RPC is unavailable", async () => {
    const service = createOperationsReadService({
      json,
      requireRoles: async () => ({ id: 7, role: "operations_manager" }),
      getDatabase: () => ({ operations: { getDashboardAnalytics: async () => {
        const error = new Error("Supabase operations analytics RPC is required");
        error.code = "SUPABASE_OPERATIONS_ANALYTICS_RPC_MISSING";
        throw error;
      } } }),
    });
    const request = new Request("https://example.test/api/operations/analytics?dateFrom=2026-08-10&dateTo=2026-08-11");
    const response = await service.getOperationsAnalytics(request, new URL(request.url), {});
    assert.equal(response.status, 503);
    assert.equal(response.data.code, "SUPABASE_OPERATIONS_ANALYTICS_RPC_MISSING");
    assert.equal(response.data.migration, "20260809040920_operations_dashboard_analytics.sql");
  });

  it("returns bounded reference-only data", async () => {
    const { service } = createService();
    const response = await service.getOperationsReferenceData(
      new Request("https://example.test/api/operations/reference-data"),
      {}
    );
    assert.equal(response.status, 200);
    assert.deepEqual(response.data.technicians, [{
      id: "7", name: "Technician", status: "available", coverageKeys: ["riyadh"],
      teamRole: "manager", managerTechnicianId: null, assignmentEligible: true,
    }]);
    assert.deepEqual(response.data.areas, [{
      key: "riyadh-central", label: "Riyadh Central", arLabel: "وسط الرياض", city: "Riyadh", district: "Central",
    }]);
    assert.deepEqual(response.data.cities, [{
      code: "riyadh", regionCode: "central", nameAr: "الرياض", nameEn: "Riyadh", aliases: ["riy"],
    }]);
    assert.deepEqual(response.data.orderSources, [{ code: "customer_service", nameAr: "خدمة العملاء", nameEn: "Customer service" }]);
    assert.deepEqual(response.data.intakeChannels, [{ code: "phone", nameAr: "هاتف", nameEn: "Phone" }]);
    assert.deepEqual(response.data.importMethods, [{ code: "manual", nameAr: "يدوي", nameEn: "Manual" }]);
  });

  it("preserves technician team ownership in operations references", async () => {
    const { service } = createService({
      readTechnicians: async () => [{
        id: "70", name: "nadeem ahmed", status: "busy", coverageKeys: ["dammam"],
        teamRole: "member", managerTechnicianId: "36", phone: "private",
      }],
    });
    const response = await service.getOperationsReferenceData(
      new Request("https://example.test/api/operations/reference-data"),
      {}
    );
    assert.deepEqual(response.data.technicians, [{
      id: "70", name: "nadeem ahmed", status: "busy", coverageKeys: ["dammam"],
      teamRole: "member", managerTechnicianId: "36", assignmentEligible: false,
    }]);
  });

  it("lets customer service read order details and catalog filters without the team directory or analytics", async () => {
    const { service } = createService({
      requireRoles: async (_request, _env, roles) => roles.includes("customer_service") ? { id:11,role:"customer_service" } : null,
      readTechnicians: async () => { throw Error("customer service must not read teams"); },
      readInternalAreaClusters: async () => { throw Error("customer service must not read areas"); },
    });
    const request=new Request("https://example.test/api/operations/reference-data");
    const refs=await service.getOperationsReferenceData(request, {});
    assert.equal(refs.status,200);
    assert.equal(refs.data.technicians,undefined);
    assert.equal(refs.data.areas,undefined);
    assert.equal(refs.data.cities[0].code,"riyadh");
    assert.equal((await service.getOperationsOrderById(request,"42",{})).status,200);
    assert.equal((await service.getOperationsAnalytics(request,new URL(request.url),{})).status,403);
  });

  it("returns catalog-only intake references to customer service without leaking technicians", async () => {
    const { service } = createService({ requireRoles: async (_request, _env, roles) => {
      assert.deepEqual(roles, ["admin", "operations_manager", "customer_service"]);
      return { id: 11, role: "customer_service" };
    } });
    const response = await service.getOrderIntakeReferenceData(
      new Request("https://example.test/api/order-intake/reference-data"),
      {}
    );
    assert.equal(response.status, 200);
    assert.deepEqual(Object.keys(response.data).sort(), ["cities", "deviceTypes", "importMethods", "intakeChannels", "orderSources", "updatedAt"]);
    assert.equal(response.data.cities[0].code, "riyadh");
  });

  it("accepts only safe numeric order identifiers through the canonical reader", async () => {
    let requestedId;
    const { service } = createService({ readServiceOrderById: async (_env, id) => {
      requestedId = id;
      return { id: `ORD-${id}` };
    } });
    const request = new Request("https://example.test/api/operations/orders/ORD-42");
    assert.equal((await service.getOperationsOrderById(request, "ORD-42", {})).status, 200);
    assert.equal(requestedId, 42);
    await assert.rejects(() => service.getOperationsOrderById(request, "import-jobs", {}), /Invalid order id/);
  });

  it("projects backend-derived owner controls with the order detail", async () => {
    const actor = { id: 52, role: "admin" };
    const order = { id: "ORD-42", requestNumber: "", externalOrderId: "SO-42", closurePolicy: "provider_otp", status: "scheduled" };
    const { service } = createService({
      requireRoles: async () => actor,
      readServiceOrderById: async () => order,
      readOrderControlCapabilities: async (_env, receivedActor, receivedOrder) => {
        assert.equal(receivedActor, actor);
        assert.equal(receivedOrder, order);
        return ["order.cancel", "order.override_closure"];
      },
    });

    const response = await service.getOperationsOrderById(
      new Request("https://example.test/api/operations/orders/42"),
      "42",
      {}
    );
    assert.deepEqual(response.data, {
      order,
      orderControl: {
        capabilities: ["order.cancel", "order.override_closure"],
        confirmationReference: "SO-42",
      },
    });
  });
});

it('refuses the legacy bulk dashboard to customer service before reading teams or summaries', async () => {
  let reads = 0;
  const service = createOperationsReadService({
    json,
    requireRoles: async (_request, _env, roles) => roles.includes('customer_service') ? { sub: '42', role: 'customer_service' } : null,
    readDashboardSummary: async () => { reads++; return {}; },
    readDashboardServiceOrders: async () => { reads++; return []; },
    readTechnicians: async () => { reads++; return [{ phone: 'private', teamRole: 'member' }]; },
    readServiceTimeStandards: async () => { reads++; return []; },
    readInternalAreaClusters: async () => { reads++; return []; },
  });
  const response = await service.getOperationsDashboard(new Request('https://local.test/api/operations/dashboard?includeOrders=true'), {});
  assert.equal(response.status, 403);
  assert.equal(reads, 0);
});

it('preserves bulk dashboard data for existing authorized operations roles', async () => {
  for (const role of ['admin', 'operations_manager', 'excel_uploader']) {
    const service = createOperationsReadService({
      json,
      requireRoles: async (_request, _env, roles) => roles.includes(role) ? { sub: '42', role } : null,
      readDashboardSummary: async () => ({ total: 1 }),
      readDashboardServiceOrders: async () => [{ id: 'ORD-1' }],
      readTechnicians: async () => [{ id: '7' }],
      readServiceTimeStandards: async () => [], readInternalAreaClusters: async () => [],
    });
    const response = await service.getOperationsDashboard(new Request('https://local.test/api/operations/dashboard?includeOrders=true'), {});
    assert.equal(response.status, 200);
    assert.equal(response.data.technicians.length, 1);
    assert.equal(response.data.orders.length, 1);
  }
});
