import {
  buildInteractionFingerprintInput,
  decodeInteractionCursor,
  encodeInteractionCursor,
  normalizeEngagementSubject,
  normalizeFollowUpCommand,
  normalizeInteractionCommand,
  validateDatabaseInstant,
} from "./customerInteractionPolicy.js";

const READ_ROLES = Object.freeze(["admin", "customer_service", "operations_manager"]);
const WRITE_ROLES = Object.freeze(["admin", "customer_service"]);
const DEFAULT_LIST_LIMIT = 25;
const MAX_LIST_LIMIT = 100;
const MAX_CURSOR_LENGTH = 512;
export const CUSTOMER_ENGAGEMENT_MAX_JSON_BYTES = 16 * 1024;
const CHANNELS = new Set(["call", "whatsapp", "sms", "email", "onsite", "other"]);
const DIRECTIONS = new Set(["outbound", "inbound"]);
const OUTCOMES = new Set([
  "answered",
  "no_answer",
  "busy",
  "wrong_number",
  "confirmed",
  "reschedule_requested",
  "information_provided",
  "escalated",
  "other",
]);

const VALIDATION_CODES = new Set([
  "CUSTOMER_INTERACTION_REQUEST_INVALID",
  "CUSTOMER_INTERACTION_SUBJECT_INVALID",
  "CUSTOMER_INTERACTION_FOLLOW_UP_INVALID",
  "CUSTOMER_INTERACTION_NEXT_FOLLOW_UP_INVALID",
  "CUSTOMER_FOLLOW_UP_REQUEST_INVALID",
  "CUSTOMER_FOLLOW_UP_DUE_AT_INVALID",
  "CUSTOMER_FOLLOW_UP_ASSIGNEE_INVALID",
  "FOLLOW_UP_STATUS_TRANSITION_INVALID",
]);

const RECORD_ERROR_CODES = new Set([
  "INTERACTION_IDEMPOTENCY_CONFLICT",
  "FOLLOW_UP_VERSION_CONFLICT",
  "CUSTOMER_ENGAGEMENT_SUBJECT_NOT_FOUND",
  "CUSTOMER_FOLLOW_UP_NOT_FOUND",
  "CUSTOMER_FOLLOW_UP_SUBJECT_MISMATCH",
  "CUSTOMER_ENGAGEMENT_ACCESS_DENIED",
  "CUSTOMER_INTERACTION_REQUEST_INVALID",
  "CUSTOMER_INTERACTION_SUBJECT_INVALID",
  "CUSTOMER_INTERACTION_FOLLOW_UP_INVALID",
  "CUSTOMER_INTERACTION_NEXT_FOLLOW_UP_INVALID",
  "FOLLOW_UP_STATUS_TRANSITION_INVALID",
]);

const UPDATE_ERROR_CODES = new Set([
  "FOLLOW_UP_VERSION_CONFLICT",
  "CUSTOMER_FOLLOW_UP_NOT_FOUND",
  "CUSTOMER_ENGAGEMENT_ACCESS_DENIED",
  "CUSTOMER_FOLLOW_UP_REQUEST_INVALID",
  "CUSTOMER_FOLLOW_UP_DUE_AT_INVALID",
  "CUSTOMER_FOLLOW_UP_ASSIGNEE_INVALID",
  "FOLLOW_UP_STATUS_TRANSITION_INVALID",
]);

const ERROR_CODES_BY_OPERATION = Object.freeze({
  list: new Set(),
  record: RECORD_ERROR_CODES,
  update: UPDATE_ERROR_CODES,
});

const ERROR_PREFIX_BY_OPERATION = Object.freeze({
  record: "Supabase rpc/record_customer_interaction read failed: ",
  update: "Supabase rpc/update_customer_follow_up read failed: ",
});

