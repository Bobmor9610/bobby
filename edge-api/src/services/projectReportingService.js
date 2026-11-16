import { buildCorsHeaders, buildSecurityHeaders } from "../modules/securityGateway.js";

const REPORT_ROLES = Object.freeze(["admin", "operations_manager", "customer"]);
const DEFAULT_PAGE_SIZE = 50;
const MAX_PAGE_SIZE = 100;

function positiveInteger(value) {
  const text = String(value ?? "").trim();
  if (!/^[1-9]\d*$/.test(text)) return null;
  const number = Number(text);
  return Number.isSafeInteger(number) ? number : null;
}

function optionalPositive(searchParams, name) {
  if (!searchParams.has(name) || !String(searchParams.get(name) || "").trim()) return { value: null };
  const value = positiveInteger(searchParams.get(name));
  return value ? { value } : { error: `${name} must be a positive integer` };
}

function boundedInteger(value, fallback, max = Number.MAX_SAFE_INTEGER) {
  const number = Number.parseInt(String(value ?? ""), 10);
  if (!Number.isFinite(number)) return fallback;
  return Math.max(0, Math.min(max, number));
}

function nonNegative(value) {
  const number = Number(value);
  return Number.isFinite(number) ? Math.max(0, Math.trunc(number)) : 0;
}

function percentage(numerator, denominator) {
  const safeDenominator = nonNegative(denominator);
  if (!safeDenominator) return 0;
  return Number(((Math.min(nonNegative(numerator), safeDenominator) / safeDenominator) * 100).toFixed(1));
}

function schoolFacts(value = {}) {
  const baseline = nonNegative(value.baseline);
  const closed = Math.min(nonNegative(value.closed), baseline);
  return { baseline, closed, percentage: percentage(closed, baseline) };
}

function equipmentFacts(value = {}) {
  const baseline = nonNegative(value.baseline);
  const delivered = Math.min(nonNegative(value.delivered), baseline);
  const installed = Math.min(nonNegative(value.installed), delivered);
  const accepted = Math.min(nonNegative(value.accepted), installed);
  return {
    baseline,
    delivered,
    installed,
    accepted,
    percentage: percentage(accepted, baseline),
  };
}

function safeText(value, maximum = 500) {
  return String(value ?? "").trim().slice(0, maximum);
}

function safeBreakdownEntry(entry = {}) {
  return {
    id: positiveInteger(entry.id),
    code: safeText(entry.code, 100),
    name: safeText(entry.name, 300),
    schools: schoolFacts(entry.schools),
    equipment: equipmentFacts(entry.equipment),
  };
}

function safeEquipmentType(entry = {}) {
  const facts = equipmentFacts(entry);
  return {
    id: positiveInteger(entry.id),
    code: safeText(entry.code, 100),
    nameAr: safeText(entry.nameAr, 300),
    nameEn: safeText(entry.nameEn, 300),
    ...facts,
  };
}

function safeReportRow(row = {}) {
  const baselineUnits = nonNegative(row.baselineUnits);
  const deliveredUnits = Math.min(nonNegative(row.deliveredUnits), baselineUnits);
  const installedUnits = Math.min(nonNegative(row.installedUnits), deliveredUnits);
  const acceptedUnits = Math.min(nonNegative(row.acceptedUnits), installedUnits);
  return {
    projectCode: safeText(row.projectCode, 100),
    area: safeText(row.area, 300),
    schoolCode: safeText(row.schoolCode, 100),
    schoolName: safeText(row.schoolName, 300),
    city: {
      code: safeText(row.city?.code || row.cityCode, 80),
      nameAr: safeText(row.city?.nameAr || row.cityNameAr, 200),
      nameEn: safeText(row.city?.nameEn || row.cityNameEn, 200),
    },
    cityCode: safeText(row.cityCode || row.city?.code, 80),
    cityNameAr: safeText(row.cityNameAr || row.city?.nameAr, 200),
    cityNameEn: safeText(row.cityNameEn || row.city?.nameEn, 200),
    educationOffice: safeText(row.educationOffice || row.education_office, 200),
    baselineSchoolState: safeText(row.baselineSchoolState, 50),
    equipmentCode: safeText(row.equipmentCode, 100),
    equipmentName: safeText(row.equipmentName, 300),
    baselineUnits,
    deliveredUnits,
    installedUnits,
    acceptedUnits,
    stage: safeText(row.stage, 50),
    blocker: safeText(row.blocker, 100),
    lastUpdate: safeText(row.lastUpdate, 50),
  };
}

