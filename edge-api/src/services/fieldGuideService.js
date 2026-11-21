// Technician field guide (owner decision 2026-11-13).
//
// One published document, in immutable numbered versions: the cases that lead to
// deductions, how to use the app, and how to deal with customers. Technicians read the
// current version in the mobile app and acknowledge it; management publishes new
// versions and sees who has not acknowledged. The database functions in
// 20261113120000_field_guide.sql re-check the actor, the version and the content.
//
// Routes return 503 FIELD_GUIDE_DISABLED unless FIELD_GUIDE_HTTP_ENABLED=true.

export const FIELD_GUIDE_ROLES = Object.freeze({
  read: Object.freeze(["technician"]),
  manage: Object.freeze(["admin", "operations_manager"]),
});

export const FIELD_GUIDE_CATEGORIES = Object.freeze(["deductions", "app_guide", "customer_conduct", "general"]);
export const FIELD_GUIDE_LIMITS = Object.freeze({
  sections: 40,
  titleLength: 200,
  bodyLength: 20000,
  changeNoteLength: 1000,
  jsonBytes: 256 * 1024,
});

const LOCALES = Object.freeze(["ar", "en", "ur"]);
const SECTION_ID = /^[a-z0-9][a-z0-9_-]{0,63}$/;

const STATUS_BY_CODE = Object.freeze({
  FIELD_GUIDE_ACTOR_INVALID: 403,
  FIELD_GUIDE_NOT_FOUND: 404,
  FIELD_GUIDE_VERSION_CONFLICT: 409,
  FIELD_GUIDE_VERSION_STALE: 409,
  FIELD_GUIDE_CONTENT_INVALID: 400,
});

export class FieldGuideError extends Error {
  constructor(code, status = 400, detail = "") {
    super(code);
    this.code = code;
    this.status = status;
    this.detail = detail;
  }
}

const isObject = (value) => value !== null && typeof value === "object" && !Array.isArray(value);
const invalid = (detail) => { throw new FieldGuideError("FIELD_GUIDE_CONTENT_INVALID", 400, detail); };

export function fieldGuideErrorCode(error) {
  return String(error?.message || "").match(/\bFIELD_GUIDE_[A-Z_]+\b/)?.[0] || "";
}

function onlyKeys(value, allowed, detail) {
  if (!isObject(value) || Object.keys(value).some((key) => !allowed.includes(key))) invalid(detail);
}

// Text per locale: Arabic required, English and Urdu optional. Line breaks are kept;
// other control characters are removed so the content renders the same everywhere.
function localized(value, max, field) {
  onlyKeys(value, LOCALES, `${field} must be an object with ar, en and ur only`);
  const result = {};
  for (const locale of LOCALES) {
    const raw = value[locale];
    if (raw === undefined || raw === null) continue;
    if (typeof raw !== "string") invalid(`${field}.${locale} must be text`);
    // eslint-disable-next-line no-control-regex
    const text = raw.replace(/\r\n?/g, "\n").replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, "").trim();
    if (text.length > max) invalid(`${field}.${locale} is longer than ${max} characters`);
    if (text) result[locale] = text;
  }
  if (!result.ar) invalid(`${field}.ar is required`);
  return result;
}

export function normalizeSections(value) {
  if (!Array.isArray(value) || value.length < 1 || value.length > FIELD_GUIDE_LIMITS.sections) {
    invalid(`sections must hold 1 to ${FIELD_GUIDE_LIMITS.sections} items`);
  }
  const seen = new Set();
  return value.map((section, index) => {
    onlyKeys(section, ["id", "category", "title", "body"], `sections[${index}] has unknown fields`);
    const id = String(section.id || "").trim();
    if (!SECTION_ID.test(id)) invalid(`sections[${index}].id must be lowercase letters, digits, - or _`);
    if (seen.has(id)) invalid(`sections[${index}].id is repeated`);
    seen.add(id);
    if (!FIELD_GUIDE_CATEGORIES.includes(section.category)) invalid(`sections[${index}].category is not allowed`);
    return {
      id,
      category: section.category,
      title: localized(section.title, FIELD_GUIDE_LIMITS.titleLength, `sections[${index}].title`),
      body: localized(section.body, FIELD_GUIDE_LIMITS.bodyLength, `sections[${index}].body`),
    };
  });
}

export function normalizePublishBody(body) {
  onlyKeys(body, ["expectedVersion", "title", "sections", "requiresAcknowledgement", "changeNote"], "unknown fields");
  if (!Number.isInteger(body.expectedVersion) || body.expectedVersion < 0) invalid("expectedVersion must be the version you edited (0 for the first)");
  if (typeof body.title !== "string" || !body.title.trim() || body.title.trim().length > FIELD_GUIDE_LIMITS.titleLength) invalid("title is required");
  if (body.requiresAcknowledgement !== undefined && typeof body.requiresAcknowledgement !== "boolean") invalid("requiresAcknowledgement must be true or false");
  if (body.changeNote !== undefined && typeof body.changeNote !== "string") invalid("changeNote must be text");
  const changeNote = String(body.changeNote || "").trim();
  if (changeNote.length > FIELD_GUIDE_LIMITS.changeNoteLength) invalid("changeNote is too long");
  return {
    expectedVersion: body.expectedVersion,
    title: body.title.trim(),
    sections: normalizeSections(body.sections),
    requiresAcknowledgement: body.requiresAcknowledgement !== false,
    changeNote,
  };
}

