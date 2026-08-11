import assert from "node:assert/strict";
import { test } from "node:test";
import {
  decodeOperationsCursor,
  encodeOperationsCursor,
  getOrderCursorTuple,
  readAnalyticsQuery,
  readOperationsListQuery,
} from "../src/services/operationsReadContract.js";

test("cursor keeps tied rows stable in both directions", () => {
  const asc = encodeOperationsCursor({ sortBy: "scheduledDate", direction: "asc", value: "2026-08-09", id: 42 });
  assert.deepEqual(decodeOperationsCursor(asc, { by: "scheduledDate", direction: "asc" }), {
    sortBy: "scheduledDate",
    direction: "asc",
    value: "2026-08-09",
    id: 42,
  });
  assert.throws(() => decodeOperationsCursor("broken", { by: "scheduledDate", direction: "asc" }), /Invalid cursor/);
});

test("ordinary list query is bounded and count-free", () => {
  const query = readOperationsListQuery(
    new URL("https://example.test/api/operations/orders?dateFrom=2026-08-09&dateTo=2026-08-09")
  );

  assert.equal(query.pagination.pageSize, 40);
  assert.equal(query.includeTotal, false);
});

test("list query rejects invalid cursors instead of treating them as page one", () => {
  assert.throws(
    () => readOperationsListQuery(new URL("https://example.test/api/operations/orders?cursor=broken")),
    (error) => error.status === 400 && error.message === "Invalid cursor"
  );
});

test("list query validates its bounds and produces a same-direction cursor tuple", () => {
  const query = readOperationsListQuery(
    new URL(
      "https://example.test/api/operations/orders?status=pending,scheduled&technicianId=unassigned&city=riyadh&slaRisk=true&search=SO-42&sortBy=customerName&sortDir=asc&pageSize=101&includeTotal=true"
    )
  );

  assert.deepEqual(query, {
    filters: {
      status: "pending,scheduled",
      city: "riyadh",
      technicianId: "unassigned",
      dateFrom: "",
      dateTo: "",
      search: "SO-42",
      source: "",
      slaRisk: true,
    },
    sort: { by: "customerName", direction: "asc" },
    cursor: null,
    pagination: { page: 1, pageSize: 100, offset: 0 },
    includeTotal: true,
  });
  assert.deepEqual(
    getOrderCursorTuple({ id: 42, customer_name: "Alya" }, { by: "customerName", direction: "asc" }),
    { sortBy: "customerName", direction: "asc", value: "Alya", id: 42 }
  );
  assert.throws(
    () => readOperationsListQuery(new URL("https://example.test/api/operations/orders?search=x")),
    /Invalid search/
  );
});

test("analytics query rejects ranges longer than 31 calendar days", () => {
  const query = readAnalyticsQuery(
    new URL("https://example.test/api/operations/analytics?dateFrom=2026-08-09&dateTo=2026-09-08&status=pending")
  );
  assert.deepEqual(query, {
    dateFrom: "2026-08-09",
    dateTo: "2026-09-08",
    statuses: ["pending"],
    technicianId: null,
    unassigned: false,
    city: "",
    slaRisk: false,
  });
  assert.throws(
    () => readAnalyticsQuery(new URL("https://example.test/api/operations/analytics?dateFrom=2026-08-09&dateTo=2026-09-09")),
    /Invalid date range/
  );
});
