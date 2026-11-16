import assert from "node:assert/strict";
import test from "node:test";
import { createZamilClosureSimulator, ZAMIL_SIMULATOR_OTP, ZAMIL_SIMULATOR_WORK_ORDERS } from "../../workers/zamil-simulator-staging/src/simulator.js";
import { createZamilOrderSourceEngine } from "../src/sync/sources/zamil/zamilOrderSourceEngine.js";

// The Staging simulator must answer single-order reads with a complete synthetic record so
// Staging can smoke-test captured ingest, archive restore and reference correction, not only closure.
const today = () => "2026-11-20";
const call = (sim, path, init = {}) => sim.handle(new Request(`https://zamil-simulator.internal${path}`, {
  ...init, headers: { authorization: "Bearer simulator", ...(init.body ? { "content-type": "application/json" } : {}) },
}));
const mapper = createZamilOrderSourceEngine({ requestZamil: () => { throw new Error("pure mapping only"); } });

test("every known work order reads as a complete, mappable synthetic record", async () => {
  const sim = createZamilClosureSimulator({ today });
  for (const id of Object.values(ZAMIL_SIMULATOR_WORK_ORDERS)) {
    const response = await call(sim, `/installation-teams/work-orders/${id}`);
    assert.equal(response.status, 200);
    assert.equal(response.headers.get("x-zamil-simulator"), "1");
    const { workOrder } = await response.json();
    assert.equal(workOrder.id, id);
    assert.equal(workOrder.salesOrder.id, String(BigInt(id) + 100n));
    assert.equal(workOrder.selectedInstallationDate, "2026-11-20");
    const mapped = mapper.mapRecordToImportOrder(workOrder, {});
    assert.equal(mapped.error, undefined, `${id}: ${mapped.error}`);
    assert.equal(String(mapped.soId), workOrder.salesOrder.id);
    assert.ok(mapped.customerName && mapped.phone && mapped.city);
  }
});

test("closure behaviour is unchanged", async () => {
  const sim = createZamilClosureSimulator({ today });
  const id = ZAMIL_SIMULATOR_WORK_ORDERS.normal;
  assert.equal((await call(sim, `/installation-teams/work-orders/${id}/change-status`, { method: "POST", body: JSON.stringify({ status: "installed" }) })).status, 200);
  assert.equal((await call(sim, `/installation-teams/work-orders/${id}/verify-installation-otp`, { method: "POST", body: JSON.stringify({ otp: "000000" }) })).status, 422);
  const done = await call(sim, `/installation-teams/work-orders/${id}/verify-installation-otp`, { method: "POST", body: JSON.stringify({ otp: ZAMIL_SIMULATOR_OTP }) });
  assert.equal(done.status, 200);
  assert.equal((await done.json()).workOrder.status, "completed");
  assert.equal((await call(sim, `/installation-teams/work-orders/990000000099`)).status, 404);
});
