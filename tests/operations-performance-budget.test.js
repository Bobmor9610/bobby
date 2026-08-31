import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";

import { evaluateOperationsBudget } from "../scripts/operations-performance-budget.mjs";

const baseline = Object.freeze({
  dashboardRequests: 8,
  taskRequests: 10,
  maxTaskRows: 4_000,
  dashboardBytes: 1_000_000,
  weeklyBytes: 2_000_000,
  taskDomNodes: 2_000,
  workerAnalyticsP95Ms: 400,
  workerListP95Ms: 450,
  workerAnalyticsP99Ms: 900,
  workerListP99Ms: 950,
  dbAnalyticsP95Ms: 180,
  dbListP95Ms: 200,
});

const passingCandidate = Object.freeze({
  dashboardRequests: 2,
  taskRequests: 3,
  maxTaskRows: 40,
  dashboardBytes: 400_000,
  weeklyBytes: 600_000,
  taskDomNodes: 1_200,
  workerAnalyticsP95Ms: 440,
  workerListP95Ms: 495,
  workerAnalyticsP99Ms: 1_000,
  workerListP99Ms: 1_000,
  dbAnalyticsP95Ms: 198,
  dbListP95Ms: 220,
});

test("passes values exactly on every budget boundary", () => {
  const result = evaluateOperationsBudget(baseline, passingCandidate);
  assert.equal(result.ok, true);
  assert.deepEqual(result.failures, []);
  assert.equal(Object.values(result.checks).every(Boolean), true);
});

for (const [name, field, value] of [
  ["dashboard request ceiling", "dashboardRequests", 3],
  ["task request ceiling", "taskRequests", 4],
  ["raw-row ceiling", "maxTaskRows", 41],
  ["60% dashboard byte reduction", "dashboardBytes", 400_001],
  ["70% weekly byte reduction", "weeklyBytes", 600_001],
  ["40% DOM reduction", "taskDomNodes", 1_201],
  ["analytics Worker p95", "workerAnalyticsP95Ms", 501],
  ["list Worker p95", "workerListP95Ms", 501],
  ["analytics Worker p99", "workerAnalyticsP99Ms", 1_001],
  ["list Worker p99", "workerListP99Ms", 1_001],
  ["analytics database p95", "dbAnalyticsP95Ms", 251],
  ["list database p95", "dbListP95Ms", 251],
]) {
  test(`fails ${name}`, () => {
    const result = evaluateOperationsBudget(baseline, { ...passingCandidate, [field]: value });
    assert.equal(result.ok, false);
    assert.equal(result.failures.length > 0, true);
  });
}

for (const [field, value] of [
  ["workerAnalyticsP95Ms", 441],
  ["workerListP95Ms", 496],
  ["dbAnalyticsP95Ms", 199],
  ["dbListP95Ms", 221],
]) {
  test(`fails when ${field} regresses by more than 10%`, () => {
    const result = evaluateOperationsBudget(baseline, { ...passingCandidate, [field]: value });
    assert.equal(result.ok, false);
    assert.equal(result.checks.noP95Regression, false);
    assert.match(result.failures.join("\n"), /noP95Regression/);
  });
}

test("rejects missing, non-finite, negative, and unusable baseline metrics", () => {
  assert.throws(() => evaluateOperationsBudget({ ...baseline, dashboardBytes: 0 }, passingCandidate), /dashboardBytes/);
  assert.throws(() => evaluateOperationsBudget(baseline, { ...passingCandidate, weeklyBytes: -1 }), /weeklyBytes/);
  assert.throws(() => evaluateOperationsBudget(baseline, { ...passingCandidate, taskRequests: Number.NaN }), /taskRequests/);
  const missing = { ...passingCandidate };
  delete missing.maxTaskRows;
  assert.throws(() => evaluateOperationsBudget(baseline, missing), /maxTaskRows/);
});

test("CLI emits a JSON pass report and exits zero", () => {
  const directory = mkdtempSync(path.join(tmpdir(), "operations-budget-"));
  const baselinePath = path.join(directory, "baseline.json");
  const candidatePath = path.join(directory, "candidate.json");
  writeFileSync(baselinePath, JSON.stringify(baseline));
  writeFileSync(candidatePath, JSON.stringify(passingCandidate));

  const stdout = execFileSync(process.execPath, ["scripts/operations-performance-budget.mjs", "--baseline", baselinePath, "--candidate", candidatePath], {
    cwd: process.cwd(),
    encoding: "utf8",
  });
  const report = JSON.parse(stdout);
  assert.equal(report.ok, true);
  assert.equal(report.schemaVersion, 1);
});

test("CLI emits a JSON failure report and exits one", () => {
  const directory = mkdtempSync(path.join(tmpdir(), "operations-budget-"));
  const baselinePath = path.join(directory, "baseline.json");
  const candidatePath = path.join(directory, "candidate.json");
  writeFileSync(baselinePath, JSON.stringify(baseline));
  writeFileSync(candidatePath, JSON.stringify({ ...passingCandidate, maxTaskRows: 41 }));

  const result = spawnSync(process.execPath, ["scripts/operations-performance-budget.mjs", "--baseline", baselinePath, "--candidate", candidatePath], {
    cwd: process.cwd(),
    encoding: "utf8",
  });
  assert.equal(result.status, 1);
  assert.equal(JSON.parse(result.stdout).ok, false);
});

test("CLI emits a JSON input error and exits two", () => {
  const result = spawnSync(process.execPath, ["scripts/operations-performance-budget.mjs"], {
    cwd: process.cwd(),
    encoding: "utf8",
  });
  assert.equal(result.status, 2);
  const report = JSON.parse(result.stdout);
  assert.equal(report.ok, false);
  assert.equal(report.error.code, "INVALID_INPUT");
});
