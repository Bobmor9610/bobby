import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { createServiceOrdersService } from "../src/services/ordersService.js";
import { decodeOperationsCursor, encodeOperationsCursor } from "../src/services/operationsReadContract.js";

function createService(overrides = {}) {
  return createServiceOrdersService({
    json: (data, status) => ({ data, status }),
    requireRoles: async () => ({ id: 7, role: "operations_manager" }),
    readInternalAreaClusters: async () => [],
    readServiceOrderReferenceIds: () => ({}),
    readImportedTechnicianAssignment: () => ({}),
    parseJsonArray: () => [],
    deriveOrderAssignmentPresentation: () => ({}),
    extractImportReferenceValue: () => "",
    resolveInternalAreaCluster: () => ({}),
    extractExcelStatusFromNotes: () => "",
    normalizeDeliveryType: (value) => value || "standard",
    normalizeServiceItems: (value) => value,
    getDatabase: () => ({ provider: "d1" }),
    ...overrides,
  });
}

describe("focused operations order list", () => {
  it("uses a bounded flat count-free default only on the operations route", async () => {
    let received;
    const database = { provider: "supabase", operations: {
      listServiceOrderRowsForApi: async (options) => {
        received = options;
        return { results: [], total: null, hasMore: false };
      },
    } };
    const service = createService({ getDatabase: () => database });
    const url = new URL("https://api.example.test/api/operations/orders");
    const response = await service.listServiceOrders(new Request(url), url, {});
    assert.equal(received.pagination.pageSize, 50);
    assert.equal(received.includeTotal, false);
    assert.deepEqual(Object.keys(response.data).sort(), [
      "currentUser", "filters", "hasMore", "items", "nextCursor", "orders", "page", "pageSize",
      "sort", "total", "totalExact", "totalPages",
    ]);
    assert.equal(response.data.total, null);
    assert.equal(response.data.pageSize, 50);
  });

  it("preserves the established legacy /api/orders pagination contract", async () => {
    let received;
    const database = { provider: "supabase", operations: {
      listServiceOrderRowsForApi: async (options) => {
        received = options;
        return { results: [], total: 0, hasMore: false };
      },
    } };
    const service = createService({ getDatabase: () => database });
    const url = new URL("https://api.example.test/api/orders");
    const response = await service.listServiceOrders(new Request(url), url, {});
    assert.equal(received.includeTotal, true);
    assert.equal(response.data.totalExact, true);
  });

  it("passes expanded city aliases, unassigned SLA prefix search and cursor before pagination", async () => {
    let received;
    const database = { provider: "supabase", operations: {
      listServiceOrderRowsForApi: async (options) => {
        received = options;
        return { results: [], total: null, hasMore: false };
      },
    } };
    const coverage = new Map([
      ["east", { key: "east", type: "region" }],
      ["dammam", { key: "dammam", type: "city", ar: "الدمام", en: "Dammam", aliases: ["dammam"] }],
      ["khobar", { key: "khobar", type: "city", ar: "الخبر", en: "Khobar", aliases: ["khobar"] }],
    ]);
    const service = createService({
      getDatabase: () => database,
      getTechnicianCoverageByKey: (value) => coverage.get(String(value || "").toLowerCase()) || null,
      technicianCoverageRegionMembers: { east: ["dammam", "khobar"] },
    });
    const cursor = encodeOperationsCursor({ sortBy: "customerName", direction: "asc", value: "Alya", id: 42 });
    const url = new URL(`https://api.example.test/api/operations/orders?city=east&technicianId=unassigned&slaRisk=true&search=SO-42&sortBy=customerName&sortDir=asc&cursor=${encodeURIComponent(cursor)}`);
    const response = await service.listServiceOrders(new Request(url), url, {});
    assert.equal(response.status, 200);
    assert.deepEqual(received.filters.cityValues, ["الدمام", "Dammam", "dammam", "الخبر", "Khobar", "khobar"]);
    assert.equal(received.filters.technicianId, "unassigned");
    assert.equal(received.filters.slaRisk, true);
    assert.equal(received.filters.search, "SO-42");
    assert.deepEqual(received.cursor, { sortBy: "customerName", direction: "asc", value: "Alya", id: 42 });
  });

  it("applies unassigned SLA and approved prefix-only search before D1 pagination", async () => {
    let received;
    const service = createService({ getDatabase: () => ({
      provider: "d1",
      operations: {
        listServiceOrderRowsForD1: async (options) => {
          received = options;
          return { results: [], total: null, hasMore: false };
        },
      },
    }) });
    const url = new URL("https://api.example.test/api/operations/orders?technicianId=unassigned&slaRisk=true&search=SO%2C42");
    const response = await service.listServiceOrders(new Request(url), url, {});
    assert.equal(response.status, 200);
    assert.match(received.queryWhere.sql, /o\.technician_id IS NULL/);
    assert.match(received.queryWhere.sql, /o\.status IN \('delayed', 'suspended'\)/);
    assert.match(received.queryWhere.sql, /o\.request_number LIKE \? ESCAPE/);
    assert.match(received.queryWhere.sql, /o\.secondary_phone LIKE \? ESCAPE/);
    assert.doesNotMatch(received.queryWhere.sql, /o\.notes LIKE \? ESCAPE/);
    assert.deepEqual(received.queryWhere.bindings.slice(0, 7), Array(7).fill("SO,42%"));
  });

  for (const [direction, expectedOrder, expectedComparator] of [
    ["asc", "o.customer_name ASC, o.id ASC", "o.id > ?"],
    ["desc", "o.customer_name DESC, o.id DESC", "o.id < ?"],
  ]) {
    it(`keeps D1 ${direction} cursor ties stable and directionally consistent`, async () => {
      let received;
      const service = createService({ getDatabase: () => ({
        provider: "d1",
        operations: {
          listServiceOrderRowsForD1: async (options) => {
            received = options;
            return { results: [], total: null, hasMore: false };
          },
        },
      }) });
      const cursor = encodeOperationsCursor({ sortBy: "customerName", direction, value: "Alya", id: 42 });
      const url = new URL(`https://api.example.test/api/operations/orders?sortBy=customerName&sortDir=${direction}&cursor=${encodeURIComponent(cursor)}`);
      const response = await service.listServiceOrders(new Request(url), url, {});
      assert.equal(response.status, 200);
      assert.match(received.sort.sql, new RegExp(expectedOrder.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")));
      assert.match(received.queryWhere.sql, new RegExp(expectedComparator.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")));
      assert.deepEqual(received.queryWhere.bindings, ["Alya", "Alya", 42]);
    });
  }

  it("uses the effective scheduled task date for persistence and next cursor", async () => {
    let received;
    const database = { provider: "supabase", operations: {
      listServiceOrderRowsForApi: async (options) => {
        received = options;
        return { results: [{
          id: 7, request_number: "SO-7", customer_name: "Customer", status: "pending",
          preferred_date: "2026-08-09", created_at: "2026-08-08T11:00:00.000Z",
          operations_cursor_value: "2026-08-09T00:00:00.000Z",
        }], total: null, hasMore: true };
      },
      listServiceOrderPhotoRows: async () => ({ results: [] }),
    } };
    const service = createService({ getDatabase: () => database });
    const url = new URL("https://api.example.test/api/operations/orders?pageSize=1&sortBy=scheduledDate&sortDir=asc");
    const response = await service.listServiceOrders(new Request(url), url, {});
    assert.equal(received.useEffectiveTaskDatePagination, true);
    assert.deepEqual(decodeOperationsCursor(response.data.nextCursor, { by: "scheduledDate", direction: "asc" }), {
      sortBy: "scheduledDate", direction: "asc", value: "2026-08-09T00:00:00.000Z", id: 7,
    });
  });
});
