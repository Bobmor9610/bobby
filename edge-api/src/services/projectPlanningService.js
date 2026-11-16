import { buildProjectPlan } from "./projectPlanningEngine.js";

const PROJECT_PLANNING_ROLES = Object.freeze(["admin", "operations_manager"]);
const DEFAULT_WEEKDAYS = Object.freeze([7, 1, 2, 3, 4]);

export function createProjectPlanningService(deps = {}) {
  const { getDatabase, json, readJson, requireRoles } = deps;

  async function getProfile(request, projectId, env) {
    const access = await authorize(request, projectId, env);
    if (access.response) return access.response;
    const store = getPlanningStore(env);
    const row = await store.getProfile(access.projectId);
    if (row) return json({ profile: mapProfileRow(row) }, 200, request, env);

    const context = await store.getContext(access.projectId);
    if (!context?.project) return json({ message: "Project not found" }, 404, request, env);
    return json({ profile: defaultProfile(context.project) }, 200, request, env);
  }

  async function updateProfile(request, projectId, env) {
    const access = await authorize(request, projectId, env);
    if (access.response) return access.response;
    const normalized = normalizeProfileInput(await readJson(request));
    if (normalized.errors.length) {
      return json({ message: "Project planning profile validation failed", errors: normalized.errors }, 400, request, env);
    }

    const store = getPlanningStore(env);
    const saved = await store.saveProfile({
      projectId: access.projectId,
      expectedVersion: normalized.value.expectedVersion,
      row: {
        project_id: access.projectId,
        window_units_per_team_day: normalized.value.windowUnitsPerTeamDay,
        split_units_per_team_day: normalized.value.splitUnitsPerTeamDay,
        working_iso_weekdays: normalized.value.workingIsoWeekdays,
        non_working_dates: normalized.value.nonWorkingDates,
        mobilization_working_days: normalized.value.mobilizationWorkingDays,
        risk_buffer_percent: normalized.value.riskBufferPercent,
        available_team_count: normalized.value.availableTeamCount,
        plan_start_date: normalized.value.planStartDate,
        required_completion_date: normalized.value.requiredCompletionDate,
        productivity_change_reason: normalized.value.productivityChangeReason,
        version: normalized.value.expectedVersion + 1,
        updated_by_user_id: actorId(access.actor),
      },
    });
    if (!saved) {
      return json(
        { message: "Project planning profile changed", code: "PROJECT_PROFILE_VERSION_CONFLICT" },
        409,
        request,
        env,
      );
    }
    return json({ profile: mapProfileRow(saved) }, 200, request, env);
  }

  async function createProposal(request, projectId, env) {
    const access = await authorize(request, projectId, env);
    if (access.response) return access.response;
    const store = getPlanningStore(env);
    const [profileRow, context] = await Promise.all([
      store.getProfile(access.projectId),
      store.getContext(access.projectId),
    ]);
    if (!context?.project) return json({ message: "Project not found" }, 404, request, env);
    const readiness = planningContextReasons(profileRow, context);
    if (readiness.length) {
      return json({ message: "Project plan is not ready", reasonCodes: readiness }, 422, request, env);
    }

    const engineInput = toEngineInput(profileRow, context);
    const plan = buildProjectPlan(engineInput);
    if (plan.summary.riskLevel === "blocked") {
      return json({ message: "Project plan is not ready", reasonCodes: plan.summary.reasonCodes }, 422, request, env);
    }
    try {
      const saved = await store.createProposal({
        p_project_id: access.projectId,
        p_expected_source_revision: engineInput.sourceRevision,
        p_expected_profile_version: Number(profileRow.version),
        p_source_import_id: engineInput.sourceImportId,
        p_plan: plan.summary,
        p_area_items: plan.areaItems,
        p_actor_user_id: actorId(access.actor),
        p_actor: actorAuditPayload(access.actor, request),
      });
      return json({ ...normalizeRpcResult(saved), plan }, 201, request, env);
    } catch (error) {
      return planningErrorResponse(error, request, env, json);
    }
  }

  async function listVersions(request, projectId, url, env) {
    const access = await authorize(request, projectId, env);
    if (access.response) return access.response;
    const { limit, offset, page, pageSize } = readPagination(url);
    const store = getPlanningStore(env);
    const result = await store.listVersions({ projectId: access.projectId, limit, offset });
    const rows = result?.results || [];
    const versionIds = rows.map((row) => Number(row.id)).filter((id) => id > 0);
    const itemResult = await store.listVersionItems(versionIds);
    const itemsByVersion = groupItemsByVersion(itemResult?.results || []);
    return json({
      plans: rows.map((row) => mapPlanVersionRow(row, itemsByVersion.get(Number(row.id)) || [])),
      pagination: { page, pageSize, total: Number(result?.total || rows.length) },
    }, 200, request, env);
  }

  async function approveVersion(request, projectId, env) {
    const access = await authorize(request, projectId, env);
    if (access.response) return access.response;
    const body = await readJson(request);
    const planVersionId = positiveInteger(body?.planVersionId);
    const expectedSourceRevision = positiveInteger(body?.expectedSourceRevision);
    const overrides = Array.isArray(body?.overrides) ? body.overrides : [];
    const approvalReason = String(body?.approvalReason || "").trim();
    if (!planVersionId || !expectedSourceRevision || !Array.isArray(body?.overrides) || overrides.length > 200) {
      return json({ message: "Valid plan version, source revision, and overrides are required" }, 400, request, env);
    }
    if (overrides.length && approvalReason.length < 10) {
      return json({ message: "Approval reason must contain at least 10 characters when overrides are used" }, 422, request, env);
    }
    try {
      const saved = await getPlanningStore(env).approve({
        p_project_id: access.projectId,
        p_plan_version_id: planVersionId,
        p_expected_source_revision: expectedSourceRevision,
        p_overrides: overrides.map(normalizeOverride),
        p_approval_reason: approvalReason,
        p_actor_user_id: actorId(access.actor),
        p_actor: actorAuditPayload(access.actor, request),
      });
      return json(normalizeRpcResult(saved), 200, request, env);
    } catch (error) {
      return planningErrorResponse(error, request, env, json);
    }
  }

  async function getCommandCenter(request, projectId, url, env) {
    const access = await authorize(request, projectId, env);
    if (access.response) return access.response;
    const store = getPlanningStore(env);
    const [profileRow, context, versionResult] = await Promise.all([
      store.getProfile(access.projectId),
      store.getContext(access.projectId),
      store.listVersions({ projectId: access.projectId, limit: 20, offset: 0 }),
    ]);
    if (!context?.project) return json({ message: "Project not found" }, 404, request, env);
    const versionRows = versionResult?.results || [];
    const itemResult = await store.listVersionItems(versionRows.map((row) => Number(row.id)).filter(Boolean));
    const itemsByVersion = groupItemsByVersion(itemResult?.results || []);
    const versions = versionRows.map((row) => mapPlanVersionRow(row, itemsByVersion.get(Number(row.id)) || []));
    const approvedPlan = versions.find((plan) => plan.status === "approved") || null;
    const latestProposal = versions.find((plan) => (
      plan.status === "proposed"
      && (!approvedPlan || plan.versionNumber > approvedPlan.versionNumber)
    )) || null;
    const source = mapSourceContext(context);
    source.isNewerThanApprovedPlan = Boolean(approvedPlan && source.revision > approvedPlan.sourceRevision);
    const decisions = buildDecisions({ profileRow, source, approvedPlan, latestProposal });
    const displayPlan = approvedPlan || latestProposal;
    const engineAreas = profileRow && context.latestImport ? toEngineInput(profileRow, context).areas : [];
    const areaById = new Map(engineAreas.map((area) => [Number(area.id), area]));
    const areaRows = (displayPlan?.areaItems || []).map((item) => ({
      ...item,
      areaName: String(context.areas.find((area) => Number(area.id) === item.projectAreaId)?.name || ""),
      schoolCount: areaById.get(item.projectAreaId)?.schoolCount || 0,
      windowUnits: areaById.get(item.projectAreaId)?.windowUnits || 0,
      splitUnits: areaById.get(item.projectAreaId)?.splitUnits || 0,
    }));
    return json({
      project: mapProject(context.project),
      source,
      profile: profileRow ? mapProfileRow(profileRow) : defaultProfile(context.project),
      approvedPlan,
      latestProposal,
      decisions,
      areaRows,
      waves: buildWaves(areaRows),
    }, 200, request, env);
  }

  async function authorize(request, projectId, env) {
    const actor = await requireRoles(request, env, PROJECT_PLANNING_ROLES);
    if (!actor) {
      return { response: json({ message: "Project planning access required" }, 403, request, env) };
    }
    const normalizedProjectId = positiveInteger(projectId);
    if (!normalizedProjectId) {
      return { response: json({ message: "Valid project id is required" }, 400, request, env) };
    }
    return { actor, projectId: normalizedProjectId };
  }

  function getPlanningStore(env) {
    const store = getDatabase(env)?.projectPlanning;
    if (!store) throw new Error("Project planning storage is unavailable for the selected database provider");
    return store;
  }

  return { approveVersion, createProposal, getCommandCenter, getProfile, listVersions, updateProfile };
}

