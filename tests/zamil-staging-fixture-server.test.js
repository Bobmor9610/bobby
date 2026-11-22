import assert from "node:assert/strict";
import fs from "node:fs";
import test, { describe, it } from "node:test";
import {
  buildSyntheticWorkOrder,
  matchesSyntheticListQuery,
} from "../scripts/zamil-staging-fixture-server.mjs";

test("synthetic Zamil fixture is old-created but scheduled for today", () => {
  const order = buildSyntheticWorkOrder({ status: "Scheduled", today: "2026-08-31" });
  assert.equal(order.id, "990000000001");
  assert.equal(order.selectedInstallationDate, "2026-08-31");
  assert.equal(order.createdAt.format, "28-08-2026 09:00");
  assert.equal(order.statusText, "Scheduled");
});

test("terminal fixture disappears from recent and active lists but remains addressable by WO", () => {
  const completed = buildSyntheticWorkOrder({ status: "Completed", today: "2026-08-31" });
  assert.equal(
    matchesSyntheticListQuery(completed, new URLSearchParams("from=2026-08-30&to=2026-08-31")),
    false,
  );
  assert.equal(
    matchesSyntheticListQuery(completed, new URLSearchParams("statuses%5B%5D=scheduled")),
    false,
  );
});

test("Staging runner services are isolated to the fixture and Staging-only paths", () => {
  const fixtureUnit = fs.readFileSync(
    new URL("../ops/systemd/tarkeeb-zamil-fixture-staging.service", import.meta.url),
    "utf8",
  );
  const runnerUnit = fs.readFileSync(
    new URL("../ops/systemd/tarkeeb-zamil-runner-staging.service", import.meta.url),
    "utf8",
  );
  assert.match(fixtureUnit, /ZAMIL_STAGING_FIXTURE_HOST=127\.0\.0\.1/);
  assert.match(fixtureUnit, /WorkingDirectory=\/opt\/tarkeeb-pro-staging/);
  assert.match(runnerUnit, /EnvironmentFile=\/etc\/tarkeeb-zamil-runner-staging\/runner\.env/);
  assert.match(runnerUnit, /Requires=tarkeeb-zamil-fixture-staging\.service/);
  assert.doesNotMatch(`${fixtureUnit}\n${runnerUnit}`, /api\.kumeelalnahab\.com|ebpdlfweiojtqwrragzc/);
});

describe("scale mode", () => {
  it("builds deterministic synthetic orders outside the default and real ID ranges", async () => {
    const { buildScaledWorkOrders, SCALE_ID_BASE } = await import("../scripts/zamil-staging-fixture-server.mjs");
    const a = buildScaledWorkOrders({ count: 12, today: "2026-11-21" });
    const b = buildScaledWorkOrders({ count: 12, today: "2026-11-21" });
    assert.deepEqual(a, b);
    assert.equal(a.length, 12);
    assert.equal(new Set(a.map((order) => order.id)).size, 12);
    assert.ok(a.every((order) => Number(order.id) >= SCALE_ID_BASE));
    assert.equal(buildScaledWorkOrders({ count: 999999 }).length, 20000);
  });

  it("variant 2 completes part of the scheduled orders and changes nothing else", async () => {
    const { buildScaledWorkOrders } = await import("../scripts/zamil-staging-fixture-server.mjs");
    const v1 = buildScaledWorkOrders({ count: 600, today: "2026-11-21", variant: 1 });
    const v2 = buildScaledWorkOrders({ count: 600, today: "2026-11-21", variant: 2 });
    const changed = v1.filter((order, index) => order.statusText !== v2[index].statusText);
    assert.ok(changed.length > 0);
    assert.ok(changed.every((order, i) => order.statusText === "Scheduled"));
    assert.ok(v2.filter((order, index) => order.statusText !== v1[index].statusText).every((order) => order.statusText === "Completed"));
  });

  it("serves pages and single orders over loopback", async () => {
    const { createFixtureServer } = await import("../scripts/zamil-staging-fixture-server.mjs");
    const server = createFixtureServer({ stateFile: "/nonexistent", scale: 1200 });
    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    const base = `http://127.0.0.1:${server.address().port}`;
    try {
      const page3 = await (await fetch(`${base}/installation-teams/work-orders?page=3&limit=500`)).json();
      assert.equal(page3.records.length, 200);
      assert.deepEqual(page3.paginationInfo, { totalRecords: 1200, numberOfPages: 3 });
      const id = page3.records[0].id;
      const one = await (await fetch(`${base}/installation-teams/work-orders/${id}`)).json();
      assert.equal(one.workOrder.id, id);
      assert.equal((await fetch(`${base}/installation-teams/work-orders/1`)).status, 404);
    } finally {
      server.close();
    }
  });
});
