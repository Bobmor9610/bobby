import { readAuthTokenFromRequest } from "../services/authService.js";

export const DEFAULT_ALLOWED_ORIGINS = [
  "http://localhost:3000",
  "http://127.0.0.1:3000",
  "http://localhost",
  "http://127.0.0.1",
  "https://localhost",
  "https://127.0.0.1",
  "capacitor://localhost",
  "https://trkeebpro.app",
  "https://www.trkeebpro.app",
];

const DEVELOPMENT_ORIGIN_PATTERNS = [/^https?:\/\/localhost(?::\d+)?$/i, /^https?:\/\/127\.0\.0\.1(?::\d+)?$/i];
const EXCEL_RATE_LIMIT_PATHS = new Set([
  "/api/operations/excel-import/preview-upload",
  "/api/operations/excel-import/upload",
  "/api/accounting/additional-works/export",
  "/api/accounting/aw-reports/reconciliation.xlsx",
  "/api/accounting/aw-reports/invariants.xlsx",
  "/api/accounting/aw-reports/customer-statement.xlsx",
  "/api/accounting/aw-reports/contractor-statement.xlsx",
  "/api/accounting/aw-reports/awaiting-external-invoice.xlsx",
]);
const PROJECT_SITE_IMPORT_PREVIEW_PATH = /^\/api\/projects\/[^/]+\/site-imports\/preview$/;
const CUSTOMER_INSTALLATION_REPORT_EXPORT_PATH = /^\/api\/customer\/projects\/[^/]+\/installation-report\.xlsx$/;
const CUSTOMER_SCHOOL_SUBMISSION_PATH = /^\/api\/customer\/projects\/[^/]+\/schools\/[^/]+\/submissions$/;
const AW_REFUND_PROOF_UPLOAD_PATH = /^\/api\/technician\/aw-refunds\/[1-9]\d{0,15}\/proof$/;
const FINANCE_FILE_UPLOAD_PATH = /^\/api\/accounting\/finance-files$/;
// Copper A: the technician's copper receipt upload (R2 write + finance_files row), held to the same bucket as the other uploads.
const COPPER_RECEIPT_UPLOAD_PATH = /^\/api\/technician\/orders\/(?:ORD-)?[1-9]\d{0,15}\/copper-claims$/;
const RATE_LIMIT_POLICIES = {
  auth: { binding: "AUTH_RATE_LIMITER", envLimit: "RATE_LIMIT_AUTH", defaultLimit: 10 },
  excel: { binding: "EXCEL_RATE_LIMITER", envLimit: "RATE_LIMIT_EXCEL", defaultLimit: 5 },
  customerUpload: { binding: "EXCEL_RATE_LIMITER", envLimit: "RATE_LIMIT_CUSTOMER_UPLOAD", defaultLimit: 5 },
  technician: { binding: "TECHNICIAN_RATE_LIMITER", envLimit: "RATE_LIMIT_TECHNICIAN", defaultLimit: 90 },
  api: { binding: "API_RATE_LIMITER", envLimit: "RATE_LIMIT_API", defaultLimit: 100 },
};

export function isTrustedApiRequest(request, env = {}) {
  if (request.method === "OPTIONS") {
    return true;
  }

  const url = new URL(request.url);
  if (url.pathname === "/api/health") {
    return true;
  }
  if (url.pathname === "/api/whatsapp/webhook") {
    return true;
  }
  if (url.pathname === "/api/provider-sync/orders" && hasValidProviderSyncToken(request, env)) {
    return true;
  }
  if (url.pathname === "/api/internal/operations/orders/auto-assign" && hasValidVpsAutomationToken(request, env)) {
    return true;
  }
  if (url.pathname.startsWith("/api/technician/") && (hasValidTechnicianAppToken(request, env) || hasBearerAuthToken(request))) {
    return true;
  }
  if (url.pathname === "/api/kumeeltech/app-status") {
    // The field app's POST control check carries no shared secret; it only reads a decision
    // and records the installation. The legacy GET keeps its token requirement.
    if (String(request.method || "GET").toUpperCase() === "POST") return true;
    return hasValidTechnicianAppToken(request, env) || hasValidKillSwitchToken(request, env);
  }
  if (isTrustedTechnicianAppGatewayRequest(request, env)) {
    return true;
  }

  if (!isProductionRuntime(env)) {
    return true;
  }

  const expectedSecret = String(env.INTERNAL_PROXY_SECRET || "").trim();
  if (!expectedSecret) {
    return false;
  }

  const proxySecret = String(request.headers.get("x-tarkeeb-pro-proxy-secret") || "").trim();
  return proxySecret === expectedSecret;
}

