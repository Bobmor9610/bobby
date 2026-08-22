import { readAnalyticsQuery } from "./operationsReadContract.js";

const OPERATIONS_ROLES = ["admin", "operations_manager"];
const ANALYTICS_QUERY_KEYS = new Set(["dateFrom", "dateTo", "status", "technicianId", "city", "slaRisk"]);
const MAX_DISTRIBUTION_ROWS = 20;
const MAX_REFERENCE_ROWS = 500;
const MAX_COVERAGE_KEYS = 20;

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
  return {
    id, name, status: boundedText(item?.status, 40), coverageKeys: normalizeCoverageKeys(item?.coverageKeys),
    assignmentEligible: String(item?.teamRole || "manager") === "manager" && !item?.managerTechnicianId,
  };
}

function normalizeAreaReference(item) {
  const key = boundedText(item?.areaKey, 120);
  const city = boundedText(item?.city, 120);
  const district = boundedText(item?.district, 120);
  if (!key || !city || !district) return null;
  return { key, label: boundedText(item?.label, 160), arLabel: boundedText(item?.arLabel, 160), city, district };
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
  now = () => new Date().toISOString(),
}) {
  async function requireOperationsAccess(request, env) {
    const user = await requireRoles(request, env, OPERATIONS_ROLES);
    if (user) return { user, status: 200 };
    const activeUser = typeof readActiveUser === "function" ? await readActiveUser(request, env) : null;
    return { user: null, status: activeUser ? 403 : 401 };
  }

  function accessDenied(access, request, env) {
    const status = access?.status === 401 ? 401 : 403;
    const message = status === 401 ? "Authentication required" : "Operations access required";
    return json({ message }, status, request, env);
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
    const access = await requireOperationsAccess(request, env);
    if (!access.user) return accessDenied(access, request, env);
    const [technicians, areas] = await Promise.all([readTechnicians(env), readInternalAreaClusters(env)]);
    return json({
      technicians: rows(technicians, MAX_REFERENCE_ROWS, normalizeTechnicianReference),
      areas: rows(areas, MAX_REFERENCE_ROWS, normalizeAreaReference),
      updatedAt: now(),
    }, 200, request, env);
  }

  async function getOperationsOrderById(request, id, env) {
    const access = await requireOperationsAccess(request, env);
    if (!access.user) return accessDenied(access, request, env);
    const order = await readServiceOrderById(env, readOrderId(id));
    if (!order) return json({ message: "Order not found" }, 404, request, env);
    return json({ order }, 200, request, env);
  }

  return { getOperationsAnalytics, getOperationsReferenceData, getOperationsOrderById };
}
