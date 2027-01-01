// edge-api/src/services/awV2Common.js
// Shared Worker layer for additional works accounting phase 1. The Worker checks flags, the exact
// workspace role, body size and shape, then forwards to service-role RPCs that re-check everything
// in one transaction. Money and quantities are strings; amounts are never computed here.
import { MONEY_PATTERN, QUANTITY_PATTERN } from "./awMoney.js";
import { CPO_ERRORS } from "./customerPaidOrdersInput.js";

export const MAX_JSON_BYTES = 16 * 1024;
export const MAX_PROOF_BYTES = 10 * 1024 * 1024;
export const FINANCE_UPLOAD_ENVELOPE_BYTES = MAX_PROOF_BYTES + 64 * 1024; // multipart envelope; the route body ceiling is 11 MiB
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

export const AW_V2_ROLES = Object.freeze({
  technician: Object.freeze(["technician"]),
  accountant: Object.freeze(["accountant"]),
  accountingRead: Object.freeze(["accountant", "admin"]),
  fullCancel: Object.freeze(["accountant", "admin"]),
  payoutConfirm: Object.freeze(["accountant", "admin"]),
  summary: Object.freeze(["operations_manager", "admin", "accountant"]),
  status: Object.freeze(["technician", "accountant", "admin", "operations_manager"]),
});