function normalizeProfileInput(body = {}) {
  const errors = [];
  const expectedVersion = boundedInteger(body.expectedVersion, 0, Number.MAX_SAFE_INTEGER, "expectedVersion", errors);
  const windowUnitsPerTeamDay = boundedInteger(body.windowUnitsPerTeamDay, 7, 8, "windowUnitsPerTeamDay", errors);
  const splitUnitsPerTeamDay = boundedInteger(body.splitUnitsPerTeamDay, 4, 5, "splitUnitsPerTeamDay", errors);
  const availableTeamCount = boundedInteger(body.availableTeamCount, 1, 1000, "availableTeamCount", errors);
  const mobilizationWorkingDays = boundedInteger(body.mobilizationWorkingDays, 0, 30, "mobilizationWorkingDays", errors);
  const riskBufferPercent = boundedNumber(body.riskBufferPercent, 0, 100, "riskBufferPercent", errors);
  const workingIsoWeekdays = normalizeIntegerArray(body.workingIsoWeekdays, 1, 7, 7, "workingIsoWeekdays", errors);
  const nonWorkingDates = normalizeDateArray(body.nonWorkingDates, 366, "nonWorkingDates", errors);
  const planStartDate = normalizeDate(body.planStartDate, "planStartDate", errors);
  const requiredCompletionDate = normalizeDate(body.requiredCompletionDate, "requiredCompletionDate", errors);
  if (planStartDate && requiredCompletionDate && requiredCompletionDate < planStartDate) {
    errors.push("requiredCompletionDate must be on or after planStartDate");
  }
  const productivityChangeReason = String(body.productivityChangeReason || "").trim().slice(0, 1000);
  if ((windowUnitsPerTeamDay !== 7 || splitUnitsPerTeamDay !== 4) && productivityChangeReason.length < 10) {
    errors.push("productivityChangeReason must contain at least 10 characters");
  }
  return {
    errors,
    value: {
      expectedVersion,
      windowUnitsPerTeamDay,
      splitUnitsPerTeamDay,
      availableTeamCount,
      mobilizationWorkingDays,
      riskBufferPercent,
      workingIsoWeekdays,
      nonWorkingDates,
      planStartDate,
      requiredCompletionDate,
      productivityChangeReason,
    },
  };
}

