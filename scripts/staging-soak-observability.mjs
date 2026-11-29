import postgres from "postgres";
import { fileURLToPath } from "node:url";
import { stagingEdgeHeaders } from "./staging-edge-window.mjs";

const EXPECTED = Object.freeze({
  environment: "staging",
  apiUrl: "https://api-staging.trkeebpro.app",
  frontendUrl: "https://staging.trkeebpro.app",
  supabaseRef: "vujcasxqmzltfmstijwu",
  dbHost: "aws-0-ap-northeast-1.pooler.supabase.com",
  dbUser: "postgres.vujcasxqmzltfmstijwu",
  cloudflareAccountId: "507f6fe5b3957bfe68fcc7f91534c3c3",
  queueName: "tarkeeb-import-jobs-staging",
});

function text(value) {
  return String(value || "").trim();
}

function required(env, name) {
  const value = text(env[name]);
  if (!value) throw new Error(`Missing required environment variable: ${name}`);
  return value;
}

function boundedNumber(value, fallback, minimum, maximum) {
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) return fallback;
  return Math.max(minimum, Math.min(maximum, Math.floor(parsed)));
}

export function validateSoakEnvironment(env = process.env) {
  if (text(env.STAGING_SOAK_ALLOW_REMOTE) !== "true") {
    throw new Error("Remote Staging soak requires STAGING_SOAK_ALLOW_REMOTE=true");
  }
  const actual = {
    environment: text(env.STAGING_SOAK_ENVIRONMENT),
    apiUrl: text(env.STAGING_SOAK_API_URL).replace(/\/+$/, ""),
    frontendUrl: text(env.STAGING_SOAK_FRONTEND_URL).replace(/\/+$/, ""),
    supabaseRef: text(env.STAGING_SUPABASE_REF),
    dbHost: text(env.STAGING_DB_HOST),
    dbUser: text(env.STAGING_DB_USER),
    cloudflareAccountId: text(env.CLOUDFLARE_ACCOUNT_ID),
    queueName: text(env.CLOUDFLARE_STAGING_QUEUE),
  };
  for (const [name, expected] of Object.entries(EXPECTED)) {
    if (actual[name] !== expected) throw new Error(`Refusing non-Staging ${name}: expected ${expected}`);
  }
  required(env, "STAGING_DB_PASSWORD");
  required(env, "CLOUDFLARE_API_TOKEN");
  return actual;
}

export function percentile(values, quantile) {
  if (!values.length) return null;
  const sorted = [...values].sort((left, right) => left - right);
  const index = Math.max(0, Math.ceil(sorted.length * quantile) - 1);
  return sorted[index];
}

export function summarizeSamples(samples, thresholds) {
  const durations = samples.filter((sample) => sample.ok).map((sample) => sample.durationMs);
  const successful = durations.length;
  const total = samples.length;
  const successRate = total ? successful / total : 0;
  const summary = {
    ok: total > 0
      && successRate >= thresholds.minSuccessRate
      && percentile(durations, 0.95) <= thresholds.maxP95Ms
      && percentile(durations, 0.99) <= thresholds.maxP99Ms,
    total,
    successful,
    failed: total - successful,
    successRate,
    minMs: durations.length ? Math.min(...durations) : null,
    maxMs: durations.length ? Math.max(...durations) : null,
    p50Ms: percentile(durations, 0.5),
    p95Ms: percentile(durations, 0.95),
    p99Ms: percentile(durations, 0.99),
    thresholds,
  };
  return summary;
}

async function cloudflareApi(path, token, options = {}) {
  const response = await fetch(`https://api.cloudflare.com/client/v4${path}`, {
    ...options,
    signal: AbortSignal.timeout(10_000),
    headers: { Authorization: `Bearer ${token}`, ...(options.headers || {}) },
  });
  const payload = await response.json().catch(() => null);
  if (!response.ok || payload?.success !== true) {
    const message = payload?.errors?.[0]?.message || `HTTP ${response.status}`;
    throw new Error(`Cloudflare API request failed: ${text(message).slice(0, 240)}`);
  }
  return payload;
}

async function resolveQueueId(target, token) {
  const payload = await cloudflareApi(
    `/accounts/${target.cloudflareAccountId}/queues?name=${encodeURIComponent(target.queueName)}`,
    token
  );
  const queues = Array.isArray(payload.result) ? payload.result : [];
  const queue = queues.find((candidate) => candidate?.queue_name === target.queueName || candidate?.name === target.queueName);
  const queueId = text(queue?.queue_id || queue?.id);
  if (!queueId) throw new Error(`Exact Staging Queue not found: ${target.queueName}`);
  return queueId;
}

async function readQueueMetrics(target, token, queueId) {
  const payload = await cloudflareApi(
    `/accounts/${target.cloudflareAccountId}/queues/${queueId}/metrics`,
    token
  );
  const metrics = payload?.result?.metrics || payload?.result || {};
  return {
    backlogCount: Number(metrics.backlog_count || 0),
    backlogBytes: Number(metrics.backlog_bytes || 0),
    oldestMessageTimestampMs: Number(metrics.oldest_message_timestamp_ms || 0),
  };
}