const codes = (status, list) => list.map((code) => [code, status]);
// Every AW_/FIN_/INST_ code the Worker or the PR 2 SQL can emit. Codes absent here fall back through
// statusForCode(): PT409 -> 409, anything else -> 400 (plain validation, e.g. AW_PAYLOAD_INVALID).
export const STATUS_BY_CODE = Object.freeze(Object.fromEntries([
  ...codes(403, ["AW_ACTOR_INVALID", "AW_ACTOR_NOT_FOUND", "AW_SELF_DECISION_FORBIDDEN", "FIN_OWNER_REQUIRED", "INST_COPPER_NOT_YOURS"]),
  ...codes(404, ["AW_REQUEST_NOT_FOUND", "AW_ORDER_NOT_FOUND", "FIN_ACCOUNT_NOT_FOUND", "FIN_BRANCH_NOT_FOUND", "FIN_REFUND_NOT_FOUND",
    "FIN_BATCH_NOT_FOUND", "FIN_RECEIVABLE_NOT_FOUND", "FIN_INVOICE_NOT_FOUND", "FIN_FILE_NOT_FOUND", "FIN_BANK_TRANSACTION_NOT_FOUND",
    "FIN_SOURCE_NOT_FOUND", "INST_ACCRUAL_NOT_FOUND", "INST_DEDUCTION_NOT_FOUND", "INST_LINE_NOT_FOUND", "INST_RULE_NOT_FOUND",
    "INST_SETTLEMENT_NOT_FOUND", "INST_SOURCE_NOT_FOUND", "INST_STATEMENT_NOT_FOUND", "INST_PROFILE_NOT_FOUND",
    "DAFTRA_LINK_NOT_FOUND", "DAFTRA_CLIENT_NOT_FOUND", "DAFTRA_OUTBOX_NOT_FOUND", "INST_COPPER_NOT_FOUND", "INST_COPPER_INVOICE_NOT_FOUND"]),
  ...codes(409, ["AW_VERSION_CONFLICT", "AW_INVALID_STATE", "AW_IDEMPOTENCY_KEY_REUSED", "AW_OPEN_REQUEST_EXISTS", "AW_ORDER_NOT_ELIGIBLE",
    "AW_PARENT_NOT_PAID", "AW_PRICE_LOCKED", "AW_COLLECTION_BLOCKED_PENDING_DECISION", "AW_ALREADY_PAID", "AW_BUYER_REQUIRED",
    "AW_EXECUTED_CANNOT_CANCEL", "AW_CANCELLATION_REQUESTED", "AW_QUANTITY_ALREADY_CORRECTED", "AW_EXTERNAL_INVOICE_EXISTS",
    "AW_EXTERNAL_NUMBER_EXISTS", "AW_EXTERNAL_INVOICE_REQUIRED", "AW_EXTERNAL_INVOICE_TOTAL_MISMATCH", "AW_RECEIPT_NOT_VERIFIED",
    "AW_REFUND_PENDING", "AW_INVOICE_UNPAID", "AW_REQUEST_BUSY", "AW_CONFLICT", "AW_BUYER_ROOT_MISMATCH", "AW_CONTRACTOR_UNRESOLVED",
    "CPO_QUOTE_REQUEST_ONLY", "AW_EXTERNAL_CREDIT_NOTE_EXISTS", "AW_INVOICE_ACCOUNT_MISMATCH", "AW_NOTHING_TO_REFUND", "AW_OPEN_INCREASE_EXISTS", "AW_RECEIPT_EXISTS",
    "FIN_CUSTOMER_ACCOUNT_EXISTS", "FIN_ACCOUNT_NEEDS_REVIEW", "FIN_BRANCH_DUPLICATE", "FIN_BRANCH_COMPANY_ONLY", "FIN_FILE_EXISTS",
    "FIN_FILE_ALREADY_USED", "FIN_BANK_TRANSACTION_EXISTS", "FIN_SOURCE_ALREADY_USED", "FIN_REMITTANCE_AMOUNT_MISMATCH",
    "FIN_REMITTANCE_CONTRACTOR_MISMATCH", "FIN_REMITTANCE_DATE_MISMATCH", "FIN_REFUND_DATE_MISMATCH", "FIN_REFUND_PENDING",
    "FIN_REFUND_EXCEEDS_PAID", "FIN_REFUND_EXCEEDS_AVAILABLE", "FIN_PAYABLE_IN_DRAFT_BATCH", "FIN_PAYOUT_ITEM_MISSING", "FIN_CUSTODY_NEGATIVE",
    "FIN_ACCOUNT_MISMATCH", "FIN_SOURCE_ACCOUNT_REQUIRED", "FIN_ALLOCATION_EXCEEDS_SOURCE", "FIN_ALLOCATION_EXCEEDS_DUE",
    "FIN_CONTRACTOR_MISMATCH", "FIN_PAYABLE_NOT_READY", "FIN_OFFSET_EXCEEDS_RECEIVABLE", "FIN_SECOND_CONFIRMATION_REQUIRED",
    "FIN_OWNER_CONFIRMATION_REQUIRED", "FIN_SUPPLIER_PROFILE_REQUIRED",
    // Billing identity (20261219100000) and the Daftra write outbox.
    "FIN_NOT_COMPANY", "FIN_SOURCE_KEY_TAKEN", "DAFTRA_NOT_LINKED", "DAFTRA_WRITE_IN_PROGRESS", "DAFTRA_CHANGED_SINCE_PREVIEW",
    "DAFTRA_OUTBOX_NOT_RETRYABLE", "DAFTRA_OUTBOX_NOT_SENDING", "DAFTRA_CLIENT_GONE", "INST_FIELDS_IMMUTABLE",
    "ADDITIONAL_WORKS_LEGACY_READ_ONLY",
    // Copper claims: the order cannot carry a claim (not Zamil, or no contractor or customer account resolved). P0001 in SQL.
    "INST_COPPER_NOT_ZAMIL", "INST_COPPER_NO_CONTRACTOR", "INST_COPPER_NO_ACCOUNT",
    // Copper claims: the order is cancelled. PT409 in SQL.
    "INST_COPPER_ORDER_CLOSED"]),
  ...codes(413, ["INST_STATEMENT_TOO_LARGE", "AW_PAYLOAD_TOO_LARGE", "FIN_FILE_TOO_LARGE", "AW_QUERY_TOO_LARGE", "AW_EXPORT_LIMIT"]),
  ...codes(415, ["AW_CONTENT_TYPE_REQUIRED", "FIN_MULTIPART_REQUIRED"]),
  ...codes(422, ["AW_AMOUNT_MISMATCH", "AW_DISCOUNT_EXCEEDS_LINE", "AW_APPROVAL_BELOW_DUE", "AW_SHORTFALL_REASON_REQUIRED",
    "AW_DECISION_INCOMPLETE", "AW_DUE_DATE_REQUIRED", "AW_EXTERNAL_INVOICE_AMOUNT_MISMATCH", "AW_RECEIVED_AT_INVALID",
    "AW_SUPPLY_DATE_INVALID", "AW_ISSUE_DATE_INVALID", "FIN_AMOUNT_MISMATCH", "FIN_ALLOCATION_UNBALANCED", "FIN_ALLOCATION_PARTIAL_INVOICE",
    "FIN_BATCH_TOTAL_MISMATCH", "FIN_BATCH_TOTAL_INVALID", "FIN_VALUE_DATE_INVALID", "AW_TOTAL_INVALID", "AW_CORRECTION_ZERO",
    "AW_DISCOUNT_REASON_REQUIRED", "AW_REASON_REQUIRED", "AW_CATALOG_ITEM_UNAVAILABLE", "AW_ITEM_NOT_ALLOWED", "FIN_BANK_TRANSACTION_INVALID",
    "FIN_CONTRACTOR_INVALID", "FIN_REDUCTION_INVALID",
    "FIN_IDENTITY_INVALID", "FIN_EVIDENCE_INVALID", "FIN_BRANCH_INVALID", "DAFTRA_DUPLICATE_INVALID", "DAFTRA_BEFORE_REQUIRED"]),
  ...codes(503, ["DAFTRA_DISABLED", "DAFTRA_NOT_CONFIGURED", "DAFTRA_UNREACHABLE", "INSTALLATION_DISABLED", "INSTALLATION_COPPER_DISABLED", "AW_V2_DISABLED", "AW_V2_WRITES_DISABLED", "FINANCE_DISABLED", "FINANCE_WRITES_DISABLED", "AW_V2_UNAVAILABLE",
    // P0001 in SQL: operator misconfiguration (finance settings row missing); logged, not a client error.
    "FIN_SETTINGS_MISSING"]),
]));

