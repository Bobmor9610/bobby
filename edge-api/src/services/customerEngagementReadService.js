import { encodeEngagementCursor, readEngagementListQuery } from "./customerEngagementReadPolicy.js";

const READ_ROLES = Object.freeze(["admin", "customer_service", "operations_manager"]);

export function createCustomerEngagementReadService(deps = {}) {
  const { json, requireRoles, readActiveUser, getDatabase } = deps;

  async function getSummary(request, env) {
    const access = await authorize(request, env, requireRoles, readActiveUser, json);
    if (access.response) return access.response;
    try {
      const result = await storeFor(env, getDatabase).getSummary(actorInput(access.actor));
      return json(mapSummary(result), 200, request, env);
    } catch (error) {
      return errorResponse(error, request, env, json);
    }
  }

  async function listFollowUps(request, url, env) {
    const access = await authorize(request, env, requireRoles, readActiveUser, json);
    if (access.response) return access.response;
    let query;
    try {
      query = readEngagementListQuery(normalizedUrl(url, request));
    } catch (error) {
      return json({ message: error.message, code: "CUSTOMER_ENGAGEMENT_READ_INVALID" }, 400, request, env);
    }
    try {
      const result = await storeFor(env, getDatabase).listFollowUps({
        ...actorInput(access.actor),
        scope: query.scope,
        due: query.due,
        before: query.cursor,
        limit: query.limit,
      });
      return json(mapPage(result, query.limit, mapFollowUp, "follow-up"), 200, request, env);
    } catch (error) {
      return errorResponse(error, request, env, json);
    }
  }

  async function listTimeline(request, url, env) {
    const access = await authorize(request, env, requireRoles, readActiveUser, json);
    if (access.response) return access.response;
    let query;
    try {
      query = readEngagementListQuery(normalizedUrl(url, request), { timeline: true });
    } catch (error) {
      return json({ message: error.message, code: "CUSTOMER_ENGAGEMENT_READ_INVALID" }, 400, request, env);
    }
    try {
      const result = await storeFor(env, getDatabase).listTimeline({
        ...actorInput(access.actor),
        before: query.cursor,
        limit: query.limit,
      });
      return json(mapPage(result, query.limit, mapTimeline, "timeline"), 200, request, env);
    } catch (error) {
      return errorResponse(error, request, env, json);
    }
  }

  return { getSummary, listFollowUps, listTimeline };
}

