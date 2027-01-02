// Work projects (design 2026-12-31): the HTTP side of the work_* database functions.
//
// Admins and operations managers only, except that technicians may reach the readiness write, where the
// database admits only a manager of an active team in the project. The functions in
// 20261231121000_work_projects_site_commands.sql and 20270101121000_work_projects_readiness_commands.sql
// hold every rule (invariants, history, idempotency) and re-check the actor; this service checks the
// flag, the role and the shape of the request, then calls them.
//
// Routes return 503 WORK_DISABLED unless WORK_PROJECTS_HTTP_ENABLED=true, except the status route,
// which answers { enabled } so the web app can hide the section.

import { MAX_PROJECT_SITE_WORKBOOK_BYTES, readSingleSheetRows } from "./projectSiteImportParser.js";
import {
  normalizeAddSitesBody,
  normalizeAreaNames,
  normalizeCreateProject,
  normalizeDeliveryInput,
  normalizeDeliveryUpdateBody,
  normalizeLineBody,
  normalizeOverrideBody,
  normalizePlanApproveBody,
  normalizePlanChanges,
  normalizePlanItemBody,
  normalizePlanQuery,
  normalizePlanSuggestBody,
  normalizePlanWithdrawBody,
  normalizeReadinessBody,
  normalizeReasonBody,
  normalizeSettingsBody,
  normalizeSiteChanges,
  normalizeTeamActiveBody,
  normalizeTeamBody,
  DELIVERY_STATUSES,
  requestIdFrom,
  WORK_LIMITS,
  WorkProjectsError,
} from "./workProjectsInput.js";
import { addDays, suggestWorkPlan } from "./workPlanSuggest.js";
import { previewWorkSiteImport, workNormalizeName } from "./workSiteImport.js";

export const WORK_PROJECT_ROLES = Object.freeze(["admin", "operations_manager"]);
const READINESS_ROLES = Object.freeze([...WORK_PROJECT_ROLES, "technician"]);

const STATUS_BY_CODE = Object.freeze({
  WORK_ACTOR_INVALID: 403,
  WORK_NOT_FOUND: 404,
  WORK_INPUT_INVALID: 400,
  WORK_SITE_CODE_TAKEN: 409,
  WORK_QTY_BELOW_INSTALLED: 409,
  WORK_SITE_NOT_OPEN: 409,
  WORK_PROJECT_NOT_ACTIVE: 409,
  WORK_REQUEST_CONFLICT: 409,
  WORK_TEAM_EXISTS: 409,
  WORK_DELIVERY_STATUS_INVALID: 409,
  WORK_PLAN_QTY_EXCEEDED: 409,
  WORK_PLAN_STATUS_INVALID: 409,
  WORK_TEAM_HAS_PLAN: 409,
});

const workerRequestId = (request) => String(request.headers.get("x-request-id") || "").slice(0, 200);

async function readBoundedJson(request) {
  if (!/^application\/json(?:\s*;|$)/i.test(request.headers.get("content-type") || "")) {
    throw new WorkProjectsError("WORK_CONTENT_TYPE_REQUIRED", 415);
  }
  const text = await request.text();
  if (new TextEncoder().encode(text).byteLength > WORK_LIMITS.jsonBytes) {
    throw new WorkProjectsError("WORK_PAYLOAD_TOO_LARGE", 413);
  }
  try {
    return JSON.parse(text);
  } catch {
    throw new WorkProjectsError("WORK_INPUT_INVALID", 400, "the body is not JSON");
  }
}

// A write body with its request id. The normalizers refuse unknown keys.
async function readCommand(request) {
  const body = await readBoundedJson(request);
  return { body, requestId: requestIdFrom(request, body) };
}

function onlyKeys(body, allowed) {
  if (Object.keys(body).some((key) => !allowed.includes(key))) {
    throw new WorkProjectsError("WORK_INPUT_INVALID", 400, "unknown fields");
  }
}