export function hasValidTechnicianAppToken(request, env = {}) {
  const expectedToken = String(env.TECHNICIAN_APP_API_KEY || "").trim();
  if (!expectedToken) {
    return false;
  }

  const appHeaderToken = String(request.headers.get("x-technician-app-key") || "").trim();
  return constantTimeEqual(appHeaderToken, expectedToken);
}

export function hasBearerAuthToken(request) {
  const authHeader = String(request.headers.get("authorization") || "").trim();
  const bearerMatch = authHeader.match(/^Bearer\s+(.+)$/i);
  return Boolean(String(bearerMatch?.[1] || "").trim());
}

export function isTrustedTechnicianAppGatewayRequest(request, env = {}) {
  if (!hasValidTechnicianAppToken(request, env)) {
    return false;
  }

  const url = new URL(request.url);
  const method = String(request.method || "GET").toUpperCase();
  const workspaceRole = String(request.headers.get("x-workspace-role") || "").trim().toLowerCase();

  if (url.pathname === "/api/auth/login" && method === "POST") {
    return workspaceRole === "technician";
  }

  if (url.pathname === "/api/operations/technician/orders" && method === "GET") {
    return true;
  }

  return /^\/api\/technician\/work-orders\/[^/]+\/installation-photos$/.test(url.pathname) && method === "POST";
}

export function hasValidKillSwitchToken(request, env = {}) {
  const expectedToken = String(env.KILL_SWITCH_API_KEY || env.TECHNICIAN_APP_API_KEY || "").trim();
  if (!expectedToken) {
    return false;
  }

  const headerToken = String(request.headers.get("x-kill-switch-key") || "").trim();
  return constantTimeEqual(headerToken, expectedToken);
}

export function hasValidProviderSyncToken(request, env = {}) {
  const expectedToken = String(env.SYNC_TOKEN || "").trim();
  if (!expectedToken) {
    return false;
  }

  const authHeader = String(request.headers.get("authorization") || "").trim();
  const bearerMatch = authHeader.match(/^Bearer\s+(.+)$/i);
  const bearerToken = bearerMatch ? String(bearerMatch[1] || "").trim() : "";
  const providerHeaderToken = String(request.headers.get("x-provider-sync-token") || "").trim();
  return constantTimeEqual(bearerToken, expectedToken) || constantTimeEqual(providerHeaderToken, expectedToken);
}

export function hasValidVpsAutomationToken(request, env = {}) {
  const expectedToken = String(env.VPS_AUTOMATION_TOKEN || "").trim();
  if (!expectedToken) {
    return false;
  }

  const headerToken = String(request.headers.get("x-vps-automation-token") || "").trim();
  return constantTimeEqual(headerToken, expectedToken);
}

export function constantTimeEqual(value, expected) {
  const left = String(value || "");
  const right = String(expected || "");
  const maxLength = Math.max(left.length, right.length);
  let diff = left.length ^ right.length;

  for (let index = 0; index < maxLength; index += 1) {
    diff |= (left.charCodeAt(index) || 0) ^ (right.charCodeAt(index) || 0);
  }

  return diff === 0 && right.length > 0;
}

export function isProductionRuntime(env = {}) {
  const mode = String(env.ENVIRONMENT || env.NODE_ENV || env.SUPABASE_API_MODE || "").trim().toLowerCase();
  const pagesBranch = String(env.CF_PAGES_BRANCH || "").trim().toLowerCase();
  return mode === "production" || pagesBranch === "production";
}

export function isApplicationEnabled(env = {}) {
  return String(env.APP_ENABLED ?? "true").trim().toLowerCase() !== "false";
}

