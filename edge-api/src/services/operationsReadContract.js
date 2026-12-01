import { LIST_CATEGORIES } from "./operationsDashboardModel.js";

const SORTS = new Set(["id", "createdAt", "updatedAt", "scheduledDate", "status", "city", "customerName"]);
const DIRECTIONS = new Set(["asc", "desc"]);
const STATUSES = new Set(["pending", "scheduled", "in_transit", "completed", "canceled", "return_request", "return", "suspended"]);
const PAGE_SIZE_DEFAULT = 50;
const PAGE_SIZE_MAX = 100;
const MAX_FILTER_VALUES = 12;

function badRequest(message) {
  const error = new Error(String(message || "Invalid request").slice(0, 120));
  error.status = 400;
  return error;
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

function readDate(url, key) {
  const value = readText(url, key, 10);
  if (!value) return "";
  const date = new Date(`${value}T00:00:00.000Z`);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value) || Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== value) {
    throw badRequest("Invalid date range");
  }
  return value;
}

function readBoolean(url, key, defaultValue = false) {
  const raw = url.searchParams.get(key);
  if (raw === null || String(raw).trim() === "") return defaultValue;
  const value = String(raw).trim().toLowerCase();
  if (value === "true") return true;
  if (value === "false") return false;
  throw badRequest(`Invalid ${key}`);
}

function readStatuses(url) {
  const raw = readText(url, "status", 160);
  if (!raw) return [];
  const statuses = raw.split(",").map((value) => value.trim()).filter(Boolean);
  if (!statuses.length || statuses.length > MAX_FILTER_VALUES || statuses.some((value) => !STATUSES.has(value))) {
    throw badRequest("Invalid status");
  }
  return Array.from(new Set(statuses));
}