export function createCustomerInteractionService(deps = {}) {
  const { json, parseJson = JSON.parse, requireRoles, readActiveUser, getDatabase } = deps;

  async function listInteractions(request, subjectKind, subjectId, url, env) {
    const access = await authorize(request, env, READ_ROLES, requireRoles, readActiveUser, json);
    if (access.response) return access.response;

    let subject;
    let cursor;
    let limit;
    try {
      const parsedUrl = normalizedUrl(url, request);
      subject = readSubject(subjectKind, subjectId, parsedUrl);
      cursor = readCursor(parsedUrl);
      limit = readListLimit(parsedUrl);
    } catch (error) {
      return requestValidationResponse(error, request, env, json);
    }

    try {
      const store = storeFor(env, getDatabase, "listInteractions");
      const result = await store.listInteractions({ subject, before: cursor, limit });
      return json(normalizeListResult(result, limit), 200, request, env);
    } catch (error) {
      return providerErrorResponse(error, "list", request, env, json);
    }
  }

  async function recordInteraction(request, subjectKind, subjectId, url, env) {
    const access = await authorize(request, env, WRITE_ROLES, requireRoles, readActiveUser, json);
    if (access.response) return access.response;

    let subject;
    let command;
    try {
      const parsedUrl = normalizedUrl(url, request);
      subject = readSubject(subjectKind, subjectId, parsedUrl);
      command = normalizeInteractionCommand(await readRequestJson(request, parseJson));
    } catch (error) {
      return requestValidationResponse(error, request, env, json);
    }

    try {
      const store = storeFor(env, getDatabase, "recordInteraction");
      const actorId = requireActorUserId(access.actor);
      const requestFingerprint = await sha256Hex(buildInteractionFingerprintInput({ subject, ...command }));
      const result = await store.recordInteraction({
        subject,
        channel: command.channel,
        direction: command.direction,
        outcome: command.outcome,
        contactPersonName: command.contactPersonName,
        contactPhoneLast4: command.contactPhoneLast4,
        internalNote: command.internalNote,
        publicNote: command.publicNote,
        occurredAt: command.occurredAt,
        actorUserId: actorId,
        actorRole: String(access.actor.role || ""),
        idempotencyKey: command.idempotencyKey,
        requestFingerprint,
        completeFollowUpId: command.completeFollowUpId,
        completeFollowUpVersion: command.completeFollowUpVersion,
        nextFollowUp: command.nextFollowUp,
        requestMetadata: trustedRequestMetadata(request),
      });

      const knownError = rpcResultErrorResponse(result, "interaction", "record", request, env, json);
      if (knownError) return knownError;
      if (result?.outcome === "replayed") {
        return json(normalizeInteractionResult(result, "replayed"), 200, request, env);
      }
      if (result?.outcome === "created") {
        return json(normalizeInteractionResult(result, "created"), 201, request, env);
      }
      return internalErrorResponse(request, env, json);
    } catch (error) {
      return providerErrorResponse(error, "record", request, env, json);
    }
  }

  async function updateFollowUp(request, followUpId, env) {
    const access = await authorize(request, env, WRITE_ROLES, requireRoles, readActiveUser, json);
    if (access.response) return access.response;

    let numericFollowUpId;
    let command;
    try {
      numericFollowUpId = positiveInteger(followUpId, "followUpId");
      command = normalizeFollowUpCommand(await readRequestJson(request, parseJson));
    } catch (error) {
      return requestValidationResponse(error, request, env, json);
    }

    try {
      const store = storeFor(env, getDatabase, "updateFollowUp");
      const result = await store.updateFollowUp({
        followUpId: numericFollowUpId,
        expectedVersion: command.expectedVersion,
        status: command.status,
        dueAt: command.dueAt,
        reason: command.reason,
        priority: command.priority,
        assignedUserId: command.assignedUserId,
        actorUserId: requireActorUserId(access.actor),
        actorRole: String(access.actor.role || ""),
        requestMetadata: trustedRequestMetadata(request),
      });

      if (result?.outcome === "not_found") {
        return notFoundResponse("follow-up", request, env, json);
      }
      if (result?.outcome === "version_conflict" || rpcDomainCode(result, "update") === "FOLLOW_UP_VERSION_CONFLICT") {
        return versionConflictResultResponse(result, numericFollowUpId, request, env, json);
      }
      const knownError = rpcResultErrorResponse(result, "follow-up", "update", request, env, json);
      if (knownError) return knownError;
      if (result?.outcome === "updated") {
        return json(normalizeFollowUpResult(result), 200, request, env);
      }
      return internalErrorResponse(request, env, json);
    } catch (error) {
      return providerErrorResponse(error, "update", request, env, json);
    }
  }

  return { listInteractions, recordInteraction, updateFollowUp };
}

