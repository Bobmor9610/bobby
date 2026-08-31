import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

export const STAGING_PROJECT_REF = "dfxmvsydcjabmlkzmsru";
export const SYSTEM_OWNER_EMAIL = "bobmorgann1@gmail.com";

const STAGING_SUPABASE_URL = `https://${STAGING_PROJECT_REF}.supabase.co`;
const SENSITIVE_KEY_PATTERN = /password|token|secret|cookie|authorization|key/i;
const RECOGNIZED_WORKSPACE_ROLES = new Set([
  "admin",
  "customer_service",
  "operations_manager",
  "excel_uploader",
  "technician",
  "customer",
]);
const MAX_WORKSPACE_ROLES = RECOGNIZED_WORKSPACE_ROLES.size;
const MAX_AUTHORITY_GRANTS = 2;

export function normalizeOwnerEmail(value) {
  return String(value || "").trim().toLowerCase();
}

export function validateReason(value) {
  if (typeof value !== "string") {
    throw new Error("Reason must be provided as a string.");
  }
  const reason = value.trim();
  if (reason.length < 10 || reason.length > 500) {
    throw new Error("Reason must contain between 10 and 500 characters.");
  }
  return reason;
}

export function assertSystemOwnerTarget({ environment, expectedRef, email } = {}) {
  if (String(environment || "").trim().toLowerCase() !== "staging") {
    throw new Error("System owner authority operations are Staging only.");
  }
  if (String(expectedRef || "").trim() !== STAGING_PROJECT_REF) {
    throw new Error("Staging project ref mismatch.");
  }
  if (email === undefined || !String(email).trim()) {
    throw new Error("System owner target email is required.");
  }
  if (normalizeOwnerEmail(email) !== SYSTEM_OWNER_EMAIL) {
    throw new Error("System owner target email mismatch.");
  }
  return {
    environment: "staging",
    expectedRef: STAGING_PROJECT_REF,
    email: SYSTEM_OWNER_EMAIL,
  };
}

export function parseSystemOwnerArgs(argv) {
  const { values, positionals } = parseArgs({
    args: argv,
    allowPositionals: true,
    strict: true,
    options: {
      environment: { type: "string" },
      "expected-ref": { type: "string" },
      email: { type: "string" },
      reason: { type: "string" },
    },
  });

  if (positionals.length !== 1 || !["inspect", "grant", "revoke"].includes(positionals[0])) {
    throw new Error("Command must be exactly one of inspect, grant, or revoke.");
  }

  const target = assertSystemOwnerTarget({
    environment: values.environment,
    expectedRef: values["expected-ref"],
    email: values.email,
  });
  const command = positionals[0];
  if (command === "inspect" && values.reason !== undefined) {
    throw new Error("Inspect is read-only and does not accept a reason.");
  }

  return {
    command,
    environment: target.environment,
    expectedRef: target.expectedRef,
    email: target.email,
    reason: command === "inspect" ? null : validateReason(values.reason),
  };
}

export function sanitizeOutput(value, seen = new WeakSet()) {
  if (value === null || typeof value !== "object") return value;
  if (seen.has(value)) return "[REDACTED]";
  seen.add(value);

  if (Array.isArray(value)) {
    return value.map((entry) => sanitizeOutput(entry, seen));
  }

  return Object.fromEntries(Object.entries(value).map(([key, entry]) => [
    key,
    SENSITIVE_KEY_PATTERN.test(key) ? "[REDACTED]" : sanitizeOutput(entry, seen),
  ]));
}

export function serializeSanitizedSummary(summary) {
  return JSON.stringify(sanitizeOutput(summary), null, 2);
}

function defaultReadProjectRef() {
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
  return fs.readFileSync(path.join(root, "supabase", ".temp", "project-ref"), "utf8").trim();
}

function assertLinkedProjectRef(expectedRef, readProjectRef) {
  let linkedRef;
  try {
    linkedRef = String(readProjectRef() || "").trim();
  } catch {
    throw new Error("Linked project ref mismatch: unable to read supabase/.temp/project-ref.");
  }
  if (linkedRef !== expectedRef) {
    throw new Error("Linked project ref mismatch: exact Staging link required.");
  }
}

function isLegacyJwt(value) {
  const parts = String(value || "").trim().split(".");
  return parts.length === 3 && parts.every(Boolean) && /^eyJ[A-Za-z0-9_-]*$/.test(parts[0]);
}