// The rows of the one workbook in a multipart `file` field.
async function readWorkbookUpload(request) {
  if (!/^multipart\/form-data/i.test(request.headers.get("content-type") || "")) {
    throw new WorkProjectsError("WORK_CONTENT_TYPE_REQUIRED", 415);
  }
  let form;
  try {
    form = await request.formData();
  } catch {
    throw new WorkProjectsError("WORK_INPUT_INVALID", 400, "the form cannot be read");
  }
  const entries = [...form.entries()];
  const [name, file] = entries[0] || [];
  if (entries.length !== 1 || name !== "file" || typeof file?.arrayBuffer !== "function") {
    throw new WorkProjectsError("WORK_INPUT_INVALID", 400, "send one file field named file");
  }
  if (file.size > MAX_PROJECT_SITE_WORKBOOK_BYTES) throw new WorkProjectsError("WORK_PAYLOAD_TOO_LARGE", 413, "file_size_exceeded");
  const bytes = await file.arrayBuffer();
  try {
    return readSingleSheetRows(bytes);
  } catch (error) {
    // The parser's refusals carry an HTTP status; anything else is a server fault.
    if (error.status === 400) throw new WorkProjectsError("WORK_INPUT_INVALID", 400, error.message);
    if (error.status === 413) throw new WorkProjectsError("WORK_PAYLOAD_TOO_LARGE", 413, error.message);
    throw error;
  }
}

// Route ids allow 18 digits; a number JavaScript would round names no row.
function pathId(value) {
  const id = Number(value);
  if (!Number.isSafeInteger(id) || id <= 0) throw new WorkProjectsError("WORK_NOT_FOUND", 404);
  return id;
}