const BUSY_SQLSTATES = new Set(["55P03", "40P01", "40001"]);
const CONFLICT_SQLSTATES = new Set(["23505", "23503"]);
export function statusForCode(code, sqlstate = "") {
  return STATUS_BY_CODE[code] ?? (sqlstate === "PT409" ? 409 : 400);
}

export class AwV2Error extends Error {
  constructor(code, status = STATUS_BY_CODE[code] || 400) { super(code); this.code = code; this.status = status; }
}
export const invalid = (code = "AW_PAYLOAD_INVALID") => { throw new AwV2Error(code, STATUS_BY_CODE[code] || 400); };
export const isObject = (value) => value !== null && typeof value === "object" && !Array.isArray(value);
export const databaseErrorCode = (error) => String(error?.message || "").match(/\b(?:AW|FIN|INST|DAFTRA|CPO)_[A-Z0-9_]+\b/)?.[0] || "";

export function onlyKeys(body, allowed, code = "AW_PAYLOAD_INVALID") {
  if (!isObject(body) || Object.keys(body).some((key) => !allowed.includes(key))) invalid(code);
  return body;
}
export function positiveId(value, code = "AW_PAYLOAD_INVALID") {
  const parsed = typeof value === "string" && /^[1-9]\d{0,15}$/.test(value) ? Number(value) : value;
  if (typeof parsed !== "number" || !Number.isSafeInteger(parsed) || parsed <= 0) invalid(code);
  return parsed;
}
export function optionalId(value, code) { return value === undefined || value === null ? null : positiveId(value, code); }
export function expectedVersion(value) {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 1) invalid("AW_PAYLOAD_INVALID");
  return value;
}
export function moneyText(value) {
  if (typeof value !== "string" || !MONEY_PATTERN.test(value)) invalid("AW_MONEY_FORMAT_INVALID");
  return value;
}
export function quantityText(value) {
  if (typeof value !== "string" || !QUANTITY_PATTERN.test(value)) invalid("AW_QUANTITY_INVALID");
  return value;
}
export function text(value, maximum, { required = false } = {}) {
  if (value === undefined || value === null) { if (required) invalid(); return ""; }
  if (typeof value !== "string") invalid();
  const trimmed = value.trim();
  if (trimmed.length > maximum || (required && !trimmed)) invalid();
  return trimmed;
}
export function isoDate(value, { required = true } = {}) {
  if (!required && (value === undefined || value === null)) return null;
  if (typeof value !== "string" || !DATE_PATTERN.test(value)) invalid();
  const parsed = new Date(`${value}T00:00:00Z`);
  // Date.parse rolls 2026-02-31 over to March; require the exact calendar date back.
  if (!Number.isFinite(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== value) invalid();
  return value;
}
export function isoInstant(value) {
  if (typeof value !== "string" || value.length > 40 || !Number.isFinite(Date.parse(value))) invalid("AW_RECEIVED_AT_INVALID");
  return new Date(value).toISOString();
}

async function readBoundedBytes(request, maximum, code) {
  const declared = Number(request.headers.get("content-length") || 0);
  if (declared > maximum) throw new AwV2Error(code, 413);
  const reader = request.body?.getReader();
  if (!reader) return new Uint8Array();
  const chunks = []; let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > maximum) { await reader.cancel(); throw new AwV2Error(code, 413); }
    chunks.push(value);
  }
  const bytes = new Uint8Array(size); let offset = 0;
  for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
  return bytes;
}
export { readBoundedBytes };