export function projectCustomerSafeProgress(payload = {}) {
  const scope = payload.scope || {};
  return {
    scope: {
      projectId: positiveInteger(scope.projectId),
      areaId: positiveInteger(scope.areaId),
      teamId: positiveInteger(scope.teamId),
      equipmentTypeId: positiveInteger(scope.equipmentTypeId),
    },
    project: {
      id: positiveInteger(payload.project?.id),
      code: safeText(payload.project?.code, 100),
      name: safeText(payload.project?.name, 300),
    },
    schools: schoolFacts(payload.schools),
    equipment: equipmentFacts(payload.equipment),
    breakdowns: {
      areas: (Array.isArray(payload.breakdowns?.areas) ? payload.breakdowns.areas : []).map(safeBreakdownEntry),
      teams: (Array.isArray(payload.breakdowns?.teams) ? payload.breakdowns.teams : []).map(safeBreakdownEntry),
      equipmentTypes: (Array.isArray(payload.breakdowns?.equipmentTypes) ? payload.breakdowns.equipmentTypes : []).map(safeEquipmentType),
    },
    milestones: (Array.isArray(payload.milestones) ? payload.milestones : []).map((entry) => ({
      stage: safeText(entry?.stage, 50),
      schools: nonNegative(entry?.schools),
    })),
    blockers: (Array.isArray(payload.blockers) ? payload.blockers : []).map((entry) => ({
      siteId: positiveInteger(entry?.siteId),
      schoolCode: safeText(entry?.schoolCode, 100),
      stage: safeText(entry?.stage, 50),
      blocker: safeText(entry?.blocker, 100),
      lastUpdate: safeText(entry?.lastUpdate, 50),
    })),
    rows: (Array.isArray(payload.rows) ? payload.rows : []).map(safeReportRow),
    page: {
      limit: Math.max(1, Math.min(MAX_PAGE_SIZE, boundedInteger(payload.page?.limit, DEFAULT_PAGE_SIZE, MAX_PAGE_SIZE))),
      offset: boundedInteger(payload.page?.offset, 0),
      total: nonNegative(payload.page?.total),
    },
    generatedAt: safeText(payload.generatedAt, 50),
  };
}