function planningContextReasons(profileRow, context) {
  const reasons = [];
  const revision = Number(context?.project?.source_revision || 0);
  const latestImport = context?.latestImport;
  if (!latestImport || revision <= 0 || Number(latestImport.source_revision || 0) !== revision) {
    reasons.push("missing_source");
  }
  if (!profileRow) reasons.push("missing_productivity");
  return reasons;
}

function toEngineInput(profileRow, context) {
  const areas = new Map((context.areas || []).map((row) => [Number(row.id), {
    id: Number(row.id),
    code: String(row.code || ""),
    sortOrder: Number(row.sort_order || 0),
    plannedStartDate: row.planned_start_date || null,
    targetCompletionDate: row.target_completion_date || null,
    parallelGroupCode: String(row.parallel_group_code || ""),
    schoolCount: 0,
    windowUnits: 0,
    splitUnits: 0,
    readiness: "ready",
  }]));
  for (const site of context.sites || []) {
    if (String(site.source_presence_status || "present") !== "present") continue;
    const area = areas.get(Number(site.project_area_id));
    if (!area) continue;
    area.schoolCount += 1;
    for (const target of site.project_site_equipment_targets || []) {
      const units = Math.max(0, Number(target.planned_unit_count || 0));
      if (target.equipment_type_code === "window") area.windowUnits += units;
      if (target.equipment_type_code === "split") area.splitUnits += units;
    }
  }
  const sourceWindowUnits = [...areas.values()].reduce((sum, area) => sum + area.windowUnits, 0);
  const sourceSplitUnits = [...areas.values()].reduce((sum, area) => sum + area.splitUnits, 0);
  if (
    sourceWindowUnits !== Number(context.latestImport.window_unit_count || 0)
    || sourceSplitUnits !== Number(context.latestImport.split_unit_count || 0)
  ) {
    for (const area of areas.values()) area.readiness = "variance";
  }
  return {
    profile: mapProfileRow(profileRow),
    sourceRevision: Number(context.project.source_revision),
    sourceImportId: String(context.latestImport.id),
    areas: [...areas.values()],
  };
}

