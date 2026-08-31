import assert from "node:assert/strict";
import { test } from "node:test";
import {
  decodeOperationsCursor,
  encodeOperationsCursor,
  getOrderCursorTuple,
  readAnalyticsQuery,
  readOperationsListQuery,
} from "../src/services/operationsReadContract.js";

test("operations list query defaults to 50, caps pages, and requires a submitted search", () => {
  const ordinary = readOperationsListQuery(new URL(
    "https://example.test/api/operations/orders?dateFrom=2026-08-09&dateTo=2026-08-09"
  ));
  assert.equal(ordinary.pagination.pageSize, 50);
  assert.equal(ordinary.includeTotal, false);

  const capped = readOperationsListQuery(new URL(
    "https://example.test/api/operations/orders?page=1&pageSize=500&search=SO-42"
  ));
  assert.equal(capped.pagination.pageSize, 100);
  assert.equal(capped.filters.search, "SO-42");
  assert.throws(
    () => readOperationsListQuery(new URL("https://example.test/api/operations/orders?search=x")),
    /Invalid search/
  );
});

test("operations cursors preserve stable tied rows and reject mismatched cursors", () => {
  const cursor = encodeOperationsCursor({
    sortBy: "scheduledDate",
    direction: "asc",
    value: "2026-08-09T00:00:00.000Z",
    id: 42,
  });
  assert.deepEqual(decodeOperationsCursor(cursor, { by: "scheduledDate", direction: "asc" }), {
    sortBy: "scheduledDate",
    direction: "asc",
    value: "2026-08-09T00:00:00.000Z",
    id: 42,
  });
  assert.throws(
    () => decodeOperationsCursor(cursor, { by: "scheduledDate", direction: "desc" }),
    /Invalid cursor/
  );
});

test("operations list query carries unassigned SLA prefix and cursor filters", () => {
  const token = encodeOperationsCursor({ sortBy: "customerName", direction: "asc", value: "Alya", id: 42 });
  const query = readOperationsListQuery(new URL(
    `https://example.test/api/operations/orders?technicianId=unassigned&slaRisk=true&city=east&search=SO-42&sortBy=customerName&sortDir=asc&cursor=${encodeURIComponent(token)}`
  ));
  assert.equal(query.filters.technicianId, "unassigned");
  assert.equal(query.filters.slaRisk, true);
  assert.equal(query.filters.city, "east");
  assert.equal(query.filters.search, "SO-42");
  assert.deepEqual(query.cursor, { sortBy: "customerName", direction: "asc", value: "Alya", id: 42 });
  assert.deepEqual(getOrderCursorTuple({ id: 42, customer_name: "Alya" }, query.sort), {
    sortBy: "customerName", direction: "asc", value: "Alya", id: 42,
  });
});

test("scheduled date pages after page one require a cursor", () => {
  assert.throws(
    () => readOperationsListQuery(new URL("https://example.test/api/operations/orders?page=2")),
    /Cursor required/
  );
});

test("operations list accepts bounded multi-select order filters", () => {
  const query = readOperationsListQuery(new URL(
    "https://example.test/api/operations/orders?status=pending,scheduled&cities=Riyadh,Jeddah&technicianIds=7,9&acTypes=split,window&sources=zamil,customer_service&importMethods=manual&warehouseReceipt=not_received"
  ));
  assert.equal(query.filters.status, "pending,scheduled");
  assert.deepEqual(query.filters.cityValues, ["Riyadh", "Jeddah"]);
  assert.deepEqual(query.filters.technicianIds, [7, 9]);
  assert.deepEqual(query.filters.acTypes, ["split", "window"]);
  assert.deepEqual(query.filters.sources, ["zamil", "customer_service"]);
  assert.deepEqual(query.filters.importMethods, ["manual"]);
  assert.equal(query.filters.warehouseReceipt, "not_received");
});

test("operations list rejects unsafe or oversized import-method filters", () => {
  assert.throws(
    () => readOperationsListQuery(new URL("https://example.test/api/operations/orders?importMethods=manual,*")),
    /Invalid importMethods/
  );
  assert.throws(
    () => readOperationsListQuery(new URL(`https://example.test/api/operations/orders?importMethods=${Array.from({ length: 13 }, (_, index) => `method_${index}`).join(",")}`)),
    /Invalid importMethods/
  );
});

test("analytics queries are bounded to 31 calendar days", () => {
  assert.deepEqual(readAnalyticsQuery(new URL(
    "https://example.test/api/operations/analytics?dateFrom=2026-08-09&dateTo=2026-09-08&status=pending"
  )), {
    dateFrom: "2026-08-09",
    dateTo: "2026-09-08",
    statuses: ["pending"],
    technicianId: null,
    unassigned: false,
    city: "",
    slaRisk: false,
  });
  assert.throws(
    () => readAnalyticsQuery(new URL(
      "https://example.test/api/operations/analytics?dateFrom=2026-08-09&dateTo=2026-09-09"
    )),
    /Invalid date range/
  );
});