async function authorize(request, env, requireRoles, readActiveUser, json) {
  const actor = typeof requireRoles === "function" ? await requireRoles(request, env, READ_ROLES) : null;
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

function actorInput(actor) {
  const actorUserId = Number(actor?.sub ?? actor?.id);
  const actorRole = String(actor?.role || "").trim().toLowerCase();
  if (!Number.isSafeInteger(actorUserId) || actorUserId <= 0 || !READ_ROLES.includes(actorRole)) {
    throw contractError();
  }
  return { actorUserId, actorRole };
}

function storeFor(env, getDatabase) {
  const store = typeof getDatabase === "function" ? getDatabase(env)?.customerEngagement : null;
  if (!store || typeof store.getSummary !== "function" || typeof store.listFollowUps !== "function" || typeof store.listTimeline !== "function") {
    const error = new Error("Customer engagement storage is unavailable");
    error.code = "CUSTOMER_ENGAGEMENT_STORAGE_UNAVAILABLE";
    throw error;
  }
  return store;
}

function mapSummary(result) {
  if (!plainObject(result)) throw contractError();
  return {
    generatedAt: instant(result.generated_at),
    operationalDate: dateValue(result.operational_date),
    mine: mapCounts(result.mine),
    workspace: mapCounts(result.workspace),
  };
}

function mapCounts(value) {
  if (!plainObject(value)) throw contractError();
  return Object.fromEntries(["overdue", "today", "tomorrow", "upcoming", "urgent", "total"].map((key) => [key, count(value[key])]));
}

function mapPage(result, limit, mapper, kind) {
  if (!plainObject(result) || !Array.isArray(result.results) || typeof result.has_more !== "boolean") throw contractError();
  if (result.results.length > limit || (result.has_more && result.results.length === 0)) throw contractError();
  const results = result.results.map(mapper);
  const response = { results, hasMore: result.has_more };
  if (result.has_more) response.nextCursor = encodeEngagementCursor(kind, results[results.length - 1]);
  return response;
}

function mapFollowUp(row) {
  if (!plainObject(row)) throw contractError();
  const subject = mapSubject(row);
  return {
    id: positive(row.id),
    version: nonNegative(row.version),
    dueAt: instant(row.due_at),
    reason: text(row.reason, 2000),
    priority: enumValue(row.priority, ["normal", "urgent"]),
    assignedUserId: positive(row.assigned_user_id),
    assigneeName: text(row.assignee_name, 200),
    subject,
    subjectReference: text(row.subject_reference, 300),
    subjectName: text(row.subject_name, 300),
    contactPhoneLast4: phoneLast4(row.contact_phone_last4),
  };
}

function mapTimeline(row) {
  if (!plainObject(row)) throw contractError();
  return {
    id: positive(row.id),
    occurredAt: instant(row.occurred_at),
    channel: enumValue(row.channel, ["call", "whatsapp", "sms", "email", "onsite", "other"]),
    direction: enumValue(row.direction, ["outbound", "inbound"]),
    outcome: enumValue(row.outcome, ["answered", "no_answer", "busy", "wrong_number", "confirmed", "reschedule_requested", "information_provided", "escalated", "other"]),
    contactPersonName: text(row.contact_person_name, 200),
    contactPhoneLast4: phoneLast4(row.contact_phone_last4),
    publicNote: text(row.public_note, 2000),
    actorUserId: positive(row.actor_user_id),
    actorName: text(row.actor_name, 200),
    subject: mapSubject(row),
    subjectReference: text(row.subject_reference, 300),
    subjectName: text(row.subject_name, 300),
  };
}

function mapSubject(row) {
  const serviceOrderId = optionalPositive(row.service_order_id);
  const complaintCaseId = optionalPositive(row.complaint_case_id);
  const projectId = optionalPositive(row.project_id);
  const projectSiteId = optionalPositive(row.project_site_id);
  const count = Number(serviceOrderId !== null) + Number(complaintCaseId !== null) + Number(projectSiteId !== null);
  if (count !== 1 || (projectId === null) !== (projectSiteId === null)) throw contractError();
  if (serviceOrderId) return { kind: "order", id: serviceOrderId };
  if (complaintCaseId) return { kind: "complaint", id: complaintCaseId };
  return { kind: "project-site", id: projectSiteId, projectId };
}

function errorResponse(error, request, env, json) {
  const code = String(error?.code || "");
  if (code === "CUSTOMER_ENGAGEMENT_STORAGE_UNAVAILABLE") {
    return json({ message: "Customer engagement storage is unavailable" }, 503, request, env);
  }
  if (code === "CUSTOMER_ENGAGEMENT_ACCESS_DENIED" || error?.status === 403) {
    return json({ message: "Customer engagement access required", code: "CUSTOMER_ENGAGEMENT_ACCESS_DENIED" }, 403, request, env);
  }
  if (code === "CUSTOMER_ENGAGEMENT_READ_INVALID") {
    return json({ message: "Customer engagement query is invalid", code }, 400, request, env);
  }
  return json({ message: "Unable to read customer engagement", code: "CUSTOMER_ENGAGEMENT_READ_ERROR" }, 500, request, env);
}

function normalizedUrl(url, request) {
  return url instanceof URL ? url : new URL(request.url);
}

function plainObject(value) { return Boolean(value) && typeof value === "object" && !Array.isArray(value); }
function contractError() { const error = new Error("Customer engagement provider contract is invalid"); error.code = "CUSTOMER_ENGAGEMENT_PROVIDER_CONTRACT_INVALID"; return error; }
function count(value) { const number = Number(value); if (!Number.isSafeInteger(number) || number < 0) throw contractError(); return number; }
function positive(value) { const number = Number(value); if (!Number.isSafeInteger(number) || number <= 0) throw contractError(); return number; }
function nonNegative(value) { const number = Number(value); if (!Number.isSafeInteger(number) || number < 0) throw contractError(); return number; }
function optionalPositive(value) { return value === null || value === undefined ? null : positive(value); }
function instant(value) { if (typeof value !== "string" || !Number.isFinite(Date.parse(value))) throw contractError(); return value; }
function dateValue(value) { const textValue = String(value || ""); if (!/^\d{4}-\d{2}-\d{2}$/.test(textValue)) throw contractError(); return textValue; }
function text(value, max) { if (typeof value !== "string" || value.length > max) throw contractError(); return value; }
function phoneLast4(value) { const result = text(value, 4); if (result && !/^\d{4}$/.test(result)) throw contractError(); return result; }
function enumValue(value, allowed) { const result = String(value || ""); if (!allowed.includes(result)) throw contractError(); return result; }