function mapProfileRow(row) {
  return {
    projectId: Number(row.project_id),
    windowUnitsPerTeamDay: Number(row.window_units_per_team_day),
    splitUnitsPerTeamDay: Number(row.split_units_per_team_day),
    workingIsoWeekdays: [...(row.working_iso_weekdays || [])].map(Number),
    nonWorkingDates: [...(row.non_working_dates || [])],
    mobilizationWorkingDays: Number(row.mobilization_working_days),
    riskBufferPercent: Number(row.risk_buffer_percent),
    availableTeamCount: Number(row.available_team_count),
    planStartDate: row.plan_start_date,
    requiredCompletionDate: row.required_completion_date,
    productivityChangeReason: String(row.productivity_change_reason || ""),
    version: Number(row.version),
    isPersisted: true,
    updatedAt: row.updated_at || null,
  };
}

function defaultProfile(project = {}) {
  return {
    projectId: Number(project.id),
    windowUnitsPerTeamDay: 7,
    splitUnitsPerTeamDay: 4,
    workingIsoWeekdays: [...DEFAULT_WEEKDAYS],
    nonWorkingDates: [],
    mobilizationWorkingDays: 1,
    riskBufferPercent: 15,
    availableTeamCount: null,
    planStartDate: project.installation_start_date || "",
    requiredCompletionDate: project.target_completion_date || "",
    productivityChangeReason: "",
    version: 0,
    isPersisted: false,
    updatedAt: null,
  };
}

function mapPlanVersionRow(row, itemRows) {
  return {
    id: Number(row.id),
    projectId: Number(row.project_id),
    versionNumber: Number(row.version_number),
    status: String(row.status || ""),
    sourceRevision: Number(row.source_revision),
    sourceImportId: String(row.source_import_id || ""),
    profileVersion: Number(row.profile_version),
    assumptions: row.assumptions_json || {},
    planStartDate: row.plan_start_date,
    expectedCompletionDate: row.expected_completion_date,
    opportunityCompletionDate: row.opportunity_completion_date,
    requiredCompletionDate: row.required_completion_date,
    riskLevel: String(row.risk_level || "blocked"),
    reasonCodes: Array.isArray(row.reason_codes) ? row.reason_codes : [],
    totalTeamDays: Number(row.total_team_days || 0),
    approvalReason: String(row.approval_reason || ""),
    createdAt: row.created_at || null,
    approvedAt: row.approved_at || null,
    areaItems: itemRows.map(mapPlanItemRow),
  };
}