function readStagingCredentials(env) {
  const configuredUrl = String(env.SUPABASE_STAGING_URL || STAGING_SUPABASE_URL).trim().replace(/\/+$/, "");
  let parsedUrl;
  try {
    parsedUrl = new URL(configuredUrl);
  } catch {
    throw new Error("SUPABASE_STAGING_URL is invalid.");
  }
  if (parsedUrl.origin !== STAGING_SUPABASE_URL || parsedUrl.pathname !== "/" || parsedUrl.search || parsedUrl.hash) {
    throw new Error("SUPABASE_STAGING_URL target mismatch.");
  }

  const apiKey = String(
    env.SUPABASE_STAGING_SECRET_KEY || env.SUPABASE_SECRET_KEY || env.SUPABASE_SERVICE_ROLE_KEY || "",
  ).trim();
  if (!apiKey) throw new Error("A backend Supabase credential is required from the established environment variables.");

  return { baseUrl: parsedUrl.origin, apiKey };
}

function serviceHeaders(apiKey, extra = {}) {
  return {
    Accept: "application/json",
    apikey: apiKey,
    ...(isLegacyJwt(apiKey) ? { Authorization: `Bearer ${apiKey}` } : {}),
    ...extra,
  };
}

async function requestJson(fetchImpl, baseUrl, apiKey, endpoint, init = {}) {
  const response = await fetchImpl(`${baseUrl}/rest/v1/${endpoint}`, {
    method: "GET",
    ...init,
    headers: serviceHeaders(apiKey, init.headers),
  });
  if (!response?.ok) {
    throw new Error(`Supabase REST request failed (${response?.status || "unknown"}) for ${endpoint.split("?")[0]}.`);
  }
  try {
    return await response.json();
  } catch {
    throw new Error(`Supabase REST returned invalid JSON for ${endpoint.split("?")[0]}.`);
  }
}

function isJsonObject(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function isPositiveSafeInteger(value) {
  return typeof value === "number" && Number.isSafeInteger(value) && value > 0;
}

function isNullablePositiveSafeInteger(value) {
  return value === null || isPositiveSafeInteger(value);
}

function isNonEmptyString(value) {
  return typeof value === "string" && value.length > 0 && value === value.trim();
}

function hasValidBoundedReason(value) {
  if (typeof value !== "string") return false;
  const trimmed = value.trim();
  return trimmed.length >= 10 && trimmed.length <= 500;
}

function isValidUuid(value) {
  return typeof value === "string"
    && /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);
}

function isValidTimestamp(value) {
  return typeof value === "string"
    && value.length > 0
    && value === value.trim()
    && Number.isFinite(Date.parse(value));
}

function requireOneTargetUser(rows) {
  if (!Array.isArray(rows) || rows.length === 0) throw new Error("System owner target application user not found.");
  if (rows.length !== 1) throw new Error("System owner target application user is not unique.");
  const user = rows[0];
  if (
    !isJsonObject(user) ||
    !isPositiveSafeInteger(user.id) ||
    typeof user.email !== "string" ||
    !isNonEmptyString(user.role) ||
    typeof user.status !== "string" ||
    (user.auth_user_id !== null && !isValidUuid(user.auth_user_id)) ||
    normalizeOwnerEmail(user.email) !== SYSTEM_OWNER_EMAIL
  ) {
    throw new Error("System owner target application identity mismatch.");
  }
  if (user.status !== "active") throw new Error("System owner target must be active.");
  if (!user.auth_user_id) throw new Error("System owner target must be Auth-linked.");
  return user;
}

function requireExplicitAdmin(user, roleRows) {
  if (!Array.isArray(roleRows)) throw new Error("System owner role inspection returned an invalid result.");
  if (roleRows.length > MAX_WORKSPACE_ROLES) {
    throw new Error("System owner role inspection exceeded its bounded result.");
  }
  const roles = [];
  for (const row of roleRows) {
    if (
      !isJsonObject(row) ||
      !isPositiveSafeInteger(row.user_id) ||
      row.user_id !== user.id ||
      typeof row.role !== "string" ||
      !RECOGNIZED_WORKSPACE_ROLES.has(row.role) ||
      roles.includes(row.role)
    ) {
      throw new Error("System owner role inspection returned a malformed row.");
    }
    roles.push(row.role);
  }
  if (user.role !== "admin" && !roles.includes("admin")) {
    throw new Error("System owner target must have an explicit admin role.");
  }
}

