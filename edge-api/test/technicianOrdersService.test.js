import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { createServiceOrdersService } from "../src/services/ordersService.js";

function createHarness({ technician, team = [], orderRows = [], exceptionRows = [], detailRow = null, receiptError = null, authenticatedUser = { id: 42, sub: 42, role: "technician" }, activeUser = authenticatedUser }) {
  const calls = [];
  const operations = {
    getTechnicianRowForUser: async () => technician,
    listTeamTechnicianRows: async (id) => (calls.push(["team", id]), { results: team }),
    listServiceOrderRowsForApi: async (options) => (calls.push(["orders", options]), { results: orderRows, hasMore: false }),
    listTechnicianImportedExceptionRows: async (options) => (calls.push(["exceptions", options]), { results: exceptionRows, hasMore: false }),
    listServiceOrderPhotoRows: async () => ({ results: [] }),
    setTechnicianWarehouseReceipt: async (input) => {
      calls.push(["receipt", input]);
      if (receiptError) throw receiptError;
      const previousReceived = Boolean(detailRow?.warehouse_received_at);
      detailRow = {
        ...detailRow,
        warehouse_received_at: input.received ? "2026-08-23T11:00:00.000Z" : null,
        warehouse_received_by_user_id: input.received ? input.managerUserId : null,
      };
      return { changed: previousReceived !== input.received, previousReceived, received: input.received };
    },
  };
  const service = createServiceOrdersService({
    json: (data, status) => ({ data, status }),
    requireRoles: async () => authenticatedUser,
    readActiveUser: async () => activeUser,
    readJson: async (request) => request.json(),
    writeAuditLog: async (_env, _request, entry) => calls.push(["audit", entry]),
    getDatabase: () => ({
      provider: "supabase",
      operations,
      serviceOrders: {
        getById: async (id) => (calls.push(["detail", id]), detailRow),
        updateById: async (id, patch) => {
          calls.push(["update", id, patch]);
          detailRow = { ...detailRow, ...patch };
          return detailRow;
        },
      },
      serviceOrderPhotos: { listByOrderIds: async () => ({ results: [] }) },
    }),
    readInternalAreaClusters: async () => [], readServiceTimeStandards: async () => [],
    mapTechnician: (row) => row, mapOrderStatusLabel: (value) => value,
    readImportedTechnicianAssignment: ({ notes = "" } = {}) => ({
      techId: String(notes).match(/Tech ID:\s*(\S+)/i)?.[1] || "",
      techCode: String(notes).match(/Tech Code:\s*(\S+)/i)?.[1] || "",
    }), readServiceOrderReferenceIds: () => ({}), extractImportReferenceValue: () => "",
    extractExcelStatusFromNotes: () => "", parseJsonArray: () => [],
    deriveOrderAssignmentPresentation: () => ({}), resolveInternalAreaCluster: () => null,
    resolveOrderRegionFields: () => ({}), normalizeDeliveryType: (value) => value,
    normalizeServiceItems: () => [], parseStoredServiceItems: () => [], normalizeAuditLogEntries: () => [],
  });
  return { service, calls };
}

