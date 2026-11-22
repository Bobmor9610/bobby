const PAGE_SIZE_DEFAULT = 50;
const PAGE_SIZE_MAX = 100;
const MERGE_WINDOW_MAX = 1000;
const STATUSES = new Set([
  "pending", "scheduled", "assigned", "in_transit", "en_route", "in_progress", "completed",
  "canceled", "cancelled", "return_request", "return", "returned", "rescheduled", "suspended", "delayed",
]);
const ASSIGNMENT_STATES = new Set(["", "all", "assigned_to_me", "assigned_to_team", "pending_distribution"]);
const WORK_QUEUES = new Set(["", "all", "active", "follow-up", "completed", "returns", "closure"]);

function requestError(status, message) {
  const error = new Error(String(message || "Invalid request").slice(0, 120));
  error.status = status;
  return error;
}

function badRequest(message) {
  return requestError(400, message);
}

function forbidden(message) {
  return requestError(403, message);
}

function readText(url, key, maxLength = 80) {
  const value = String(url.searchParams.get(key) || "").trim();
  const hasControlCharacter = Array.from(value).some((character) => {
    const code = character.charCodeAt(0);
    return code < 32 || code === 127;
  });
  if (value.length > maxLength || hasControlCharacter) throw badRequest(`Invalid ${key}`);
  return value;
}

function readInteger(url, keys, fallback, min, max, { cap = false } = {}) {
  let raw = "";
  for (const key of keys) {
    if (url.searchParams.has(key)) {
      raw = readText(url, key, 16);
      break;
    }
  }
  if (!raw) return fallback;
  const value = Number(raw);
  if (!Number.isInteger(value) || value < min) throw badRequest(`Invalid ${keys[0]}`);
  if (value > max) {
    if (cap) return max;
    throw badRequest(`Invalid ${keys[0]}`);
  }
  return value;
}

function readBoolean(url, key, fallback = false) {
  if (!url.searchParams.has(key) || !readText(url, key, 8)) return fallback;
  const value = readText(url, key, 8).toLowerCase();
  if (value === "true") return true;
  if (value === "false") return false;
  throw badRequest(`Invalid ${key}`);
}

function readDate(url, keys) {
  let value = "";
  for (const key of keys) {
    value = readText(url, key, 10);
    if (value) break;
  }
  if (!value) return "";
  const parsed = new Date(`${value}T00:00:00.000Z`);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value) || Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== value) {
    throw badRequest("Invalid date range");
  }
  return value;
}

function readSearch(url) {
  const search = readText(url, "search", 80) || readText(url, "q", 80);
  if (search && (search.length < 2 || /[*%_]/.test(search))) throw badRequest("Invalid search");
  return search;
}

function readStatus(url) {
  const raw = readText(url, "status", 160);
  if (!raw) return "";
  const values = raw.split(",").map((item) => item.trim()).filter(Boolean);
  if (!values.length || values.length > 12 || values.some((value) => !STATUSES.has(value))) throw badRequest("Invalid status");
  return Array.from(new Set(values)).join(",");
}

function readList(url, key, maxItemLength = 80, validator = () => true) {
  const raw = readText(url, key, 960);
  if (!raw) return [];
  const values = raw.split(",").map((item) => item.trim()).filter(Boolean);
  if (!values.length || values.length > 12 || values.some((value) => value.length > maxItemLength || !validator(value))) {
    throw badRequest(`Invalid ${key}`);
  }
  return Array.from(new Set(values));
}

function readWarehouseReceipt(url) {
  const value = readText(url, "warehouseReceipt", 16);
  if (!value) return "";
  if (!["received", "not_received"].includes(value)) throw badRequest("Invalid warehouseReceipt");
  return value;
}

function readRequestedTechnicianId(url) {
  const value = readText(url, "technicianId", 32);
  if (!value) return null;
  const id = Number(value);
  if (!Number.isSafeInteger(id) || id <= 0) throw badRequest("Invalid technicianId");
  return id;
}

