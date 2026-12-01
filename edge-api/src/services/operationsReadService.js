import { readAnalyticsQuery } from "./operationsReadContract.js";
import { readOperationsSummary } from "./dashboardService.js";
import { getOrderConfirmationReference } from "./orderControlPolicy.js";
import { isValidDashboardDate } from "./operationsDashboardModel.js";
import { riyadhToday } from "./dailyDayClose.js";
import { normalizeRequestId } from "./requestObservability.js";

const OPERATIONS_ROLES = ["admin", "operations_manager"];
const ORDER_INTAKE_ROLES = ["admin", "operations_manager", "customer_service"];
const ANALYTICS_QUERY_KEYS = new Set(["dateFrom", "dateTo", "status", "technicianId", "city", "slaRisk"]);
const MAX_DISTRIBUTION_ROWS = 20;
const MAX_REFERENCE_ROWS = 500;
const MAX_COVERAGE_KEYS = 20;
const MAX_CATALOG_ROWS = 500;
// Dashboard views (2026-12-01 design, section 6): operations for the operations manager and the
// admin, executive for the admin only. The legacy bulk read (no view) keeps its contract.
const DASHBOARD_VIEW_ROLES = { operations: ["admin", "operations_manager"], executive: ["admin"] };
const DASHBOARD_VIEW_QUERY_KEYS = new Set(["view", "date"]);

function badRequest(message) {
  const error = new Error(String(message || "Invalid request").slice(0, 120));
  error.status = 400;
  return error;
}

function boundedText(value, maxLength = 160) {
  return String(value || "").trim().slice(0, maxLength);
}

function count(value) {
  return Math.max(0, Number(value) || 0);
}

function rows(value, limit, mapper) {
  return (Array.isArray(value) ? value : []).slice(0, limit).map(mapper).filter(Boolean);
}

function normalizeAnalytics(value = {}) {
  const totals = value?.totals && typeof value.totals === "object" && !Array.isArray(value.totals) ? value.totals : {};
  return {
    totals: {
      orders: count(totals.orders), devices: count(totals.devices), completed: count(totals.completed),
      canceled: count(totals.canceled), unassigned: count(totals.unassigned), slaRisk: count(totals.slaRisk),
    },
    byStatus: rows(value.byStatus, 20, (item) => {
      const status = boundedText(item?.status, 40);
      return status ? { status, count: count(item?.count) } : null;
    }),
    byDate: rows(value.byDate, 31, (item) => {
      const date = boundedText(item?.date, 10);
      return /^\d{4}-\d{2}-\d{2}$/.test(date) ? {
        date, total: count(item?.total), actionable: count(item?.actionable),
        historical: count(item?.historical), canceled: count(item?.canceled),
      } : null;
    }),
    byTechnician: rows(value.byTechnician, MAX_DISTRIBUTION_ROWS, (item) => ({
      technicianId: item?.technicianId === null || item?.technicianId === undefined ? null : Number(item.technicianId),
      technicianName: boundedText(item?.technicianName, 160), count: count(item?.count),
    })),
    byArea: rows(value.byArea, MAX_DISTRIBUTION_ROWS, (item) => ({
      area: boundedText(item?.area, 160), count: count(item?.count),
    })),
    updatedAt: value?.updatedAt ? boundedText(value.updatedAt, 40) : null,
  };
}

function normalizeCoverageKeys(value) {
  const seen = new Set();
  return (Array.isArray(value) ? value : [])
    .map((item) => boundedText(item, 80))
    .filter((item) => item && !seen.has(item) && seen.add(item))
    .slice(0, MAX_COVERAGE_KEYS);
}

function normalizeTechnicianReference(item) {
  const id = boundedText(item?.id, 32);
  const name = boundedText(item?.name, 160);
  if (!id || !name) return null;
  const teamRole = String(item?.teamRole || "").trim() === "member" ? "member" : "manager";
  const managerTechnicianId = teamRole === "member"
    ? boundedText(item?.managerTechnicianId, 32) || null
    : null;
  return {
    id, name, status: boundedText(item?.status, 40), coverageKeys: normalizeCoverageKeys(item?.coverageKeys),
    teamRole, managerTechnicianId,
    assignmentEligible: teamRole === "manager" && !managerTechnicianId,
  };
}

function normalizeAreaReference(item) {
  const key = boundedText(item?.areaKey, 120);
  const city = boundedText(item?.city, 120);
  const district = boundedText(item?.district, 120);
  if (!key || !city || !district) return null;
  return { key, label: boundedText(item?.label, 160), arLabel: boundedText(item?.arLabel, 160), city, district };
}