function mapPlanItemRow(row) {
  return {
    id: Number(row.id),
    projectAreaId: Number(row.project_area_id),
    windowTeamDays: Number(row.window_team_days),
    splitTeamDays: Number(row.split_team_days),
    bufferedTeamDays: Number(row.buffered_team_days),
    recommendedTeamCount: Number(row.recommended_team_count),
    approvedTeamCount: Number(row.approved_team_count),
    parallelWave: Number(row.parallel_wave),
    proposedStartDate: row.proposed_start_date,
    proposedCompletionDate: row.proposed_completion_date,
    approvedStartDate: row.approved_start_date || null,
    approvedCompletionDate: row.approved_completion_date || null,
    slackWorkingDays: Number(row.slack_working_days),
    riskLevel: String(row.risk_level || "blocked"),
    reasonCodes: Array.isArray(row.reason_codes) ? row.reason_codes : [],
  };
}

function groupItemsByVersion(rows) {
  const result = new Map();
  for (const row of rows) {
    const id = Number(row.plan_version_id);
    if (!result.has(id)) result.set(id, []);
    result.get(id).push(row);
  }
  return result;
}

function mapSourceContext(context) {
  return {
    revision: Number(context.project.source_revision || 0),
    importId: context.latestImport?.id || null,
    schoolCount: Number(context.latestImport?.unique_school_count || 0),
    windowUnits: Number(context.latestImport?.window_unit_count || 0),
    splitUnits: Number(context.latestImport?.split_unit_count || 0),
    isNewerThanApprovedPlan: false,
  };
}

function mapProject(row) {
  return {
    id: Number(row.id),
    projectCode: String(row.project_code || ""),
    name: String(row.name || ""),
    sourceRevision: Number(row.source_revision || 0),
    installationStartDate: row.installation_start_date || null,
    targetCompletionDate: row.target_completion_date || null,
  };
}

function buildDecisions({ profileRow, source, approvedPlan, latestProposal }) {
  const decisions = [];
  if (!source.importId || source.revision <= 0) {
    decisions.push(decision("missing_source", "blocked"));
  }
  if (!profileRow) decisions.push(decision("missing_productivity", "blocked"));
  if (profileRow && !approvedPlan) {
    decisions.push(decision("plan_approval_required", latestProposal ? "warning" : "blocked"));
  }
  if (source.isNewerThanApprovedPlan) {
    decisions.push(decision("source_variance", "warning", {
      sourceRevision: source.revision,
      approvedSourceRevision: approvedPlan.sourceRevision,
    }));
  }
  for (const code of approvedPlan?.reasonCodes || latestProposal?.reasonCodes || []) {
    if (!decisions.some((item) => item.code === code)) decisions.push(decision(code, severityForReason(code)));
  }
  return decisions;
}

function decision(code, severity, context = {}) {
  return { code, severity, messageKey: `project.decision.${code}`, areaId: null, context };
}

function severityForReason(code) {
  if (["missing_source", "missing_productivity", "deadline_miss"].includes(code)) return "critical";
  if (["team_shortage", "source_variance", "deadline_buffer_thin"].includes(code)) return "warning";
  return "info";
}

function buildWaves(areaRows) {
  const waves = new Map();
  for (const row of areaRows) {
    const wave = Number(row.parallelWave || 0);
    if (!waves.has(wave)) waves.set(wave, { wave, teamCount: 0, areas: [] });
    const target = waves.get(wave);
    target.teamCount += Number(row.approvedTeamCount || row.recommendedTeamCount || 0);
    target.areas.push({ projectAreaId: row.projectAreaId, areaName: row.areaName });
  }
  return [...waves.values()].sort((left, right) => left.wave - right.wave);
}

function actorId(actor) {
  return positiveInteger(actor?.sub || actor?.id) || null;
}

function actorAuditPayload(actor, request) {
  return {
    name: String(actor?.name || ""),
    email: String(actor?.email || ""),
    role: String(actor?.activeRole || actor?.role || ""),
    ipAddress: String(request.headers.get("CF-Connecting-IP") || ""),
    userAgent: String(request.headers.get("User-Agent") || "").slice(0, 500),
  };
}

function normalizeRpcResult(result) {
  if (Array.isArray(result)) return result[0] || {};
  return result && typeof result === "object" ? result : {};
}

function normalizeOverride(value = {}) {
  return {
    projectAreaId: positiveInteger(value.projectAreaId),
    approvedTeamCount: positiveInteger(value.approvedTeamCount),
    approvedStartDate: String(value.approvedStartDate || ""),
    approvedCompletionDate: String(value.approvedCompletionDate || ""),
  };
}