export async function enforceSecurityRateLimit(request, env = {}) {
  const url = new URL(request.url);
  const method = String(request.method || "GET").toUpperCase();
  if (method === "OPTIONS" || url.pathname === "/api/health") {
    return { allowed: true };
  }

  const policyName = resolveRateLimitPolicy(url.pathname, method);
  if (!policyName) {
    return { allowed: true };
  }

  const policy = RATE_LIMIT_POLICIES[policyName];
  // Credential text is caller-controlled until route authentication. Bound
  // aggregate ingress first, so token rotation cannot create unlimited buckets.
  // Keep the higher IP ceiling separate from office users' individual budgets.
  if (policyName !== "auth") {
    const admission = await enforceIpAdmission(request, env);
    if (!admission.allowed) return admission;
  }
  const identity = await buildRateLimitIdentity(request, policyName);
  const limiter = env[policy.binding];
  if (limiter?.limit) {
    try {
      const result = await limiter.limit({ key: `${policyName}:${identity}` });
      return result?.success
        ? { allowed: true }
        : { allowed: false, retryAfterSeconds: 60 };
    } catch (error) {
      console.error("Cloudflare rate limiter failed; using fallback", {
        policy: policyName,
        message: error?.message || String(error),
      });
    }
  }

  return enforceFallbackKvRateLimit(env, policyName, identity, policy);
}

async function enforceIpAdmission(request, env) {
  const identity = `ip:${readClientIp(request)}`;
  const limiter = env.SECURITY_IP_RATE_LIMITER;
  if (limiter?.limit) {
    try {
      const result = await limiter.limit({ key: `ingress:${identity}` });
      return result?.success ? { allowed: true } : { allowed: false, retryAfterSeconds: 60 };
    } catch {
      console.error("Cloudflare ingress limiter failed; using KV fallback");
    }
  }
  return enforceFallbackKvRateLimit(env, "ingress", identity, {
    envLimit: "RATE_LIMIT_IP", defaultLimit: 600,
  });
}

function readClientIp(request) {
  // Cloudflare supplies this header at the edge. Do not trust caller-provided
  // X-Forwarded-For on direct requests.
  return String(request.headers.get("CF-Connecting-IP") || "unknown").trim().slice(0, 80);
}

function resolveRateLimitPolicy(path, method = "GET") {
  if (path === "/app-status") return "api";
  if (String(path || "").startsWith("/admin/api/")) return "auth";
  if (!String(path || "").startsWith("/api/")) return "";
  if (String(path).startsWith("/api/customer/access/")) return "auth";
  if (String(path).startsWith("/api/auth/") || String(path).startsWith("/api/mobile/auth/")) return "auth";
  if (method === "POST" && (CUSTOMER_SCHOOL_SUBMISSION_PATH.test(String(path)) || AW_REFUND_PROOF_UPLOAD_PATH.test(String(path)) || FINANCE_FILE_UPLOAD_PATH.test(String(path))
    || COPPER_RECEIPT_UPLOAD_PATH.test(String(path)))) return "customerUpload";
  if (
    EXCEL_RATE_LIMIT_PATHS.has(path) ||
    PROJECT_SITE_IMPORT_PREVIEW_PATH.test(String(path)) ||
    CUSTOMER_INSTALLATION_REPORT_EXPORT_PATH.test(String(path))
  ) {
    return "excel";
  }
  if (String(path).startsWith("/api/technician/") || path === "/api/operations/technician/orders") {
    return "technician";
  }
  return "api";
}

async function buildRateLimitIdentity(request, policyName) {
  const ip = readClientIp(request);

  if (policyName === "auth") {
    return `ip:${ip}`;
  }

  const credentials = [
    readAuthTokenFromRequest(request),
    request.headers.get("X-Provider-Sync-Token"),
    request.headers.get("X-VPS-Automation-Token"),
    request.headers.get("X-Technician-App-Key"),
  ].map((value) => String(value || "").trim()).find(Boolean);

  if (!credentials) {
    return `ip:${ip}`;
  }

  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(credentials));
  const hash = [...new Uint8Array(digest)]
    .slice(0, 16)
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");
  return `actor:${hash}`;
}

