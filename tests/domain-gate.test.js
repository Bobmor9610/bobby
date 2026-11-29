import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import test from "node:test";

// deploy-production.yml runs this gate before any Production deploy; a red gate blocks deploys.
test("the domain gate passes on the committed configuration", () => {
  const run = spawnSync(process.execPath, ["scripts/validate-domain-config.mjs"], { encoding: "utf8" });
  const result = JSON.parse(run.stdout);
  assert.deepEqual(result.failures, []);
  assert.equal(run.status, 0);
});
