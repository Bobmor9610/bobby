import postgres from "postgres";
import { fileURLToPath } from "node:url";

const EXPECTED = Object.freeze({
  environment: "production",
  apiUrl: "https://api.kumeelalnahab.com",
  frontendUrl: "https://kumeelalnahab.com",
  supabaseRef: "ebpdlfweiojtqwrragzc",
  dbHost: "aws-1-ap-northeast-1.pooler.supabase.com",
  dbUser: "postgres.ebpdlfweiojtqwrragzc",
  cloudflareAccountId: "507f6fe5b3957bfe68fcc7f91534c3c3",
  queueName: "tarkeeb-import-jobs",
  monitoringKvNamespaceId: "8711e7e415f34abba4fd50c91f8a61cf",
});

const MONITORED_CATEGORIES = Object.freeze([
  "http_5xx",
  "supabase_failed",
  "zamil_sync_failed",
  "rate_limit",
]);

const CRITICAL_CATEGORIES = new Set([
  "http_5xx",
  "supabase_failed",
  "zamil_sync_failed",
]);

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

function parseCounter(value, category) {
  const parsed = Number(value || 0);
  if (!Number.isSafeInteger(parsed) || parsed < 0) {
    throw new Error(`Invalid monitoring counter for ${category}`);
  }
  return parsed;
}

export function validateProductionMonitorEnvironment(env = process.env) {
  if (text(env.PRODUCTION_MONITOR_ALLOW_REMOTE) !== "true") {
    throw new Error(
      "Remote Production monitoring requires PRODUCTION_MONITOR_ALLOW_REMOTE=true",
    );
  }
  const actual = {
    environment: text(env.PRODUCTION_MONITOR_ENVIRONMENT),
    apiUrl: text(env.PRODUCTION_MONITOR_API_URL).replace(/\/+$/, ""),
    frontendUrl: text(env.PRODUCTION_MONITOR_FRONTEND_URL).replace(/\/+$/, ""),
    supabaseRef: text(env.PRODUCTION_SUPABASE_REF),
    dbHost: text(env.PRODUCTION_DB_HOST),
    dbUser: text(env.PRODUCTION_DB_USER),
    cloudflareAccountId: text(env.CLOUDFLARE_ACCOUNT_ID),
    queueName: text(env.CLOUDFLARE_PRODUCTION_QUEUE),
    monitoringKvNamespaceId: text(env.CLOUDFLARE_PRODUCTION_MONITORING_KV),
  };
  for (const [name, expected] of Object.entries(EXPECTED)) {
    if (actual[name] !== expected) {
      throw new Error(
        `Refusing unexpected Production ${name}: expected ${expected}`,
      );
    }
  }
  required(env, "PRODUCTION_DB_PASSWORD");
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
  const durations = samples
    .filter((sample) => sample.ok)
    .map((sample) => sample.durationMs);
  const successful = durations.length;
  const total = samples.length;
  const successRate = total ? successful / total : 0;
  const p95Ms = percentile(durations, 0.95);
  const p99Ms = percentile(durations, 0.99);
  return {
    ok:
      total > 0 &&
      successRate >= thresholds.minSuccessRate &&
      p95Ms <= thresholds.maxP95Ms &&
      p99Ms <= thresholds.maxP99Ms,
    total,
    successful,
    failed: total - successful,
    successRate,
    minMs: durations.length ? Math.min(...durations) : null,
    maxMs: durations.length ? Math.max(...durations) : null,
    p50Ms: percentile(durations, 0.5),
    p95Ms,
    p99Ms,
    thresholds,
  };
}

export function evaluateMonitoringState({
  before,
  after,
  lastIncidents,
  nowMs = Date.now(),
  lookbackMs,
  maxRateLimitToday,
  maxRateLimitDelta,
}) {
  const deltas = Object.fromEntries(
    MONITORED_CATEGORIES.map((category) => [
      category,
      Math.max(0, Number(after[category] || 0) - Number(before[category] || 0)),
    ]),
  );
  const recentCritical = lastIncidents
    .filter((incident) => CRITICAL_CATEGORIES.has(incident.category))
    .filter((incident) => {
      const createdAt = Date.parse(incident.createdAt || "");
      return Number.isFinite(createdAt) && createdAt >= nowMs - lookbackMs;
    })
    .map(sanitizeIncident);
  const rateLimitToday = Number(after.rate_limit || 0);
  const criticalDelta = [...CRITICAL_CATEGORIES].some(
    (category) => deltas[category] > 0,
  );
  return {
    ok:
      !criticalDelta &&
      recentCritical.length === 0 &&
      deltas.rate_limit <= maxRateLimitDelta &&
      rateLimitToday <= maxRateLimitToday,
    before,
    after,
    deltas,
    recentCritical,
    rateLimitToday,
    thresholds: {
      lookbackMinutes: Math.round(lookbackMs / 60_000),
      maxRateLimitToday,
      maxRateLimitDelta,
      maxCriticalDelta: 0,
    },
  };
}

function sanitizeIncident(incident) {
  return {
    category: text(incident.category),
    status: Number(incident.status || 0) || null,
    path: text(incident.path).slice(0, 200),
    createdAt: text(incident.createdAt),
  };
}

async function cloudflareApi(path, token) {
  const response = await fetch(`https://api.cloudflare.com/client/v4${path}`, {
    signal: AbortSignal.timeout(10_000),
    headers: { Authorization: `Bearer ${token}` },
  });
  const payload = await response.json().catch(() => null);
  if (!response.ok || payload?.success !== true) {
    const message = payload?.errors?.[0]?.message || `HTTP ${response.status}`;
    throw new Error(
      `Cloudflare API request failed: ${text(message).slice(0, 240)}`,
    );
  }
  return payload;
}