describe("bounded technician order service", () => {
  it("derives manager authority from the actual direct-team hierarchy and forwards filters before pagination", async () => {
    const { service, calls } = createHarness({
      technician: { id: 10, user_id: 42, team_role: "manager", manager_technician_id: null, excel_technician_code: "M-10" },
      team: [{ id: 11, user_id: 43, team_role: "member", manager_technician_id: 10, excel_technician_code: "T-11" }],
    });
    const response = await service.getTechnicianOrders(new Request(
      "https://example.test/api/technician/orders?technicianId=11&search=05&district=Olaya&workQueue=follow-up&operationalDate=2026-08-20&pageSize=50"
    ), {});
    assert.equal(response.status, 200);
    const orderCall = calls.find(([type]) => type === "orders")[1];
    assert.deepEqual(orderCall.filters.technicianIds, [11]);
    assert.equal(orderCall.filters.search, "05");
    assert.equal(orderCall.filters.district, "Olaya");
    assert.equal(orderCall.filters.workQueue, "follow-up");
    assert.deepEqual(orderCall.pagination, { page: 1, pageSize: 51, offset: 0 });
    assert.deepEqual(response.data.pagination, { page: 1, pageSize: 50, hasMore: false });
    assert.equal(response.data.orders.length <= 50, true);
    assert.equal(calls.some(([type]) => type === "exceptions"), true);
  });

  it("returns 403 before reads for an outside-team technician", async () => {
    const { service, calls } = createHarness({
      technician: { id: 10, user_id: 42, team_role: "manager", manager_technician_id: null },
      team: [{ id: 11, team_role: "member", manager_technician_id: 10 }],
    });
    const response = await service.getTechnicianOrders(new Request(
      "https://example.test/api/technician/orders?technicianId=99"
    ), {});
    assert.equal(response.status, 403);
    assert.equal(calls.some(([type]) => type === "orders"), false);
  });

  it("rejects offsets beyond the bounded 1000-row exception merge window", async () => {
    const { service, calls } = createHarness({ technician: { id: 12, team_role: "member", manager_technician_id: 10 } });
    const response = await service.getTechnicianOrders(new Request(
      "https://example.test/api/technician/orders?page=11&pageSize=100"
    ), {});
    assert.equal(response.status, 400);
    assert.equal(calls.some(([type]) => type === "orders"), false);
  });

  it("treats legacy profiles without an explicit manager role as ordinary self-scoped technicians", async () => {
    const { service, calls } = createHarness({ technician: { id: 12, user_id: 42, excel_technician_code: "T-12" } });
    const response = await service.getTechnicianOrders(new Request("https://example.test/api/technician/orders"), {});
    assert.equal(response.status, 200);
    assert.equal(response.data.isRegionalLead, false);
    assert.equal(calls.some(([type]) => type === "team"), false);
    assert.deepEqual(calls.find(([type]) => type === "orders")[1].filters.technicianIds, [12]);
  });

  it("deduplicates the bounded imported merge and never returns more than pageSize", async () => {
    const mainRows = Array.from({ length: 60 }, (_, index) => ({ id: 200 - index, status: "scheduled" }));
    const exceptionRows = Array.from({ length: 60 }, (_, index) => ({
      id: 170 - index, status: "scheduled", notes: "Tech ID: T-12",
    }));
    const { service } = createHarness({
      technician: { id: 12, user_id: 42, team_role: "member", manager_technician_id: 10, excel_technician_code: "T-12" },
      orderRows: mainRows,
      exceptionRows,
    });
    const response = await service.getTechnicianOrders(new Request(
      "https://example.test/api/technician/orders?pageSize=50"
    ), {});
    assert.equal(response.status, 200);
    assert.equal(response.data.orders.length, 50);
    assert.equal(new Set(response.data.orders.map((order) => order.id)).size, 50);
    assert.equal(response.data.pagination.hasMore, true);
  });

  it("returns an empty assigned-team page without adapter reads when a manager has no direct members", async () => {
    const { service, calls } = createHarness({
      technician: { id: 10, user_id: 42, team_role: "manager", manager_technician_id: null, excel_technician_code: "M-10" },
      team: [],
    });
    const response = await service.getTechnicianOrders(new Request(
      "https://example.test/api/technician/orders?assignmentState=assigned_to_team&includeCompleted=true&pageSize=50"
    ), {});
    assert.equal(response.status, 200);
    assert.deepEqual(response.data.orders, []);
    assert.deepEqual(response.data.completedOrders, []);
    assert.deepEqual(response.data.pagination, { page: 1, pageSize: 50, hasMore: false });
    assert.deepEqual(response.data.completedPagination, { page: 1, pageSize: 50, hasMore: false });
    assert.equal(calls.some(([type]) => ["orders", "exceptions"].includes(type)), false);
  });
});

