import process from "node:process";

const allowedTargets = new Set([
  "https://api-staging.kumeelalnahab.com/api/health",
  "https://staging.kumeelalnahab.com/api/health",
]);
const targetUrl = String(process.env.STAGING_LOAD_URL || "").trim();
const requests = boundedInteger(
  process.env.STAGING_LOAD_REQUESTS,
  200,
  20,
  1_000
);
const concurrency = boundedInteger(
  process.env.STAGING_LOAD_CONCURRENCY,
  20,
  1,
  50
);
const timeoutMs = boundedInteger(
  process.env.STAGING_LOAD_TIMEOUT_MS,
  5_000,
  500,
  30_000
);
const maxErrorRate = boundedNumber(
  process.env.STAGING_LOAD_MAX_ERROR_RATE,
  0.01,
  0,
  0.1
);
const maxP95Ms = boundedInteger(
  process.env.STAGING_LOAD_MAX_P95_MS,
  1_000,
  50,
  30_000
);
const maxP99Ms = boundedInteger(
  process.env.STAGING_LOAD_MAX_P99_MS,
  2_000,
  50,
  60_000
);

assertStagingTarget(targetUrl);

function boundedInteger(value, fallback, minimum, maximum) {
  const parsed = Number(value);
  if (!Number.isInteger(parsed)) return fallback;
  return Math.max(minimum, Math.min(maximum, parsed));
}

function boundedNumber(value, fallback, minimum, maximum) {
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) return fallback;
  return Math.max(minimum, Math.min(maximum, parsed));
}

function assertStagingTarget(value) {
  const allowed =
    String(process.env.STAGING_LOAD_ALLOW_REMOTE || "").toLowerCase() ===
    "true";
  const environment = String(
    process.env.STAGING_LOAD_ENVIRONMENT || ""
  ).toLowerCase();
  if (!allowed || environment !== "staging" || !allowedTargets.has(value)) {
    throw new Error(
      "HTTP load gate requires explicit Staging approval and an exact allowlisted Staging health URL"
    );
  }
  const hostname = new URL(value).hostname;
  if (!hostname.includes("staging") || hostname === "api.kumeelalnahab.com") {
    throw new Error("HTTP load gate refused a non-Staging target");
  }
}

function percentile(sortedValues, percentileValue) {
  if (!sortedValues.length) return null;
  const index = Math.min(
    sortedValues.length - 1,
    Math.max(0, Math.ceil((percentileValue / 100) * sortedValues.length) - 1)
  );
  return sortedValues[index];
}

async function makeRequest(index) {
  const startedAt = performance.now();
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(targetUrl, {
      headers: {
        Accept: "application/json",
        "Cache-Control": "no-cache",
        "User-Agent": "rentit-staging-load-gate/1.0",
        "X-Request-ID": `staging-load-${
          process.env.GITHUB_RUN_ID || "local"
        }-${index}`,
      },
      signal: controller.signal,
    });
    await response.arrayBuffer();
    return {
      ok: response.status === 200,
      status: response.status,
      durationMs: Math.round((performance.now() - startedAt) * 100) / 100,
    };
  } catch (error) {
    return {
      ok: false,
      status: 0,
      durationMs: Math.round((performance.now() - startedAt) * 100) / 100,
      error: error?.name === "AbortError" ? "timeout" : "network_error",
    };
  } finally {
    clearTimeout(timeout);
  }
}

async function main() {
  const startedAt = performance.now();
  const results = new Array(requests);
  let cursor = 0;
  const workers = Array.from(
    { length: Math.min(concurrency, requests) },
    async () => {
      while (cursor < requests) {
        const index = cursor;
        cursor += 1;
        results[index] = await makeRequest(index + 1);
      }
    }
  );
  await Promise.all(workers);

  const elapsedMs = performance.now() - startedAt;
  const durations = results
    .map((result) => result.durationMs)
    .sort((left, right) => left - right);
  const failures = results.filter((result) => !result.ok);
  const statusCounts = results.reduce((counts, result) => {
    const key = String(result.status);
    counts[key] = (counts[key] || 0) + 1;
    return counts;
  }, {});
  const errorRate = failures.length / requests;
  const p95Ms = percentile(durations, 95);
  const p99Ms = percentile(durations, 99);
  const ok =
    errorRate <= maxErrorRate && p95Ms <= maxP95Ms && p99Ms <= maxP99Ms;
  const report = {
    ok,
    target: targetUrl,
    checkedAt: new Date().toISOString(),
    requests,
    concurrency,
    elapsedMs: Math.round(elapsedMs * 100) / 100,
    requestsPerSecond: Math.round((requests / (elapsedMs / 1_000)) * 100) / 100,
    successes: requests - failures.length,
    failures: failures.length,
    errorRate,
    statusCounts,
    latencyMs: {
      p50: percentile(durations, 50),
      p95: p95Ms,
      p99: p99Ms,
      max: durations.at(-1),
    },
    thresholds: { maxErrorRate, maxP95Ms, maxP99Ms, timeoutMs },
  };
  console.log(JSON.stringify(report, null, 2));
  process.exitCode = ok ? 0 : 1;
}

main().catch((error) => {
  console.error(
    JSON.stringify({
      ok: false,
      target: targetUrl || null,
      error: String(error?.message || error),
    })
  );
  process.exit(1);
});