function storeFor(env, getDatabase, method) {
  let store;
  try {
    store = typeof getDatabase === "function" ? getDatabase(env)?.customerEngagement : null;
  } catch {
    throw unavailable();
  }
  if (!store || typeof store[method] !== "function") throw unavailable();
  return store;
}

async function authorize(request, env, roles, requireRoles, readActiveUser, json) {
  const actor = typeof requireRoles === "function" ? await requireRoles(request, env, roles) : null;
  if (actor) return { actor };

  const activeUser = typeof readActiveUser === "function" ? await readActiveUser(request, env) : null;
  return {
    response: json(
      { message: activeUser ? "Customer engagement access required" : "Authentication required" },
      activeUser ? 403 : 401,
      request,
      env,
    ),
  };
}

async function readRequestJson(request, parseJson) {
  const declaredHeader = request?.headers?.get?.("content-length");
  const declaredText = typeof declaredHeader === "string" ? declaredHeader.trim() : "";
  if (/^\d+$/.test(declaredText)
    && BigInt(declaredText) > BigInt(CUSTOMER_ENGAGEMENT_MAX_JSON_BYTES)) {
    throw payloadTooLarge();
  }

  const reader = request?.body?.getReader?.();
  if (!reader) throw malformedJson();
  const chunks = [];
  let byteLength = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      const chunk = value instanceof Uint8Array ? value : new Uint8Array(value);
      byteLength += chunk.byteLength;
      if (byteLength > CUSTOMER_ENGAGEMENT_MAX_JSON_BYTES) {
        try { await reader.cancel(); } catch {}
        throw payloadTooLarge();
      }
      chunks.push(chunk);
    }
  } catch (error) {
    if (error?.code === "CUSTOMER_ENGAGEMENT_REQUEST_TOO_LARGE") throw error;
    throw malformedJson();
  } finally {
    try { reader.releaseLock(); } catch {}
  }

  const bytes = new Uint8Array(byteLength);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  try {
    return await parseJson(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
  } catch {
    throw malformedJson();
  }
}

function readSubject(subjectKind, subjectId, url) {
  return normalizeEngagementSubject(subjectKind, subjectId, url.searchParams.get("projectId"));
}

function readCursor(url) {
  const raw = String(url.searchParams.get("cursor") || "").trim();
  if (!raw) return null;
  if (raw.length > MAX_CURSOR_LENGTH) throw invalid("cursor is invalid");
  return decodeInteractionCursor(raw);
}

function readListLimit(url) {
  const raw = String(url.searchParams.get("limit") || "").trim();
  if (!raw) return DEFAULT_LIST_LIMIT;
  if (!/^[1-9]\d*$/.test(raw)) throw invalid("limit is invalid");
  return Math.min(MAX_LIST_LIMIT, Number(raw));
}

function normalizeListResult(result, limit) {
  if (!plainObject(result) || !Array.isArray(result.results) || typeof result.hasMore !== "boolean") {
    throw providerContractError();
  }
  if (result.results.length > limit || (result.hasMore && result.results.length === 0)) {
    throw providerContractError();
  }

  const results = result.results.map(mapInteractionDto);
  const response = { results, hasMore: result.hasMore };
  if (result.hasMore) {
    const nextCursor = encodeInteractionCursor(cursorRow(results[results.length - 1]));
    if (nextCursor.length > MAX_CURSOR_LENGTH) throw providerContractError();
    response.nextCursor = nextCursor;
  }
  return response;
}