describe("scoped technician order detail", () => {
  it("allows a technician to read one exactly assigned order", async () => {
    const { service, calls } = createHarness({
      technician: { id: 12, user_id: 42, team_role: "member", manager_technician_id: 10 },
      detailRow: { id: 91, technician_id: 12, status: "scheduled" },
    });
    const response = await service.getTechnicianOrderById(new Request("https://example.test/api/technician/orders/91"), "91", {});
    assert.equal(response.status, 200);
    assert.equal(response.data.order.id, "ORD-91");
    assert.deepEqual(calls.filter(([type]) => type === "detail"), [["detail", 91]]);
    assert.equal(calls.some(([type]) => type === "orders"), false);
  });

  it("allows a top-level manager to read a direct team order but denies cross-team ownership", async () => {
    const allowed = createHarness({
      technician: { id: 10, user_id: 42, team_role: "manager", manager_technician_id: null },
      team: [{ id: 11, manager_technician_id: 10 }],
      detailRow: { id: 92, technician_id: 11, status: "scheduled" },
    });
    assert.equal((await allowed.service.getTechnicianOrderById(new Request("https://example.test/api/technician/orders/92"), "92", {})).status, 200);

    const denied = createHarness({
      technician: { id: 10, user_id: 42, team_role: "manager", manager_technician_id: null },
      team: [{ id: 11, manager_technician_id: 10 }],
      detailRow: { id: 93, technician_id: 99, status: "scheduled" },
    });
    assert.equal((await denied.service.getTechnicianOrderById(new Request("https://example.test/api/technician/orders/93"), "93", {})).status, 403);
  });

  it("authorizes only matching imported return exceptions in the authenticated scope", async () => {
    const matching = createHarness({
      technician: { id: 12, user_id: 42, excel_technician_code: "T-12" },
      detailRow: { id: 94, technician_id: null, status: "return_request", notes: "Tech ID: T-12" },
    });
    assert.equal((await matching.service.getTechnicianOrderById(new Request("https://example.test/api/technician/orders/94"), "94", {})).status, 200);

    const nonException = createHarness({
      technician: { id: 12, user_id: 42, excel_technician_code: "T-12" },
      detailRow: { id: 95, technician_id: null, status: "scheduled", notes: "Tech ID: T-12" },
    });
    assert.equal((await nonException.service.getTechnicianOrderById(new Request("https://example.test/api/technician/orders/95"), "95", {})).status, 403);
  });

  it("returns 400 before reads, 404 for an absent exact ID, and 403 without auth", async () => {
    const malformed = createHarness({ technician: { id: 12 } });
    assert.equal((await malformed.service.getTechnicianOrderById(new Request("https://example.test/api/technician/orders/nope"), "nope", {})).status, 400);
    assert.equal(malformed.calls.length, 0);

    const absent = createHarness({ technician: { id: 12, user_id: 42 }, detailRow: null });
    assert.equal((await absent.service.getTechnicianOrderById(new Request("https://example.test/api/technician/orders/999"), "999", {})).status, 404);

    const unauthenticated = createHarness({ technician: { id: 12 }, authenticatedUser: null, activeUser: null });
    assert.equal((await unauthenticated.service.getTechnicianOrderById(new Request("https://example.test/api/technician/orders/1"), "1", {})).status, 401);
    assert.equal(unauthenticated.calls.length, 0);

    const wrongRole = createHarness({ technician: { id: 12 }, authenticatedUser: null, activeUser: { id: 42, sub: 42, role: "customer_service" } });
    assert.equal((await wrongRole.service.getTechnicianOrderById(new Request("https://example.test/api/technician/orders/1"), "1", {})).status, 403);
    assert.equal(wrongRole.calls.length, 0);
  });
});

describe("technician manager warehouse receipt", () => {
  it("persists a team-scoped receipt with the authenticated manager identity", async () => {
    const { service, calls } = createHarness({
      technician: { id: 10, user_id: 42, team_role: "manager", manager_technician_id: null },
      team: [{ id: 11, manager_technician_id: 10 }],
      detailRow: { id: 96, technician_id: 11, status: "scheduled", audit_log_json: "[]" },
    });

    const response = await service.updateTechnicianWarehouseReceipt(new Request(
      "https://example.test/api/technician/orders/96/warehouse-receipt",
      { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ received: true }) },
    ), "96", {});

    assert.equal(response.status, 200);
    const receipt = calls.find(([type]) => type === "receipt");
    assert.deepEqual(receipt[1], { orderId: 96, managerUserId: 42, received: true });
    assert.equal(calls.some(([type]) => type === "audit"), true);

    const undone = await service.updateTechnicianWarehouseReceipt(new Request(
      "https://example.test/api/technician/orders/96/warehouse-receipt",
      { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ received: false }) },
    ), "96", {});
    assert.equal(undone.status, 200);
    assert.equal(undone.data.order.warehouseReceivedAt, null);
  });

  it("denies an ordinary technician before changing warehouse state", async () => {
    const { service, calls } = createHarness({
      technician: { id: 12, user_id: 42, team_role: "member", manager_technician_id: 10 },
      detailRow: { id: 97, technician_id: 12, status: "scheduled" },
    });

    const response = await service.updateTechnicianWarehouseReceipt(new Request(
      "https://example.test/api/technician/orders/97/warehouse-receipt",
      { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ received: true }) },
    ), "97", {});

    assert.equal(response.status, 403);
    assert.equal(calls.some(([type]) => type === "receipt"), false);
  });

  it("maps an atomic cross-team rejection without writing an audit", async () => {
    const { service, calls } = createHarness({
      technician: { id: 10, user_id: 42, team_role: "manager", manager_technician_id: null },
      detailRow: { id: 98, technician_id: 99, status: "scheduled" },
      receiptError: new Error("Order access denied"),
    });
    const response = await service.updateTechnicianWarehouseReceipt(new Request(
      "https://example.test/api/technician/orders/98/warehouse-receipt",
      { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ received: true }) },
    ), "98", {});
    assert.equal(response.status, 403);
    assert.equal(calls.some(([type]) => type === "audit"), false);
  });
});
