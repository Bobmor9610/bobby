import { createR2BindingClient } from "./r2StorageService.js";
import { buildAdditionalWorkPdf } from "./additionalWorksCertificate.js";
import { buildAdditionalWorksWorkbook } from "./additionalWorksExport.js";

// Additional works (technician submission -> accounting approval).
// Plan: docs/superpowers/plans/2026-11-11-additional-works-accounting-plan.md (Tasks 3-4)
// Database contract: supabase/migrations/20261111140000_additional_works_commands.sql
//
// The Worker validates shape and size, authenticates the workspace role, and
// forwards to service-role RPCs, which re-check the actor, scope, prices, and
// state inside one transaction. Totals are always computed by the database.

const MAX_JSON_BYTES = 64 * 1024;
const MAX_EXPORT_ROWS = 5000;
const MAX_PHOTO_BYTES = 5 * 1024 * 1024;
const PHOTO_FORM_OVERHEAD_BYTES = 64 * 1024;
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const AMOUNT_PATTERN = /^\d{1,10}(\.\d{1,2})?$/;
const PHOTO_EXTENSIONS = Object.freeze({ "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp" });
const STATUSES = Object.freeze(["submitted", "returned_for_correction", "approved", "rejected", "voided"]);
const LINE_KEYS = Object.freeze(["catalogItemId", "quantity", "proposedUnitPrice", "overrideReason", "labelAr", "labelEn", "unitAr", "unitEn"]);
const CATALOG_KEYS = Object.freeze(["id", "code", "labelAr", "labelEn", "unitAr", "unitEn", "referenceUnitPrice", "quantityKind", "maxQuantity", "requiresPhoto", "status", "sortOrder", "reason", "kind", "acType"]);
const CATALOG_KINDS = Object.freeze(["installation", "extra"]);

export const ADDITIONAL_WORK_ROLES = Object.freeze({
  submit: Object.freeze(["technician"]),
  decide: Object.freeze(["accountant", "admin"]),
  void: Object.freeze(["admin"]),
  catalogWrite: Object.freeze(["accountant", "admin"]),
  readAll: Object.freeze(["accountant", "admin", "operations_manager"]),
  catalogRead: Object.freeze(["technician", "accountant", "admin", "operations_manager", "customer_service"]),
});

// Stable database codes -> HTTP status. Anything unknown is treated as an
// uncertain outcome (503) so the client retries with the same Idempotency-Key.
const STATUS_BY_CODE = Object.freeze({
  ADDITIONAL_WORK_ACTOR_INVALID: 403,
  ADDITIONAL_WORK_CERTIFICATE_NOT_APPROVED: 409,
  ADDITIONAL_WORK_DOCUMENT_INVALID: 503,
  ADDITIONAL_WORK_EXPORT_LIMIT: 413,
  ADDITIONAL_WORK_SELF_DECISION_FORBIDDEN: 403,
  ADDITIONAL_WORK_ORDER_NOT_FOUND: 404,
  ADDITIONAL_WORK_REQUEST_NOT_FOUND: 404,
  ADDITIONAL_WORK_ORDER_NOT_ELIGIBLE: 409,
  ADDITIONAL_WORK_OPEN_REQUEST_EXISTS: 409,
  ADDITIONAL_WORK_IDEMPOTENCY_KEY_REUSED: 409,
  ADDITIONAL_WORK_VERSION_CONFLICT: 409,
  ADDITIONAL_WORK_INVALID_STATE: 409,
  ADDITIONAL_WORK_CATALOG_VERSION_CONFLICT: 409,
  ADDITIONAL_WORK_CATALOG_CODE_EXISTS: 409,
  ADDITIONAL_WORK_FILE_EXISTS: 409,
  ADDITIONAL_WORK_FILE_LIMIT: 409,
  ADDITIONAL_WORK_PHOTO_REQUIRED: 422,
});

export class AdditionalWorkError extends Error {
  constructor(code, status = 400) {
    super(code);
    this.code = code;
    this.status = status;
  }
}

