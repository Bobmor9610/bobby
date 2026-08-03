const ADMIN_TOKEN_HEADER = "x-admin-token";
const APP_PASSWORD_HEADER = "x-app-password";

function legacyQueryCredentialsEnabled(env = {}) {
  return String(env.LEGACY_QUERY_CREDENTIALS_ENABLED || "").trim().toLowerCase() === "true";
}

function emitLegacyQueryCredentialEvent(request, env, credential, disposition, logger = console) {
  if (String(env?.OBSERVABILITY_HTTP_LOGS || "").toLowerCase() !== "true") {
    return false;
  }

  let path = "";
  try {
    path = new URL(request.url).pathname.slice(0, 200);
  } catch {
    // Keep malformed URLs out of telemetry rather than logging the raw input.
  }

  logger.warn(JSON.stringify({
    event: "legacy_query_credential_transport",
    credential,
    disposition,
    path,
    requestId: String(request.headers.get("X-Request-ID") || "").slice(0, 100),
    createdAt: new Date().toISOString(),
  }));
  return true;
}

function bearerToken(request) {
  const authorization = String(request.headers.get("authorization") || "");
  return /^Bearer\s+/i.test(authorization) ? authorization.replace(/^Bearer\s+/i, "").trim() : "";
}

export function readAdminToken(request, env = {}, logger = console) {
  const bearer = bearerToken(request);
  if (bearer) return { value: bearer, transport: "authorization" };

  const header = String(request.headers.get(ADMIN_TOKEN_HEADER) || "").trim();
  if (header) return { value: header, transport: "header" };

  const query = String(new URL(request.url).searchParams.get("token") || "").trim();
  if (query) {
    const enabled = legacyQueryCredentialsEnabled(env);
    emitLegacyQueryCredentialEvent(request, env, "admin_token", enabled ? "accepted" : "rejected", logger);
    if (!enabled) return { value: "", transport: "rejected_query" };
    return { value: query, transport: "query" };
  }

  return { value: "", transport: "none" };
}

export function readAppPassword(request, env = {}, logger = console) {
  const header = String(request.headers.get(APP_PASSWORD_HEADER) || "").trim();
  if (header) return { value: header, transport: "header" };

  const url = new URL(request.url);
  const query = String(url.searchParams.get("password") || url.searchParams.get("app_password") || "").trim();
  if (query) {
    const enabled = legacyQueryCredentialsEnabled(env);
    emitLegacyQueryCredentialEvent(request, env, "app_password", enabled ? "accepted" : "rejected", logger);
    if (!enabled) return { value: "", transport: "rejected_query" };
    return { value: query, transport: "query" };
  }

  return { value: "", transport: "none" };
}

export async function timingSafeEqual(left, right) {
  const encoder = new TextEncoder();
  const [leftDigest, rightDigest] = await Promise.all([
    crypto.subtle.digest("SHA-256", encoder.encode(String(left || ""))),
    crypto.subtle.digest("SHA-256", encoder.encode(String(right || ""))),
  ]);
  const leftBytes = new Uint8Array(leftDigest);
  const rightBytes = new Uint8Array(rightDigest);
  let difference = 0;
  for (let index = 0; index < leftBytes.length; index += 1) {
    difference |= leftBytes[index] ^ rightBytes[index];
  }
  return difference === 0;
}

export async function isAdminRequestAuthorized(request, env, logger = console) {
  const configuredToken = String(env?.ADMIN_TOKEN || "").trim();
  if (!configuredToken) return false;

  const candidate = readAdminToken(request, env, logger).value;
  if (!candidate) return false;
  return timingSafeEqual(candidate, configuredToken);
}
