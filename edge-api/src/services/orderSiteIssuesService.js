// Technician site-problem reports (owner decision 2026-11-12).
//
// Technicians cannot reschedule; they report why work cannot proceed. A report never
// changes the order's status, date or assignment. Operations and customer service see
// open reports and resolve them (and may then reschedule). The database functions in
// 20261112160000_order_site_issues.sql re-check the actor, scope and state.

export const SITE_ISSUE_CATEGORIES = Object.freeze([
  "customer_unreachable",
  "site_not_ready",
  "access_refused",
  "missing_parts",
  "customer_refused",
  "wrong_address",
  "safety_hazard",
  "other",
]);

export const SITE_ISSUE_ROLES = Object.freeze({
  report: Object.freeze(["technician"]),
  manage: Object.freeze(["admin", "operations_manager", "customer_service"]),
});

const STATUS_BY_CODE = Object.freeze({
  SITE_ISSUE_ACTOR_INVALID: 403,
  SITE_ISSUE_ORDER_NOT_FOUND: 404,
  SITE_ISSUE_NOT_FOUND: 404,
  SITE_ISSUE_ORDER_CLOSED: 409,
  SITE_ISSUE_ALREADY_RESOLVED: 409,
  SITE_ISSUE_IDEMPOTENCY_KEY_REUSED: 409,
  SITE_ISSUE_CATEGORY_INVALID: 400,
  SITE_ISSUE_NOTE_REQUIRED: 400,
  SITE_ISSUE_NOTE_TOO_LONG: 400,
  SITE_ISSUE_IDEMPOTENCY_INVALID: 400,
});

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const MAX_JSON_BYTES = 8 * 1024;

export class SiteIssueError extends Error {
  constructor(code, status = 400) {
    super(code);
    this.code = code;
    this.status = status;
  }
}

const isObject = (value) => value !== null && typeof value === "object" && !Array.isArray(value);

export function siteIssueErrorCode(error) {
  return String(error?.message || "").match(/\bSITE_ISSUE_[A-Z_]+\b/)?.[0] || "";
}

function positiveId(value, code) {
  const text = String(value ?? "").trim().replace(/^ORD-/i, "");
  if (!/^[1-9]\d{0,15}$/.test(text)) throw new SiteIssueError(code, code.endsWith("NOT_FOUND") ? 404 : 400);
  const id = Number(text);
  if (!Number.isSafeInteger(id)) throw new SiteIssueError(code, 404);
  return id;
}

function note(value, { required = false } = {}) {
  if (value !== undefined && value !== null && typeof value !== "string") throw new SiteIssueError("SITE_ISSUE_NOTE_REQUIRED", 400);
  const text = String(value || "").trim();
  if (text.length > 1000) throw new SiteIssueError("SITE_ISSUE_NOTE_TOO_LONG", 400);
  if (required && !text) throw new SiteIssueError("SITE_ISSUE_NOTE_REQUIRED", 400);
  return text;
}

export function normalizeReportBody(body) {
  if (!isObject(body) || Object.keys(body).some((key) => !["category", "note"].includes(key))) {
    throw new SiteIssueError("SITE_ISSUE_CATEGORY_INVALID", 400);
  }
  const category = String(body.category || "").trim();
  if (!SITE_ISSUE_CATEGORIES.includes(category)) throw new SiteIssueError("SITE_ISSUE_CATEGORY_INVALID", 400);
  return { category, note: note(body.note, { required: category === "other" }) };
}

export function normalizeResolveBody(body) {
  if (!isObject(body) || Object.keys(body).some((key) => key !== "resolutionNote")) {
    throw new SiteIssueError("SITE_ISSUE_NOTE_REQUIRED", 400);
  }
  return { resolutionNote: note(body.resolutionNote, { required: true }) };
}

async function readBoundedJson(request) {
  if (!/^application\/json(?:\s*;|$)/i.test(request.headers.get("content-type") || "")) {
    throw new SiteIssueError("SITE_ISSUE_CONTENT_TYPE_REQUIRED", 415);
  }
  const text = await request.text();
  if (new TextEncoder().encode(text).byteLength > MAX_JSON_BYTES) throw new SiteIssueError("SITE_ISSUE_PAYLOAD_TOO_LARGE", 413);
  try {
    return JSON.parse(text);
  } catch {
    throw new SiteIssueError("SITE_ISSUE_PAYLOAD_INVALID", 400);
  }
}

function workerRequestId(request) {
  return String(request.headers.get("x-request-id") || "").slice(0, 200);
}