function normalizeInteractionResult(result, outcome) {
  if (!plainObject(result)) throw providerContractError();
  return {
    outcome,
    interaction_id: providerPositiveInteger(result.interaction_id, "interaction_id"),
    completed_follow_up_id: optionalProviderPositiveInteger(result.completed_follow_up_id, "completed_follow_up_id"),
    next_follow_up_id: optionalProviderPositiveInteger(result.next_follow_up_id, "next_follow_up_id"),
  };
}

function normalizeFollowUpResult(result) {
  if (!plainObject(result)) throw providerContractError();
  return {
    outcome: "updated",
    follow_up_id: providerPositiveInteger(result.follow_up_id, "follow_up_id"),
    version: providerNonNegativeInteger(result.version, "version"),
  };
}

function cursorRow(row) {
  if (!plainObject(row)) throw providerContractError();
  return {
    occurredAt: row.occurredAt,
    id: row.id,
  };
}

function mapInteractionDto(row) {
  if (!plainObject(row)) throw providerContractError();
  const serviceOrderId = optionalProviderPositiveInteger(row.service_order_id, "service_order_id");
  const complaintCaseId = optionalProviderPositiveInteger(row.complaint_case_id, "complaint_case_id");
  const projectId = optionalProviderPositiveInteger(row.project_id, "project_id");
  const projectSiteId = optionalProviderPositiveInteger(row.project_site_id, "project_site_id");
  const subjectCount = Number(serviceOrderId !== null)
    + Number(complaintCaseId !== null)
    + Number(projectSiteId !== null);
  if (subjectCount !== 1 || (projectId === null) !== (projectSiteId === null)) {
    throw providerContractError();
  }
  if (row.project_site_type !== "school") throw providerContractError();

  return {
    id: providerPositiveInteger(row.id, "id"),
    serviceOrderId,
    complaintCaseId,
    projectId,
    projectSiteId,
    channel: providerEnum(row.channel, CHANNELS),
    direction: providerEnum(row.direction, DIRECTIONS),
    outcome: providerEnum(row.outcome, OUTCOMES),
    contactPersonName: providerText(row.contact_person_name, 200),
    contactPhoneLast4: providerPhoneLast4(row.contact_phone_last4),
    internalNote: providerText(row.internal_note, 4000),
    publicNote: providerText(row.public_note, 2000),
    actorUserId: providerPositiveInteger(row.actor_user_id, "actor_user_id"),
    occurredAt: providerInstant(row.occurred_at, "occurredAt"),
    createdAt: providerInstant(row.created_at, "createdAt"),
  };
}

function rpcResultErrorResponse(result, target, operation, request, env, json) {
  if (!plainObject(result)) return null;
  const code = rpcDomainCode(result, operation);
  if (result.outcome === "not_found") return notFoundResponse(target, request, env, json);
  if (result.outcome === "idempotency_conflict" || code === "INTERACTION_IDEMPOTENCY_CONFLICT") {
    return idempotencyConflictResponse(request, env, json);
  }
  return code ? domainErrorResponse(code, request, env, json) : null;
}

function versionConflictResultResponse(result, followUpId, request, env, json) {
  try {
    if (!plainObject(result)) throw providerContractError();
    const response = {
      outcome: "version_conflict",
      code: "FOLLOW_UP_VERSION_CONFLICT",
      follow_up_id: optionalProviderResultId(result.follow_up_id, followUpId),
    };
    const suppliedVersions = [result.version, result.currentVersion, result.current_version]
      .filter((value) => value !== undefined && value !== null)
      .map((value) => providerNonNegativeInteger(value, "version"));
    if (suppliedVersions.some((version) => version !== suppliedVersions[0])) {
      throw providerContractError();
    }
    if (suppliedVersions.length) response.currentVersion = suppliedVersions[0];
    return json(response, 409, request, env);
  } catch {
    return internalErrorResponse(request, env, json);
  }
}

