import process from "node:process";
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { isDeepStrictEqual } from "node:util";

loadEnvFile(process.env.ENV_FILE || path.resolve(".env.dry-run"));
loadEnvFile(path.resolve("edge-api/.env"));
loadEnvFile(path.resolve(".env"));

const d1BaseUrl = normalizeBaseUrl(process.env.D1_API_BASE_URL);
const supabaseBaseUrl = normalizeBaseUrl(process.env.SUPABASE_API_BASE_URL);
const token = String(process.env.DRY_RUN_AUTH_TOKEN || "").trim();
const d1Token = String(process.env.D1_DRY_RUN_AUTH_TOKEN || process.env.DRY_RUN_AUTH_TOKEN || "").trim();
const workspaceRole = String(process.env.DRY_RUN_WORKSPACE_ROLE || "operations_manager").trim();
const supabaseToken =
  String(process.env.SUPABASE_DRY_RUN_AUTH_TOKEN || "").trim() || createLocalSupabaseTokenFrom(d1Token);
const proxySecret = String(process.env.DRY_RUN_PROXY_SECRET || process.env.INTERNAL_PROXY_SECRET || "").trim();
const outputPath = process.env.API_COMPARE_OUT || path.resolve("dry-run/20260527-112721/api-comparison-output.json");

const endpoints = [
  { name: "health", path: "/health", auth: false },
  { name: "notificationsConfig", path: "/notifications/config", auth: false },
  { name: "footer", path: "/footer", auth: false },
  { name: "homeSettings", path: "/home-settings", auth: false },
  { name: "operationsSummary", path: "/operations/summary", auth: true },
  { name: "operationsOrders", path: "/operations/orders?page=1&pageSize=20&includeTotal=true", auth: true },
  { name: "techniciansList", path: "/operations/dashboard?includeOrders=false", auth: true },
  { name: "technicianOrders", path: "/operations/technician/orders", auth: true, optional: true },
  { name: "notifications", path: "/notifications", auth: true },
];

if (!d1BaseUrl || !supabaseBaseUrl) {
  fail("D1_API_BASE_URL and SUPABASE_API_BASE_URL are required.");
}

const results = [];

for (const endpoint of endpoints) {
  if (endpoint.auth && (!d1Token || !supabaseToken)) {
    results.push({
      name: endpoint.name,
      status: "skipped",
      reason: "D1_DRY_RUN_AUTH_TOKEN/DRY_RUN_AUTH_TOKEN or SUPABASE_DRY_RUN_AUTH_TOKEN is not set",
    });
    continue;
  }

  const [d1Result, supabaseResult] = await Promise.all([
    fetchJson(`${d1BaseUrl}${endpoint.path}`, endpoint, d1Token),
    fetchJson(`${supabaseBaseUrl}${endpoint.path}`, endpoint, supabaseToken),
  ]);

  const normalizedD1 = normalizePayload(d1Result);
  const normalizedSupabase = normalizePayload(supabaseResult);
  const equal = isDeepStrictEqual(normalizedD1, normalizedSupabase);

  results.push({
    name: endpoint.name,
    path: endpoint.path,
    status: equal ? "match" : "different",
    d1Status: d1Result.status,
    supabaseStatus: supabaseResult.status,
    d1Shape: summarizeShape(normalizedD1.body),
    supabaseShape: summarizeShape(normalizedSupabase.body),
    differences: equal ? [] : diffValues(normalizedD1.body, normalizedSupabase.body).slice(0, 20),
  });
}

const output = { comparedAt: new Date().toISOString(), results };
fs.mkdirSync(path.dirname(outputPath), { recursive: true });
fs.writeFileSync(outputPath, `${JSON.stringify(output, null, 2)}\n`);
console.log(JSON.stringify(output, null, 2));
console.error(`API comparison output written to ${outputPath}`);

if (results.some((entry) => entry.status === "different")) {
  process.exitCode = 2;
}

function normalizeBaseUrl(value) {
  const text = String(value || "").trim().replace(/\/+$/, "");
  if (!text) {
    return "";
  }
  return text.endsWith("/api") ? text : `${text}/api`;
}

async function fetchJson(url, endpoint, authToken = "") {
  const headers = { Accept: "application/json" };
  if (proxySecret) {
    headers["x-tarkeeb-pro-proxy-secret"] = proxySecret;
  }
  if (endpoint.auth) {
    headers.Authorization = `Bearer ${authToken}`;
    if (workspaceRole) {
      headers["X-Workspace-Role"] = workspaceRole;
    }
  }

  try {
    const response = await fetch(url, { headers });
    const contentType = response.headers.get("content-type") || "";
    const body = contentType.includes("application/json") ? await response.json() : await response.text();
    return { status: response.status, body };
  } catch (error) {
    return { status: 0, body: { message: error?.message || String(error) } };
  }
}

function normalizePayload(result) {
  return {
    status: result.status,
    body: sortKeys(stripVolatile(result.body)),
  };
}

