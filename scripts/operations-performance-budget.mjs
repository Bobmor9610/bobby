#!/usr/bin/env node

import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";

export const OPERATIONS_PERFORMANCE_THRESHOLDS = Object.freeze({
  dashboardRequestsMax: 2,
  taskRequestsMax: 3,
  maxTaskRows: 40,
  dashboardBytesCandidateRatioMax: 0.4,
  weeklyBytesCandidateRatioMax: 0.3,
  taskDomNodesCandidateRatioMax: 0.6,
  workerP95MsMax: 500,
  workerP99MsMax: 1_000,
  databaseP95MsMax: 250,
  p95RegressionRatioMax: 1.1,
});

const METRICS = Object.freeze([
  "dashboardRequests", "taskRequests", "maxTaskRows", "dashboardBytes",
  "weeklyBytes", "taskDomNodes", "workerAnalyticsP95Ms", "workerListP95Ms",
  "workerAnalyticsP99Ms", "workerListP99Ms", "dbAnalyticsP95Ms", "dbListP95Ms",
]);

const P95_METRICS = Object.freeze([
  "workerAnalyticsP95Ms", "workerListP95Ms", "dbAnalyticsP95Ms", "dbListP95Ms",
]);

function validateMeasurements(label, measurements, { requirePositive }) {
  if (!measurements || typeof measurements !== "object" || Array.isArray(measurements)) {
    throw new TypeError(`${label} must be a JSON object`);
  }
  for (const metric of METRICS) {
    const value = measurements[metric];
    if (typeof value !== "number" || !Number.isFinite(value)) {
      throw new TypeError(`${label}.${metric} must be a finite number`);
    }
    if (value < 0 || (requirePositive && value === 0)) {
      throw new RangeError(`${label}.${metric} must be ${requirePositive ? "greater than zero" : "non-negative"}`);
    }
  }
}

export function evaluateOperationsBudget(baseline, candidate) {
  validateMeasurements("baseline", baseline, { requirePositive: true });
  validateMeasurements("candidate", candidate, { requirePositive: false });
  const thresholds = OPERATIONS_PERFORMANCE_THRESHOLDS;
  const checks = {
    dashboardRequests: candidate.dashboardRequests <= thresholds.dashboardRequestsMax,
    taskRequests: candidate.taskRequests <= thresholds.taskRequestsMax,
    maxRows: candidate.maxTaskRows <= thresholds.maxTaskRows,
    dashboardBytes: candidate.dashboardBytes <= baseline.dashboardBytes * thresholds.dashboardBytesCandidateRatioMax,
    weeklyBytes: candidate.weeklyBytes <= baseline.weeklyBytes * thresholds.weeklyBytesCandidateRatioMax,
    domNodes: candidate.taskDomNodes <= baseline.taskDomNodes * thresholds.taskDomNodesCandidateRatioMax,
    workerP95: Math.max(candidate.workerAnalyticsP95Ms, candidate.workerListP95Ms) <= thresholds.workerP95MsMax,
    workerP99: Math.max(candidate.workerAnalyticsP99Ms, candidate.workerListP99Ms) <= thresholds.workerP99MsMax,
    databaseP95: Math.max(candidate.dbAnalyticsP95Ms, candidate.dbListP95Ms) <= thresholds.databaseP95MsMax,
    noP95Regression: P95_METRICS.every((metric) => candidate[metric] <= baseline[metric] * thresholds.p95RegressionRatioMax),
  };
  const failures = Object.keys(checks).filter((key) => !checks[key]);
  return { ok: failures.length === 0, checks, failures };
}

function parseArgs(argv) {
  const allowed = new Set(["--baseline", "--candidate"]);
  const parsed = {};
  if (argv.length % 2 !== 0) throw new TypeError("usage: --baseline <file> --candidate <file>");
  for (let index = 0; index < argv.length; index += 2) {
    const flag = argv[index];
    const value = argv[index + 1];
    if (!allowed.has(flag) || !value || value.startsWith("--") || Object.hasOwn(parsed, flag)) {
      throw new TypeError("usage: --baseline <file> --candidate <file>");
    }
    parsed[flag] = value;
  }
  if (!parsed["--baseline"] || !parsed["--candidate"]) {
    throw new TypeError("usage: --baseline <file> --candidate <file>");
  }
  return { baselinePath: parsed["--baseline"], candidatePath: parsed["--candidate"] };
}

async function readJson(pathname, label) {
  let text;
  try {
    text = await readFile(pathname, "utf8");
  } catch (error) {
    throw new Error(`cannot read ${label} file: ${error.message}`);
  }
  try {
    return JSON.parse(text);
  } catch (error) {
    throw new SyntaxError(`${label} file is not valid JSON: ${error.message}`);
  }
}

export async function runOperationsPerformanceCli(argv) {
  try {
    const { baselinePath, candidatePath } = parseArgs(argv);
    const [baseline, candidate] = await Promise.all([
      readJson(baselinePath, "baseline"), readJson(candidatePath, "candidate"),
    ]);
    const evaluation = evaluateOperationsBudget(baseline, candidate);
    return {
      exitCode: evaluation.ok ? 0 : 1,
      report: { schemaVersion: 1, ...evaluation, thresholds: OPERATIONS_PERFORMANCE_THRESHOLDS },
    };
  } catch (error) {
    return {
      exitCode: 2,
      report: {
        schemaVersion: 1,
        ok: false,
        checks: {},
        failures: ["invalidInput"],
        error: { code: "INVALID_INPUT", message: error.message },
      },
    };
  }
}

const isMain = process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1];
if (isMain) {
  const { exitCode, report } = await runOperationsPerformanceCli(process.argv.slice(2));
  process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
  process.exitCode = exitCode;
}