export function readTechnicianOrdersQuery(url, context = {}) {
  const managerTechnicianId = Number(context.managerTechnicianId || 0);
  if (!Number.isSafeInteger(managerTechnicianId) || managerTechnicianId <= 0) throw badRequest("Invalid technician context");
  const isRegionalLead = context.isRegionalLead === true;
  const authorizedIds = Array.from(new Set((context.scopedTechnicianIds || []).map(Number)
    .filter((id) => Number.isSafeInteger(id) && id > 0)));
  if (!authorizedIds.includes(managerTechnicianId)) authorizedIds.unshift(managerTechnicianId);

  const requestedId = readRequestedTechnicianId(url);
  const requestedIds = readList(url, "technicianIds", 32, (value) => /^[1-9]\d*$/.test(value)).map(Number);
  if (requestedId && requestedIds.length) throw badRequest("Use technicianId or technicianIds, not both");
  if (requestedIds.some((id) => !authorizedIds.includes(id))) throw forbidden("Technician outside manager team");
  if (!isRegionalLead && requestedIds.some((id) => id !== managerTechnicianId)) throw forbidden("Technician outside manager team");
  if (requestedId && !authorizedIds.includes(requestedId)) throw forbidden("Technician outside manager team");
  if (!isRegionalLead && requestedId && requestedId !== managerTechnicianId) throw forbidden("Technician outside manager team");

  const assignmentState = readText(url, "assignmentState", 32);
  if (!ASSIGNMENT_STATES.has(assignmentState)) throw badRequest("Invalid assignmentState");
  if (!isRegionalLead && assignmentState === "pending_distribution") throw forbidden("Manager access required");

  let technicianIds;
  if (requestedIds.length) technicianIds = requestedIds;
  else if (!isRegionalLead) technicianIds = [managerTechnicianId];
  else if (requestedId) technicianIds = [requestedId];
  else if (["pending_distribution", "assigned_to_me"].includes(assignmentState)) technicianIds = [managerTechnicianId];
  else if (assignmentState === "assigned_to_team") technicianIds = authorizedIds.filter((id) => id !== managerTechnicianId);
  else technicianIds = authorizedIds;

  const page = readInteger(url, ["page"], 1, 1, 100000);
  const pageSize = readInteger(url, ["pageSize", "limit"], PAGE_SIZE_DEFAULT, 1, PAGE_SIZE_MAX, { cap: true });
  const offset = (page - 1) * pageSize;
  if (offset >= MERGE_WINDOW_MAX) throw badRequest("Requested page exceeds technician order window");
  const completedLimit = readInteger(url, ["completedLimit"], PAGE_SIZE_DEFAULT, 1, PAGE_SIZE_MAX, { cap: true });
  const dateFrom = readDate(url, ["dateFrom", "from"]);
  const dateTo = readDate(url, ["dateTo", "to"]);
  if (dateFrom && dateTo && dateFrom > dateTo) throw badRequest("Invalid date range");
  const workQueue = readText(url, "workQueue", 32);
  if (!WORK_QUEUES.has(workQueue)) throw badRequest("Invalid workQueue");

  return {
    technicianIds,
    isRegionalLead,
    assignmentState,
    includeCompleted: readBoolean(url, "includeCompleted"),
    pagination: { page, pageSize, offset },
    completedPagination: { page: 1, pageSize: completedLimit, offset: 0 },
    filters: {
      search: readSearch(url),
      source: readText(url, "source", 80),
      status: readStatus(url),
      city: readText(url, "city", 80),
      cityValues: readList(url, "cities", 80, (value) => !value.includes("*") && !value.includes("%")),
      district: readText(url, "district", 80),
      acTypes: readList(url, "acTypes", 80, (value) => /^[\p{L}\p{N} _-]+$/u.test(value)),
      warehouseReceipt: readWarehouseReceipt(url),
      dateFrom,
      dateTo,
      workQueue,
      operationalDate: readDate(url, ["operationalDate"]),
      slaRisk: readBoolean(url, "slaRisk"),
    },
    mergeWindow: Math.min(MERGE_WINDOW_MAX, offset + pageSize + 1),
  };
}

export { MERGE_WINDOW_MAX as TECHNICIAN_ORDER_MERGE_WINDOW_MAX };