const invalid = (code = "ADDITIONAL_WORK_PAYLOAD_INVALID") => {
  throw new AdditionalWorkError(code, 400);
};
const isObject = (value) => value !== null && typeof value === "object" && !Array.isArray(value);

function onlyKeys(body, allowed) {
  if (!isObject(body) || Object.keys(body).some((key) => !allowed.includes(key))) invalid();
}

function positiveId(value, code = "ADDITIONAL_WORK_PAYLOAD_INVALID") {
  const parsed = typeof value === "string" && /^[1-9]\d{0,15}$/.test(value) ? Number(value) : value;
  if (typeof parsed !== "number" || !Number.isSafeInteger(parsed) || parsed <= 0) invalid(code);
  return parsed;
}

function version(value) {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 1) invalid();
  return value;
}

// Money and quantities travel as JSON numbers with at most two decimals. The
// database re-validates ranges against the catalog.
export function amount(value, code = "ADDITIONAL_WORK_PAYLOAD_INVALID") {
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0 || !AMOUNT_PATTERN.test(String(value))) invalid(code);
  return value;
}

function text(value, maximum, { required = false } = {}) {
  if (value === undefined || value === null) {
    if (required) invalid();
    return "";
  }
  if (typeof value !== "string") invalid();
  const trimmed = value.trim();
  if (trimmed.length > maximum || (required && !trimmed)) invalid();
  return trimmed;
}

export function normalizeLines(lines) {
  if (!Array.isArray(lines) || lines.length < 1 || lines.length > 20) invalid("ADDITIONAL_WORK_LINES_INVALID");
  return lines.map((line) => {
    if (!isObject(line) || Object.keys(line).some((key) => !LINE_KEYS.includes(key))) invalid("ADDITIONAL_WORK_LINE_INVALID");
    const isCatalog = line.catalogItemId !== undefined && line.catalogItemId !== null;
    const normalized = {};
    if (isCatalog) {
      normalized.catalogItemId = positiveId(line.catalogItemId, "ADDITIONAL_WORK_LINE_INVALID");
      if (["labelAr", "labelEn", "unitAr", "unitEn"].some((key) => line[key] !== undefined)) invalid("ADDITIONAL_WORK_LINE_INVALID");
    } else {
      normalized.labelAr = text(line.labelAr, 300, { required: true });
      normalized.unitAr = text(line.unitAr, 60, { required: true });
      normalized.labelEn = text(line.labelEn, 300);
      normalized.unitEn = text(line.unitEn, 60);
    }
    normalized.quantity = amount(line.quantity, "ADDITIONAL_WORK_QUANTITY_INVALID");
    if (normalized.quantity <= 0) invalid("ADDITIONAL_WORK_QUANTITY_INVALID");
    if (line.proposedUnitPrice !== undefined && line.proposedUnitPrice !== null) {
      normalized.proposedUnitPrice = amount(line.proposedUnitPrice, "ADDITIONAL_WORK_PRICE_INVALID");
    } else if (!isCatalog) {
      invalid("ADDITIONAL_WORK_PRICE_INVALID");
    }
    const reason = text(line.overrideReason, 500);
    if (reason) normalized.overrideReason = reason;
    return normalized;
  });
}

export function normalizeSubmitBody(body) {
  onlyKeys(body, ["lines", "collectedAmount", "technicianNote"]);
  return {
    lines: normalizeLines(body.lines),
    collectedAmount: amount(body.collectedAmount, "ADDITIONAL_WORK_AMOUNT_INVALID"),
    technicianNote: text(body.technicianNote, 1000),
  };
}

export function normalizeResubmitBody(body) {
  onlyKeys(body, ["expectedVersion", "lines", "collectedAmount", "technicianNote"]);
  return { expectedVersion: version(body.expectedVersion), ...normalizeSubmitBody({
    lines: body.lines, collectedAmount: body.collectedAmount, technicianNote: body.technicianNote,
  }) };
}