export function normalizeAcknowledgeBody(body) {
  onlyKeys(body, ["version"], "unknown fields");
  if (!Number.isInteger(body.version) || body.version < 1) throw new FieldGuideError("FIELD_GUIDE_NOT_FOUND", 404);
  return { version: body.version };
}

async function readBoundedJson(request, maxBytes) {
  if (!/^application\/json(?:\s*;|$)/i.test(request.headers.get("content-type") || "")) {
    throw new FieldGuideError("FIELD_GUIDE_CONTENT_TYPE_REQUIRED", 415);
  }
  const text = await request.text();
  if (new TextEncoder().encode(text).byteLength > maxBytes) throw new FieldGuideError("FIELD_GUIDE_PAYLOAD_TOO_LARGE", 413);
  try {
    return JSON.parse(text);
  } catch {
    throw new FieldGuideError("FIELD_GUIDE_PAYLOAD_INVALID", 400);
  }
}

function workerRequestId(request) {
  return String(request.headers.get("x-request-id") || "").slice(0, 200);
}

function versionParam(value) {
  const text = String(value ?? "");
  if (!/^[1-9]\d{0,8}$/.test(text)) throw new FieldGuideError("FIELD_GUIDE_NOT_FOUND", 404);
  return Number(text);
}

export function createFieldGuideService({ getDatabase, requireRoles, json }) {
  async function access(request, env, roles) {
    if (env?.FIELD_GUIDE_HTTP_ENABLED !== "true") throw new FieldGuideError("FIELD_GUIDE_DISABLED", 503);
    const actor = await requireRoles(request, env, roles);
    // requireRoles lets admin through some routes; keep these role lists exact.
    if (!actor || !roles.includes(actor.role)) throw new FieldGuideError("FIELD_GUIDE_ACTOR_INVALID", 403);
    const userId = Number(actor.sub || actor.id);
    if (!Number.isSafeInteger(userId) || userId <= 0) throw new FieldGuideError("FIELD_GUIDE_ACTOR_INVALID", 403);
    const store = getDatabase(env)?.fieldGuide;
    if (!store) throw new FieldGuideError("FIELD_GUIDE_UNAVAILABLE", 503);
    return { actor, userId, store };
  }

  function failure(error, request, env) {
    if (error instanceof FieldGuideError) {
      return json({ code: error.code, message: error.detail || error.code }, error.status, request, env);
    }
    const code = fieldGuideErrorCode(error);
    if (code) return json({ code, message: code }, STATUS_BY_CODE[code] || 400, request, env);
    console.error("Field guide request failed", { requestId: workerRequestId(request), error: String(error?.message || error).slice(0, 300) });
    return json({ code: "FIELD_GUIDE_UNAVAILABLE", message: "FIELD_GUIDE_UNAVAILABLE" }, 503, request, env);
  }

  const handle = (fn) => async (request, params, env) => {
    try {
      return await fn(request, params || {}, env);
    } catch (error) {
      return failure(error, request, env);
    }
  };

  return {
    readCurrent: handle(async (request, _params, env) => {
      const a = await access(request, env, [...FIELD_GUIDE_ROLES.read]);
      const result = await a.store.readCurrent({ actorUserId: a.userId });
      return json({ guide: result?.guide ?? null, acknowledgedAt: result?.acknowledgedAt ?? null }, 200, request, env);
    }),

    acknowledge: handle(async (request, _params, env) => {
      const a = await access(request, env, [...FIELD_GUIDE_ROLES.read]);
      const { version } = normalizeAcknowledgeBody(await readBoundedJson(request, 1024));
      const result = await a.store.acknowledge({ actorUserId: a.userId, version, workerRequestId: workerRequestId(request) });
      return json({ version: result.version, acknowledgedAt: result.acknowledgedAt }, result.created ? 201 : 200, request, env);
    }),

    readAdmin: handle(async (request, _params, env) => {
      const a = await access(request, env, [...FIELD_GUIDE_ROLES.manage]);
      const result = await a.store.readAdmin({ actorUserId: a.userId, actorRole: a.actor.role });
      return json({ current: result?.current ?? null, versions: result?.versions ?? [] }, 200, request, env);
    }),

    publish: handle(async (request, _params, env) => {
      const a = await access(request, env, [...FIELD_GUIDE_ROLES.manage]);
      const body = normalizePublishBody(await readBoundedJson(request, FIELD_GUIDE_LIMITS.jsonBytes));
      const guide = await a.store.publish({
        actorUserId: a.userId, actorRole: a.actor.role, ...body, workerRequestId: workerRequestId(request),
      });
      return json({ guide }, 201, request, env);
    }),

    readAcknowledgements: handle(async (request, params, env) => {
      const a = await access(request, env, [...FIELD_GUIDE_ROLES.manage]);
      const version = versionParam(params.version ?? params.id);
      const result = await a.store.readAcknowledgements({ actorUserId: a.userId, actorRole: a.actor.role, version });
      return json(result, 200, request, env);
    }),
  };
}