export async function readBoundedJson(request) {
  if (!/^application\/json(?:\s*;|$)/i.test(request.headers.get("content-type") || "")) throw new AwV2Error("AW_CONTENT_TYPE_REQUIRED", 415);
  const bytes = await readBoundedBytes(request, MAX_JSON_BYTES, "AW_PAYLOAD_TOO_LARGE");
  try { return JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes)); } catch { return invalid(); }
}
export function idempotencyKey(request) {
  const key = String(request.headers.get("idempotency-key") || "").trim().toLowerCase();
  if (!UUID_PATTERN.test(key)) invalid("AW_IDEMPOTENCY_INVALID");
  return key;
}
export const workerRequestId = (request) => String(request.headers.get("x-request-id") || "").slice(0, 200);

export function canonicalJson(value) {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
  if (isObject(value)) return `{${Object.keys(value).sort().map((key) => `${JSON.stringify(key)}:${canonicalJson(value[key])}`).join(",")}}`;
  return JSON.stringify(value ?? null);
}
export async function commandFingerprint(command, params) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(canonicalJson({ command, params })));
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

const AREAS = Object.freeze({
  aw: { http: "AW_V2_HTTP_ENABLED", writes: "AW_V2_WRITES_ENABLED", off: "AW_V2_DISABLED", writesOff: "AW_V2_WRITES_DISABLED" },
  finance: { http: "FINANCE_HTTP_ENABLED", writes: "FINANCE_WRITES_ENABLED", off: "FINANCE_DISABLED", writesOff: "FINANCE_WRITES_DISABLED" },
  // Installation screens (phase 6): the accounting switches plus their own, which is absent from wrangler.toml (the owner sets it).
  installation: { http: ["AW_V2_HTTP_ENABLED", "FINANCE_HTTP_ENABLED", "INSTALLATION_HTTP_ENABLED"], writes: "FINANCE_WRITES_ENABLED",
    off: "INSTALLATION_DISABLED", writesOff: "FINANCE_WRITES_DISABLED" },
  // Zamil copper claims (copper A): the installation switches plus INSTALLATION_COPPER_ENABLED, absent from wrangler.toml.
  copper: { http: ["AW_V2_HTTP_ENABLED", "FINANCE_HTTP_ENABLED", "INSTALLATION_HTTP_ENABLED", "INSTALLATION_COPPER_ENABLED"],
    writes: "FINANCE_WRITES_ENABLED", off: "INSTALLATION_COPPER_DISABLED", writesOff: "FINANCE_WRITES_DISABLED" },
  // Daftra client matching (D1): the accounting switches plus DAFTRA_SYNC_ENABLED, absent from wrangler.toml.
  daftra: { http: ["AW_V2_HTTP_ENABLED", "FINANCE_HTTP_ENABLED", "DAFTRA_SYNC_ENABLED"], writes: "FINANCE_WRITES_ENABLED",
    off: "DAFTRA_DISABLED", writesOff: "FINANCE_WRITES_DISABLED" },
});
export const flagState = (env = {}) => ({
  awHttp: env.AW_V2_HTTP_ENABLED === "true", awWrites: env.AW_V2_WRITES_ENABLED === "true",
  financeHttp: env.FINANCE_HTTP_ENABLED === "true", financeWrites: env.FINANCE_WRITES_ENABLED === "true",
  installationHttp: env.INSTALLATION_HTTP_ENABLED === "true",
  installationCopper: env.INSTALLATION_COPPER_ENABLED === "true",
  daftraSync: env.DAFTRA_SYNC_ENABLED === "true",
});