export function normalizeDecisionBody(body) {
  onlyKeys(body, ["expectedVersion", "action", "note", "linePrices"]);
  if (!["approve", "reject", "return"].includes(body.action)) invalid("ADDITIONAL_WORK_ACTION_INVALID");
  const note = text(body.note, 1000);
  if (body.action !== "approve" && !note) invalid("ADDITIONAL_WORK_REASON_REQUIRED");
  let linePrices = null;
  if (body.linePrices !== undefined && body.linePrices !== null) {
    if (body.action !== "approve") invalid("ADDITIONAL_WORK_LINE_PRICES_NOT_ALLOWED");
    if (!Array.isArray(body.linePrices) || body.linePrices.length > 20) invalid("ADDITIONAL_WORK_LINE_INVALID");
    const seen = new Set();
    linePrices = body.linePrices.map((entry) => {
      if (!isObject(entry) || Object.keys(entry).some((key) => !["lineId", "approvedUnitPrice", "reason"].includes(key))) {
        invalid("ADDITIONAL_WORK_LINE_INVALID");
      }
      const lineId = positiveId(entry.lineId, "ADDITIONAL_WORK_LINE_INVALID");
      if (seen.has(lineId)) invalid("ADDITIONAL_WORK_LINE_INVALID");
      seen.add(lineId);
      return { lineId, approvedUnitPrice: amount(entry.approvedUnitPrice, "ADDITIONAL_WORK_PRICE_INVALID"), reason: text(entry.reason, 500) };
    });
  }
  return { expectedVersion: version(body.expectedVersion), action: body.action, note, linePrices };
}

export function normalizeVoidBody(body) {
  onlyKeys(body, ["expectedVersion", "reason"]);
  const reason = text(body.reason, 1000);
  if (!reason) invalid("ADDITIONAL_WORK_REASON_REQUIRED");
  return { expectedVersion: version(body.expectedVersion), reason };
}

// Mirrors save_additional_work_catalog: acType (any text of 1..60) belongs to installation items only. A new
// item without kind is an extra; an update without kind sends none, so the database keeps the stored one.
function catalogKind(item) {
  const isNew = item.id === undefined || item.id === null;
  const kind = item.kind === undefined ? (isNew ? "extra" : undefined) : item.kind;
  if (kind !== undefined && !CATALOG_KINDS.includes(kind)) invalid("ADDITIONAL_WORK_CATALOG_ITEM_INVALID");
  if (kind !== "installation") {
    if (item.acType !== undefined && item.acType !== null) invalid("ADDITIONAL_WORK_CATALOG_ITEM_INVALID");
    return kind === undefined ? {} : { kind };
  }
  const acType = typeof item.acType === "string" ? item.acType.trim() : "";
  if (!acType || acType.length > 60) invalid("ADDITIONAL_WORK_CATALOG_ITEM_INVALID");
  return { kind, acType };
}

export function normalizeCatalogBody(body) {
  onlyKeys(body, ["expectedCatalogVersion", "items"]);
  if (!Array.isArray(body.items) || body.items.length < 1 || body.items.length > 100) invalid("ADDITIONAL_WORK_CATALOG_ITEM_INVALID");
  const items = body.items.map((item) => {
    if (!isObject(item) || Object.keys(item).some((key) => !CATALOG_KEYS.includes(key))) invalid("ADDITIONAL_WORK_CATALOG_ITEM_INVALID");
    if (typeof item.requiresPhoto !== "boolean" || !Number.isSafeInteger(item.sortOrder)
      || !["integer", "decimal"].includes(item.quantityKind) || !["active", "inactive"].includes(item.status)
      || typeof item.code !== "string" || !/^[a-z][a-z0-9_]{1,63}$/.test(item.code)) {
      invalid("ADDITIONAL_WORK_CATALOG_ITEM_INVALID");
    }
    const normalized = {
      code: item.code,
      labelAr: text(item.labelAr, 300, { required: true }),
      labelEn: text(item.labelEn, 300, { required: true }),
      unitAr: text(item.unitAr, 60, { required: true }),
      unitEn: text(item.unitEn, 60, { required: true }),
      referenceUnitPrice: amount(item.referenceUnitPrice, "ADDITIONAL_WORK_CATALOG_ITEM_INVALID"),
      quantityKind: item.quantityKind,
      maxQuantity: amount(item.maxQuantity, "ADDITIONAL_WORK_CATALOG_ITEM_INVALID"),
      requiresPhoto: item.requiresPhoto,
      status: item.status,
      sortOrder: item.sortOrder,
      reason: text(item.reason, 1000),
      ...catalogKind(item),
    };
    if (item.id !== undefined && item.id !== null) normalized.id = positiveId(item.id, "ADDITIONAL_WORK_CATALOG_ITEM_INVALID");
    return normalized;
  });
  return { expectedCatalogVersion: version(body.expectedCatalogVersion), items };
}

