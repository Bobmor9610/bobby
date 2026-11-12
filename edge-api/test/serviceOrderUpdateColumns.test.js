import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { PRODUCTION_SERVICE_ORDER_COLUMNS } from "./fixtures/productionServiceOrderColumns.js";

// PUT /api/operations/orders/:id reads the existing order with raw SQL through the
// SQL-compat binding (execute_compat). A column that Production lacks fails every
// scheduling and field edit, so the selected columns must exist in Production.
describe("service order update read", () => {
  it("selects only columns that exist in Production service_orders", () => {
    const source = readFileSync(new URL("../src/services/applicationService.js", import.meta.url), "utf8");
    const start = source.indexOf("async function updateServiceOrder(");
    assert.ok(start > 0, "updateServiceOrder exists");
    const match = source.slice(start).match(/SELECT([\s\S]*?)FROM service_orders\s+WHERE id = \?/);
    assert.ok(match, "existing-order SELECT found");
    const columns = match[1].split(",").map((part) => part.trim()).filter(Boolean);
    assert.ok(columns.length > 40);
    const known = new Set(PRODUCTION_SERVICE_ORDER_COLUMNS);
    assert.deepEqual(columns.filter((column) => !known.has(column)), []);
  });
});