function providerErrorResponse(error, operation, request, env, json) {
  if (error?.code === "CUSTOMER_ENGAGEMENT_STORAGE_UNAVAILABLE" || error?.status === 503) {
    return json({ message: "Customer engagement storage is unavailable" }, 503, request, env);
  }

  const code = exactProviderDomainCode(error, operation);
  if (code) return domainErrorResponse(code, request, env, json);
  return internalErrorResponse(request, env, json);
}

function domainErrorResponse(code, request, env, json) {
  if (code === "INTERACTION_IDEMPOTENCY_CONFLICT") {
    return idempotencyConflictResponse(request, env, json);
  }
  if (code === "FOLLOW_UP_VERSION_CONFLICT") {
    return versionConflictErrorResponse(request, env, json);
  }
  if (code === "CUSTOMER_ENGAGEMENT_SUBJECT_NOT_FOUND") {
    return notFoundResponse("interaction", request, env, json);
  }
  if (code === "CUSTOMER_FOLLOW_UP_NOT_FOUND") {
    return notFoundResponse("follow-up", request, env, json);
  }
  if (code === "CUSTOMER_FOLLOW_UP_SUBJECT_MISMATCH" || code === "CUSTOMER_ENGAGEMENT_ACCESS_DENIED") {
    return accessDeniedResponse(request, env, json, code);
  }
  if (VALIDATION_CODES.has(code)) {
    return json({ message: "Customer engagement request is invalid", code }, 400, request, env);
  }
  return internalErrorResponse(request, env, json);
}

function idempotencyConflictResponse(request, env, json) {
  return json({
    message: "Customer interaction already recorded",
    code: "INTERACTION_IDEMPOTENCY_CONFLICT",
  }, 409, request, env);
}

function versionConflictErrorResponse(request, env, json) {
  return json({
    message: "Follow-up changed concurrently; refresh and retry",
    code: "FOLLOW_UP_VERSION_CONFLICT",
  }, 409, request, env);
}

function notFoundResponse(target, request, env, json) {
  const followUp = target === "follow-up";
  return json({
    message: followUp ? "Follow-up not found" : "Customer engagement subject not found",
    code: followUp ? "CUSTOMER_FOLLOW_UP_NOT_FOUND" : "CUSTOMER_ENGAGEMENT_SUBJECT_NOT_FOUND",
  }, 404, request, env);
}

function accessDeniedResponse(request, env, json, code = "CUSTOMER_ENGAGEMENT_ACCESS_DENIED") {
  return json({ message: "Customer engagement access required", code }, 403, request, env);
}

function requestValidationResponse(error, request, env, json) {
  if (error?.code === "CUSTOMER_ENGAGEMENT_REQUEST_TOO_LARGE" || error?.status === 413) {
    return json({
      message: "Customer engagement request is too large",
      code: "CUSTOMER_ENGAGEMENT_REQUEST_TOO_LARGE",
    }, 413, request, env);
  }
  if (error?.code === "CUSTOMER_ENGAGEMENT_MALFORMED_JSON") {
    return json({
      message: "Customer engagement request is invalid",
      code: "CUSTOMER_ENGAGEMENT_REQUEST_INVALID",
    }, 400, request, env);
  }
  return json({
    message: error ? String(error.message || "Customer engagement request is invalid") : "Customer engagement request is invalid",
    code: "CUSTOMER_ENGAGEMENT_REQUEST_INVALID",
  }, 400, request, env);
}

function internalErrorResponse(request, env, json) {
  return json({
    message: "Unable to process customer engagement",
    code: "CUSTOMER_ENGAGEMENT_ERROR",
  }, 500, request, env);
}

