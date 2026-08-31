import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";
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