function isDate(value) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00Z`);
  return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}

export function listFilters(url) {
  const params = url.searchParams;
  const allowed = ["status", "technicianId", "city", "from", "to", "cursorSubmittedAt", "cursorId", "limit"];
  if ([...params.keys()].some((key) => !allowed.includes(key))) invalid("ADDITIONAL_WORK_QUERY_INVALID");
  const filters = { status: null, technicianId: null, city: null, from: null, to: null, cursorSubmittedAt: null, cursorId: null, limit: 50 };
  if (params.get("city")) filters.city = text(params.get("city"), 120, { required: true });
  if (params.get("status")) {
    if (!STATUSES.includes(params.get("status"))) invalid("ADDITIONAL_WORK_QUERY_INVALID");
    filters.status = params.get("status");
  }
  if (params.get("technicianId")) filters.technicianId = positiveId(params.get("technicianId"), "ADDITIONAL_WORK_QUERY_INVALID");
  for (const key of ["from", "to"]) {
    if (params.get(key)) {
      if (!isDate(params.get(key))) invalid("ADDITIONAL_WORK_QUERY_INVALID");
      filters[key] = params.get(key);
    }
  }
  const cursorAt = params.get("cursorSubmittedAt");
  const cursorId = params.get("cursorId");
  if (Boolean(cursorAt) !== Boolean(cursorId)) invalid("ADDITIONAL_WORK_QUERY_INVALID");
  if (cursorAt) {
    if (cursorAt.length > 40 || !Number.isFinite(Date.parse(cursorAt))) invalid("ADDITIONAL_WORK_QUERY_INVALID");
    filters.cursorSubmittedAt = cursorAt;
    filters.cursorId = positiveId(cursorId, "ADDITIONAL_WORK_QUERY_INVALID");
  }
  if (params.get("limit")) {
    if (!/^\d{1,3}$/.test(params.get("limit"))) invalid("ADDITIONAL_WORK_QUERY_INVALID");
    filters.limit = Number(params.get("limit"));
    if (filters.limit < 1 || filters.limit > 100) invalid("ADDITIONAL_WORK_QUERY_INVALID");
  }
  return filters;
}

export async function sha256Hex(bytes) {
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
  return [...digest].map((value) => value.toString(16).padStart(2, "0")).join("");
}

// Fingerprint of the normalized command. Normalization builds objects with a
// fixed key order, so equal commands always serialize identically.
export async function submitFingerprint(serviceOrderId, command) {
  const canonical = JSON.stringify({ serviceOrderId, ...command });
  return sha256Hex(new TextEncoder().encode(canonical));
}

export function photoBytesMatchMimeType(bytes, mimeType) {
  if (!(bytes instanceof Uint8Array)) return false;
  if (mimeType === "image/jpeg") return bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
  if (mimeType === "image/png") {
    const signature = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
    return bytes.length >= signature.length && signature.every((value, index) => bytes[index] === value);
  }
  if (mimeType === "image/webp") {
    return bytes.length >= 12 && String.fromCharCode(...bytes.slice(0, 4)) === "RIFF" && String.fromCharCode(...bytes.slice(8, 12)) === "WEBP";
  }
  return false;
}

function safeFileName(value, fallback) {
  const cleaned = [...String(value || "")].map((char) => (char.charCodeAt(0) < 32 || "/\\".includes(char) ? "_" : char)).join("").trim().slice(0, 160);
  return cleaned || fallback;
}

async function readBoundedBytes(request, maxBytes, tooLargeCode) {
  if (Number(request.headers.get("content-length") || 0) > maxBytes) throw new AdditionalWorkError(tooLargeCode, 413);
  const reader = request.body?.getReader();
  if (!reader) invalid();
  const chunks = [];
  let size = 0;
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > maxBytes) {
        await reader.cancel().catch(() => {});
        throw new AdditionalWorkError(tooLargeCode, 413);
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return bytes;
}

async function readBoundedJson(request) {
  if (!/^application\/json(?:\s*;|$)/i.test(request.headers.get("content-type") || "")) {
    throw new AdditionalWorkError("ADDITIONAL_WORK_CONTENT_TYPE_REQUIRED", 415);
  }
  const bytes = await readBoundedBytes(request, MAX_JSON_BYTES, "ADDITIONAL_WORK_PAYLOAD_TOO_LARGE");
  try {
    return JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
  } catch {
    return invalid();
  }
}

function idempotencyKey(request) {
  const key = String(request.headers.get("idempotency-key") || "").trim().toLowerCase();
  if (!UUID_PATTERN.test(key)) invalid("ADDITIONAL_WORK_IDEMPOTENCY_INVALID");
  return key;
}

function workerRequestId(request) {
  return String(request.headers.get("x-request-id") || "").slice(0, 200);
}

export function databaseErrorCode(error) {
  return String(error?.message || "").match(/\bADDITIONAL_WORK_[A-Z_]+\b/)?.[0] || "";
}

// Files are returned without their private object keys.
export function toPublicRequestDetail(detail) {
  if (!isObject(detail)) return detail;
  return {
    ...detail,
    files: Array.isArray(detail.files) ? detail.files.map(({ objectKey: _objectKey, ...file }) => file) : [],
  };
}

export function createAdditionalWorksService({ getDatabase, requireRoles, json, createStorage = createR2BindingClient }) {
  function failure(error, request, env) {
    if (error instanceof AdditionalWorkError) {
      return json({ code: error.code, message: error.code }, error.status, request, env);
    }
    const code = databaseErrorCode(error);
    if (code) return json({ code, message: code }, STATUS_BY_CODE[code] || 400, request, env);
    console.error("Additional works request failed", { requestId: workerRequestId(request), error: String(error?.message || error).slice(0, 300) });
    return json({ code: "ADDITIONAL_WORKS_UNAVAILABLE", message: "ADDITIONAL_WORKS_UNAVAILABLE" }, 503, request, env);
  }

  async function access(request, env, roles, { write = false, catalog = false } = {}) {
    if (env?.ADDITIONAL_WORKS_HTTP_ENABLED !== "true") throw new AdditionalWorkError("ADDITIONAL_WORKS_DISABLED", 503);
    // Accounting phase 1 cut-over: v2 owns new requests; November data stays readable. The catalog is shared with v2.
    // AW_V2_WRITES_ENABLED is "false" in every environment by default, so this changes nothing until the owner flips it.
    const v2Writes = env?.AW_V2_WRITES_ENABLED === "true";
    if (write && !catalog && v2Writes) throw new AdditionalWorkError("ADDITIONAL_WORKS_LEGACY_READ_ONLY", 409);
    if (write && env?.ADDITIONAL_WORKS_WRITES_ENABLED !== "true" && !(catalog && v2Writes)) {
      throw new AdditionalWorkError("ADDITIONAL_WORKS_WRITES_DISABLED", 503);
    }
    const actor = await requireRoles(request, env, roles);
    // requireRoles lets admin through operations_manager routes; keep the
    // additional-works role lists exact.
    if (!actor || !roles.includes(actor.role)) throw new AdditionalWorkError("ADDITIONAL_WORK_ACTOR_INVALID", 403);
    const userId = Number(actor.sub || actor.id);
    if (!Number.isSafeInteger(userId) || userId <= 0) throw new AdditionalWorkError("ADDITIONAL_WORK_ACTOR_INVALID", 403);
    const store = getDatabase(env)?.additionalWorks;
    if (!store) throw new AdditionalWorkError("ADDITIONAL_WORKS_UNAVAILABLE", 503);
    return { actor, userId, role: actor.role, store };
  }

  const handle = (fn) => async (request, params, env) => {
    try {
      return await fn(request, params || {}, env);
    } catch (error) {
      return failure(error, request, env);
    }
  };

  async function list(request, env, roles) {
    const a = await access(request, env, roles);
    const filters = listFilters(new URL(request.url));
    return json(await a.store.list({ actorUserId: a.userId, actorRole: a.role, ...filters }), 200, request, env);
  }

  async function detail(request, params, env, roles) {
    const a = await access(request, env, roles);
    const requestId = positiveId(params.id, "ADDITIONAL_WORK_REQUEST_NOT_FOUND");
    const result = await a.store.get({ requestId, actorUserId: a.userId, actorRole: a.role });
    return json(toPublicRequestDetail(result), 200, request, env);
  }

  async function document(request, params, env, final) {
    const roles = [...new Set([...ADDITIONAL_WORK_ROLES.submit, ...ADDITIONAL_WORK_ROLES.readAll])];
    const a = await access(request, env, roles);
    const requestId = positiveId(params.id, "ADDITIONAL_WORK_REQUEST_NOT_FOUND");
    const result = await a.store.get({ requestId, actorUserId: a.userId, actorRole: a.role });
    const bytes = buildAdditionalWorkPdf(result, { final });
    const name = String(result.requestNumber).replace(/[^A-Z0-9-]/g, "");
    return new Response(bytes, { headers: {
      "Content-Type": "application/pdf", "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff",
      "Content-Disposition": `attachment; filename="${name}-${final ? "certificate" : "provisional-receipt"}.pdf"`,
    } });
  }

  return {
    receipt: handle((request, params, env) => document(request, params, env, false)),
    certificate: handle((request, params, env) => document(request, params, env, true)),
    exportAccounting: handle(async (request, _params, env) => {
      const a = await access(request, env, [...ADDITIONAL_WORK_ROLES.readAll]);
      const url = new URL(request.url);
      if (["limit", "cursorSubmittedAt", "cursorId"].some((key) => url.searchParams.has(key))) invalid("ADDITIONAL_WORK_QUERY_INVALID");
      const filters = listFilters(url);
      const rows = [], ids = new Set(), cursors = new Set();
      let cursor = { cursorSubmittedAt: null, cursorId: null };
      for (;;) {
        const page = await a.store.list({ actorUserId: a.userId, actorRole: a.role, ...filters, ...cursor, limit: 100 });
        if (!isObject(page) || !Array.isArray(page.items) || page.items.length > 100) throw new Error("Invalid additional works export page");
        for (const item of page.items) {
          if (!isObject(item) || !Number.isSafeInteger(Number(item.id)) || Number(item.id) < 1 || ids.has(String(item.id))) throw new Error("Invalid additional works export row");
          ids.add(String(item.id)); rows.push(item);
        }
        if (rows.length > MAX_EXPORT_ROWS) throw new AdditionalWorkError("ADDITIONAL_WORK_EXPORT_LIMIT", 413);
        if (!page.nextCursor) break;
        const next = page.nextCursor;
        if (page.items.length !== 100 || !isObject(next) || !Number.isSafeInteger(Number(next.id)) || Number(next.id) < 1
          || typeof next.submittedAt !== "string" || !Number.isFinite(Date.parse(next.submittedAt))
          || cursors.has(JSON.stringify(next))) throw new Error("Invalid additional works export cursor");
        cursors.add(JSON.stringify(next)); cursor = { cursorSubmittedAt: next.submittedAt, cursorId: Number(next.id) };
      }
      const bytes = buildAdditionalWorksWorkbook(rows, { filters });
      return new Response(bytes, { headers: {
        "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff",
        "Content-Disposition": 'attachment; filename="additional-works.xlsx"',
      } });
    }),
    readCatalog: handle(async (request, _params, env) => {
      const a = await access(request, env, [...ADDITIONAL_WORK_ROLES.catalogRead]);
      const includeInactive = new URL(request.url).searchParams.get("includeInactive") === "1"
        && ADDITIONAL_WORK_ROLES.catalogWrite.includes(a.role);
      return json(await a.store.readCatalog({ includeInactive }), 200, request, env);
    }),

    saveCatalog: handle(async (request, _params, env) => {
      const a = await access(request, env, [...ADDITIONAL_WORK_ROLES.catalogWrite], { write: true, catalog: true });
      const body = normalizeCatalogBody(await readBoundedJson(request));
      const result = await a.store.saveCatalog({
        ...body, actorUserId: a.userId, actorRole: a.role, workerRequestId: workerRequestId(request),
      });
      return json(result, 200, request, env);
    }),

    listTechnician: handle((request, _params, env) => list(request, env, [...ADDITIONAL_WORK_ROLES.submit])),
    getTechnician: handle((request, params, env) => detail(request, params, env, [...ADDITIONAL_WORK_ROLES.submit])),
    listAccounting: handle((request, _params, env) => list(request, env, [...ADDITIONAL_WORK_ROLES.readAll])),
    getAccounting: handle((request, params, env) => detail(request, params, env, [...ADDITIONAL_WORK_ROLES.readAll])),

    submit: handle(async (request, params, env) => {
      const a = await access(request, env, [...ADDITIONAL_WORK_ROLES.submit], { write: true });
      const serviceOrderId = positiveId(String(params.orderId || "").replace(/^ORD-/i, ""), "ADDITIONAL_WORK_ORDER_NOT_FOUND");
      const key = idempotencyKey(request);
      const command = normalizeSubmitBody(await readBoundedJson(request));
      const fingerprint = await submitFingerprint(serviceOrderId, command);
      const result = await a.store.submit({
        serviceOrderId, ...command, idempotencyKey: key, fingerprint, actorUserId: a.userId, workerRequestId: workerRequestId(request),
      });
      return json(result, result?.replayed ? 200 : 201, request, env);
    }),

    resubmit: handle(async (request, params, env) => {
      const a = await access(request, env, [...ADDITIONAL_WORK_ROLES.submit], { write: true });
      const requestId = positiveId(params.id, "ADDITIONAL_WORK_REQUEST_NOT_FOUND");
      const command = normalizeResubmitBody(await readBoundedJson(request));
      const result = await a.store.resubmit({ requestId, ...command, actorUserId: a.userId, workerRequestId: workerRequestId(request) });
      return json(result, 200, request, env);
    }),

    decide: handle(async (request, params, env) => {
      const a = await access(request, env, [...ADDITIONAL_WORK_ROLES.decide], { write: true });
      const requestId = positiveId(params.id, "ADDITIONAL_WORK_REQUEST_NOT_FOUND");
      const command = normalizeDecisionBody(await readBoundedJson(request));
      const result = await a.store.decide({
        requestId, ...command, actorUserId: a.userId, actorRole: a.role, workerRequestId: workerRequestId(request),
      });
      return json(result, 200, request, env);
    }),

    void: handle(async (request, params, env) => {
      const a = await access(request, env, [...ADDITIONAL_WORK_ROLES.void], { write: true });
      const requestId = positiveId(params.id, "ADDITIONAL_WORK_REQUEST_NOT_FOUND");
      const command = normalizeVoidBody(await readBoundedJson(request));
      const result = await a.store.void({ requestId, ...command, actorUserId: a.userId, workerRequestId: workerRequestId(request) });
      return json(result, 200, request, env);
    }),

    uploadFile: handle(async (request, params, env) => {
      const a = await access(request, env, [...ADDITIONAL_WORK_ROLES.submit], { write: true });
      const requestId = positiveId(params.id, "ADDITIONAL_WORK_REQUEST_NOT_FOUND");
      const key = idempotencyKey(request);
      if (!/^multipart\/form-data/i.test(request.headers.get("content-type") || "")) {
        throw new AdditionalWorkError("ADDITIONAL_WORK_MULTIPART_REQUIRED", 415);
      }
      const raw = await readBoundedBytes(request, MAX_PHOTO_BYTES + PHOTO_FORM_OVERHEAD_BYTES, "ADDITIONAL_WORK_FILE_TOO_LARGE");
      let form;
      try {
        form = await new Response(raw, { headers: { "content-type": request.headers.get("content-type") } }).formData();
      } catch {
        invalid("ADDITIONAL_WORK_FILE_INVALID");
      }
      const files = form.getAll("photo").filter((item) => item && typeof item.arrayBuffer === "function");
      const kind = String(form.get("kind") || "");
      if (files.length !== 1 || !["before", "after", "other"].includes(kind)) invalid("ADDITIONAL_WORK_FILE_INVALID");
      const photo = files[0];
      const mimeType = String(photo.type || "").toLowerCase();
      const bytes = new Uint8Array(await photo.arrayBuffer());
      if (!PHOTO_EXTENSIONS[mimeType] || !bytes.byteLength || bytes.byteLength > MAX_PHOTO_BYTES || !photoBytesMatchMimeType(bytes, mimeType)) {
        invalid("ADDITIONAL_WORK_FILE_INVALID");
      }
      const sha256 = await sha256Hex(bytes);

      // Scope is always rechecked, including a retry after terminal approval.
      const objectKey = `additional-works/${requestId}/${a.userId}/${key}/${sha256}.${PHOTO_EXTENSIONS[mimeType]}`;
      const current = await a.store.get({ requestId, actorUserId: a.userId, actorRole: a.role });
      const existing = (current?.files || []).find((file) => file.objectKey === objectKey);
      if (existing) {
        if (existing.kind !== kind) throw new AdditionalWorkError("ADDITIONAL_WORK_FILE_EXISTS", 409);
        return json({ id: existing.id, requestId, version: current.version, replayed: true }, 200, request, env);
      }
      if (!["submitted", "returned_for_correction"].includes(current?.status)) {
        throw new AdditionalWorkError("ADDITIONAL_WORK_INVALID_STATE", 409);
      }

      // Deterministic key: a retry with the same key and bytes reuses the object.
      const storage = createStorage(env);
      const existed = typeof storage.fileExists === "function" && await storage.fileExists(objectKey);
      if (!existed) await storage.uploadFile(bytes, objectKey, mimeType);
      // The deterministic key can be shared by concurrent retries. A HEAD miss
      // does not confer ownership, so never delete it on one caller's refusal.
      // An unreferenced object is safer than deleting another successful upload;
      // deferred reconciliation may remove confirmed orphans separately.
      const result = await a.store.attachFile({
        requestId, objectKey, fileName: safeFileName(photo.name, `photo.${PHOTO_EXTENSIONS[mimeType]}`),
        contentType: mimeType, sizeBytes: bytes.byteLength, sha256, kind, actorUserId: a.userId, workerRequestId: workerRequestId(request),
      });
      return json(result, result?.replayed ? 200 : 201, request, env);
    }),

    viewFile: handle(async (request, params, env) => {
      const roles = [...new Set([...ADDITIONAL_WORK_ROLES.submit, ...ADDITIONAL_WORK_ROLES.readAll])];
      const a = await access(request, env, roles);
      const requestId = positiveId(params.id, "ADDITIONAL_WORK_REQUEST_NOT_FOUND");
      const fileId = positiveId(params.fileId, "ADDITIONAL_WORK_REQUEST_NOT_FOUND");
      const result = await a.store.get({ requestId, actorUserId: a.userId, actorRole: a.role });
      const file = (result?.files || []).find((entry) => Number(entry.id) === fileId);
      if (!file?.objectKey) throw new AdditionalWorkError("ADDITIONAL_WORK_REQUEST_NOT_FOUND", 404);
      const stored = await createStorage(env).getFileResponse(file.objectKey);
      const headers = new Headers(stored.headers);
      headers.set("Content-Type", file.contentType);
      headers.set("Cache-Control", "private, no-store");
      headers.set("X-Content-Type-Options", "nosniff");
      headers.set("Content-Disposition", "inline");
      return new Response(stored.body, { status: stored.status, headers });
    }),
  };
}