export function createAwRuntime({ getDatabase, requireRoles, json, systemAuthority }) {
  async function access(request, env, { area, roles, write = false, ownerOnly = false, adminMustBeOwner = false }) {
    const flags = AREAS[area];
    if ([].concat(flags.http).some((name) => env?.[name] !== "true")) throw new AwV2Error(flags.off, 503);
    if (write && env?.[flags.writes] !== "true") throw new AwV2Error(flags.writesOff, 503);
    const actor = await requireRoles(request, env, roles);
    if (!actor || !roles.includes(actor.role)) throw new AwV2Error("AW_ACTOR_INVALID", 403);
    const userId = Number(actor.sub || actor.id);
    if (!Number.isSafeInteger(userId) || userId <= 0) throw new AwV2Error("AW_ACTOR_INVALID", 403);
    const isOwner = actor.role === "admin" && Boolean(await systemAuthority?.isSystemOwner(env, userId));
    if ((ownerOnly || (adminMustBeOwner && actor.role === "admin")) && !isOwner) throw new AwV2Error("FIN_OWNER_REQUIRED", 403);
    const db = getDatabase(env);
    if (!db?.awV2 || !db?.finance || ((area === "installation" || area === "copper") && !db?.installation)
      || (area === "copper" && !db?.copper) || (area === "daftra" && !db?.daftra)) {
      throw new AwV2Error("AW_V2_UNAVAILABLE", 503);
    }
    return { actor, userId, role: actor.role, isOwner, awV2: db.awV2, finance: db.finance, installation: db.installation, copper: db.copper,
      daftra: db.daftra };
  }
  function failure(error, request, env) {
    if (error instanceof AwV2Error) return json({ code: error.code, message: error.code }, error.status, request, env);
    const sqlstate = String(error?.code || "");
    // PostgREST sends lock timeout, deadlock and serialization failures as HTTP 500 with only a SQLSTATE.
    if (BUSY_SQLSTATES.has(sqlstate)) return json({ code: "AW_REQUEST_BUSY", message: "AW_REQUEST_BUSY" }, 409, request, env);
    // Only trust a code in the message when the database raised it deliberately (P0001/PT409);
    // other SQLSTATEs (e.g. 22P02) can echo user text.
    const code = sqlstate === "P0001" || sqlstate === "PT409" ? databaseErrorCode(error) : "";
    const status = code ? statusForCode(code, sqlstate) : 0;
    if (code && status < 500) return json({ code, message: code.startsWith("CPO_") ? CPO_ERRORS[code]?.message || code : code }, status, request, env);
    if (!code && (sqlstate === "PT409" || CONFLICT_SQLSTATES.has(sqlstate))) return json({ code: "AW_CONFLICT", message: "AW_CONFLICT" }, 409, request, env);
    // Data exceptions (class 22: impossible dates, bad text representation) and check violations are bad input,
    // not an outage. Fixed code, nothing from the message; not retryable.
    if (sqlstate.startsWith("22") || sqlstate === "23514") return json({ code: "AW_PAYLOAD_INVALID", message: "AW_PAYLOAD_INVALID" }, 400, request, env);
    console.error("AW v2 request failed", { requestId: workerRequestId(request), sqlstate, code, message: String(error?.message || "").replace(/\s+/g, " ").slice(0, 120) });
    return json({ code: code || "AW_V2_UNAVAILABLE", message: code || "AW_V2_UNAVAILABLE" }, 503, request, env);
  }
  const handle = (fn) => async (request, params, env, ctx) => {
    try { return await fn(request, params || {}, env, ctx); } catch (error) { return failure(error, request, env); }
  };
  // after(result, { env, ctx, a }): optional follow-up on success (e.g. background work); its return value is the response body.
  const command = ({ area, roles, store, method, command: name, normalize, creates = false, ownerOnly = false, adminMustBeOwner = false, after = null }) =>
    handle(async (request, params, env, ctx) => {
      const a = await access(request, env, { area, roles, write: true, ownerOnly, adminMustBeOwner });
      const key = idempotencyKey(request);
      const input = await normalize(await readBoundedJson(request), params, a);
      const fingerprint = await commandFingerprint(name, input);
      const result = await a[store][method]({ ...input, idempotencyKey: key, fingerprint, actorUserId: a.userId, workerRequestId: workerRequestId(request) });
      const body = after ? await after(result, { env, ctx, a }) : result;
      return json(body, creates && result?.replayed === false ? 201 : 200, request, env);
    });
  const read = ({ area, roles, call }) => handle(async (request, params, env) => {
    const a = await access(request, env, { area, roles });
    return json(await call(a, params, new URL(request.url)), 200, request, env);
  });
  return { access, handle, command, read, failure, json };
}