async function enforceFallbackKvRateLimit(env, policyName, identity, policy) {
  const kv = env.SECURITY_RATE_LIMIT_KV || env.LICENSE_KV;
  if (!kv?.get || !kv?.put) {
    return { allowed: true };
  }

  const bucket = Math.floor(Date.now() / 60_000);
  const key = `rate:${bucket}:${policyName}:${identity}`;
  const current = Number(await kv.get(key) || 0);
  const limit = readPositiveInteger(env[policy.envLimit], policy.defaultLimit);
  if (current >= limit) {
    return { allowed: false, retryAfterSeconds: 60 };
  }
  await kv.put(key, String(current + 1), { expirationTtl: 90 });
  return { allowed: true };
}

function readPositiveInteger(value, fallback) {
  const parsed = Number.parseInt(String(value || ""), 10);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : fallback;
}

export function buildSecurityHeaders() {
  return {
    "Strict-Transport-Security": "max-age=31536000; includeSubDomains; preload",
    "X-Frame-Options": "DENY",
    "X-Content-Type-Options": "nosniff",
    "Referrer-Policy": "no-referrer",
    "Permissions-Policy": "camera=(), geolocation=(), microphone=(), payment=(), usb=()",
    "Cross-Origin-Resource-Policy": "same-origin",
    "Cache-Control": "private, no-store, no-cache, must-revalidate",
    Pragma: "no-cache",
    Expires: "0",
  };
}

const UNSAFE_METHODS = new Set(["POST", "PUT", "PATCH", "DELETE"]);

// Defense in depth for the browser session cookie (it is also SameSite=Lax and host-only):
// a cookie-authenticated write must come from an allowed origin. Bearer/API-token clients and
// non-browser callers without Origin/Sec-Fetch-Site are unaffected.
export function isCrossSiteCookieWrite(request, env = {}) {
  if (!UNSAFE_METHODS.has(String(request.method || "").toUpperCase())) return false;
  if (/^Bearer\s+\S/i.test(String(request.headers.get("authorization") || "").trim())) return false;
  const cookies = String(request.headers.get("cookie") || "");
  if (!/(?:^|;\s*)tarkeeb_session=/.test(cookies)) return false;
  const origin = String(request.headers.get("origin") || "").trim();
  if (origin) return !getAllowedOrigins(env).includes(origin);
  const site = String(request.headers.get("sec-fetch-site") || "").trim().toLowerCase();
  return site === "cross-site" || site === "same-site";
}

export function buildCorsHeaders(request, env = {}) {
  const requestOrigin = request.headers.get("Origin");
  const requestedHeaders = String(request.headers.get("Access-Control-Request-Headers") || "")
    .split(",")
    .map((header) => header.trim())
    .filter(Boolean);
  const allowedOrigins = getAllowedOrigins(env);
  const allowOrigin = requestOrigin && allowedOrigins.includes(requestOrigin) ? requestOrigin : "";
  const allowHeaders = [
    "Content-Type",
    "Authorization",
    "X-Workspace-Role",
    "X-Provider-Sync-Token",
    "X-VPS-Automation-Token",
    "X-Technician-App-Key",
    "x-tarkeeb-pro-proxy-secret",
    ...requestedHeaders,
  ];

  const headers = {
    "Access-Control-Allow-Methods": "GET,POST,PUT,PATCH,DELETE,OPTIONS",
    "Access-Control-Allow-Headers": [...new Set(allowHeaders)].join(","),
    "Access-Control-Expose-Headers": "X-Request-ID,Server-Timing,Retry-After",
    "Access-Control-Allow-Credentials": "true",
    "Access-Control-Max-Age": "86400",
    Vary: "Origin, Access-Control-Request-Headers",
  };
  if (allowOrigin) {
    headers["Access-Control-Allow-Origin"] = allowOrigin;
  }
  return headers;
}

export function getAllowedOrigins(env = {}) {
  const configuredOrigins = String(env.CORS_ALLOWED_ORIGINS || "")
    .split(",")
    .map((origin) => origin.trim())
    .filter(Boolean);

  if (isProductionRuntime(env)) {
    return [...new Set(configuredOrigins.filter((origin) => !isDevelopmentOrigin(origin)))];
  }

  return [...new Set([...configuredOrigins, ...DEFAULT_ALLOWED_ORIGINS])];
}

function isDevelopmentOrigin(origin) {
  return DEVELOPMENT_ORIGIN_PATTERNS.some((pattern) => pattern.test(origin));
}