function activeAuthorityState(grantRows, targetUserId) {
  if (!Array.isArray(grantRows)) throw new Error("System authority grant inspection returned an invalid result.");
  if (grantRows.length > MAX_AUTHORITY_GRANTS) {
    throw new Error("System authority grant inspection exceeded its bounded result.");
  }
  const seenIds = new Set();
  let activeGrant = null;
  for (const grant of grantRows) {
    if (!isJsonObject(grant)) {
      throw new Error("System authority grant inspection returned a malformed row.");
    }
    const grantReasonValid = hasValidBoundedReason(grant.grant_reason);
    const isActive = grant?.revoked_at === null;
    const activeShapeValid = isActive
      && grant.revoked_by_user_id === null
      && grant.revocation_reason === null;
    const revokedShapeValid = !isActive
      && isValidTimestamp(grant.revoked_at)
      && isNullablePositiveSafeInteger(grant.revoked_by_user_id)
      && hasValidBoundedReason(grant.revocation_reason);
    if (
      !isPositiveSafeInteger(grant.id) || seenIds.has(grant.id) ||
      !isPositiveSafeInteger(grant.user_id) || grant.user_id !== targetUserId ||
      typeof grant.authority !== "string" || grant.authority !== "system_owner" ||
      !isValidTimestamp(grant.granted_at) ||
      !isNullablePositiveSafeInteger(grant.granted_by_user_id) ||
      !grantReasonValid ||
      (!activeShapeValid && !revokedShapeValid)
    ) {
      throw new Error("System authority grant inspection returned a malformed row.");
    }
    seenIds.add(grant.id);
    if (isActive) {
      if (activeGrant) throw new Error("System authority grant inspection returned multiple active rows.");
      activeGrant = grant;
    }
  }
  const latestGrant = grantRows[0] || null;
  return {
    authority: "system_owner",
    active: Boolean(activeGrant),
    grantId: activeGrant?.id || (latestGrant ? latestGrant.id : null),
  };
}

export async function executeSystemOwnerAuthority(args, {
  env = process.env,
  fetchImpl = globalThis.fetch,
  readProjectRef = defaultReadProjectRef,
} = {}) {
  const target = assertSystemOwnerTarget(args);
  if (!["inspect", "grant", "revoke"].includes(args?.command)) {
    throw new Error("Unsupported system owner authority command.");
  }
  const reason = args.command === "inspect" ? null : validateReason(args.reason);
  assertLinkedProjectRef(target.expectedRef, readProjectRef);
  if (typeof fetchImpl !== "function") throw new Error("Fetch implementation is unavailable.");

  const { baseUrl, apiKey } = readStagingCredentials(env);
  const encodedEmail = encodeURIComponent(`eq.${SYSTEM_OWNER_EMAIL}`);
  const users = await requestJson(
    fetchImpl,
    baseUrl,
    apiKey,
    `users?select=id,email,role,status,auth_user_id&email=${encodedEmail}&limit=2`,
  );
  const user = requireOneTargetUser(users);

  const roles = await requestJson(
    fetchImpl,
    baseUrl,
    apiKey,
    `user_workspace_roles?select=user_id,role&user_id=eq.${user.id}&limit=${MAX_WORKSPACE_ROLES + 1}`,
  );
  requireExplicitAdmin(user, roles);

  const grants = await requestJson(
    fetchImpl,
    baseUrl,
    apiKey,
    `system_authority_grants?select=id,user_id,authority,granted_at,granted_by_user_id,grant_reason,revoked_at,revoked_by_user_id,revocation_reason&user_id=eq.${user.id}&authority=eq.system_owner&order=granted_at.desc,id.desc&limit=${MAX_AUTHORITY_GRANTS}`,
  );
  let authorityState = activeAuthorityState(grants, user.id);
  let auditResult = null;

  if (args.command !== "inspect") {
    const result = await requestJson(
      fetchImpl,
      baseUrl,
      apiKey,
      "rpc/set_system_owner_authority",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          p_user_id: user.id,
          p_active: args.command === "grant",
          p_actor_user_id: null,
          p_reason: reason,
        }),
      },
    );
    const expectedActive = args.command === "grant";
    const expectedOutcomes = expectedActive ? new Set(["granted", "already_active"]) : new Set(["revoked"]);
    if (
      !isJsonObject(result) ||
      !isPositiveSafeInteger(result.userId) ||
      result.userId !== user.id ||
      typeof result.outcome !== "string" ||
      typeof result.authority !== "string" ||
      result.authority !== "system_owner" ||
      typeof result.active !== "boolean" ||
      result.active !== expectedActive ||
      !isPositiveSafeInteger(result.grantId) ||
      !expectedOutcomes.has(result.outcome)
    ) {
      throw new Error("Authority RPC result mismatch.");
    }
    authorityState = {
      authority: result.authority,
      active: result.active,
      grantId: result.grantId,
    };
    auditResult = result.outcome;
  }

  return {
    projectRef: target.expectedRef,
    applicationUserId: user.id,
    active: user.status === "active",
    authLinked: Boolean(user.auth_user_id),
    adminRole: true,
    authorityState,
    auditResult,
  };
}

async function main() {
  try {
    const args = parseSystemOwnerArgs(process.argv.slice(2));
    const summary = await executeSystemOwnerAuthority(args);
    process.stdout.write(`${serializeSanitizedSummary(summary)}\n`);
  } catch (error) {
    process.stderr.write(`${serializeSanitizedSummary({ ok: false, error: String(error?.message || error || "Command failed") })}\n`);
    process.exitCode = 1;
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  await main();
}
