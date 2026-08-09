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

describe("operations order list", () => {
  it("passes the validated cursor into the Supabase adapter", async () => {
    const cursor = { sortBy: "customerName", direction: "asc", value: "Alya", id: 42 };
    let received;
    const database = {
      provider: "supabase",
      operations: {
        listServiceOrderRowsForApi: async (options) => {
          received = options;
          return { results: [], total: null, hasMore: false };
        },
      },
    };
    const service = createService({ getDatabase: () => database });
    const token = encodeOperationsCursor(cursor);

    const response = await service.listServiceOrders(
      new Request(`https://api.example.test/api/operations/orders?sortBy=customerName&sortDir=asc&cursor=${encodeURIComponent(token)}`),
      new URL(`https://api.example.test/api/operations/orders?sortBy=customerName&sortDir=asc&cursor=${encodeURIComponent(token)}`),
      {}
    );

    assert.equal(response.status, 200);
    assert.deepEqual(received.cursor, cursor);
  });

  it("limits D1 search fields and ends an exact-count cursor page without a false continuation", async () => {
    const statements = [];
    const cursor = encodeOperationsCursor({
      sortBy: "customerName",
      direction: "asc",
      value: "Alya",
      id: 42,
    });
    const database = {
      prepare(sql) {
        const statement = { sql, bindings: [] };
        statements.push(statement);
        return {
          bind(...bindings) {
            statement.bindings = bindings;
            return {
              first: async () => ({ total: 5 }),
              all: async () => ({ results: [] }),
            };
          },
        };
      },
    };
    const service = createService();
    const url = new URL(
      `https://api.example.test/api/operations/orders?sortBy=customerName&sortDir=asc&cursor=${encodeURIComponent(cursor)}&includeTotal=true&pageSize=2&search=Alya`
    );

    const response = await service.listServiceOrders(new Request(url), url, { DB: database });

    assert.equal(response.status, 200);
    assert.equal(response.data.hasMore, false);
    assert.equal(response.data.nextCursor, null);
    const rowsSql = statements.find((statement) => /SELECT\s+o\.id,/i.test(statement.sql));
    assert.match(rowsSql.sql, /o\.request_number LIKE/);
    assert.match(rowsSql.sql, /o\.external_order_id LIKE/);
    assert.match(rowsSql.sql, /o\.external_work_order_id LIKE/);
    assert.match(rowsSql.sql, /o\.phone LIKE/);
    assert.match(rowsSql.sql, /o\.secondary_phone LIKE/);
    assert.match(rowsSql.sql, /o\.whatsapp_phone LIKE/);
    assert.match(rowsSql.sql, /o\.customer_name LIKE/);
    assert.doesNotMatch(rowsSql.sql, /o\.notes LIKE/);
    assert.doesNotMatch(rowsSql.sql, /o\.city LIKE/);
    assert.deepEqual(rowsSql.bindings.slice(-2), [3, 0]);
  });

  it("emits the exact Supabase effective-date sort value in the next cursor", async () => {
    let receivedOptions;
    const database = {
      provider: "supabase",
      operations: {
        listServiceOrderRowsForApi: async (options) => {
          receivedOptions = options;
          return {
            results: [
              {
                id: 7,
                request_number: "SO-7",
                customer_name: "Customer",
                status: "pending",
                scheduled_date: null,
                preferred_date: "2026-08-09",
                created_at: "2026-08-08T11:00:00.000Z",
                operations_cursor_value: "2026-08-09T00:00:00.000Z",
              },
            ],
            total: null,
            hasMore: true,
          };
        },
        listServiceOrderPhotoRows: async () => ({ results: [] }),
      },
    };
    const service = createService({ getDatabase: () => database });
    const url = new URL("https://api.example.test/api/operations/orders?pageSize=1&sortBy=scheduledDate&sortDir=asc");

    const response = await service.listServiceOrders(new Request(url), url, {});

    assert.equal(response.status, 200);
    assert.equal(receivedOptions.useEffectiveTaskDatePagination, true);
    assert.deepEqual(decodeOperationsCursor(response.data.nextCursor, { by: "scheduledDate", direction: "asc" }), {
      sortBy: "scheduledDate",
      direction: "asc",
      value: "2026-08-09T00:00:00.000Z",
      id: 7,
    });
  });
});