function csvCell(value) {
  let text = String(value ?? "");
  if (/^[=+\-@]/.test(text)) text = `'${text}`;
  if (/[",\r\n]/.test(text)) text = `"${text.replaceAll('"', '""')}"`;
  return text;
}

function reportCsv(payload) {
  const columns = [
    "Project code", "Area", "School code", "Baseline school state",
    "Equipment code", "Equipment name", "Baseline units", "Delivered units",
    "Installed units", "Accepted units", "Stage", "Blocker", "Last update",
    "City code", "City name (Arabic)", "City name (English)", "Education office",
  ];
  const rows = payload.rows.map((row) => [
    row.projectCode, row.area, row.schoolCode, row.baselineSchoolState,
    row.equipmentCode, row.equipmentName, row.baselineUnits, row.deliveredUnits,
    row.installedUnits, row.acceptedUnits, row.stage, row.blocker, row.lastUpdate,
    row.cityCode, row.cityNameAr, row.cityNameEn, row.educationOffice,
  ]);
  return `\uFEFF${[columns, ...rows].map((row) => row.map(csvCell).join(",")).join("\r\n")}\r\n`;
}

function csvResponse(payload, request, env) {
  const filenameCode = payload.project.code.replace(/[^A-Za-z0-9_-]+/g, "-") || String(payload.scope.projectId || "project");
  return new Response(reportCsv(payload), {
    status: 200,
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="project-progress-${filenameCode}.csv"`,
      "Cache-Control": "private, no-store",
      ...buildSecurityHeaders(),
      ...buildCorsHeaders(request, env),
    },
  });
}

function reportError(error, request, env, json) {
  const message = String(error?.message || error || "");
  if (message.includes("PROJECT_CUSTOMER_ACCESS_REQUIRED")) {
    return json({ message: "Active project customer access is required" }, 403, request, env);
  }
  if (message.includes("PROJECT_NOT_FOUND")) {
    return json({ message: "Project not found" }, 404, request, env);
  }
  if (message.includes("PROJECT_PUBLISHED_BASELINE_REQUIRED")) {
    return json({ message: "A published project baseline is required" }, 409, request, env);
  }
  if (message.includes("INVALID_PROJECT_REPORT_SCOPE")) {
    return json({ message: "Invalid project report scope" }, 400, request, env);
  }
  throw error;
}

export function createProjectReportingService(deps = {}) {
  const { getDatabase, json, requireRoles } = deps;

  async function getProgress(request, projectId, url, env) {
    const actor = await requireRoles(request, env, REPORT_ROLES);
    if (!actor) return json({ message: "Project report access required" }, 403, request, env);

    const normalizedProjectId = positiveInteger(projectId);
    const area = optionalPositive(url.searchParams, "areaId");
    const team = optionalPositive(url.searchParams, "teamId");
    const equipmentType = optionalPositive(url.searchParams, "equipmentTypeId");
    const validationError = area.error || team.error || equipmentType.error;
    if (!normalizedProjectId || validationError) {
      return json({ message: validationError || "Valid project id is required" }, 400, request, env);
    }

    const requestedPageSize = url.searchParams.has("pageSize")
      ? boundedInteger(url.searchParams.get("pageSize"), DEFAULT_PAGE_SIZE, MAX_PAGE_SIZE)
      : DEFAULT_PAGE_SIZE;
    const limit = Math.max(1, requestedPageSize || DEFAULT_PAGE_SIZE);
    const offset = boundedInteger(url.searchParams.get("offset"), 0);
    const database = getDatabase(env);
    const store = database?.projectReporting;
    if (!store?.readProgress) throw new Error("Project reporting storage is unavailable for the selected database provider");

    try {
      // Customers must not learn whether another project exists or has a published baseline:
      // check active access first and answer missing and foreign projects identically.
      const customerProjects = database?.projectCustomers?.listCustomerProjects;
      if (actor.role === "customer" && typeof customerProjects === "function") {
        const projects = await customerProjects(positiveInteger(actor.id || actor.sub));
        if (!(Array.isArray(projects) ? projects : []).some((project) => Number(project?.id) === normalizedProjectId)) {
          return json({ message: "Active project customer access is required" }, 403, request, env);
        }
      }
      const data = await store.readProgress({
        projectId: normalizedProjectId,
        scope: {
          areaId: area.value,
          teamId: team.value,
          equipmentTypeId: equipmentType.value,
          limit,
          offset,
          customerUserId: actor.role === "customer" ? positiveInteger(actor.id || actor.sub) : null,
        },
      });
      const safePayload = projectCustomerSafeProgress(data || {});
      if (String(url.searchParams.get("format") || "").toLowerCase() === "csv") {
        return csvResponse(safePayload, request, env);
      }
      return json(safePayload, 200, request, env, { "Cache-Control": "private, no-store" });
    } catch (error) {
      return reportError(error, request, env, json);
    }
  }

  return { getProgress };
}