function normalizeCatalogItem(item, { city = false } = {}) {
  const code = boundedText(item?.code, 80);
  const nameAr = boundedText(item?.nameAr ?? item?.name_ar, 160);
  const nameEn = boundedText(item?.nameEn ?? item?.name_en, 160);
  if (!code || !nameAr || !nameEn) return null;
  const normalized = { code, nameAr, nameEn };
  if (city) {
    normalized.regionCode = boundedText(item?.regionCode ?? item?.region_code, 80);
    normalized.aliases = normalizeCoverageKeys(item?.aliases);
  }
  return normalized;
}

function normalizeDeviceType(item) {
  const normalized = normalizeCatalogItem(item);
  if (!normalized) return null;
  return { ...normalized, acType: boundedText(item?.acType ?? item?.ac_type, 40),
    aliases: normalizeCoverageKeys(item?.aliases), sortOrder: count(item?.sortOrder ?? item?.sort_order), version: count(item?.version) || 1 };
}

function readOrderId(value) {
  const match = String(value || "").trim().match(/^(?:ORD-)?([1-9]\d{0,15})$/i);
  if (!match) throw badRequest("Invalid order id");
  const id = Number(match[1]);
  if (!Number.isSafeInteger(id)) throw badRequest("Invalid order id");
  return id;
}

