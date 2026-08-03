import crypto from "node:crypto";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import path from "node:path";
import process from "node:process";
import postgres from "postgres";
import { loadEnvFiles } from "./load-env.mjs";

const execFileAsync = promisify(execFile);
const repoRoot = path.resolve(new URL("..", import.meta.url).pathname);

loadEnvFiles([
  path.join(repoRoot, ".env.local"),
  path.join(repoRoot, ".env"),
  path.join(repoRoot, "edge-api", ".dev.vars"),
]);

const baseUrl = String(process.env.OPS_HEALTH_BASE_URL || "https://api.kumeelalnahab.com").replace(/\/+$/, "");
const apiUrl = `${baseUrl}/api`;
const checks = [];

function buildApiHeaders(headers = {}) {
  const proxySecret = String(process.env.INTERNAL_PROXY_SECRET || "").trim();
  return {
    accept: "application/json",
    ...(proxySecret ? { "x-tarkeeb-pro-proxy-secret": proxySecret } : {}),
    ...headers,
  };
}

function addCheck(name, ok, details = {}) {
  checks.push({
    name,
    ok: Boolean(ok),
    ...details,
  });
}

async function checkApiHealth() {
  const started = Date.now();
  const response = await fetch(`${apiUrl}/health`, { headers: buildApiHeaders() });
  const body = await response.json().catch(() => null);
  addCheck("api_health", response.ok && body?.message === "ok", {
    status: response.status,
    durationMs: Date.now() - started,
  });
}

async function checkDatabase() {
  const connectionString = process.env.DATABASE_URL || process.env.SUPABASE_DB_URL;
  if (!connectionString) {
    addCheck("database", false, { error: "DATABASE_URL or SUPABASE_DB_URL is missing" });
    return;
  }
  const sql = postgres(connectionString, { max: 1, idle_timeout: 5, connect_timeout: 10 });
  try {
    const rows = await sql`
      select
        (select count(*)::int from public.service_orders) as service_orders,
        (select count(*)::int from public.technicians) as technicians
    `;
    addCheck("database", true, rows[0] || {});
  } finally {
    await sql.end({ timeout: 5 });
  }
}

async function checkOrderSources() {
  const token = await createAdminToken();
  if (!token) {
    addCheck("order_sources", false, { error: "Unable to create admin token from local env/database" });
    return;
  }
  const response = await fetch(`${apiUrl}/admin/order-sources`, {
    headers: buildApiHeaders({
      authorization: `Bearer ${token}`,
      "x-workspace-role": "admin",
    }),
  });
  const body = await response.json().catch(() => null);
  const zamil = (body?.sources || []).find((source) => source.sourceId === "zamil") || {};
  const syncHealth = zamil.syncHealth || {};
  const ok = response.ok && ["healthy", "running", "idle"].includes(String(syncHealth.status || ""));
  addCheck("zamil_sync_health", ok, {
    status: response.status,
    sourceStatus: zamil.status || "",
    syncStatus: syncHealth.status || "",
    autoSyncEnabled: Boolean(zamil.autoSyncEnabled),
    lastSyncAt: zamil.lastSyncAt || null,
    message: syncHealth.message || zamil.lastSyncMessage || "",
  });
}

async function checkMonitoringSummary() {
  const token = await createAdminToken();
  if (!token) {
    addCheck("monitoring", false, { error: "Unable to create admin token from local env/database" });
    return;
  }
  const response = await fetch(`${apiUrl}/admin/monitoring/summary`, {
    headers: buildApiHeaders({
      authorization: `Bearer ${token}`,
      "x-workspace-role": "admin",
    }),
  });
  const body = await response.json().catch(() => null);
  const monitoring = body?.monitoring || {};
  const counters = monitoring.countersToday || {};
  const criticalCount =
    Number(counters.http_5xx || 0) +
    Number(counters.supabase_failed || 0) +
    Number(counters.zamil_sync_failed || 0);

  addCheck("monitoring", response.ok && monitoring.available !== false && criticalCount === 0, {
    status: response.status,
    available: monitoring.available !== false,
    criticalCount,
    countersToday: counters,
    lastCriticalIncident:
      monitoring.lastIncidents?.http_5xx ||
      monitoring.lastIncidents?.supabase_failed ||
      monitoring.lastIncidents?.zamil_sync_failed ||
      null,
  });
}

async function createAdminToken() {
  const secret = String(process.env.JWT_SECRET || "").trim();
  const connectionString = process.env.DATABASE_URL || process.env.SUPABASE_DB_URL;
  if (!secret || !connectionString) return "";

  const sql = postgres(connectionString, { max: 1, idle_timeout: 5, connect_timeout: 10 });
  try {
    const rows = await sql`
      select id, email, name, role, status, coalesce(session_version, 1) as session_version
      from public.users
      where role = 'admin' and status = 'active'
      order by id
      limit 1
    `;
    const user = rows[0];
    if (!user) return "";
    const now = Math.floor(Date.now() / 1000);
    const payload = {
      sub: String(user.id),
      email: String(user.email || ""),
      name: String(user.name || ""),
      role: "admin",
      status: "active",
      sessionVersion: Number(user.session_version || 1) || 1,
      iat: now,
      exp: now + 600,
    };
    const input = `${base64UrlJson({ alg: "HS256", typ: "JWT" })}.${base64UrlJson(payload)}`;
    const signature = crypto.createHmac("sha256", secret).update(input).digest("base64url");
    return `${input}.${signature}`;
  } finally {
    await sql.end({ timeout: 5 });
  }
}

function base64UrlJson(value) {
  return Buffer.from(JSON.stringify(value)).toString("base64url");
}

async function checkVpsRunner() {
  const host = String(process.env.TARKEEB_VPS_SSH || "root@187.127.225.41").trim();
  if (!host) {
    addCheck("vps_runner", false, { error: "TARKEEB_VPS_SSH is empty" });
    return;
  }
  try {
    const { stdout } = await execFileAsync("ssh", [
      "-o",
      "BatchMode=yes",
      "-o",
      "ConnectTimeout=10",
      host,
      "systemctl is-active tarkeeb-zamil-runner.service",
    ], { timeout: 15000 });
    const status = stdout.trim();
    addCheck("vps_runner", status === "active", { status });
  } catch (error) {
    addCheck("vps_runner", false, { error: String(error?.message || error || "") });
  }
}

async function main() {
  const tasks = [
    ["api_health", checkApiHealth],
    ["database", checkDatabase],
    ["order_sources", checkOrderSources],
    ["monitoring", checkMonitoringSummary],
    ["vps_runner", checkVpsRunner],
  ];
  for (const [name, task] of tasks) {
    try {
      await task();
    } catch (error) {
      addCheck(name, false, { error: String(error?.message || error || "") });
    }
  }

  const ok = checks.every((check) => check.ok);
  const report = {
    ok,
    checkedAt: new Date().toISOString(),
    baseUrl,
    checks,
  };
  console.log(JSON.stringify(report, null, 2));
  process.exit(ok ? 0 : 1);
}

main();