function readTextList(url, key, maxItemLength = 80, validator = () => true) {
  const raw = readText(url, key, 960);
  if (!raw) return [];
  const values = raw.split(",").map((value) => value.trim()).filter(Boolean);
  if (
    !values.length || values.length > MAX_FILTER_VALUES ||
    values.some((value) => value.length > maxItemLength || !validator(value))
  ) {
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

function readTechnicianId(url) {
  const value = readText(url, "technicianId", 32);
  if (!value || value === "unassigned") return value;
  const id = Number(value);
  if (!Number.isInteger(id) || id <= 0) throw badRequest("Invalid technicianId");
  return String(id);
}

function readPagination(url) {
  const rawPage = readText(url, "page", 12) || "1";
  const rawPageSize = readText(url, "pageSize", 12) || readText(url, "limit", 12) || String(PAGE_SIZE_DEFAULT);
  const page = Number(rawPage);
  const requestedPageSize = Number(rawPageSize);
  if (!Number.isInteger(page) || page < 1 || page > 100000 || !Number.isInteger(requestedPageSize) || requestedPageSize < 1) {
    throw badRequest("Invalid pagination");
  }
  const pageSize = Math.min(PAGE_SIZE_MAX, requestedPageSize);
  return { page, pageSize, offset: (page - 1) * pageSize };
}

function readSort(url) {
  const sortBy = readText(url, "sortBy", 32) || "scheduledDate";
  const direction = (readText(url, "sortDir", 8) || "desc").toLowerCase();
  if (!SORTS.has(sortBy) || !DIRECTIONS.has(direction)) throw badRequest("Invalid sort");
  return { by: sortBy, direction };
}

function readSearch(url) {
  const search = readText(url, "search", 80) || readText(url, "q", 80);
  if (search && (search.length < 2 || /[*%_]/.test(search))) throw badRequest("Invalid search");
  return search;
}

export function encodeOperationsCursor({ sortBy, direction, value, id }) {
  return btoa(JSON.stringify({ v: 1, sortBy, direction, value: String(value), id: Number(id) }));
}

export function decodeOperationsCursor(token, expectedSort) {
  let value;
  try {
    value = JSON.parse(atob(String(token)));
  } catch {
    throw badRequest("Invalid cursor");
  }
  if (
    value?.v !== 1 || value.sortBy !== expectedSort.by || value.direction !== expectedSort.direction ||
    !String(value.value || "") || !Number.isInteger(Number(value.id)) || Number(value.id) <= 0
  ) throw badRequest("Invalid cursor");
  return { sortBy: value.sortBy, direction: value.direction, value: String(value.value), id: Number(value.id) };
}

export function readOperationsListQuery(url) {
  const sort = readSort(url);
  const rawCursor = readText(url, "cursor", 2048);
  const dateFrom = readDate(url, "dateFrom") || readDate(url, "from");
  const dateTo = readDate(url, "dateTo") || readDate(url, "to");
  if (dateFrom && dateTo && dateFrom > dateTo) throw badRequest("Invalid date range");
  const statuses = readStatuses(url);
  const cities = readTextList(url, "cities", 80, (value) => !value.includes("*") && !value.includes("%"));
  const sources = readTextList(url, "sources", 80, (value) => /^[\p{L}\p{N} _:-]+$/u.test(value));
  const importMethods = readTextList(url, "importMethods", 80, (value) => /^[a-z0-9_-]+$/i.test(value));
  const technicianIds = readTextList(url, "technicianIds", 32, (value) => /^[1-9]\d*$/.test(value));
  const acTypes = readTextList(url, "acTypes", 80, (value) => /^[\p{L}\p{N} _-]+$/u.test(value));
  const pagination = readPagination(url);
  const cursor = rawCursor ? decodeOperationsCursor(rawCursor, sort) : null;
  if (sort.by === "scheduledDate" && pagination.page > 1 && !cursor) {
    throw badRequest("Cursor required after page 1 for scheduledDate");
  }
  return {
    filters: {
      status: statuses.join(","),
      city: readText(url, "city", 80),
      cityValues: cities,
      sources,
      importMethods,
      technicianId: readTechnicianId(url),
      technicianIds: technicianIds.map(Number),
      acTypes,
      warehouseReceipt: readWarehouseReceipt(url),
      dateFrom,
      dateTo,
      search: readSearch(url),
      source: readText(url, "source", 80),
      slaRisk: readBoolean(url, "slaRisk"),
    },
    sort,
    cursor,
    pagination,
    includeTotal: readBoolean(url, "includeTotal"),
  };
}

const DASHBOARD_LIST_CATEGORIES = new Set(LIST_CATEGORIES);
const DASHBOARD_HOUR_CATEGORIES = new Set(["planned_hour", "started_hour", "completed_hour"]);

// Category filter of the paginated orders list: the list behind one dashboard number
// (2026-12-01 design, section 6). Returns null when no category is requested. `asOf` (the
// target's read instant) makes the list use the same time boundaries as the counter; it must lie
// within D and not after now. Future dates are refused, as for the dashboard itself.
export function readOperationsCategoryQuery(url, today, nowMs = Date.now()) {
  const category = readText(url, "category", 32);
  if (!category) return null;
  if (!DASHBOARD_LIST_CATEGORIES.has(category)) throw badRequest("Invalid category");
  const operationalDate = readDate(url, "date") || today;
  if (!operationalDate || operationalDate > today) throw badRequest("Invalid date range");
  const team = readText(url, "team", 32);
  if (team && team !== "unowned" && !/^[1-9]\d{0,15}$/.test(team)) throw badRequest("Invalid team");
  const rawHour = readText(url, "hour", 2);
  if (rawHour && !DASHBOARD_HOUR_CATEGORIES.has(category)) throw badRequest("Invalid hour");
  const hour = rawHour === "" ? null : Number(rawHour);
  if (hour !== null && (!/^\d{1,2}$/.test(rawHour) || hour > 23)) throw badRequest("Invalid hour");
  const rawAsOf = readText(url, "asOf", 40);
  let asOf = null;
  if (rawAsOf) {
    const asOfMs = /^\d{4}-\d{2}-\d{2}T/.test(rawAsOf) ? Date.parse(rawAsOf) : Number.NaN;
    const dayStart = Date.parse(`${operationalDate}T00:00:00+03:00`);
    if (!Number.isFinite(asOfMs) || asOfMs < dayStart || asOfMs >= dayStart + 24 * 3600 * 1000 || asOfMs > nowMs) {
      throw badRequest("Invalid asOf");
    }
    asOf = new Date(asOfMs).toISOString();
  }
  return { category, operationalDate, team: team || null, hour, asOf, pagination: readPagination(url) };
}

export function readAnalyticsQuery(url) {
  const dateFrom = readDate(url, "dateFrom");
  const dateTo = readDate(url, "dateTo");
  if (!dateFrom || !dateTo || dateFrom > dateTo) throw badRequest("Invalid date range");
  const days = (Date.parse(`${dateTo}T00:00:00.000Z`) - Date.parse(`${dateFrom}T00:00:00.000Z`)) / 86400000 + 1;
  if (days > 31) throw badRequest("Invalid date range");
  const technician = readTechnicianId(url);
  return {
    dateFrom,
    dateTo,
    statuses: readStatuses(url),
    technicianId: technician && technician !== "unassigned" ? Number(technician) : null,
    unassigned: technician === "unassigned",
    city: readText(url, "city", 80),
    slaRisk: readBoolean(url, "slaRisk"),
  };
}

function readScheduledDate(row) {
  return String(row?.operations_cursor_value || row?.taskDate || row?.task_date || row?.scheduled_date || row?.preferred_date || row?.created_at || "").trim();
}

export function getOrderCursorTuple(row, sort) {
  const values = {
    id: row?.id,
    createdAt: row?.created_at,
    updatedAt: row?.updated_at,
    scheduledDate: readScheduledDate(row),
    status: row?.status,
    city: row?.city,
    customerName: row?.customer_name,
  };
  const id = Number(row?.id);
  const value = String(values[sort?.by] || "").trim();
  if (!SORTS.has(sort?.by) || !DIRECTIONS.has(sort?.direction) || !value || !Number.isInteger(id) || id <= 0) return null;
  return { sortBy: sort.by, direction: sort.direction, value, id };
}