export function createOperationsReadService({
  json, requireRoles, readActiveUser, getDatabase, readTechnicians, readInternalAreaClusters, readServiceOrderById,
  readOrderControlCapabilities, readDashboardServiceOrders, readServiceTimeStandards,
  readDashboardSummary = readOperationsSummary,
  readDashboardView,
  now = () => new Date().toISOString(),
}) {
  async function requireOperationsAccess(request, env) {
    const user = await requireRoles(request, env, OPERATIONS_ROLES);
    if (user) return { user, status: 200 };
    const activeUser = typeof readActiveUser === "function" ? await readActiveUser(request, env) : null;
    return { user: null, status: activeUser ? 403 : 401 };
  }

  async function requireOrderIntakeAccess(request, env) {
    const user = await requireRoles(request, env, ORDER_INTAKE_ROLES);
    if (user) return { user, status: 200 };
    const activeUser = typeof readActiveUser === "function" ? await readActiveUser(request, env) : null;
    return { user: null, status: activeUser ? 403 : 401 };
  }

  function accessDenied(access, request, env) {
    const status = access?.status === 401 ? 401 : 403;
    const message = status === 401 ? "Authentication required" : "Operations access required";
    return json({ message }, status, request, env);
  }

  async function getOperationsDashboardView(request, url, env) {
    const access = await requireOperationsAccess(request, env);
    if (!access.user) return accessDenied(access, request, env);
    const view = String(url.searchParams.get("view") || "").trim();
    if (!Object.hasOwn(DASHBOARD_VIEW_ROLES, view)) return json({ message: "Invalid dashboard view" }, 400, request, env);
    if (!DASHBOARD_VIEW_ROLES[view].includes(access.user.role)) {
      return json({ message: "Executive dashboard requires an administrator" }, 403, request, env);
    }
    for (const key of url.searchParams.keys()) {
      if (!DASHBOARD_VIEW_QUERY_KEYS.has(key)) return json({ message: "Invalid dashboard query" }, 400, request, env);
    }
    const rawDate = url.searchParams.get("date");
    const operationalDate = rawDate === null || rawDate === "" ? riyadhToday(now()) : String(rawDate).trim();
    // Today and past dates only: a future date would read every open order of today as forgotten.
    if (!isValidDashboardDate(operationalDate) || operationalDate > riyadhToday(now())) {
      return json({ message: "Invalid dashboard date" }, 400, request, env);
    }
    if (typeof readDashboardView !== "function") return json({ message: "Operations dashboard is unavailable" }, 503, request, env);
    try {
      const body = await readDashboardView(env, {
        view, operationalDate, requestId: normalizeRequestId(request.headers.get("X-Request-ID")),
      });
      return json(body, 200, request, env);
    } catch (error) {
      if (Number(error?.status) !== 503) throw error;
      return json({ message: String(error.message || "Operations dashboard is unavailable").slice(0, 160), code: error.code || "" }, 503, request, env);
    }
  }

  async function getOperationsDashboard(request, env) {
    const url = new URL(request.url);
    if (url.searchParams.has("view")) return getOperationsDashboardView(request, url, env);
    const user = await requireRoles(request, env, ["admin", "operations_manager", "excel_uploader"]);
    if (!user) {
      return json({ message: "Internal access required" }, 403, request, env);
    }

    const requestedIncludeOrders = String(url.searchParams.get("includeOrders") || "false").toLowerCase() === "true";
    const includeOrders = requestedIncludeOrders;
    const [orders, summary, technicians, timeStandards, areaClusters] = await Promise.all([
      includeOrders ? readDashboardServiceOrders(env) : Promise.resolve([]),
      readDashboardSummary(env),
      readTechnicians(env),
      readServiceTimeStandards(env),
      readInternalAreaClusters(env),
    ]);

    return json(
      {
        orders,
        summary,
        technicians,
        timeStandards,
        areaClusters,
        currentUser: user,
      },
      200,
      request,
      env
    );
  }

  async function getOperationsSummary(request, env) {
    const access = await requireOperationsAccess(request, env);
    if (!access.user) return accessDenied(access, request, env);
    const summary = await readOperationsSummary(env, getDatabase(env));
    return json({ summary }, 200, request, env);
  }

  async function getOperationsAnalytics(request, url, env) {
    const access = await requireOperationsAccess(request, env);
    if (!access.user) return accessDenied(access, request, env);
    for (const key of url.searchParams.keys()) {
      if (!ANALYTICS_QUERY_KEYS.has(key)) throw badRequest("Invalid analytics filter");
    }
    const query = readAnalyticsQuery(url);
    const city = boundedText(query.city, 80).replace(/\s+/g, " ");
    if (city.includes(",")) throw badRequest("Invalid city filter");
    try {
      const analytics = await getDatabase(env).operations.getDashboardAnalytics({
        dateFrom: query.dateFrom, dateTo: query.dateTo, statuses: query.statuses,
        technicianId: query.technicianId, unassigned: query.unassigned,
        cityValues: city ? [city] : [], slaRisk: query.slaRisk,
      });
      return json(normalizeAnalytics(analytics), 200, request, env);
    } catch (error) {
      if (error?.code !== "SUPABASE_OPERATIONS_ANALYTICS_RPC_MISSING") throw error;
      return json({
        message: error.message, code: error.code,
        migration: "20260809040920_operations_dashboard_analytics.sql",
      }, 503, request, env);
    }
  }

  async function getOperationsReferenceData(request, env) {
    const access = await requireOrderIntakeAccess(request, env);
    if (!access.user) return accessDenied(access, request, env);
    // Customer-service order filters need catalogs, never the operations team directory.
    if (access.user.role === "customer_service") return getOrderIntakeReferenceData(request, env);
    const [technicians, areas, catalogs] = await Promise.all([
      readTechnicians(env),
      readInternalAreaClusters(env),
      getDatabase(env).referenceCatalogs?.listActive?.() || Promise.resolve({}),
    ]);
    return json({
      technicians: rows(technicians, MAX_REFERENCE_ROWS, normalizeTechnicianReference),
      areas: rows(areas, MAX_REFERENCE_ROWS, normalizeAreaReference),
      cities: rows(catalogs?.cities, MAX_CATALOG_ROWS, (item) => normalizeCatalogItem(item, { city: true })),
      orderSources: rows(catalogs?.orderSources, MAX_CATALOG_ROWS, normalizeCatalogItem),
      intakeChannels: rows(catalogs?.intakeChannels, MAX_CATALOG_ROWS, normalizeCatalogItem),
      importMethods: rows(catalogs?.importMethods, MAX_CATALOG_ROWS, normalizeCatalogItem),
      deviceTypes: rows(catalogs?.deviceTypes, MAX_CATALOG_ROWS, normalizeDeviceType),
      updatedAt: now(),
    }, 200, request, env);
  }

  async function getOrderIntakeReferenceData(request, env) {
    const access = await requireOrderIntakeAccess(request, env);
    if (!access.user) {
      const status = access.status === 401 ? 401 : 403;
      return json({ message: status === 401 ? "Authentication required" : "Order intake access required" }, status, request, env);
    }
    const catalogs = await getDatabase(env).referenceCatalogs?.listActive?.() || {};
    return json({
      cities: rows(catalogs?.cities, MAX_CATALOG_ROWS, (item) => normalizeCatalogItem(item, { city: true })),
      orderSources: rows(catalogs?.orderSources, MAX_CATALOG_ROWS, normalizeCatalogItem),
      intakeChannels: rows(catalogs?.intakeChannels, MAX_CATALOG_ROWS, normalizeCatalogItem),
      importMethods: rows(catalogs?.importMethods, MAX_CATALOG_ROWS, normalizeCatalogItem),
      deviceTypes: rows(catalogs?.deviceTypes, MAX_CATALOG_ROWS, normalizeDeviceType),
      updatedAt: now(),
    }, 200, request, env);
  }

  async function getOperationsOrderById(request, id, env) {
    const access = await requireOrderIntakeAccess(request, env);
    if (!access.user) return accessDenied(access, request, env);
    const order = await readServiceOrderById(env, readOrderId(id));
    if (!order) return json({ message: "Order not found" }, 404, request, env);
    if (typeof readOrderControlCapabilities !== "function") {
      return json({ order }, 200, request, env);
    }
    const capabilities = await readOrderControlCapabilities(env, access.user, order);
    return json({
      order,
      orderControl: {
        capabilities,
        confirmationReference: getOrderConfirmationReference(order),
      },
    }, 200, request, env);
  }

  return { getOperationsDashboard, getOperationsSummary, getOperationsAnalytics, getOperationsReferenceData, getOrderIntakeReferenceData, getOperationsOrderById };
}