function planningErrorResponse(error, request, env, jsonResponse) {
  const code = String(error?.code || "");
  const message = String(error?.message || "Project planning request failed");
  const stableCode = [
    "PROJECT_SOURCE_REVISION_CONFLICT",
    "PROJECT_PROFILE_VERSION_CONFLICT",
    "PLAN_SOURCE_STALE",
    "PLAN_PROFILE_STALE",
    "PLAN_VERSION_STALE",
    "PLAN_NOT_PROPOSED",
    "PLAN_OVERRIDE_INVALID",
    "PLAN_OVERRIDE_AREA_NOT_FOUND",
  ].find((candidate) => message.includes(candidate)) || code;
  if (code === "40001" || code === "PT409" || stableCode.includes("CONFLICT") || ["PLAN_SOURCE_STALE", "PLAN_PROFILE_STALE", "PLAN_VERSION_STALE"].includes(stableCode)) {
    return jsonResponse({ message: "Project planning state changed", code: stableCode }, 409, request, env);
  }
  if (code === "P0002" || stableCode.endsWith("NOT_FOUND")) {
    return jsonResponse({ message: "Project planning resource not found", code: stableCode }, 404, request, env);
  }
  if (code === "23514" || stableCode.startsWith("PLAN_")) {
    return jsonResponse({ message: "Project plan transition is invalid", code: stableCode }, 422, request, env);
  }
  throw error;
}

function readPagination(url) {
  const parsedUrl = url instanceof URL ? url : new URL(String(url || "https://local.invalid"));
  const page = Math.max(1, Number.parseInt(parsedUrl.searchParams.get("page") || "1", 10) || 1);
  const pageSize = Math.max(1, Math.min(50, Number.parseInt(parsedUrl.searchParams.get("pageSize") || "20", 10) || 20));
  return { page, pageSize, limit: pageSize, offset: (page - 1) * pageSize };
}

function positiveInteger(value) {
  const normalized = Number(value);
  return Number.isInteger(normalized) && normalized > 0 ? normalized : 0;
}

function boundedInteger(value, minimum, maximum, field, errors) {
  const normalized = Number(value);
  if (!Number.isInteger(normalized) || normalized < minimum || normalized > maximum) {
    errors.push(`${field} must be an integer between ${minimum} and ${maximum}`);
    return minimum;
  }
  return normalized;
}

function boundedNumber(value, minimum, maximum, field, errors) {
  const normalized = Number(value);
  if (!Number.isFinite(normalized) || normalized < minimum || normalized > maximum) {
    errors.push(`${field} must be between ${minimum} and ${maximum}`);
    return minimum;
  }
  return normalized;
}

function normalizeIntegerArray(value, minimum, maximum, maxItems, field, errors) {
  if (!Array.isArray(value) || !value.length || value.length > maxItems) {
    errors.push(`${field} must contain between 1 and ${maxItems} entries`);
    return [];
  }
  const normalized = [...new Set(value.map(Number))];
  if (normalized.length !== value.length || normalized.some((item) => !Number.isInteger(item) || item < minimum || item > maximum)) {
    errors.push(`${field} contains invalid or duplicate entries`);
  }
  return normalized.filter((item) => Number.isInteger(item) && item >= minimum && item <= maximum);
}

function normalizeDateArray(value, maxItems, field, errors) {
  if (!Array.isArray(value) || value.length > maxItems) {
    errors.push(`${field} must be an array with at most ${maxItems} entries`);
    return [];
  }
  const normalized = [...new Set(value.map((item) => String(item || "").trim()))];
  if (normalized.length !== value.length || normalized.some((item) => !isValidDate(item))) {
    errors.push(`${field} contains invalid or duplicate dates`);
  }
  return normalized.filter(isValidDate).sort();
}

function normalizeDate(value, field, errors) {
  const normalized = String(value || "").trim();
  if (!isValidDate(normalized)) errors.push(`${field} must use a valid YYYY-MM-DD date`);
  return isValidDate(normalized) ? normalized : "";
}

function isValidDate(value) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}
