import {
  buildInteractionFingerprintInput,
  decodeInteractionCursor,
  encodeInteractionCursor,
  normalizeEngagementSubject,
  normalizeFollowUpCommand,
  normalizeInteractionCommand,
} from "./customerInteractionPolicy.js";

const READ_ROLES = Object.freeze(["admin", "customer_service", "operations_manager"]);
const WRITE_ROLES = Object.freeze(["admin", "customer_service"]);
const DEFAULT_LIST_LIMIT = 25;
const MAX_LIST_LIMIT = 100;
const MAX_CURSOR_LENGTH = 512;

const DOMAIN_CODES = Object.freeze([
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
  "CUSTOMER_FOLLOW_UP_REQUEST_INVALID",
  "CUSTOMER_FOLLOW_UP_DUE_AT_INVALID",
  "CUSTOMER_FOLLOW_UP_ASSIGNEE_INVALID",
  "FOLLOW_UP_STATUS_TRANSITION_INVALID",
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

export function createCustomerInteractionService(deps = {}) {
  const { json, readJson, requireRoles, readActiveUser, getDatabase } = deps;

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
      return providerErrorResponse(error, request, env, json);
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
      command = normalizeInteractionCommand(await readRequestJson(request, readJson));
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

      const knownError = rpcResultErrorResponse(result, "interaction", request, env, json);
      if (knownError) return knownError;
      if (result?.outcome === "replayed") {
        return json(normalizeInteractionResult(result, "replayed"), 200, request, env);
      }
      if (result?.outcome === "created") {
        return json(normalizeInteractionResult(result, "created"), 201, request, env);
      }
      return internalErrorResponse(request, env, json);
    } catch (error) {
      return providerErrorResponse(error, request, env, json);
    }
  }

  async function updateFollowUp(request, followUpId, env) {
    const access = await authorize(request, env, WRITE_ROLES, requireRoles, readActiveUser, json);
    if (access.response) return access.response;

    let numericFollowUpId;
    let command;
    try {
      numericFollowUpId = positiveInteger(followUpId, "followUpId");
      command = normalizeFollowUpCommand(await readRequestJson(request, readJson));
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
      if (result?.outcome === "version_conflict" || domainCode(result) === "FOLLOW_UP_VERSION_CONFLICT") {
        return versionConflictResultResponse(result, numericFollowUpId, request, env, json);
      }
      const knownError = rpcResultErrorResponse(result, "follow-up", request, env, json);
      if (knownError) return knownError;
      if (result?.outcome === "updated") {
        return json(normalizeFollowUpResult(result), 200, request, env);
      }
      return internalErrorResponse(request, env, json);
    } catch (error) {
      return providerErrorResponse(error, request, env, json);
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

async function readRequestJson(request, readJson) {
  return typeof readJson === "function" ? await readJson(request) : await request.json();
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

  const response = { results: result.results, hasMore: result.hasMore };
  if (result.hasMore) {
    const nextCursor = encodeInteractionCursor(cursorRow(result.results[result.results.length - 1]));
    if (nextCursor.length > MAX_CURSOR_LENGTH) throw providerContractError();
    response.nextCursor = nextCursor;
  }
  return response;
}

function normalizeInteractionResult(result, outcome) {
  if (!plainObject(result)) throw providerContractError();
  return {
    outcome,
    interaction_id: positiveInteger(result.interaction_id, "interaction_id"),
    completed_follow_up_id: optionalPositiveInteger(result.completed_follow_up_id, "completed_follow_up_id"),
    next_follow_up_id: optionalPositiveInteger(result.next_follow_up_id, "next_follow_up_id"),
  };
}

function normalizeFollowUpResult(result) {
  if (!plainObject(result)) throw providerContractError();
  return {
    outcome: "updated",
    follow_up_id: positiveInteger(result.follow_up_id, "follow_up_id"),
    version: nonNegativeInteger(result.version, "version"),
  };
}

function cursorRow(row) {
  if (!plainObject(row)) throw providerContractError();
  return {
    occurredAt: String(row.occurredAt || row.occurred_at || "").trim(),
    id: row.id,
  };
}

function rpcResultErrorResponse(result, target, request, env, json) {
  if (!plainObject(result)) return null;
  const code = domainCode(result);
  if (result.outcome === "not_found") return notFoundResponse(target, request, env, json);
  if (result.outcome === "idempotency_conflict" || code === "INTERACTION_IDEMPOTENCY_CONFLICT") {
    return idempotencyConflictResponse(request, env, json);
  }
  return code ? domainErrorResponse(code, request, env, json) : null;
}

function versionConflictResultResponse(result, followUpId, request, env, json) {
  try {
    const currentVersion = nonNegativeInteger(
      result?.version ?? result?.currentVersion ?? result?.current_version,
      "version",
    );
    return json({
      outcome: "version_conflict",
      code: "FOLLOW_UP_VERSION_CONFLICT",
      follow_up_id: optionalResultId(result?.follow_up_id, followUpId),
      version: currentVersion,
      currentVersion,
    }, 409, request, env);
  } catch {
    return internalErrorResponse(request, env, json);
  }
}

function providerErrorResponse(error, request, env, json) {
  if (error?.code === "CUSTOMER_ENGAGEMENT_STORAGE_UNAVAILABLE" || Number(error?.status) === 503) {
    return json({ message: "Customer engagement storage is unavailable" }, 503, request, env);
  }

  const code = domainCode(error);
  if (code) return domainErrorResponse(code, request, env, json);

  const sqlState = String(error?.code || "").trim().toUpperCase();
  if (sqlState === "40001") return versionConflictErrorResponse(request, env, json);
  if (sqlState === "42501") return accessDeniedResponse(request, env, json);
  if (sqlState === "22023" || sqlState === "23514") {
    return requestValidationResponse(null, request, env, json);
  }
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

function optionalPositiveInteger(value, name) {
  return value === undefined || value === null ? null : positiveInteger(value, name);
}

function optionalResultId(value, fallback) {
  return value === undefined || value === null
    ? positiveInteger(fallback, "follow_up_id")
    : positiveInteger(value, "follow_up_id");
}

function nonNegativeInteger(value, name) {
  const number = Number(value);
  if (!Number.isSafeInteger(number) || number < 0) throw invalid(`${name} is invalid`);
  return number;
}

function normalizedUrl(url, request) {
  return url instanceof URL ? url : new URL(String(url || request.url));
}

function domainCode(value) {
  const explicit = String(value?.code || "").trim().toUpperCase();
  if (DOMAIN_CODES.includes(explicit)) return explicit;
  const message = String(value?.message || "").toUpperCase();
  return DOMAIN_CODES.find((code) => message.includes(code)) || "";
}

function unavailable() {
  const error = new Error("Customer engagement storage is unavailable");
  error.code = "CUSTOMER_ENGAGEMENT_STORAGE_UNAVAILABLE";
  error.status = 503;
  return error;
}

function providerContractError() {
  const error = new Error("Customer engagement provider contract is invalid");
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