async function sha256Hex(value) {
  const digest = await globalThis.crypto.subtle.digest("SHA-256", new TextEncoder().encode(String(value)));
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

function trustedRequestMetadata(request) {
  const headers = request?.headers;
  return {
    requestId: boundedText(headers?.get?.("x-request-id") || headers?.get?.("cf-ray"), 100),
    ipAddress: boundedText(headers?.get?.("cf-connecting-ip"), 64),
    userAgent: boundedText(headers?.get?.("user-agent"), 500),
  };
}

function requireActorUserId(actor) {
  const value = actor?.sub ?? actor?.id;
  try {
    return positiveInteger(value, "actorUserId");
  } catch {
    throw providerContractError();
  }
}

function positiveInteger(value, name) {
  const number = Number(value);
  if (!Number.isSafeInteger(number) || number <= 0) throw invalid(`${name} is invalid`);
  return number;
}

function providerPositiveInteger(value, name) {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value <= 0) {
    throw providerContractError(`${name} is invalid`);
  }
  return value;
}

function optionalProviderPositiveInteger(value, name) {
  return value === null ? null : providerPositiveInteger(value, name);
}

function optionalProviderResultId(value, fallback) {
  return value === undefined
    ? positiveInteger(fallback, "follow_up_id")
    : providerPositiveInteger(value, "follow_up_id");
}

function providerNonNegativeInteger(value, name) {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0) {
    throw providerContractError(`${name} is invalid`);
  }
  return value;
}

function providerEnum(value, allowed) {
  if (typeof value !== "string" || !allowed.has(value)) throw providerContractError();
  return value;
}

function providerText(value, maximum) {
  if (typeof value !== "string" || value.length > maximum) throw providerContractError();
  return value;
}

function providerPhoneLast4(value) {
  if (typeof value !== "string" || (value !== "" && !/^\d{4}$/.test(value))) {
    throw providerContractError();
  }
  return value;
}

function providerInstant(value, name) {
  if (typeof value !== "string" || !value.trim()) throw providerContractError();
  try {
    return validateDatabaseInstant(value, name);
  } catch {
    throw providerContractError();
  }
}

function normalizedUrl(url, request) {
  return url instanceof URL ? url : new URL(String(url || request.url));
}

function rpcDomainCode(value, operation) {
  const allowed = ERROR_CODES_BY_OPERATION[operation];
  if (!allowed) return "";
  const explicit = typeof value?.code === "string" ? value.code.trim().toUpperCase() : "";
  return allowed.has(explicit) ? explicit : "";
}

function exactProviderDomainCode(error, operation) {
  const allowed = ERROR_CODES_BY_OPERATION[operation];
  if (!allowed) return "";
  const explicit = typeof error?.code === "string" ? error.code.trim().toUpperCase() : "";
  if (allowed.has(explicit)) return explicit;

  const message = typeof error?.message === "string" ? error.message.trim() : "";
  const prefix = ERROR_PREFIX_BY_OPERATION[operation] || "";
  for (const code of allowed) {
    if (message === code || (prefix && message === `${prefix}${code}`)) return code;
  }
  return "";
}

function unavailable() {
  const error = new Error("Customer engagement storage is unavailable");
  error.code = "CUSTOMER_ENGAGEMENT_STORAGE_UNAVAILABLE";
  error.status = 503;
  return error;
}

function payloadTooLarge() {
  const error = new Error("Customer engagement request is too large");
  error.code = "CUSTOMER_ENGAGEMENT_REQUEST_TOO_LARGE";
  error.status = 413;
  return error;
}

function malformedJson() {
  const error = new Error("Customer engagement request is invalid");
  error.code = "CUSTOMER_ENGAGEMENT_MALFORMED_JSON";
  error.status = 400;
  return error;
}

function providerContractError(detail = "") {
  const error = new Error(detail || "Customer engagement provider contract is invalid");
  error.code = "CUSTOMER_ENGAGEMENT_PROVIDER_CONTRACT_INVALID";
  return error;
}

function invalid(message) {
  return new Error(message);
}

function boundedText(value, maximum) {
  return String(value || "").trim().slice(0, maximum);
}

function plainObject(value) {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}