async function cloudflareKvValue(target, token, key) {
  const path =
    `/accounts/${target.cloudflareAccountId}/storage/kv/namespaces/` +
    `${target.monitoringKvNamespaceId}/values/${encodeURIComponent(key)}`;
  const response = await fetch(`https://api.cloudflare.com/client/v4${path}`, {
    signal: AbortSignal.timeout(10_000),
    headers: { Authorization: `Bearer ${token}` },
  });
  if (response.status === 404) return null;
  if (!response.ok) {
    throw new Error(`Cloudflare KV read failed with HTTP ${response.status}`);
  }
  return response.text();
}

async function resolveQueueId(target, token) {
  const payload = await cloudflareApi(
    `/accounts/${target.cloudflareAccountId}/queues?name=${encodeURIComponent(target.queueName)}`,
    token,
  );
  const queues = Array.isArray(payload.result) ? payload.result : [];
  const queue = queues.find(
    (candidate) =>
      candidate?.queue_name === target.queueName ||
      candidate?.name === target.queueName,
  );
  const queueId = text(queue?.queue_id || queue?.id);
  if (!queueId)
    throw new Error(`Exact Production Queue not found: ${target.queueName}`);
  return queueId;
}

async function readQueueMetrics(target, token, queueId) {
  const payload = await cloudflareApi(
    `/accounts/${target.cloudflareAccountId}/queues/${queueId}/metrics`,
    token,
  );
  const metrics = payload?.result?.metrics || payload?.result || {};
  return {
    backlogCount: Number(metrics.backlog_count || 0),
    backlogBytes: Number(metrics.backlog_bytes || 0),
    oldestMessageTimestampMs: Number(metrics.oldest_message_timestamp_ms || 0),
  };
}

async function readMonitoringState(target, token) {
  const day = new Date().toISOString().slice(0, 10);
  const counters = {};
  const lastIncidents = [];
  await Promise.all(
    MONITORED_CATEGORIES.map(async (category) => {
      const [counter, last] = await Promise.all([
        cloudflareKvValue(
          target,
          token,
          `monitoring:counter:${day}:${category}`,
        ),
        cloudflareKvValue(target, token, `monitoring:last:${category}`),
      ]);
      counters[category] = parseCounter(counter, category);
      if (last) {
        try {
          const incident = JSON.parse(last);
          lastIncidents.push({ ...incident, category });
        } catch {
          throw new Error(`Invalid monitoring incident JSON for ${category}`);
        }
      }
    }),
  );
  return { counters, lastIncidents };
}

async function sampleHttp(url) {
  const startedAt = performance.now();
  try {
    const response = await fetch(`${url}/api/health`, {
      headers: { accept: "application/json" },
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

async function main() {
  const target = validateProductionMonitorEnvironment();
  const sampleCount = boundedNumber(
    process.env.PRODUCTION_MONITOR_SAMPLES,
    24,
    6,
    120,
  );
  const intervalMs = boundedNumber(
    process.env.PRODUCTION_MONITOR_INTERVAL_MS,
    5_000,
    1_000,
    30_000,
  );
  const lookbackMinutes = boundedNumber(
    process.env.PRODUCTION_MONITOR_LOOKBACK_MINUTES,
    20,
    5,
    120,
  );
  const maxRateLimitToday = boundedNumber(
    process.env.PRODUCTION_MONITOR_MAX_RATE_LIMIT_TODAY,
    100,
    0,
    1_000_000,
  );
  const maxRateLimitDelta = boundedNumber(
    process.env.PRODUCTION_MONITOR_MAX_RATE_LIMIT_DELTA,
    10,
    0,
    100_000,
  );
  const httpThresholds = {
    minSuccessRate: 1,
    maxP95Ms: 750,
    maxP99Ms: 1_500,
  };
  const databaseThresholds = {
    minSuccessRate: 1,
    maxP95Ms: 1_000,
    maxP99Ms: 2_000,
  };
  const cloudflareToken = required(process.env, "CLOUDFLARE_API_TOKEN");
  const dbPassword = required(process.env, "PRODUCTION_DB_PASSWORD");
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
    target: "production",
    startedAt: new Date().toISOString(),
    durationTargetSeconds: Math.round((sampleCount * intervalMs) / 1_000),
    sampleCount,
    checks: {},
  };

  try {
    const queueId = await resolveQueueId(target, cloudflareToken);
    const [queueBefore, monitoringBefore] = await Promise.all([
      readQueueMetrics(target, cloudflareToken, queueId),
      readMonitoringState(target, cloudflareToken),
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
      if (index + 1 < sampleCount) {
        await new Promise((resolve) => setTimeout(resolve, intervalMs));
      }
    }
    const [queueAfter, monitoringAfter] = await Promise.all([
      readQueueMetrics(target, cloudflareToken, queueId),
      readMonitoringState(target, cloudflareToken),
    ]);
    const queue = {
      ok: queueAfter.backlogCount <= 10,
      maximumAllowedBacklogCount: 10,
      before: queueBefore,
      after: queueAfter,
    };
    const monitoring = evaluateMonitoringState({
      before: monitoringBefore.counters,
      after: monitoringAfter.counters,
      lastIncidents: monitoringAfter.lastIncidents,
      lookbackMs: lookbackMinutes * 60_000,
      maxRateLimitToday,
      maxRateLimitDelta,
    });
    evidence.checks = {
      directApi: summarizeSamples(direct, httpThresholds),
      frontendServiceBinding: summarizeSamples(frontend, httpThresholds),
      database: summarizeSamples(database, databaseThresholds),
      queue,
      monitoring,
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

if (
  process.argv[1] &&
  fileURLToPath(import.meta.url) ===
    fileURLToPath(new URL(`file://${process.argv[1]}`))
) {
  await main();
}