const CATEGORY_LABELS = Object.freeze({
  customer_unreachable: "العميل لا يرد / غير موجود",
  site_not_ready: "الموقع غير جاهز",
  access_refused: "تعذر الدخول للموقع",
  missing_parts: "نقص قطع أو معدات",
  customer_refused: "العميل رفض التنفيذ",
  wrong_address: "العنوان غير صحيح",
  safety_hazard: "خطر على السلامة",
  other: "سبب آخر",
});

export function createOrderSiteIssuesService({ getDatabase, requireRoles, json, notifyUsersByRoles }) {
  async function access(request, env, roles) {
    const actor = await requireRoles(request, env, roles);
    if (!actor || !roles.includes(actor.role)) throw new SiteIssueError("SITE_ISSUE_ACTOR_INVALID", 403);
    const userId = Number(actor.sub || actor.id);
    if (!Number.isSafeInteger(userId) || userId <= 0) throw new SiteIssueError("SITE_ISSUE_ACTOR_INVALID", 403);
    const store = getDatabase(env)?.siteIssues;
    if (!store) throw new SiteIssueError("SITE_ISSUES_UNAVAILABLE", 503);
    return { actor, userId, store };
  }

  function failure(error, request, env) {
    if (error instanceof SiteIssueError) return json({ code: error.code, message: error.code }, error.status, request, env);
    const code = siteIssueErrorCode(error);
    if (code) return json({ code, message: code }, STATUS_BY_CODE[code] || 400, request, env);
    console.error("Order site issue request failed", { requestId: workerRequestId(request), error: String(error?.message || error).slice(0, 300) });
    return json({ code: "SITE_ISSUES_UNAVAILABLE", message: "SITE_ISSUES_UNAVAILABLE" }, 503, request, env);
  }

  const handle = (fn) => async (request, params, env) => {
    try {
      return await fn(request, params || {}, env);
    } catch (error) {
      return failure(error, request, env);
    }
  };

  return {
    report: handle(async (request, params, env) => {
      const a = await access(request, env, [...SITE_ISSUE_ROLES.report]);
      const orderId = positiveId(params.orderId ?? params.id, "SITE_ISSUE_ORDER_NOT_FOUND");
      const key = String(request.headers.get("idempotency-key") || "").trim().toLowerCase();
      if (!UUID_PATTERN.test(key)) throw new SiteIssueError("SITE_ISSUE_IDEMPOTENCY_INVALID", 400);
      const body = normalizeReportBody(await readBoundedJson(request));
      const issue = await a.store.report({
        orderId, actorUserId: a.userId, category: body.category, note: body.note, idempotencyKey: key,
        workerRequestId: workerRequestId(request),
      });
      if (!issue?.replayed && typeof notifyUsersByRoles === "function") {
        const label = CATEGORY_LABELS[issue?.category] || issue?.category || body.category;
        const text = `أبلغ الفني عن مشكلة في موقع الطلب #${orderId}: ${label}${issue?.note ? ` — ${issue.note}` : ""}`;
        try {
          await notifyUsersByRoles(env, [...SITE_ISSUE_ROLES.manage], "مشكلة في موقع العمل", text, orderId);
        } catch (error) {
          console.error("Site issue notification failed", { requestId: workerRequestId(request), error: String(error?.message || error).slice(0, 200) });
        }
      }
      return json({ issue }, issue?.replayed ? 200 : 201, request, env);
    }),

    listForOrder: handle(async (request, params, env) => {
      const a = await access(request, env, [...SITE_ISSUE_ROLES.manage]);
      const orderId = positiveId(params.id, "SITE_ISSUE_ORDER_NOT_FOUND");
      return json({ issues: await a.store.readForOrder({ orderId }) }, 200, request, env);
    }),

    listOpen: handle(async (request, _params, env) => {
      const a = await access(request, env, [...SITE_ISSUE_ROLES.manage]);
      const raw = new URL(request.url).searchParams.get("limit");
      if (raw !== null && !/^\d{1,3}$/.test(raw)) throw new SiteIssueError("SITE_ISSUE_QUERY_INVALID", 400);
      const limit = raw === null ? 50 : Math.min(200, Math.max(1, Number(raw)));
      return json({ issues: await a.store.readOpen({ limit }) }, 200, request, env);
    }),

    resolve: handle(async (request, params, env) => {
      const a = await access(request, env, [...SITE_ISSUE_ROLES.manage]);
      const issueId = positiveId(params.id, "SITE_ISSUE_NOT_FOUND");
      const body = normalizeResolveBody(await readBoundedJson(request));
      const issue = await a.store.resolve({
        issueId, actorUserId: a.userId, actorRole: a.actor.role, resolutionNote: body.resolutionNote,
        workerRequestId: workerRequestId(request),
      });
      return json({ issue }, 200, request, env);
    }),
  };
}