function stripVolatile(value) {
  if (Array.isArray(value)) {
    return value.map(stripVolatile);
  }

  if (!value || typeof value !== "object") {
    return value;
  }

  const output = {};
  for (const [key, entry] of Object.entries(value)) {
    if (["date", "iat", "exp"].includes(key) || /(?:At|_at)$/.test(key)) {
      output[key] = "__timestamp__";
      continue;
    }
    output[key] = stripVolatile(entry);
  }
  return output;
}

function sortKeys(value) {
  if (Array.isArray(value)) {
    return value.map(sortKeys);
  }

  if (!value || typeof value !== "object") {
    return value;
  }

  return Object.keys(value)
    .sort()
    .reduce((output, key) => {
      output[key] = sortKeys(value[key]);
      return output;
    }, {});
}

function summarizeShape(value) {
  if (Array.isArray(value)) {
    return `array(${value.length})`;
  }
  if (!value || typeof value !== "object") {
    return typeof value;
  }
  return Object.keys(value).sort();
}

function diffValues(left, right, path = "$") {
  if (isDeepStrictEqual(left, right)) {
    return [];
  }

  if (Array.isArray(left) || Array.isArray(right)) {
    if (!Array.isArray(left) || !Array.isArray(right)) {
      return [{ path, d1: summarizeValue(left), supabase: summarizeValue(right) }];
    }
    const differences = [];
    if (left.length !== right.length) {
      differences.push({ path: `${path}.length`, d1: left.length, supabase: right.length });
    }
    for (let index = 0; index < Math.min(left.length, right.length, 5); index += 1) {
      differences.push(...diffValues(left[index], right[index], `${path}[${index}]`));
      if (differences.length >= 20) {
        break;
      }
    }
    return differences;
  }

  if (!left || !right || typeof left !== "object" || typeof right !== "object") {
    return [{ path, d1: summarizeValue(left), supabase: summarizeValue(right) }];
  }

  const keys = Array.from(new Set([...Object.keys(left), ...Object.keys(right)])).sort();
  const differences = [];
  for (const key of keys) {
    differences.push(...diffValues(left[key], right[key], `${path}.${key}`));
    if (differences.length >= 20) {
      break;
    }
  }
  return differences;
}

function summarizeValue(value) {
  if (Array.isArray(value)) {
    return `array(${value.length})`;
  }
  if (value && typeof value === "object") {
    return `{${Object.keys(value).slice(0, 8).join(",")}}`;
  }
  if (typeof value === "string" && value.length > 120) {
    return `${value.slice(0, 117)}...`;
  }
  return value;
}

function fail(message) {
  console.error(message);
  process.exit(1);
}

function createLocalSupabaseTokenFrom(sourceToken = "") {
  const payload = decodeJwtPayload(sourceToken) || {
    sub: String(process.env.DRY_RUN_USER_ID || "1"),
    email: String(process.env.DRY_RUN_USER_EMAIL || "dry-run@example.local"),
    name: String(process.env.DRY_RUN_USER_NAME || "Dry Run"),
    role: workspaceRole || "operations_manager",
    roles: [workspaceRole || "operations_manager"],
    status: "active",
  };
  const now = Math.floor(Date.now() / 1000);
  const nextPayload = {
    ...payload,
    role: workspaceRole || payload.role || "operations_manager",
    roles: normalizeRoles(payload.roles || payload.workspaceRoles || payload.role || workspaceRole),
    workspaceRoles: normalizeRoles(payload.workspaceRoles || payload.roles || payload.role || workspaceRole),
    status: payload.status || "active",
    iat: now,
    exp: now + 60 * 60,
  };
  const secret = String(process.env.JWT_SECRET || "").trim() || "dev-secret";
  const header = { alg: "HS256", typ: "JWT" };
  const input = `${base64Url(JSON.stringify(header))}.${base64Url(JSON.stringify(nextPayload))}`;
  const signature = crypto.createHmac("sha256", secret).update(input).digest("base64url");
  return `${input}.${signature}`;
}

function decodeJwtPayload(value = "") {
  const parts = String(value || "").split(".");
  if (parts.length !== 3) {
    return null;
  }
  try {
    return JSON.parse(Buffer.from(parts[1], "base64url").toString("utf8"));
  } catch {
    return null;
  }
}

function base64Url(value) {
  return Buffer.from(value).toString("base64url");
}

function normalizeRoles(value) {
  const items = Array.isArray(value) ? value : [value];
  const roles = items.flatMap((item) => (Array.isArray(item) ? item : [item])).map((item) => String(item || "").trim()).filter(Boolean);
  return [...new Set(roles.length ? roles : [workspaceRole || "operations_manager"])];
}

function loadEnvFile(filePath) {
  if (!filePath || !fs.existsSync(filePath)) {
    return;
  }

  const content = fs.readFileSync(filePath, "utf8");
  for (const line of content.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#") || !trimmed.includes("=")) {
      continue;
    }
    const index = trimmed.indexOf("=");
    const key = trimmed.slice(0, index).trim();
    const rawValue = trimmed.slice(index + 1).trim();
    if (!key || process.env[key] !== undefined) {
      continue;
    }
    process.env[key] = rawValue.replace(/^['"]|['"]$/g, "");
  }
}