export function createWorkProjectsService({ getDatabase, requireRoles, json }) {
  async function authorize(request, env, roles = WORK_PROJECT_ROLES) {
    const actor = await requireRoles(request, env, [...roles]);
    // requireRoles lets admin through some routes; keep the role list exact.
    if (!actor || !roles.includes(actor.role)) throw new WorkProjectsError("WORK_ACTOR_INVALID", 403);
    const actorUserId = Number(actor.sub || actor.id);
    if (!Number.isSafeInteger(actorUserId) || actorUserId <= 0) throw new WorkProjectsError("WORK_ACTOR_INVALID", 403);
    return actorUserId;
  }

  async function access(request, env, roles) {
    if (env?.WORK_PROJECTS_HTTP_ENABLED !== "true") throw new WorkProjectsError("WORK_DISABLED", 503);
    const actorUserId = await authorize(request, env, roles);
    const store = getDatabase(env)?.workProjects;
    if (!store) throw new WorkProjectsError("WORK_UNAVAILABLE", 503);
    return { actorUserId, store };
  }

  function failure(error, request, env) {
    if (error instanceof WorkProjectsError) {
      return json({ code: error.code, message: error.detail || error.code }, error.status, request, env);
    }
    const code = String(error?.message || "").match(/\bWORK_[A-Z_]+\b/)?.[0];
    if (code && STATUS_BY_CODE[code]) {
      return json({ code, message: error.details || code }, STATUS_BY_CODE[code], request, env);
    }
    console.error("Work projects request failed", { requestId: workerRequestId(request), error: String(error?.message || error).slice(0, 300) });
    return json({ code: "WORK_UNAVAILABLE", message: "WORK_UNAVAILABLE" }, 503, request, env);
  }

  const handle = (fn) => async (request, params, env) => {
    try {
      return await fn(request, params || {}, env);
    } catch (error) {
      return failure(error, request, env);
    }
  };

  // run(access, request, params) returns the store result, which is the response body.
  const route = (status, run, roles) => handle(async (request, params, env) => {
    const a = await access(request, env, roles);
    return json(await run(a, request, params), status, request, env);
  });

  // A write on one row: the id from the path, the normalized body and the request id.
  const command = (status, method, idKey, normalize, roles) => route(status, async (a, request, params) => {
    const id = pathId(params[idKey]);
    const { body, requestId } = await readCommand(request);
    return a.store[method]({ actorUserId: a.actorUserId, [idKey]: id, ...normalize(body), requestId });
  }, roles);

  const projectRead = (method) => route(200, (a, _request, params) =>
    a.store[method]({ actorUserId: a.actorUserId, projectId: pathId(params.projectId) }));

  return {
    workProjectsStatus: handle(async (request, _params, env) => {
      await authorize(request, env);
      return json({ enabled: env?.WORK_PROJECTS_HTTP_ENABLED === "true" }, 200, request, env);
    }),

    workProjectsList: route(200, (a) => a.store.readWorkProjects({ actorUserId: a.actorUserId })),

    workProjectCreate: route(201, async (a, request) => {
      const { body, requestId } = await readCommand(request);
      return a.store.createWorkProject({ actorUserId: a.actorUserId, ...normalizeCreateProject(body), requestId });
    }),

    workProjectRead: route(200, (a, _request, params) =>
      a.store.readWorkProject({ actorUserId: a.actorUserId, projectId: pathId(params.projectId) })),

    workProjectCancel: command(200, "cancelWorkProject", "projectId", normalizeReasonBody),

    workProjectComplete: route(200, async (a, request, params) => {
      const projectId = pathId(params.projectId);
      const { body, requestId } = await readCommand(request);
      onlyKeys(body, ["clientRequestId"]);
      return a.store.completeWorkProject({ actorUserId: a.actorUserId, projectId, requestId });
    }),

    workProjectAreasAdd: route(201, async (a, request, params) => {
      const projectId = pathId(params.projectId);
      const { body, requestId } = await readCommand(request);
      onlyKeys(body, ["names", "clientRequestId"]);
      return a.store.addWorkAreas({ actorUserId: a.actorUserId, projectId, names: normalizeAreaNames(body.names), requestId });
    }),

    workSitesList: route(200, (a, _request, params) =>
      a.store.readWorkSites({ actorUserId: a.actorUserId, projectId: pathId(params.projectId) })),

    workSitesAdd: route(201, async (a, request, params) => {
      const projectId = pathId(params.projectId);
      const { body, requestId } = await readCommand(request);
      // Lines are checked against the equipment types of this project.
      const project = await a.store.readWorkProject({ actorUserId: a.actorUserId, projectId });
      const equipmentCodes = (project?.equipmentTypes || []).map((type) => type.code);
      return a.store.addWorkSites({
        actorUserId: a.actorUserId, projectId, ...normalizeAddSitesBody(body, { equipmentCodes }), requestId,
      });
    }),

    // Reads only: the client commits the rows it chooses through workSitesAdd.
    workSiteImportPreview: route(200, async (a, request, params) => {
      const projectId = pathId(params.projectId);
      const sheet = await readWorkbookUpload(request);
      const scope = { actorUserId: a.actorUserId, projectId };
      const project = await a.store.readWorkProject(scope);
      const { sites = [] } = await a.store.readWorkSites(scope);
      return previewWorkSiteImport({
        ...sheet,
        areas: project?.areas || [],
        equipmentCodes: (project?.equipmentTypes || []).map((type) => type.code),
        existingSites: sites.map((site) => ({ ...site, normalizedName: workNormalizeName(site.name) })),
      });
    }),

    workSiteRead: route(200, (a, _request, params) =>
      a.store.readWorkSite({ actorUserId: a.actorUserId, siteId: pathId(params.siteId) })),

    workSiteUpdate: route(200, async (a, request, params) => {
      const siteId = pathId(params.siteId);
      const { body, requestId } = await readCommand(request);
      return a.store.updateWorkSite({ actorUserId: a.actorUserId, siteId, ...normalizeSiteChanges(body), requestId });
    }),

    workSiteLineSet: route(200, async (a, request, params) => {
      const siteId = pathId(params.siteId);
      const { body, requestId } = await readCommand(request);
      return a.store.setWorkSiteLine({ actorUserId: a.actorUserId, siteId, ...normalizeLineBody(body), requestId });
    }),

    workSiteCancel: command(200, "cancelWorkSite", "siteId", normalizeReasonBody),
    workSiteRestore: command(200, "restoreWorkSite", "siteId", normalizeReasonBody),

    workSitesReadinessSet: command(200, "setWorkSiteReadiness", "projectId", normalizeReadinessBody, READINESS_ROLES),
    workSiteReadinessOverride: command(200, "setWorkSiteReadinessOverride", "siteId", normalizeOverrideBody),
    workProjectSettingsUpdate: command(200, "updateWorkProjectSettings", "projectId", normalizeSettingsBody),

    workTeamsList: projectRead("readWorkTeams"),
    workTeamCandidates: projectRead("readWorkTeamCandidates"),
    workTeamAdd: command(201, "addWorkTeam", "projectId", normalizeTeamBody),
    workTeamUpdate: command(200, "updateWorkTeam", "teamId", (body) => normalizeTeamBody(body, { update: true })),
    workTeamActive: command(200, "setWorkTeamActive", "teamId", normalizeTeamActiveBody),

    workDeliveriesList: route(200, (a, request, params) => {
      const projectId = pathId(params.projectId);
      const status = new URL(request.url).searchParams.get("status");
      if (status !== null && !DELIVERY_STATUSES.includes(status)) {
        throw new WorkProjectsError("WORK_INPUT_INVALID", 400, "status is not allowed");
      }
      return a.store.readWorkDeliveries({ actorUserId: a.actorUserId, projectId, status });
    }),
    // The body is the delivery itself plus clientRequestId.
    workDeliveryAdd: command(201, "addWorkDelivery", "siteId", ({ clientRequestId: _id, ...delivery }) =>
      ({ delivery: normalizeDeliveryInput(delivery, { partial: false }) })),
    workDeliveryUpdate: command(200, "updateWorkDelivery", "deliveryId", normalizeDeliveryUpdateBody),

    workPlanRead: route(200, (a, request, params) => {
      const projectId = pathId(params.projectId);
      return a.store.readWorkPlan({ actorUserId: a.actorUserId, projectId, ...normalizePlanQuery(new URL(request.url).searchParams) });
    }),
    workPlanItemCreate: command(201, "createWorkPlanItem", "projectId", normalizePlanItemBody),
    workPlanItemUpdate: command(200, "updateWorkPlanItem", "itemId", normalizePlanChanges),
    workPlanItemMove: command(200, "moveWorkPlanItem", "itemId", (body) => normalizePlanChanges(body, { move: true })),
    workPlanItemWithdraw: command(200, "withdrawWorkPlanItem", "itemId", normalizePlanWithdrawBody),
    workPlanApprove: command(200, "approveWorkPlan", "projectId", normalizePlanApproveBody),
    // The forecast and the unplaced sites are computed here and are not part of the stored receipt,
    // so a retry that finds its receipt returns the stored result without them.
    workPlanSuggest: route(200, async (a, request, params) => {
      const projectId = pathId(params.projectId);
      const { body, requestId } = await readCommand(request);
      const { fromDate, days, includeFriday } = normalizePlanSuggestBody(body);
      const scope = { actorUserId: a.actorUserId, projectId };
      // The range replaced is the range the inputs are read for, a skipped last Friday included.
      const range = { ...scope, from: fromDate, to: addDays(fromDate, days - 1), includeFriday };
      // Asked first: after the project's midnight the inputs would refuse the old fromDate.
      const stored = await a.store.readWorkPlanDraftsReceipt({ ...range, requestId });
      if (stored) return stored;
      const inputs = await a.store.readWorkPlanInputs({ ...scope, from: fromDate, days });
      const { items, unplacedSiteIds, forecast } = suggestWorkPlan(inputs, { fromDate, days, includeFriday });
      const drafts = await a.store.createWorkPlanDrafts({ ...range, items, requestId });
      return { ...drafts, unplacedSiteIds, forecast };
    }),
  };
}
