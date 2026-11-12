import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { describe, it } from "node:test";

// Owner decision 2026-11-12: a Zamil order's appointment date is owned by Zamil. The order
// update route must refuse a local date change for every role (operations, customer service,
// admin), after reading the order's domain and before any write. The helper's behaviour is
// covered in orderControlPolicy.test.js; this test pins the route wiring.
const applicationUrl = new URL("../src/services/applicationService.js", import.meta.url);

function routeSource(source) {
  const start = source.indexOf("async function updateServiceOrder(");
  const end = source.indexOf("function isComplaintWorkflowPatch(", start + 1);
  assert.notEqual(start, -1);
  assert.notEqual(end, -1);
  return source.slice(start, end);
}

describe("Zamil appointment ownership in the order update route", () => {
  it("reads the order domain and refuses a local Zamil date change before any write", async () => {
    const route = routeSource(await readFile(applicationUrl, "utf8"));
    assert.match(route, /service_items_json, closure_policy, order_source_code, project_id\s+FROM service_orders/);
    const read = route.indexOf("FROM service_orders");
    const guard = route.indexOf("findZamilOrderDateChange(existing, body)");
    const refusal = route.indexOf('code: "ZAMIL_DATE_SOURCE_OWNED"');
    assert.ok(read > 0 && guard > read, "the guard runs after the order is read");
    assert.ok(refusal > guard, "the guard returns ZAMIL_DATE_SOURCE_OWNED");
    for (const writer of ["env.DB.prepare(\n      `UPDATE", "UPDATE service_orders", "updateSupabase", ".updateById("]) {
      const write = route.indexOf(writer, read);
      if (write !== -1) assert.ok(write > refusal, `${writer} must come after the Zamil date refusal`);
    }
    // The guard is not limited to one role or to the dedicated scheduling update.
    const guardLine = route.slice(guard - 60, guard + 60);
    assert.doesNotMatch(guardLine, /isOperationsManager|isCustomerService|schedulingUpdate/);
  });

  it("lets operations and customer service use the dedicated scheduling update, never technicians", async () => {
    const route = routeSource(await readFile(applicationUrl, "utf8"));
    assert.match(route, /const schedulingUpdate = \(isOperationsManager \|\| isCustomerService\) && isDedicatedSchedulingUpdate\(body\);/);
    assert.match(route, /const isOperationsManager = actor\.role === "operations_manager" \|\| isAdmin;/);
    assert.match(route, /Technicians can only update the client signature from this endpoint/);
  });
});