async function sampleHttp(url) {
  const startedAt = performance.now();
  try {
    const response = await fetch(`${url}/api/health`, {
      headers: { accept: "application/json", ...stagingEdgeHeaders() },
      signal: AbortSignal.timeout(8_000),
    });
    const body = await response.json().catch(() => null);
    return {
      ok: response.ok && body?.message === "ok",
      status: response.status,
      durationMs: Math.round((performance.now() - startedAt) * 100) / 100,
    };
  } catch (error) {
    return {
      ok: false,
      status: 0,
      durationMs: Math.round((performance.now() - startedAt) * 100) / 100,
      error: text(error?.message || error).slice(0, 160),
    };
  }
}

async function sampleDatabase(sql) {
  const startedAt = performance.now();
  try {
    const rows = await sql`select 1 as healthy`;
    return {
      ok: Number(rows[0]?.healthy) === 1,
      durationMs: Math.round((performance.now() - startedAt) * 100) / 100,
    };
  } catch (error) {
    return {
      ok: false,
      durationMs: Math.round((performance.now() - startedAt) * 100) / 100,
      error: text(error?.message || error).slice(0, 160),
    };
  }
}

async function verifyLocked(url) {
  const response = await fetch(`${url}/api/footer`, {
    headers: { accept: "application/json", ...stagingEdgeHeaders() },
    signal: AbortSignal.timeout(8_000),
  });
  return { ok: response.status === 503, status: response.status };
}

async function main() {
  const target = validateSoakEnvironment();
  const sampleCount = boundedNumber(process.env.STAGING_SOAK_SAMPLES, 24, 6, 120);
  const intervalMs = boundedNumber(process.env.STAGING_SOAK_INTERVAL_MS, 5_000, 1_000, 30_000);
  const httpThresholds = { minSuccessRate: 1, maxP95Ms: 750, maxP99Ms: 1_500 };
  const databaseThresholds = { minSuccessRate: 1, maxP95Ms: 1_000, maxP99Ms: 2_000 };
  const cloudflareToken = required(process.env, "CLOUDFLARE_API_TOKEN");
  const dbPassword = required(process.env, "STAGING_DB_PASSWORD");
  const sql = postgres({
    host: target.dbHost,
    port: 5432,
    database: "postgres",
    username: target.dbUser,
    password: dbPassword,
    ssl: "require",
    max: 1,
    connect_timeout: 10,
    idle_timeout: 10,
  });
  const evidence = {
    ok: false,
    target: "staging",
    startedAt: new Date().toISOString(),
    durationTargetSeconds: Math.round((sampleCount * intervalMs) / 1_000),
    sampleCount,
    checks: {},
  };

  try {
    const queueId = await resolveQueueId(target, cloudflareToken);
    const [lockedApiBefore, lockedFrontendBefore, queueBefore] = await Promise.all([
      verifyLocked(target.apiUrl),
      verifyLocked(target.frontendUrl),
      readQueueMetrics(target, cloudflareToken, queueId),
    ]);
    const direct = [];
    const frontend = [];
    const database = [];
    for (let index = 0; index < sampleCount; index += 1) {
      const [directSample, frontendSample, databaseSample] = await Promise.all([
        sampleHttp(target.apiUrl),
        sampleHttp(target.frontendUrl),
        sampleDatabase(sql),
      ]);
      direct.push(directSample);
      frontend.push(frontendSample);
      database.push(databaseSample);
      if (index + 1 < sampleCount) await new Promise((resolve) => setTimeout(resolve, intervalMs));
    }
    const [lockedApiAfter, lockedFrontendAfter, queueAfter] = await Promise.all([
      verifyLocked(target.apiUrl),
      verifyLocked(target.frontendUrl),
      readQueueMetrics(target, cloudflareToken, queueId),
    ]);
    const locked = {
      ok: lockedApiBefore.ok && lockedFrontendBefore.ok && lockedApiAfter.ok && lockedFrontendAfter.ok,
      apiBefore: lockedApiBefore.status,
      frontendBefore: lockedFrontendBefore.status,
      apiAfter: lockedApiAfter.status,
      frontendAfter: lockedFrontendAfter.status,
    };
    const queue = {
      ok: queueAfter.backlogCount <= 10,
      maximumAllowedBacklogCount: 10,
      before: queueBefore,
      after: queueAfter,
    };
    evidence.checks = {
      locked,
      directApi: summarizeSamples(direct, httpThresholds),
      frontendServiceBinding: summarizeSamples(frontend, httpThresholds),
      database: summarizeSamples(database, databaseThresholds),
      queue,
    };
    evidence.ok = Object.values(evidence.checks).every((check) => check.ok);
  } catch (error) {
    evidence.error = text(error?.message || error).slice(0, 800);
  } finally {
    await sql.end({ timeout: 5 });
    evidence.completedAt = new Date().toISOString();
  }

  console.log(JSON.stringify(evidence, null, 2));
  if (!evidence.ok) process.exitCode = 1;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === fileURLToPath(new URL(`file://${process.argv[1]}`))) {
  await main();
}
