import {isZamilUncompletedStatus,normalizeZamilOperationalStatus} from '../sync/sources/zamil/zamilStatusPolicy.js';
import { readZamilHistory } from "../sync/sources/zamil/zamilHistory.js";
import {createZamilCaptureService,captureOrderExpectation,zamilCaptureFailure,zamilCaptureFailureDetail} from './zamilCaptureService.js';
import { isAssignmentDate } from "./assignmentCapacityService.js";
import { createAssignmentCityResolver } from "./assignmentGeographyService.js";
import { readAssignmentWriteConflict } from "./assignmentWriteConflict.js";
import { AUDIT_ACTIONS, AUDIT_EVENT_TYPES } from "./auditService.js";
import { buildCorsHeaders, buildSecurityHeaders, hasValidProviderSyncToken } from "../modules/securityGateway.js";
import { INPUT_METHODS, ORDER_STATUSES, SOURCE_COMPANIES, USER_ROLES } from "../constants/index.js";
import { isZamilClosedReturnStatus, isZamilOpenReturnStatus, resolveReturnFieldsFromSyncItem } from "./returnsService.js";
import { createR2BindingClient, readServicePhotoFromStorageUrl, uploadServicePhotoToStorage } from "./r2StorageService.js";
import { requestZamilWithEnv } from "./zamilTechnicianService.js";
import { encodeOperationsCursor, getOrderCursorTuple, readOperationsCategoryQuery, readOperationsListQuery } from "./operationsReadContract.js";
import { riyadhToday } from "./dailyDayClose.js";
import { readTechnicianOrdersQuery } from "./technicianOrdersQuery.js";
import {
  evaluateOrderClosureDate,
  getClosureTodayString,
  isZamilProviderOrder,
  normalizeClosureDate,
} from "./orderClosureDatePolicy.js";
import { resolveZamilTaskDateInfo } from "../sync/sources/zamil/zamilOrderSourceEngine.js";
import { normalizeOtpCode } from "./otpCode.js";
import {
  decideZamilClosureReconcile,
  decideZamilClosureRequest,
  decideZamilClosureVerify,
  readZamilLiveStatus,
  zamilClosureRequestLeaseCutoff,
} from "./zamilClosureEngine.js";

const MAX_INSTALLATION_PHOTOS_PER_UPLOAD = 8;
const MAX_INSTALLATION_PHOTO_BYTES = 8 * 1024 * 1024;
const SAFE_PHOTO_MIME_TYPES = new Set(["image/jpeg", "image/png", "image/webp"]);
// Field-app uploads: one photo per request, at most this many photos per order.
const MAX_PHOTOS_PER_ORDER = 10;
const PHOTO_FORM_OVERHEAD_BYTES = 64 * 1024;
const PHOTO_UPLOAD_KEY_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const PHOTO_EXTENSIONS = { "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp" };

async function sha256Hex(bytes) {
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
  return [...digest].map((value) => value.toString(16).padStart(2, "0")).join("");
}

/** Reads the multipart body with a hard byte cap, whatever Content-Length says. */
async function readBoundedPhotoForm(request, maxBytes) {
  const tooLarge = () => Object.assign(new Error("Upload too large"), { status: 413 });
  if (Number(request.headers.get("content-length") || 0) > maxBytes) throw tooLarge();
  const reader = request.body?.getReader();
  if (!reader) throw Object.assign(new Error("Multipart form required"), { status: 400 });
  const chunks = [];
  let size = 0;
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > maxBytes) {
        await reader.cancel().catch(() => {});
        throw tooLarge();
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  try {
    return await new Response(new globalThis.Blob(chunks), { headers: { "content-type": request.headers.get("content-type") || "" } }).formData();
  } catch {
    throw Object.assign(new Error("Multipart form required"), { status: 400 });
  }
}

function photoBytesMatchMimeType(bytes, mimeType) {
  if (!(bytes instanceof Uint8Array)) return false;
  if (mimeType === "image/jpeg") {
    return bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
  }
  if (mimeType === "image/png") {
    const signature = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
    return bytes.length >= signature.length && signature.every((value, index) => bytes[index] === value);
  }
  if (mimeType === "image/webp") {
    return bytes.length >= 12 &&
      String.fromCharCode(...bytes.slice(0, 4)) === "RIFF" &&
      String.fromCharCode(...bytes.slice(8, 12)) === "WEBP";
  }
  return false;
}

function normalizeTechnicianOrderDate(value) {
  return String(value || "").trim().match(/^\d{4}-\d{2}-\d{2}/)?.[0] || "";
}

function readTechnicianOrderNoteValue(row = {}, label = "") {
  const escaped = String(label || "").replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const match = String(row?.notes || "").match(new RegExp(`(?:^|\\n)${escaped}\\s*:\\s*(.+?)(?:\\n|$)`, "i"));
  return String(match?.[1] || "").trim();
}

function getTechnicianOrderTaskDate(row = {}) {
  if (String(row.closure_policy || "").trim() === "internal_direct") {
    const localDate = normalizeTechnicianOrderDate(row.scheduled_date) || normalizeTechnicianOrderDate(row.preferred_date);
    if (localDate) return localDate;
  }
  return (
    normalizeTechnicianOrderDate(readTechnicianOrderNoteValue(row, "Installation date")) ||
    normalizeTechnicianOrderDate(row.scheduled_date) ||
    normalizeTechnicianOrderDate(row.preferred_date) ||
    normalizeTechnicianOrderDate(readTechnicianOrderNoteValue(row, "Delivery date")) ||
    normalizeTechnicianOrderDate(readTechnicianOrderNoteValue(row, "Pickup date")) ||
    normalizeTechnicianOrderDate(row.created_at)
  );
}

function isOpenTechnicianReturn(row = {}) {
  const status = String(row?.status || "").trim().toLowerCase();
  if (["canceled", "cancelled", "completed", "returned", "refunded"].includes(status)) return false;
  const phase = String(row?.return_phase || "").trim().toLowerCase();
  const external = [row?.zamil_status, readTechnicianOrderNoteValue(row, "Excel status")]
    .map((value) => String(value || "").trim().toLowerCase().replace(/[\s_-]+/g, " "))
    .join(" ");
  return ["return", "return_request"].includes(status) || phase === "open" || (external.includes("return") && !external.includes("return completed"));
}

// Spec 4.5 for the order update route (PUT /api/operations/orders/:id): a cancel needs a
// reason. Customer service on any canceled update; admin and operations managers when the
// body sets the status (an unrelated edit of a legacy canceled order is not blocked).
// Technicians keep their own rules.
export function isCancellationReasonMissing({ isCustomerService = false, isOperationsManager = false, statusInBody = false, status = "", cancellationReason = "" } = {}) {
  if (String(status || "").trim() !== "canceled") return false;
  if (String(cancellationReason || "").trim()) return false;
  return Boolean(isCustomerService || (isOperationsManager && statusInBody));
}

export function filterTechnicianOrderRows(rows = [], filters = {}) {
  const allowedStatuses = new Set(String(filters.status || "").split(",").map((status) => status.trim().toLowerCase()).filter(Boolean).slice(0, 12));
  const dateFrom = normalizeTechnicianOrderDate(filters.dateFrom);
  const dateTo = normalizeTechnicianOrderDate(filters.dateTo);
  const operationalDate = normalizeTechnicianOrderDate(filters.operationalDate);
  const workQueue = ["follow-up", "returns", "closure"].includes(filters.workQueue) ? filters.workQueue : "";

  return (rows || []).filter((row) => {
    const status = String(row?.status || "").trim().toLowerCase();
    if (allowedStatuses.size && !allowedStatuses.has(status)) return false;
    const taskDate = getTechnicianOrderTaskDate(row);
    if (dateFrom && (!taskDate || taskDate < dateFrom)) return false;
    if (dateTo && (!taskDate || taskDate > dateTo)) return false;
    const openReturn = isOpenTechnicianReturn(row);
    if (workQueue === "returns") return openReturn;
    if (workQueue === "closure") {
      const closureStatus = String(row?.zamil_closure_status || "").trim().toLowerCase();
      if (["canceled", "cancelled", "suspended"].includes(status)) return false;
      if (["requested", "otp_submitted"].includes(closureStatus)) return true;
      return !openReturn && !["completed", "returned"].includes(status) && Boolean(operationalDate && taskDate === operationalDate);
    }
    if (workQueue === "follow-up") {
      const closureStatus = String(row?.zamil_closure_status || "").trim().toLowerCase();
      return openReturn || ["suspended", "rescheduled", "in_transit"].includes(status) ||
        ["requested", "otp_submitted"].includes(closureStatus) ||
        Boolean(operationalDate && taskDate && taskDate < operationalDate);
    }
    return true;
  });
}

export function paginateTechnicianOrderRows(primaryRows = [], exceptionRows = [], pagination = {}) {
  const rowsById = new Map();
  for (const row of [...primaryRows, ...exceptionRows]) {
    const id = Number(row?.id || 0);
    if (id && !rowsById.has(id)) rowsById.set(id, row);
  }
  const merged = Array.from(rowsById.values()).sort((left, right) => Number(right.id || 0) - Number(left.id || 0));
  const offset = Math.max(0, Number(pagination.offset || 0));
  const pageSize = Math.max(1, Number(pagination.pageSize || 100));
  return { results: merged.slice(offset, offset + pageSize), hasMore: offset + pageSize < merged.length };
}

function returnDeadlineValue(value, startedAt = "") {
  const text = String(value || "").trim();
  if (text) return text.slice(0, 10);
  const startedMs = Date.parse(startedAt || "");
  const baseMs = Number.isFinite(startedMs) ? startedMs : Date.now();
  return new Date(baseMs + 2 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
}

export function createServiceOrdersService(deps = {}) {
  const {
    json,
    readActiveUser,
    requireRoles,
    requireAdmin,
    readJson,
    readInternalAreaClusters,
    readServiceOrderReferenceIds,
    readImportedTechnicianAssignment,
    parseJsonArray,
    deriveOrderAssignmentPresentation,
    extractImportReferenceValue,
    resolveInternalAreaCluster,
    resolveOrderRegionFields = () => ({ regionKey: "", region: "", regionAr: "", regionEn: "" }),
    extractExcelStatusFromNotes,
    normalizeDeliveryType,
    normalizeServiceItems,
    getTechnicianCoverageByKey,
    technicianCoverageRegionMembers = {},
    readServiceTimeStandards,
    mapTechnician,
    operationsPricing = {},
    calculateExtrasTotal,
    calculateServiceItemsTotal,
    parseStoredServiceItems,
    normalizeAuditLogEntries,
    mapOrderStatusLabel,
    createNotification,
    notifyUsersByRoles,
    notifyOperationsManagersAboutNewOrder,
    notifyOperationsManagersAboutStatusChange,
    maybeNotifyOperationsManagersAboutReturnOverdue,
    writeAuditLog,
    getDatabase,
    assignPersistedOrderByPolicy,
    resolveImportedTechnicianTarget,
    buildImportedAssignmentAuditEntry,
    readTechnicianExcelCodeLookup,
    readTechnicianAutoAssignmentContext,
    registerAutoAssignedOrderLoad,
    buildTechnicianTaskNotificationBody,
    requestProvider = requestZamilWithEnv,
    uploadServicePhoto = uploadServicePhotoToStorage,
    createPhotoStorage = createR2BindingClient,
    isSystemOwner = async () => false,
    resolveOperationsCategory,
    now = () => new Date(),
  } = deps;

  function serviceOrderStore(env) {
    const store = getDatabase(env).serviceOrders;
    if (!store) throw new Error("Service-order database operations are unavailable.");
    return store;
  }

  function capturedZamilSource(env) {
    const database=getDatabase(env);
    return database.provider==='supabase'?createZamilCaptureService({database,env,requestProvider,now}):null;
  }

  async function listServiceOrderRowsWithAdapter(env, options = {}) {
    const db = getDatabase(env);
    if (typeof db.operations.listServiceOrderRowsForApi === "function") {
      return db.operations.listServiceOrderRowsForApi(options);
    }
    if (db.provider !== "d1" || typeof db.operations.listServiceOrderRowsForD1 !== "function") {
      throw new Error("Service-order list operation is unavailable.");
    }
    const where = await buildServiceOrdersWhereClause(env, options.user || {}, options.filters || {});
    const cursorWhere = buildOrdersCursorWhereClause(options.cursor || null, options.sort || {});
    return db.operations.listServiceOrderRowsForD1({
      ...options,
      where,
      queryWhere: combineWhereClauses(where, cursorWhere),
    });
  }

  // The list behind one dashboard number: membership comes from the dashboard model itself, then
  // one page of those ids is read in full (2026-12-01 design, section 6).
  async function listCategoryOrders(request, env, user, query) {
    if (typeof resolveOperationsCategory !== "function") {
      return json({ message: "Category filters are unavailable" }, 503, request, env);
    }
    const { category, operationalDate, team, hour, asOf, pagination } = query;
    const membership = await resolveOperationsCategory(env, { category, operationalDate, team, hour, asOf });
    const ids = membership.ids || [];
    const pageIds = ids.slice(pagination.offset, pagination.offset + pagination.pageSize);
    const { results } = pageIds.length ? await serviceOrderStore(env).listByIds(pageIds) : { results: [] };
    const rowsById = new Map((results || []).filter((row) => !row.archived_at).map((row) => [Number(row.id), row]));
    const rawRows = pageIds.map((id) => rowsById.get(id)).filter(Boolean);
    const areaClusters = await readInternalAreaClusters(env);
    const photosByOrderId = await readServiceOrderPhotosByOrderIds(env, rawRows.map((row) => row.id));
    const items = rawRows.map((row) => mapServiceOrderRow(row, areaClusters, photosByOrderId.get(Number(row.id)) || []));
    const hasMore = pagination.offset + pagination.pageSize < ids.length;
    return json({
      items,
      orders: items,
      page: pagination.page,
      pageSize: pagination.pageSize,
      total: ids.length,
      totalPages: Math.ceil(ids.length / pagination.pageSize),
      hasMore,
      nextCursor: null,
      totalExact: true,
      filters: { category, date: operationalDate, team, hour },
      sort: { by: "id", direction: "asc" },
      category: { key: category, date: operationalDate, team, hour, asOf: membership.asOf, truncated: Boolean(membership.truncated) },
      currentUser: user,
    }, 200, request, env);
  }

  async function listServiceOrders(request, url, env) {
    const user = await requireRoles(request, env, [
      "admin",
      "customer_service",
      "operations_manager",
      "excel_uploader",
      "technician",
    ]);
    if (!user) {
      return json({ message: "Internal access required" }, 403, request, env);
    }

    const focusedOperationsRead = url.pathname === "/api/operations/orders";
    if (focusedOperationsRead && url.searchParams.has("category")) {
      // Role first: a caller without the dashboard gets 403 whatever the filter values are.
      if (!["admin", "operations_manager"].includes(user.role)) {
        return json({ message: "Operations access required" }, 403, request, env);
      }
      const nowDate = now();
      const categoryQuery = readOperationsCategoryQuery(url, riyadhToday(nowDate), new Date(nowDate).getTime());
      if (categoryQuery) return listCategoryOrders(request, env, user, categoryQuery);
    }
    const query = focusedOperationsRead ? readOperationsListQuery(new URL(request.url)) : null;
    const pagination = query?.pagination || readOrdersPagination(url);
    const filters = query?.filters || readOrdersFilters(url);
    const archive = url.searchParams.get('archive') || 'active';
    if (!['active', 'only'].includes(archive)) return json({message:'Invalid archive filter'},400,request,env);
    if (archive === 'only' && !(user.role === 'admin' && await isSystemOwner(env,user.sub || user.id))) {
      return json({message:'System owner access required',code:'SYSTEM_OWNER_REQUIRED'},403,request,env);
    }
    filters.archive = archive;
    const sort = readOrdersSort(url);
    const cursor = query?.cursor || readOrdersCursor(url);
    const includeTotal = query?.includeTotal
      ?? String(url.searchParams.get("includeTotal") || "true").toLowerCase() !== "false";

    const db = getDatabase(env);
    if (typeof db.operations.listServiceOrderRowsForApi === "function") {
      const requestedCities = Array.isArray(filters.cityValues) ? filters.cityValues : [];
      const persistenceFilters = focusedOperationsRead && (filters.city || requestedCities.length)
        ? {
            ...filters,
            cityValues: Array.from(new Set(
              [filters.city, ...requestedCities].filter(Boolean)
                .flatMap((city) => resolveServiceOrderCityFilter(city).cities)
            )),
          }
        : filters;
      const { results, total, hasMore } = await listServiceOrderRowsWithAdapter(env, {
        filters: persistenceFilters,
        sort,
        pagination,
        includeTotal,
        user,
        cursor,
        useEffectiveTaskDatePagination: focusedOperationsRead && sort.by === "scheduledDate",
      });
      const rawRows = includeTotal ? results || [] : (results || []).slice(0, pagination.pageSize);
      const areaClusters = await readInternalAreaClusters(env);
      const photosByOrderId = await readServiceOrderPhotosByOrderIds(
        env,
        rawRows.map((row) => row.id)
      );
      const items = rawRows.map((row) =>
        mapServiceOrderRow(row, areaClusters, photosByOrderId.get(Number(row.id)) || [])
      );
      const reportedTotal = includeTotal
        ? Number(total || 0)
        : focusedOperationsRead ? null : pagination.offset + items.length + (hasMore ? 1 : 0);
      const totalPages = includeTotal && pagination.pageSize > 0 ? Math.ceil(reportedTotal / pagination.pageSize) : null;
      const operationsCursorTuple = focusedOperationsRead && rawRows.length
        ? getOrderCursorTuple(rawRows[rawRows.length - 1], sort)
        : null;
      const nextCursor = hasMore && rawRows.length
        ? focusedOperationsRead
          ? operationsCursorTuple ? encodeOperationsCursor(operationsCursorTuple) : null
          : !cursor ? createOrdersCursor(rawRows[rawRows.length - 1], sort) : null
        : null;

      return json(
        {
          items,
          orders: items,
          page: pagination.page,
          pageSize: pagination.pageSize,
          total: reportedTotal,
          totalPages,
          hasMore,
          nextCursor,
          totalExact: includeTotal,
          filters,
          sort: {
            by: sort.by,
            direction: sort.direction,
          },
          currentUser: user,
        },
        200,
        request,
        env
      );
    }

    const where = await buildServiceOrdersWhereClause(env, user, filters);
    const cursorWhere = buildOrdersCursorWhereClause(cursor, sort);
    const queryWhere = combineWhereClauses(where, cursorWhere);

    const { results, total, hasMore } = await db.operations.listServiceOrderRowsForD1({
      where,
      queryWhere,
      sort,
      pagination,
      includeTotal,
      cursor,
    });
    const rawRows = results || [];
    const areaClusters = await readInternalAreaClusters(env);
    const photosByOrderId = await readServiceOrderPhotosByOrderIds(
      env,
      rawRows.map((row) => row.id)
    );
    const items = rawRows.map((row) =>
      mapServiceOrderRow(row, areaClusters, photosByOrderId.get(Number(row.id)) || [])
    );
    const reportedTotal = includeTotal ? total : pagination.offset + items.length + (hasMore ? 1 : 0);
    const totalPages = includeTotal && pagination.pageSize > 0 ? Math.ceil(total / pagination.pageSize) : null;
    const nextCursor = hasMore && rawRows.length ? createOrdersCursor(rawRows[rawRows.length - 1], sort) : null;

    return json(
      {
        items,
        orders: items,
        page: pagination.page,
        pageSize: pagination.pageSize,
        total: reportedTotal,
        totalPages,
        hasMore,
        nextCursor,
        totalExact: includeTotal,
        filters,
        sort: {
          by: sort.by,
          direction: sort.direction,
        },
        currentUser: user,
      },
      200,
      request,
      env
    );
  }

  async function readServiceOrderById(env, orderId) {
    const areaClusters = await readInternalAreaClusters(env);
    const row = await serviceOrderStore(env).getById(Number(orderId));

    if (!row) {
      return null;
    }

    const photosByOrderId = await readServiceOrderPhotosByOrderIds(env, [row.id]);
    return mapServiceOrderRow(row, areaClusters, photosByOrderId.get(Number(row.id)) || []);
  }

  async function readDashboardServiceOrders(env) {
    const areaClusters = await readInternalAreaClusters(env);
    const { results } = await getDatabase(env).operations.listDashboardServiceOrderRows();

    const photosByOrderId = await readServiceOrderPhotosByOrderIds(
      env,
      (results || []).map((row) => row.id)
    );

    return (results || []).map((row) =>
      mapServiceOrderRow(row, areaClusters, photosByOrderId.get(Number(row.id)) || [])
    );
  }

  async function getTechnicianOrders(request, env) {
    const user = await requireRoles(request, env, ["technician"]);
    if (!user) {
      return json({ message: "Field access required" }, 403, request, env);
    }

    const url = new URL(request.url);
    const db = getDatabase(env);
    const pagination = readOrdersPagination(url);
    const requestFilters = readOrdersFilters(url);
    const includeCompleted = String(url.searchParams.get("includeCompleted") || "").toLowerCase() === "true";
    const requestedCompletedLimit = Number.parseInt(url.searchParams.get("completedLimit") || "50", 10);
    const completedPagination = {
      page: 1,
      pageSize: Math.max(1, Math.min(100, Number.isFinite(requestedCompletedLimit) ? requestedCompletedLimit : 50)),
      offset: 0,
    };
    if (
      db.provider !== "d1" &&
      typeof db.operations.listServiceOrderRowsForApi === "function" &&
      typeof db.operations.getTechnicianRowForUser === "function"
    ) {
      const [technician, areaClusters, timeStandards] = await Promise.all([
        db.operations.getTechnicianRowForUser(user.sub || user.id),
        readInternalAreaClusters(env),
        readServiceTimeStandards(env),
      ]);
      if (!technician) {
        return json({ message: "Profile not found" }, 404, request, env);
      }
      const isRegionalLead = isTechnicianTeamManager(technician);
      const teamRows = isRegionalLead && typeof db.operations.listTeamTechnicianRows === "function"
        ? (await db.operations.listTeamTechnicianRows(technician.id)).results || []
        : [];
      const teamTechnicians = (teamRows || []).map((row) => mapTechnician(row));
      const scopedTechnicianIds = Array.from(
        new Set(
          isRegionalLead
            ? [Number(technician.id), ...teamTechnicians.map((item) => Number(item.id)).filter(Boolean)]
            : [Number(technician.id)]
        )
      ).filter(Boolean);
      let query;
      try {
        query = readTechnicianOrdersQuery(url, {
          isRegionalLead,
          managerTechnicianId: Number(technician.id),
          scopedTechnicianIds,
        });
      } catch (error) {
        if ([400, 403].includes(Number(error?.status))) {
          return json({ message: error.message }, Number(error.status), request, env);
        }
        throw error;
      }

      if (!query.technicianIds.length) {
        return json(
          {
            technician: mapTechnician(technician),
            isRegionalLead,
            teamTechnicians: isRegionalLead ? teamTechnicians : [],
            pricing: operationsPricing,
            timeStandards,
            areaClusters,
            orders: [],
            completedOrders: [],
            pagination: { page: query.pagination.page, pageSize: query.pagination.pageSize, hasMore: false },
            completedPagination: query.includeCompleted
              ? { page: 1, pageSize: query.completedPagination.pageSize, hasMore: false }
              : null,
          },
          200,
          request,
          env
        );
      }

      const scopedUser = { ...user, role: "technician", technicianIds: query.technicianIds };
      const mergePagination = { page: 1, pageSize: query.mergeWindow, offset: 0 };
      const exceptionTechnicians = isRegionalLead
        ? [technician, ...teamRows].filter((row) => query.technicianIds.includes(Number(row.id)))
        : [technician];
      const technicianMatches = buildTechnicianImportMatchList(exceptionTechnicians);
      const [orderWindow, completedOrderWindow, exceptionWindow, completedExceptionWindow] = await Promise.all([
        db.operations.listServiceOrderRowsForApi({
          filters: { ...query.filters, technicianIds: query.technicianIds },
          sort: { by: "id", direction: "desc" },
          pagination: mergePagination,
          includeTotal: false,
          user: scopedUser,
        }),
        query.includeCompleted
          ? db.operations.listServiceOrderRowsForApi({
              filters: { ...query.filters, status: "completed", technicianIds: query.technicianIds },
              sort: { by: "id", direction: "desc" },
              pagination: { page: 1, pageSize: query.completedPagination.pageSize + 1, offset: 0 },
              includeTotal: false,
              user: scopedUser,
            })
          : Promise.resolve({ results: [], hasMore: false }),
        readTechnicianImportedExceptionOrderRows(env, exceptionTechnicians, {
          filters: query.filters,
          matchTokens: technicianMatches,
          limit: query.mergeWindow,
        }),
        query.includeCompleted
          ? readTechnicianImportedExceptionOrderRows(env, exceptionTechnicians, {
              filters: { ...query.filters, status: "completed" },
              matchTokens: technicianMatches,
              limit: query.completedPagination.pageSize + 1,
            })
          : Promise.resolve([]),
      ]);
      const mergedScopedResults = filterOrderRowsByRequestedStatus(
        mergeOrderRowsById(orderWindow.results || [], exceptionWindow), query.filters.status
      );
      const scopedResults = mergedScopedResults.slice(query.pagination.offset, query.pagination.offset + query.pagination.pageSize);
      const mergedCompletedResults = filterOrderRowsByRequestedStatus(
        mergeOrderRowsById(completedOrderWindow.results || [], completedExceptionWindow), "completed"
      );
      const completedResults = mergedCompletedResults.slice(0, query.completedPagination.pageSize);
      const photosByOrderId = await readServiceOrderPhotosByOrderIds(
        env,
        mergeOrderRowsById(scopedResults, completedResults).map((row) => row.id)
      );
      const orders = scopedResults.map((row) =>
        mapServiceOrderRow(row, areaClusters, photosByOrderId.get(String(row.id)) || photosByOrderId.get(Number(row.id)) || [])
      );
      const completedOrders = completedResults.map((row) =>
        mapServiceOrderRow(row, areaClusters, photosByOrderId.get(String(row.id)) || photosByOrderId.get(Number(row.id)) || [])
      );
      return json(
        {
          technician: mapTechnician(technician),
          isRegionalLead,
          teamTechnicians: isRegionalLead ? teamTechnicians : [],
          pricing: operationsPricing,
          timeStandards,
          areaClusters,
          orders,
          completedOrders,
          pagination: {
            page: query.pagination.page,
            pageSize: query.pagination.pageSize,
            hasMore: mergedScopedResults.length > query.pagination.offset + query.pagination.pageSize || Boolean(orderWindow.hasMore),
          },
          completedPagination: query.includeCompleted
            ? {
                page: 1,
                pageSize: query.completedPagination.pageSize,
                hasMore: mergedCompletedResults.length > query.completedPagination.pageSize || Boolean(completedOrderWindow.hasMore),
              }
            : null,
        },
        200,
        request,
        env
      );
    }

    if (db.provider !== "d1" && typeof db.operations.listServiceOrderRowsForApi === "function") {
      const [{ results: technicianRows }, orderPage, completedOrderPage, areaClusters, timeStandards] = await Promise.all([
        db.operations.listTechnicianRows(),
        db.operations.listServiceOrderRowsForApi({
          filters: requestFilters,
          user: { ...user, role: "technician" },
          pagination,
          includeTotal: false,
        }),
        includeCompleted
          ? db.operations.listServiceOrderRowsForApi({
              filters: { status: "completed" },
              user: { ...user, role: "technician" },
              pagination: completedPagination,
              includeTotal: false,
            })
          : Promise.resolve({ results: [], hasMore: false }),
        readInternalAreaClusters(env),
        readServiceTimeStandards(env),
      ]);
      let technician = (technicianRows || []).find(
        (row) => String(row.user_id) === String(user.sub || user.id || "")
      );
      if (!technician) {
        const unlinked = (technicianRows || []).filter((row) => !row.user_id);
        technician = unlinked.length === 1 ? unlinked[0] : null;
      }
      if (!technician) {
        return json({ message: "Profile not found" }, 404, request, env);
      }
      const exceptionRows = await readTechnicianImportedExceptionOrderRows(env, [technician]);
      const scopedResults = filterOrderRowsByRequestedStatus(
        mergeOrderRowsById(orderPage.results || [], exceptionRows),
        requestFilters.status
      );
      const completedResults = filterOrderRowsByRequestedStatus(
        mergeOrderRowsById(completedOrderPage.results || [], exceptionRows),
        "completed"
      );
      const photosByOrderId = await readServiceOrderPhotosByOrderIds(
        env,
        mergeOrderRowsById(scopedResults, completedResults).map((row) => row.id)
      );
      const orders = scopedResults.map((row) =>
        mapServiceOrderRow(row, areaClusters, photosByOrderId.get(String(row.id)) || photosByOrderId.get(Number(row.id)) || [])
      );
      const completedOrders = completedResults.map((row) =>
        mapServiceOrderRow(row, areaClusters, photosByOrderId.get(String(row.id)) || photosByOrderId.get(Number(row.id)) || [])
      );
      return json(
        {
          technician: mapTechnician(technician),
          isRegionalLead: false,
          teamTechnicians: [],
          pricing: operationsPricing,
          timeStandards,
          areaClusters,
          orders,
          completedOrders,
          pagination: {
            page: pagination.page,
            pageSize: pagination.pageSize,
            hasMore: Boolean(orderPage.hasMore),
          },
          completedPagination: includeCompleted
            ? { page: 1, pageSize: completedPagination.pageSize, hasMore: Boolean(completedOrderPage.hasMore) }
            : null,
        },
        200,
        request,
        env
      );
    }

    const technician = await db.operations.getTechnicianRowForUser(Number(user.sub));

    if (!technician) {
      return json({ message: "Profile not found" }, 404, request, env);
    }

    const { results: teamRows } = await db.operations.listTeamTechnicianRows(Number(technician.id));

    const teamTechnicians = (teamRows || []).map((row) => mapTechnician(row));
    const isRegionalLead = isTechnicianTeamManager(technician);
    const scopedTechnicianIds = Array.from(
      new Set(
        isRegionalLead
          ? [Number(technician.id), ...teamTechnicians.map((item) => Number(item.id)).filter(Boolean)]
          : [Number(technician.id)]
      )
    );
    const { results } = await listServiceOrderRowsWithAdapter(env, {
      filters: { ...requestFilters, technicianIds: scopedTechnicianIds },
      sort: { by: "id", direction: "desc", sql: "ORDER BY o.id DESC" },
      pagination,
      includeTotal: false,
      user: { ...user, role: "technician", technicianIds: scopedTechnicianIds },
    });
    const mergedScopedResults = mergeOrderRowsById(
      results || [],
      await readTechnicianImportedExceptionOrderRows(env, [technician, ...teamTechnicians])
    );
    const scopedResults = filterOrderRowsByRequestedStatus(
      mergedScopedResults,
      requestFilters.status
    );
    const completedResults = includeCompleted
      ? filterOrderRowsByRequestedStatus(mergedScopedResults, "completed").slice(0, completedPagination.pageSize)
      : [];

    const areaClusters = await readInternalAreaClusters(env);
    const photosByOrderId = await readServiceOrderPhotosByOrderIds(
      env,
      mergeOrderRowsById(scopedResults, completedResults).map((row) => row.id)
    );
    const orders = scopedResults.map((row) =>
      mapServiceOrderRow(row, areaClusters, photosByOrderId.get(Number(row.id)) || [])
    );
    const completedOrders = completedResults.map((row) =>
      mapServiceOrderRow(row, areaClusters, photosByOrderId.get(Number(row.id)) || [])
    );
    const timeStandards = await readServiceTimeStandards(env);

    return json(
      {
        technician: mapTechnician(technician),
        isRegionalLead,
        teamTechnicians: isRegionalLead ? teamTechnicians : [],
        pricing: operationsPricing,
        timeStandards,
        areaClusters,
        orders,
        completedOrders,
        completedPagination: includeCompleted
          ? { page: 1, pageSize: completedPagination.pageSize, hasMore: completedResults.length < filterOrderRowsByRequestedStatus(mergedScopedResults, "completed").length }
          : null,
      },
      200,
      request,
      env
    );
  }

  async function getTechnicianOrderById(request, orderId, env) {
    const numericOrderId = Number(String(orderId || "").trim());
    if (!Number.isSafeInteger(numericOrderId) || numericOrderId <= 0) {
      return json({ message: "Invalid order identifier" }, 400, request, env);
    }

    let user;
    if (typeof readActiveUser === "function") {
      user = await readActiveUser(request, env);
      if (!user) return json({ message: "Authentication required" }, 401, request, env);
      if (String(user.role || "") !== "technician") return json({ message: "Field access required" }, 403, request, env);
    } else {
      user = await requireRoles(request, env, ["technician"]);
      if (!user) return json({ message: "Field access required" }, 403, request, env);
    }

    const db = getDatabase(env);
    if (typeof db.operations?.getTechnicianRowForUser !== "function") {
      return json({ message: "Profile not found" }, 404, request, env);
    }
    const technician = await db.operations.getTechnicianRowForUser(user.sub || user.id);
    if (!technician) {
      return json({ message: "Profile not found" }, 404, request, env);
    }

    const teamRows = isTechnicianTeamManager(technician) && typeof db.operations.listTeamTechnicianRows === "function"
      ? (await db.operations.listTeamTechnicianRows(technician.id)).results || []
      : [];
    const scopedTechnicians = isTechnicianTeamManager(technician) ? [technician, ...teamRows] : [technician];
    const scopedIds = new Set(scopedTechnicians.map((item) => Number(item.id)).filter(Boolean));
    const row = await serviceOrderStore(env).getById(numericOrderId);
    if (!row) {
      return json({ message: "Order not found" }, 404, request, env);
    }

    const directlyOwned = scopedIds.has(Number(row.technician_id));
    const importedOwned = !row.technician_id
      && isImportedTechnicianException(row)
      && doesImportedOrderBelongToTechnicians(row, buildTechnicianImportMatchList(scopedTechnicians));
    if (!directlyOwned && !importedOwned) {
      return json({ message: "Order access denied" }, 403, request, env);
    }

    const areaClusters = await readInternalAreaClusters(env);
    const photosByOrderId = await readServiceOrderPhotosByOrderIds(env, [row.id]);
    const order = mapServiceOrderRow(
      row,
      areaClusters,
      photosByOrderId.get(String(row.id)) || photosByOrderId.get(Number(row.id)) || []
    );
    return json({ order }, 200, request, env);
  }

  async function updateTechnicianWarehouseReceipt(request, orderId, env) {
    const numericOrderId = Number(String(orderId || "").trim());
    if (!Number.isSafeInteger(numericOrderId) || numericOrderId <= 0) {
      return json({ message: "Invalid order identifier" }, 400, request, env);
    }

    const user = await requireRoles(request, env, ["technician"]);
    if (!user) return json({ message: "Technician access required" }, 403, request, env);

    const db = getDatabase(env);
    if (typeof db.operations?.getTechnicianRowForUser !== "function") {
      return json({ message: "Profile not found" }, 404, request, env);
    }
    const manager = await db.operations.getTechnicianRowForUser(user.sub || user.id);
    if (!manager) return json({ message: "Profile not found" }, 404, request, env);
    if (!isTechnicianTeamManager(manager)) {
      return json({ message: "Regional technician manager access required" }, 403, request, env);
    }

    const body = await readJson(request);
    if (typeof body.received !== "boolean") {
      return json({ message: "received must be a boolean" }, 422, request, env);
    }

    let result;
    try {
      result = await db.operations.setTechnicianWarehouseReceipt({
        orderId: numericOrderId,
        managerUserId: Number(user.sub || user.id),
        received: body.received,
      });
    } catch (error) {
      const message = String(error?.message || error || "");
      if (/not found/i.test(message)) return json({ message: "Order not found" }, 404, request, env);
      if (/access denied|manager access|required|permission/i.test(message)) return json({ message: "Order access denied" }, 403, request, env);
      if (/closed orders/i.test(message)) return json({ message: "Closed orders cannot change warehouse receipt" }, 409, request, env);
      throw error;
    }

    if (result?.changed && typeof writeAuditLog === "function") {
      const order = await serviceOrderStore(env).getById(numericOrderId);
      await writeAuditLog(env, request, {
        eventType: AUDIT_EVENT_TYPES.ORDER_UPDATE,
        actor: user,
        action: AUDIT_ACTIONS.UPDATED_ORDER,
        targetType: "service_order",
        targetId: String(numericOrderId),
        targetLabel: order.request_number || order.customer_name || String(numericOrderId),
        before: { warehouseReceived: Boolean(result.previousReceived) },
        after: { warehouseReceived: body.received },
      });
    }

    return json({ order: await readServiceOrderById(env, numericOrderId) }, 200, request, env);
  }

  async function updateServiceOrderExtras(request, id, env) {
    const user = await requireRoles(request, env, ["admin", "technician"]);
    if (!user) {
      return json({ message: "Unauthorized" }, 401, request, env);
    }

    const orderId = Number(id);
    if (!Number.isInteger(orderId) || orderId <= 0) {
      return json({ message: "Invalid order id" }, 400, request, env);
    }

    const body = await readJson(request);
    const copperMeters = Math.max(0, Number(body.copperMeters) || 0);
    const baseIncluded = body.baseIncluded ? 1 : 0;
    const existing = await serviceOrderStore(env).getById(orderId);

    if (!existing) {
      return json({ message: "Order not found" }, 404, request, env);
    }

    if (user.role === "technician" && Number(existing.technician_user_id) !== Number(user.sub)) {
      return json({ message: "This order is not assigned to you" }, 403, request, env);
    }

    const extrasTotal =
      calculateExtrasTotal(copperMeters, Boolean(baseIncluded)) +
      calculateServiceItemsTotal(parseStoredServiceItems(existing.service_items_json));

    await serviceOrderStore(env).updateById(orderId, {
      copper_meters: copperMeters,
      base_included: baseIncluded,
      extras_total: extrasTotal,
    });

    const order = await readServiceOrderById(env, orderId);
    return json({ order }, 200, request, env);
  }

  async function readTechnicianImportedExceptionOrderRows(env, technicians = [], options = {}) {
    const technicianMatches = options.matchTokens || buildTechnicianImportMatchList(technicians);
    if (!technicianMatches.length) {
      return [];
    }

    const db = getDatabase(env);
    if (typeof db.operations.listTechnicianImportedExceptionRows === "function") {
      const { results } = await db.operations.listTechnicianImportedExceptionRows({
        matchTokens: technicianMatches,
        filters: options.filters || {},
        limit: Math.max(1, Math.min(1000, Number(options.limit) || 100)),
      });
      return (results || []).filter((row) => doesImportedOrderBelongToTechnicians(row, technicianMatches));
    }
    if (typeof db.operations.listTechnicianImportedExceptionCandidateRows === "function") {
      const { results } = await db.operations.listTechnicianImportedExceptionCandidateRows();
      return (results || []).filter((row) => doesImportedOrderBelongToTechnicians(row, technicianMatches));
    }
    return [];
  }

  function buildTechnicianImportMatchList(technicians = []) {
    return (technicians || [])
      .map((technician) => {
        const excelCode = normalizeTechnicianImportCode(technician?.excel_technician_code);
        const assignment = readImportedTechnicianAssignment({ notes: technician?.notes || "" });
        const techId = normalizeTechnicianImportCode(assignment.techId);
        const techCode = normalizeTechnicianImportCode(assignment.techCode || excelCode.split("-").pop());
        return {
          id: Number(technician?.id || 0) || null,
          excelCode,
          techId,
          techCode,
        };
      })
      .filter((item) => item.excelCode || item.techId || item.techCode);
  }

  function doesImportedOrderBelongToTechnicians(row = {}, technicianMatches = []) {
    const imported = readImportedTechnicianAssignment({ notes: row.notes || "" });
    const importedTechId = normalizeTechnicianImportCode(imported.techId);
    const importedTechCode = normalizeTechnicianImportCode(imported.techCode);
    if (!importedTechId && !importedTechCode) {
      return false;
    }

    return technicianMatches.some((technician) =>
      (importedTechId && importedTechId === technician.excelCode) ||
      (importedTechId && importedTechId === technician.techId) ||
      (importedTechCode && importedTechCode === technician.techCode)
    );
  }

  function isImportedTechnicianException(row = {}) {
    const status = String(row.status || "").trim().toLowerCase();
    const returnPhase = String(row.return_phase || "").trim().toLowerCase();
    const zamilStatus = String(row.zamil_status || "").trim();
    const notes = String(row.notes || "").toLowerCase();
    return (
      ["canceled", "return_request"].includes(status)
      || ["open", "resolved", "canceled"].includes(returnPhase)
      || isZamilOpenReturnStatus(zamilStatus)
      || isZamilClosedReturnStatus(zamilStatus)
      || notes.includes("excel status: return request")
      || notes.includes("excel status: partially completed")
    );
  }

  function mergeOrderRowsById(primaryRows = [], extraRows = []) {
    const rowsById = new Map();
    for (const row of [...primaryRows, ...extraRows]) {
      const id = Number(row?.id || 0);
      if (id && !rowsById.has(id)) {
        rowsById.set(id, row);
      }
    }
    return Array.from(rowsById.values()).sort((left, right) => Number(right.id || 0) - Number(left.id || 0));
  }

  function filterOrderRowsByRequestedStatus(rows = [], requestedStatus = "") {
    const statuses = String(requestedStatus || "")
      .split(",")
      .map((status) => status.trim().toLowerCase())
      .filter(Boolean)
      .slice(0, 12);
    if (!statuses.length) {
      return rows;
    }
    const allowedStatuses = new Set(statuses);
    return rows.filter((row) => allowedStatuses.has(String(row?.status || "").trim().toLowerCase()));
  }

  function normalizeTechnicianImportCode(value) {
    return String(value || "")
      .trim()
      .toUpperCase()
      .replace(/\s+/g, "")
      .replace(/[–—]/g, "-");
  }

  async function cancelServiceOrder(request, id, env) {
    const user = await requireRoles(request, env, ["admin", "customer_service", "technician"]);
    if (!user) {
      return json({ message: "Unauthorized" }, 401, request, env);
    }

    const orderId = Number(id);
    if (!Number.isInteger(orderId) || orderId <= 0) {
      return json({ message: "Invalid order id" }, 400, request, env);
    }

    const existing = await serviceOrderStore(env).getById(orderId);

    if (!existing) {
      return json({ message: "Order not found" }, 404, request, env);
    }

    if (user.role === "technician" && Number(existing.technician_user_id) !== Number(user.sub)) {
      return json({ message: "This order is not assigned to you" }, 403, request, env);
    }

    const body = await readJson(request);
    const reason = String(body.reason || "").trim();
    if (!reason || reason.length > 1000) {
      return json({ message: "A valid cancellation reason is required" }, 422, request, env);
    }
    if (["completed", "canceled", "cancelled"].includes(String(existing.status || "").trim().toLowerCase())) {
      return json({ message: "Closed orders cannot be canceled" }, 409, request, env);
    }
    const canceledAt = new Date().toISOString();
    const nextNotes = [existing.notes, reason].filter(Boolean).join(" | ");
    const nextAuditLog = normalizeAuditLogEntries([
      ...parseJsonArray(existing.audit_log_json),
      {
        type: "status_change",
        actor: user.role,
        previousStatus: String(existing.status || "").trim(),
        status: "canceled",
        reason,
        message: `تم إلغاء الطلب. السبب: ${reason}`,
        createdAt: canceledAt,
      },
    ]);

    await serviceOrderStore(env).updateById(orderId, {
      status: "canceled",
      notes: nextNotes,
      cancellation_reason: reason,
      canceled_at: canceledAt,
      audit_log_json: nextAuditLog,
    });

    if (typeof writeAuditLog === "function") {
      await writeAuditLog(env, request, {
        eventType: AUDIT_EVENT_TYPES.ORDER_STATUS_CHANGE,
        actor: user,
        action: AUDIT_ACTIONS.CHANGED_STATUS,
        targetType: "service_order",
        targetId: String(orderId),
        targetLabel: existing.request_number || existing.customer_name || String(orderId),
        before: { status: existing.status },
        after: { status: "canceled" },
        metadata: { reason },
      });
    }

    if (user.role !== "operations_manager") {
      await notifyOperationsManagersAboutStatusChange(
        env,
        "Order canceled",
        `Order canceled #${orderId}${reason ? `. Reason: ${reason}` : ""}.`,
        orderId
      );
    }

    const updated = await readServiceOrderById(env, orderId);
    return json({ order: updated }, 200, request, env);
  }

  /** Start (in_transit) for the assigned technician. Technicians cannot reschedule
   *  (owner decision 2026-11-12), so this command no longer suspends an order.
   *  An optional Idempotency-Key is stored as the audit entry id in the same conditional
   *  write, so a repeated command returns the stored outcome without a second effect. */
  async function applyTechnicianStatusCommand(request, env, user, id, body) {
    const requested = String(body.status || "").trim();
    if (requested === "completed") {
      return json({ message: "Technician completion requires the Zamil OTP closure flow" }, 409, request, env);
    }
    if (requested.toLowerCase() === "rescheduled") {
      return json({
        message: "Technicians cannot request or perform rescheduling; operations or customer service reschedule orders",
        code: "TECHNICIAN_RESCHEDULE_FORBIDDEN",
      }, 403, request, env);
    }
    if (requested !== "in_transit") {
      return json({ message: "Invalid technician status", code: "INVALID_TECHNICIAN_STATUS" }, 400, request, env);
    }
    const rawKey = request.headers.get("Idempotency-Key");
    const key = rawKey === null ? "" : String(rawKey).trim();
    if (rawKey !== null && !/^[A-Za-z0-9-]{16,64}$/.test(key)) {
      return json({ message: "Invalid idempotency key", code: "INVALID_IDEMPOTENCY_KEY" }, 400, request, env);
    }
    const orderId = Number(String(id || "").trim().replace(/^ORD-/i, ""));
    if (!Number.isSafeInteger(orderId) || orderId <= 0) {
      return json({ message: "Invalid order id" }, 400, request, env);
    }
    const commandId = key ? `cmd:${key}:${requested}` : "";
    const store = serviceOrderStore(env);
    const allowedFrom = ["scheduled"];
    const conflict = async (order) => json({
      code: "ORDER_STATUS_CONFLICT",
      message: "The order status no longer allows this action",
      currentStatus: String(order.status || "").trim(),
      order: await readServiceOrderById(env, orderId),
    }, 409, request, env);

    for (let attempt = 0; attempt < 2; attempt += 1) {
      const order = await store.getById(orderId);
      if (!order) return json({ message: "Order not found" }, 404, request, env);
      if (Number(order.technician_user_id) !== Number(user.sub)) {
        return json({ message: "This order is not assigned to you" }, 403, request, env);
      }
      const audit = normalizeAuditLogEntries(parseJsonArray(order.audit_log_json));
      if (key) {
        const prior = audit.find((entry) => String(entry?.id || "").startsWith(`cmd:${key}:`));
        if (prior) {
          if (prior.id !== commandId) {
            return json({ message: "This idempotency key was used for a different command", code: "IDEMPOTENCY_KEY_REUSED" }, 409, request, env);
          }
          return json({ order: await readServiceOrderById(env, orderId), replayed: true }, 200, request, env);
        }
      }
      const currentStatus = String(order.status || "").trim();
      if (!allowedFrom.includes(currentStatus)) return conflict(order);

      const now = new Date().toISOString();
      const nextStatus = "in_transit";
      const nextAudit = normalizeAuditLogEntries([
        ...audit,
        {
          ...(commandId ? { id: commandId } : {}),
          type: "status",
          actor: "technician",
          message: `قام الفني بتحديث المهمة إلى حالة ${mapOrderStatusLabel(nextStatus)}`,
          createdAt: now,
        },
      ]);
      const updated = await store.updateById(orderId, {
        status: nextStatus,
        suspension_reason: "",
        suspension_note: "",
        suspended_at: null,
        exception_status: "none",
        audit_log_json: nextAudit,
      }, {
        expect: { updated_at: order.updated_at, status: order.status, technician_id: order.technician_id },
      });
      if (!updated) continue;

      if (typeof writeAuditLog === "function") {
        await writeAuditLog(env, request, {
          eventType: AUDIT_EVENT_TYPES.ORDER_STATUS_CHANGE,
          actor: user,
          action: AUDIT_ACTIONS.CHANGED_STATUS,
          targetType: "service_order",
          targetId: String(orderId),
          targetLabel: order.request_number || order.customer_name || String(orderId),
          before: { status: currentStatus },
          after: { status: nextStatus, requestedStatus: requested },
          metadata: { idempotent: Boolean(key) },
        });
      }
      const label = order.request_number || order.customer_name;
      await notifyUsersByRoles(env, ["admin", "customer_service"], "Task en route", `Task ${label} is now en route to the customer.`, orderId);
      await notifyOperationsManagersAboutStatusChange(env, "Order status updated", `Task ${label} status: in_transit`, orderId);
      return json({ order: await readServiceOrderById(env, orderId), applied: true }, 200, request, env);
    }
    // Two conditional writes lost to concurrent changes: report the state as it is now.
    const latest = await store.getById(orderId);
    return latest ? conflict(latest) : json({ message: "Order not found" }, 404, request, env);
  }

  async function updateServiceOrderStatus(request, id, env) {
    const user = await requireRoles(request, env, ["admin", "customer_service", "operations_manager", "technician"]);
    if (!user) {
      return json({ message: "Internal order status access required" }, 401, request, env);
    }
    const isTechnician = user.role === "technician";
    const isCustomerService = user.role === "customer_service";
    const isOperationsLead = user.role === "operations_manager" || user.role === "admin";

    const body = await readJson(request);
    // Owner decision 2026-11-12: technicians may neither request nor perform rescheduling.
    // Refused here, before every writer branch (command, fallback and legacy), so no path
    // turns a technician "rescheduled" into a suspension or a date change.
    if (isTechnician && String(body?.status || "").trim().toLowerCase() === "rescheduled") {
      return json({
        message: "Technicians cannot request or perform rescheduling; operations or customer service reschedule orders",
        code: "TECHNICIAN_RESCHEDULE_FORBIDDEN",
      }, 403, request, env);
    }
    const database = getDatabase(env);
    const hasCanonicalStatusWriter = typeof database.serviceOrders?.getById === "function"
      && typeof database.serviceOrders?.updateById === "function";
    const hasSupabaseStatusWriter =
      database.provider !== "d1" && !hasCanonicalStatusWriter
      && typeof database.operations.updateOrderStatus === "function";
    const hasReturnTransition =
      Object.prototype.hasOwnProperty.call(body, "returnPhase")
      || Object.prototype.hasOwnProperty.call(body, "return_phase");
    // Technician start and reschedule write service_orders directly. The Opsio writer
    // targets orders/order_status tables that this schema does not have.
    if (
      isTechnician
      && !hasReturnTransition
      && typeof database.serviceOrders?.getById === "function"
      && typeof database.serviceOrders?.updateById === "function"
    ) {
      return applyTechnicianStatusCommand(request, env, user, id, body);
    }
    if (hasSupabaseStatusWriter && !hasReturnTransition) {
      const requestedStatus = String(body.status || "").trim();
      if (!["pending", "scheduled", "in_transit", "completed", "canceled", "return_request", "rescheduled"].includes(requestedStatus)) {
        return json({ message: "Invalid status" }, 400, request, env);
      }
      if (isTechnician && ["canceled", "return_request"].includes(requestedStatus)) {
        return json({ message: "Technicians cannot apply this status" }, 403, request, env);
      }
      if (isTechnician && requestedStatus === "completed") {
        return json({ message: "Technician completion requires the Zamil OTP closure flow" }, 409, request, env);
      }
      if (requestedStatus === "rescheduled" && !isTechnician) {
        return json({ message: "This reschedule flow is reserved for technicians" }, 403, request, env);
      }
      if (!isTechnician && requestedStatus === "canceled") {
        const cancelReason = String(body.reason || "").trim();
        if (!cancelReason || cancelReason.length > 1000) {
          return json({ message: "اكتب سبب الإلغاء قبل إلغاء الطلب.", code: "ORDER_REASON_REQUIRED" }, 422, request, env);
        }
      }
      const normalizedOrderId = normalizeOrderReference(id);
      if (!normalizedOrderId) {
        return json({ message: "Invalid order id" }, 400, request, env);
      }
      let expectedTechnicianId = "";
      if (isTechnician) {
        const [technician, orderContext] = await Promise.all([
          typeof database.operations.getTechnicianRowForUser === "function"
            ? database.operations.getTechnicianRowForUser(user.sub || user.id)
            : null,
          typeof database.operations.getOrderStatusContext === "function"
            ? database.operations.getOrderStatusContext(normalizedOrderId)
            : null,
        ]);
        if (
          !technician ||
          String(technician.user_id || "") !== String(user.sub || user.id || "")
        ) {
          return json({ message: "Technician profile not found" }, 404, request, env);
        }
        if (!orderContext) {
          return json({ message: "Order not found" }, 404, request, env);
        }
        if (String(orderContext.currentTechnicianId || "") !== String(technician.id || "")) {
          return json({ message: "This order is not assigned to you" }, 403, request, env);
        }
        expectedTechnicianId = String(technician.id || "");
        const currentStatus = String(orderContext.status || "").trim();
        const technicianTransitions = {
          scheduled: ["scheduled", "in_transit", "rescheduled"],
          in_transit: ["in_transit", "completed", "rescheduled"],
        };
        if (!(technicianTransitions[currentStatus] || []).includes(requestedStatus)) {
          return json({ message: "Invalid technician status transition" }, 409, request, env);
        }
      }
      const metadata = {};
      const suspensionReason = String(body.suspensionReason || "").trim();
      const suspensionNote = String(body.suspensionNote || "").trim();
      if (isTechnician && requestedStatus === "rescheduled") {
        if (!suspensionReason || suspensionReason.length > 120 || suspensionNote.length > 1000) {
          return json({ message: "A valid suspension reason is required" }, 422, request, env);
        }
        metadata.suspension_reason = suspensionReason;
        metadata.suspension_note = suspensionNote;
        metadata.suspended_at = new Date().toISOString();
        metadata.exception_status = "rescheduled";
      }
      let completionDateCheck = null;
      if (requestedStatus === "completed") {
        const existingOrder = /^\d+$/.test(normalizedOrderId)
          ? await serviceOrderStore(env).getById(Number(normalizedOrderId))
          : null;
        if (!existingOrder) return json({ message: "Order not found" }, 404, request, env);
        completionDateCheck = await checkOrderClosureDate(request, env, existingOrder, user, { allowOwnerOverride: true });
        if (completionDateCheck.response) return completionDateCheck.response;
      }
      if (requestedStatus === "completed") metadata.completed_at = new Date().toISOString();
      if (requestedStatus === "canceled") {
        metadata.canceled_at = new Date().toISOString();
        metadata.cancellation_reason = String(body.reason || "").trim();
      }
      if (requestedStatus === "return_request") {
        metadata.return_phase = "open";
        metadata.return_started_at = new Date().toISOString();
        metadata.return_source = isCustomerService ? "customer_service" : "operations_manager";
      }
      const updated = await database.operations.updateOrderStatus(
        normalizedOrderId,
        requestedStatus === "rescheduled" ? "in_transit" : requestedStatus,
        metadata,
        isTechnician ? { expectedTechnicianId } : {},
      );
      if (!updated) return json({ message: "Order not found" }, 404, request, env);
      if (completionDateCheck?.ownerOverride) {
        await writeClosureDateOverrideAudit(request, env, user, normalizedOrderId, completionDateCheck);
      }
      if (isTechnician && requestedStatus === "rescheduled") {
        await notifyUsersByRoles(
          env,
          ["admin", "customer_service"],
          "Technician requested rescheduling",
          `The technician requested rescheduling. Reason: ${suspensionReason}.`,
          normalizedOrderId
        );
        await notifyOperationsManagersAboutStatusChange(
          env,
          "Technician requested rescheduling",
          `The technician requested rescheduling. Reason: ${suspensionReason}.`,
          normalizedOrderId
        );
      }
      const areaClusters = await readInternalAreaClusters(env);
      return json({ order: mapServiceOrderRow(updated, areaClusters, []) }, 200, request, env);
    }

    const orderId = Number(id);
    if (!Number.isInteger(orderId) || orderId <= 0) {
      return json({ message: "Invalid order id" }, 400, request, env);
    }

    const hasReturnPhase =
      Object.prototype.hasOwnProperty.call(body, "returnPhase")
      || Object.prototype.hasOwnProperty.call(body, "return_phase");
    const requestedReturnPhase = String(body.returnPhase ?? body.return_phase ?? "").trim().toLowerCase();
    const requestedStatus = String(body.status || "").trim();

    let order = await serviceOrderStore(env).getById(orderId);

    if (!order) {
      return json({ message: "Order not found" }, 404, request, env);
    }

    if (hasReturnPhase) {
      const allowedReturnPhases = ["none", "open", "resolved", "canceled"];
      if (!allowedReturnPhases.includes(requestedReturnPhase)) {
        return json({ message: "Invalid return phase" }, 400, request, env);
      }
      if (isTechnician) {
        return json({ message: "Technicians cannot update return phase" }, 403, request, env);
      }

      const rawCurrentReturnPhase = String(order.return_phase || "").trim().toLowerCase();
      const normalizedCurrentReturnPhase =
        !rawCurrentReturnPhase
          ? "none"
          : rawCurrentReturnPhase === "closed"
            ? "resolved"
            : rawCurrentReturnPhase === "overdue"
              ? "open"
              : rawCurrentReturnPhase;
      const currentReturnPhase =
        String(order.status || "").trim() === "return_request" && normalizedCurrentReturnPhase === "none"
          ? "open"
          : normalizedCurrentReturnPhase;
      const reason = String(body.reason || body.returnReason || "").trim();

      if (requestedReturnPhase === "none") {
        if (currentReturnPhase !== "none") {
          return json({ message: "Return phase cannot transition to none" }, 409, request, env);
        }
        const unchanged = await readServiceOrderById(env, orderId);
        return json({ order: unchanged }, 200, request, env);
      }

      if (requestedReturnPhase === "resolved") {
        if (!isOperationsLead) {
          return json({ message: "Only admin or operations manager can resolve a return" }, 403, request, env);
        }
        if (!["open", "resolved"].includes(currentReturnPhase)) {
          return json({ message: "Only an open return can be resolved" }, 409, request, env);
        }
        if (String(order.status || "").trim() !== "return_request") {
          return json({ message: "Resolved return must keep status return_request" }, 409, request, env);
        }
      } else if (requestedReturnPhase === "canceled") {
        if (!isCustomerService && !isOperationsLead) {
          return json({ message: "Return cancellation is not allowed for this role" }, 403, request, env);
        }
        if (!["open", "canceled"].includes(currentReturnPhase)) {
          return json({ message: "Only an open return can be canceled" }, 409, request, env);
        }
        if (String(order.status || "").trim() !== "return_request") {
          return json({ message: "Canceled return must keep status return_request" }, 409, request, env);
        }
      } else if (requestedReturnPhase === "open") {
        if (!isCustomerService && !isOperationsLead) {
          return json({ message: "Return opening is not allowed for this role" }, 403, request, env);
        }
        if (String(order.status || "").trim() === "canceled") {
          return json({ message: "Canceled orders cannot open a return" }, 409, request, env);
        }
      }

      const isChangingReturnPhase = currentReturnPhase !== requestedReturnPhase;
      const isReopening = requestedReturnPhase === "open" && ["resolved", "canceled"].includes(currentReturnPhase);
      if (isChangingReturnPhase && (requestedReturnPhase === "resolved" || requestedReturnPhase === "canceled" || isReopening) && !reason) {
        return json({ message: "Return transition reason is required" }, 400, request, env);
      }

      if (!isChangingReturnPhase) {
        const unchanged = await readServiceOrderById(env, orderId);
        return json({ order: unchanged }, 200, request, env);
      }

      const nextStatus = requestedReturnPhase === "open" ? "return_request" : String(order.status || "").trim();
      const nextReturnStartedAt =
        requestedReturnPhase === "open"
          ? String(order.return_started_at || "").trim() || new Date().toISOString()
          : String(order.return_started_at || "").trim();
      const nextReturnSource =
        String(body.returnSource || body.return_source || order.return_source || "").trim()
        || (isCustomerService ? "customer_service" : "operations_manager");
      const baseAuditLog = normalizeAuditLogEntries(parseJsonArray(order.audit_log_json));
      const nextAuditLog = normalizeAuditLogEntries([
        ...baseAuditLog,
        {
          type: "return_phase",
          actor: user.role,
          previousReturnPhase: currentReturnPhase,
          returnPhase: requestedReturnPhase,
          reason,
          message: `تم تحديث مرحلة المسترجع من ${currentReturnPhase} إلى ${requestedReturnPhase}.${reason ? ` السبب: ${reason}` : ""}`,
          createdAt: new Date().toISOString(),
        },
      ]);

      await serviceOrderStore(env).updateById(orderId, {
        status: nextStatus,
        return_phase: requestedReturnPhase,
        return_started_at: nextReturnStartedAt,
        return_source: nextReturnSource,
        audit_log_json: nextAuditLog,
      });

      if (typeof writeAuditLog === "function") {
        await writeAuditLog(env, request, {
          eventType: AUDIT_EVENT_TYPES.ORDER_STATUS_CHANGE,
          actor: user,
          action: AUDIT_ACTIONS.CHANGED_STATUS,
          targetType: "service_order",
          targetId: String(orderId),
          targetLabel: order.request_number || order.customer_name || String(orderId),
          before: { status: order.status, returnPhase: currentReturnPhase },
          after: { status: nextStatus, returnPhase: requestedReturnPhase },
          metadata: { reason },
        });
      }

      const updated = await readServiceOrderById(env, orderId);
      return json({ order: updated }, 200, request, env);
    }

    if (isCustomerService) {
      return json({ message: "Customer service can only update return phase from this endpoint" }, 403, request, env);
    }

    if (isTechnician && requestedStatus === "completed") {
      return json({ message: "Technician completion requires the Zamil OTP closure flow" }, 409, request, env);
    }

    const status = isTechnician && requestedStatus === "rescheduled" ? "suspended" : requestedStatus;
    const allowedStatuses = isTechnician
      ? ["pending", "scheduled", "in_transit", "rescheduled", "suspended"]
      : [
          "pending",
          "scheduled",
          "in_transit",
          "completed",
          "canceled",
          ...(isOperationsLead ? ["return_request"] : []),
        ];

    if (!allowedStatuses.includes(requestedStatus)) {
      return json({ message: "Invalid order status" }, 400, request, env);
    }

    if (!isTechnician && requestedStatus === "canceled") {
      const cancelReason = String(body.reason || "").trim();
      if (!cancelReason || cancelReason.length > 1000) {
        return json({ message: "اكتب سبب الإلغاء قبل إلغاء الطلب.", code: "ORDER_REASON_REQUIRED" }, 422, request, env);
      }
    }

    if (["completed", "canceled", "cancelled"].includes(String(order.status || "").trim().toLowerCase())) {
      return json({ message: "Closed orders cannot be updated from the status route", code: "ORDER_CLOSED" }, 409, request, env);
    }
    if (status === "completed" && isZamilProviderOrder(order)) {
      return json({ message: "Provider orders require the provider closure flow", code: "ORDER_PROVIDER_CLOSURE_REQUIRED" }, 409, request, env);
    }

    if (String(order.status || "").trim() === "return_request" && status === "completed") {
      return json(
        { message: "Resolve the return with returnPhase=resolved; return requests cannot be completed" },
        409,
        request,
        env
      );
    }

    let closureDateCheck = null;
    if (status === "completed") {
      closureDateCheck = await checkOrderClosureDate(request, env, order, user, { allowOwnerOverride: true });
      if (closureDateCheck.response) return closureDateCheck.response;
      order = closureDateCheck.order;
    }

    if (isTechnician && Number(order.technician_user_id) !== Number(user.sub)) {
      return json({ message: "This order is not assigned to you" }, 403, request, env);
    }

    if (status !== "suspended" && status === String(order.status || "").trim()) {
      return json({ order: await readServiceOrderById(env, orderId) }, 200, request, env);
    }

    const baseAuditLog = normalizeAuditLogEntries(parseJsonArray(order.audit_log_json));
    const nextAuditLog = normalizeAuditLogEntries([
      ...baseAuditLog,
      {
        type: "status",
        actor: isTechnician ? "technician" : isOperationsLead ? user.role : "operations_manager",
        message: isTechnician
          ? requestedStatus === "rescheduled"
            ? "قام الفني بطلب إعادة جدولة المهمة"
            : `قام الفني بتحديث المهمة إلى حالة ${mapOrderStatusLabel(status)}`
          : `تم تحديث الطلب إلى حالة ${mapOrderStatusLabel(status)}`,
        createdAt: new Date().toISOString(),
      },
      closureDateCheck?.ownerOverride
        ? buildClosureDateOverrideAuditEntry(user, closureDateCheck, new Date().toISOString())
        : null,
    ].filter(Boolean));
    const suspendedAt = status === "suspended" ? new Date().toISOString() : null;
    const suspensionReason =
      status === "suspended"
        ? String(body.suspensionReason || "").trim()
        : "";
    const suspensionNote = status === "suspended" ? String(body.suspensionNote || "").trim() : "";
    if (isTechnician && status === "suspended" && (!suspensionReason || suspensionReason.length > 120 || suspensionNote.length > 1000)) {
      return json({ message: "A valid suspension reason is required" }, 422, request, env);
    }
    const exceptionStatus =
      status === "suspended"
        ? String(body.exceptionStatus || (requestedStatus === "rescheduled" ? "rescheduled" : "open")).trim() || "open"
        : "none";
    const completedAt = status === "completed" ? new Date().toISOString() : null;

    const appliedStatus = await serviceOrderStore(env).updateById(orderId, {
      status,
      suspension_reason: suspensionReason,
      suspension_note: suspensionNote,
      suspended_at: suspendedAt,
      exception_status: exceptionStatus,
      completed_at: completedAt,
      ...(status === "canceled"
        ? { cancellation_reason: String(body.reason || "").trim(), canceled_at: new Date().toISOString() }
        : {}),
      audit_log_json: nextAuditLog,
    }, {
      expect: {
        status: order.status,
        scheduled_date: order.scheduled_date,
        technician_id: order.technician_id,
        closure_policy: order.closure_policy,
        ...(order.updated_at ? { updated_at: order.updated_at } : {}),
      },
    });
    if (!appliedStatus) {
      return json({ message: "Order changed; reload before updating it", code: "ORDER_STATUS_CONFLICT" }, 409, request, env);
    }

    if (typeof writeAuditLog === "function" && status !== String(order.status || "").trim()) {
      await writeAuditLog(env, request, {
        eventType: AUDIT_EVENT_TYPES.ORDER_STATUS_CHANGE,
        actor: user,
        action: AUDIT_ACTIONS.CHANGED_STATUS,
        targetType: "service_order",
        targetId: String(orderId),
        targetLabel: order.request_number || order.customer_name || String(orderId),
        before: { status: order.status },
        after: { status, requestedStatus },
        metadata: {
          suspensionReason,
          suspensionNote,
          exceptionStatus,
        },
      });
    }

    if (status === "in_transit") {
      await notifyUsersByRoles(
        env,
        ["admin", "customer_service"],
        "Task en route",
        `Task ${order.request_number || order.customer_name} is now en route to the customer.`,
        orderId
      );
    }

    if (status === "completed") {
      await notifyUsersByRoles(
        env,
        ["admin", "customer_service"],
        "Task completed by technician",
        `The technician completed task ${order.request_number || order.customer_name}.`,
        orderId
      );
    }

    if (requestedStatus === "rescheduled") {
      await notifyUsersByRoles(
        env,
        ["admin", "customer_service"],
        "Technician requested rescheduling",
        `The technician requested rescheduling for task ${order.request_number || order.customer_name}${suspensionReason ? `. Reason: ${suspensionReason}` : ""}.`,
        orderId
      );
    }

    if (status !== String(order.status || "").trim()) {
      await notifyOperationsManagersAboutStatusChange(
        env,
        requestedStatus === "rescheduled" ? "Technician requested rescheduling" : "Order status updated",
        requestedStatus === "rescheduled"
          ? `The technician requested rescheduling for task ${order.request_number || order.customer_name}${suspensionReason ? `. Reason: ${suspensionReason}` : ""}.`
          : `Task ${order.request_number || order.customer_name} status: ${status}${suspensionReason ? `. Reason: ${suspensionReason}` : ""}.`,
        orderId
      );
    }

    const updated = await readServiceOrderById(env, orderId);
    return json({ order: updated }, 200, request, env);
  }
  function normalizeExternalSoId(value) {
    return String(value || "")
      .trim()
      .replace(/\s+/g, "")
      .replace(/\.0+$/, "");
  }

  function resolveBatchOrderReference(item = {}, matchBy = "soId") {
    const key = String(matchBy || "soId").trim().toLowerCase();
    if (key === "woid" || key === "wo_id") {
      return String(
        item?.externalWorkOrderId
        || item?.external_work_order_id
        || item?.zamilWorkOrderId
        || item?.woId
        || ""
      ).trim();
    }
    return normalizeExternalSoId(
      item?.soId
      || item?.externalOrderId
      || item?.external_order_id
      || item?.requestNumber
      || ""
    );
  }

  function normalizeProviderSyncFields(item = {}) {
    return {
      providerId: String(item?.providerId || item?.provider_id || "").trim(),
      importSource: String(item?.importSource || item?.import_source || "").trim(),
      externalOrderId: normalizeExternalSoId(
        item?.externalOrderId
        || item?.external_order_id
        || item?.soId
        || item?.requestNumber
        || ""
      ).trim(),
      externalWorkOrderId: String(
        item?.externalWorkOrderId
        || item?.external_work_order_id
        || item?.zamilWorkOrderId
        || item?.woId
        || ""
      ).trim(),
    };
  }

  function resolveBatchSyncSource(body = {}, item = {}) {
    return String(body?.source || item?.source || INPUT_METHODS.ANDROID).trim();
  }

  function isDesktopZamilSyncSource(source = "") {
    return String(source || "").trim() === INPUT_METHODS.DESKTOP_SYNC;
  }

  function detectAcTypeFromDeviceName(value) {
    const text = String(value || "").trim().toLowerCase();
    if (text.includes("window") || text.includes("شباك")) {
      return "window";
    }
    if (text.includes("cassette") || text.includes("كاسيت")) {
      return "cassette";
    }
    if (text.includes("duct") || text.includes("دكت")) {
      return "duct";
    }
    if (text.includes("concealed") || text.includes("مخفي")) {
      return "concealed";
    }
    if (text.includes("split") || text.includes("سبلت") || text.includes("سبليت")) {
      return "split";
    }
    return "";
  }

  function inferAcTypeFromDeviceName(value) {
    return detectAcTypeFromDeviceName(value) || "split";
  }

  function resolveAcDetailType(item = {}) {
    const sourceText = [item?.name, item?.description, item?.type]
      .map((value) => String(value || "").trim())
      .filter(Boolean)
      .join(" ");
    return inferAcTypeFromDeviceName(sourceText);
  }

  function buildAcDetailsFromDeviceText(devicesText, fallbackCount = 1) {
    const lines = String(devicesText || "")
      .split(/\r?\n|(?:\s*\|\s*)/)
      .map((line) =>
        String(line || "")
          .trim()
          .replace(/^\*\s*/, "")
          .replace(/\s*\(\s*with installation\s*\)\s*$/i, "")
          .trim()
      )
      .filter(Boolean);
    const items = [];

    lines.forEach((line, index) => {
      const quantityMatch = line.match(/^(\d+)\s*[xX]\s*(.+)$/);
      const quantity = quantityMatch ? Math.max(1, Number(quantityMatch[1]) || 1) : 1;
      const deviceName = String(quantityMatch ? quantityMatch[2] : line).trim();
      const type = inferAcTypeFromDeviceName(deviceName);
      items.push({
        id: `derived-${type}-${index}`,
        type,
        name: deviceName,
        quantity,
      });
    });

    if (!items.length) {
      const text = String(devicesText || "").trim();
      if (text) {
        const type = inferAcTypeFromDeviceName(text);
        items.push({
          id: `derived-${type}-0`,
          type,
          name: text,
          quantity: Math.max(1, Number(fallbackCount) || 1),
        });
      } else if (Number(fallbackCount) > 0) {
        items.push({
          id: "derived-split-0",
          type: "split",
          name: "",
          quantity: Math.max(1, Number(fallbackCount) || 1),
        });
      }
    }

    return items;
  }

  function normalizeDesktopDevices(item = {}) {
    const devices = Array.isArray(item?.devices) ? item.devices : [];
    const counts = new Map();

    for (const entry of devices) {
      const name = String(entry?.name || entry?.type || entry?.description || entry || "").trim();
      if (!name) {
        continue;
      }
      const type = inferAcTypeFromDeviceName(name);
      const current = counts.get(type) || { quantity: 0, names: [] };
      current.quantity += Math.max(1, Number(entry?.quantity) || 1);
      if (name && !current.names.includes(name)) current.names.push(name);
      counts.set(type, current);
    }

    const fallbackCount = Math.max(0, Number(item?.deviceCount || item?.acCount) || 0);
    if (!counts.size && fallbackCount > 0) {
      counts.set("split", { quantity: fallbackCount, names: [] });
    }

    return Array.from(counts.entries()).map(([type, detail], index) => ({
      id: `device-${index}-${type}`,
      type,
      name: detail.names.join(" | "),
      quantity: Math.max(1, Number(detail.quantity) || 1),
    }));
  }

  function resolvePrimaryAcType(item = {}, serviceItems = [], fallback = "split") {
    const deviceText = serviceItems
      .map((entry) => [entry?.name, entry?.description, entry?.type].filter(Boolean).join(" "))
      .join(" ");
    const rawText = [
      item?.devRaw,
      item?.devicesText,
      item?.acType,
      item?.ac_type,
      item?.orderType,
    ].filter(Boolean).join(" ");
    return detectAcTypeFromDeviceName(`${deviceText} ${rawText}`) || fallback;
  }

  function upsertDesktopSyncNoteLine(notes = "", label = "", value = "") {
    const escaped = String(label || "").replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const pattern = new RegExp(`^${escaped}\\s*:`, "i");
    const lines = String(notes || "")
      .split(/\n+/)
      .map((line) => String(line || "").trim())
      .filter(Boolean)
      .filter((line) => !pattern.test(line));
    const normalized = String(value || "").trim();
    if (normalized) {
      lines.push(`${label}: ${normalized}`);
    }
    return lines.join("\n");
  }

  function buildDesktopSyncNotes(item = {}, zamilStatus = "") {
    let notes = String(item?.notes || "").trim();
    const statusText = String(zamilStatus || "").trim();
    if (statusText) {
      notes = upsertDesktopSyncNoteLine(notes, "Zamil status", statusText);
    }
    const installationDate = String(item?.installationDate || item?.installation_date || item?.taskDate || "").trim();
    const pickupDate = String(item?.pickupDate || item?.pickup_date || "").trim();
    const orderDate = String(item?.orderDate || item?.order_date || "").trim();
    const techId = String(item?.techId || item?.tech_id || item?.technicianCode || item?.technician_code || "").trim();
    const technicianName = String(item?.technician || item?.technicianName || item?.technician_name || "").trim();
    const chatLog = String(item?.chatLog || item?.chat_log || "").trim();
    if (installationDate) {
      notes = upsertDesktopSyncNoteLine(notes, "Installation date", installationDate);
    }
    if (pickupDate) {
      notes = upsertDesktopSyncNoteLine(notes, "Pickup date", pickupDate);
    }
    if (orderDate) {
      notes = upsertDesktopSyncNoteLine(notes, "Order date", orderDate);
    }
    if (techId) {
      notes = upsertDesktopSyncNoteLine(notes, "Tech ID", techId);
    }
    if (technicianName) {
      notes = upsertDesktopSyncNoteLine(notes, "Technician", technicianName);
    }
    if (chatLog) {
      notes = upsertDesktopSyncNoteLine(notes, "Chat Log", chatLog);
    }
    return notes;
  }

  function mergeDesktopSyncNotes(existingNotes = "", item = {}, zamilStatus = "") {
    let notes = String(existingNotes || "").trim();
    const statusText = String(zamilStatus || "").trim();
    if (statusText) {
      notes = upsertDesktopSyncNoteLine(notes, "Zamil status", statusText);
    }
    const installationDate = String(item?.installationDate || item?.installation_date || item?.taskDate || "").trim();
    const pickupDate = String(item?.pickupDate || item?.pickup_date || "").trim();
    const orderDate = String(item?.orderDate || item?.order_date || "").trim();
    const techId = String(item?.techId || item?.tech_id || item?.technicianCode || item?.technician_code || "").trim();
    const technicianName = String(item?.technician || item?.technicianName || item?.technician_name || "").trim();
    const chatLog = String(item?.chatLog || item?.chat_log || "").trim();
    if (installationDate) {
      notes = upsertDesktopSyncNoteLine(notes, "Installation date", installationDate);
    }
    if (pickupDate) {
      notes = upsertDesktopSyncNoteLine(notes, "Pickup date", pickupDate);
    }
    if (orderDate) {
      notes = upsertDesktopSyncNoteLine(notes, "Order date", orderDate);
    }
    if (techId) {
      notes = upsertDesktopSyncNoteLine(notes, "Tech ID", techId);
    }
    if (technicianName) {
      notes = upsertDesktopSyncNoteLine(notes, "Technician", technicianName);
    }
    if (chatLog) {
      notes = upsertDesktopSyncNoteLine(notes, "Chat Log", chatLog);
    }
    return notes;
  }

  async function readTechnicianByServerId(env, technicianId) {
    const numericId = Number(technicianId || 0);
    if (!Number.isInteger(numericId) || numericId <= 0) {
      return null;
    }
    const row = await serviceOrderStore(env).getTechnicianById(numericId);
    if (!row) {
      return null;
    }
    return {
      id: Number(row.id),
      userId: Number(row.user_id || 0),
      name: String(row.name || "").trim(),
    };
  }

  async function resolveDesktopSyncAssignment(env, item = {}, options = {}) {
    const district = String(item?.district || "").trim();
    const city = String(item?.city || "").trim();
    const zamilStatus = String(item?.zamilStatus || item?.zamil_status || item?.status || "").trim();
    const notes = buildDesktopSyncNotes(item, zamilStatus);
    if (env.ASSIGNMENT_POLICY_HTTP_ENABLED === "true") {
      return {district,city,notes,technician:null,assignmentSource:"",assignmentAuditEntry:null};
    }
    const explicitTechnicianId = Number(item?.technicianId || item?.technician_id || 0);

    if (Number.isInteger(explicitTechnicianId) && explicitTechnicianId > 0) {
      const technician = await readTechnicianByServerId(env, explicitTechnicianId);
      if (technician) {
        return {
          district,
          city,
          notes,
          technician,
          assignmentSource: "desktop_sync",
          assignmentAuditEntry: {
            type: "assignment",
            actor: "desktop_sync",
            source: "desktop_sync",
            autoAssigned: false,
            technicianId: technician.id,
            technicianName: technician.name,
            createdAt: new Date().toISOString(),
            message: `تم تعيين ${technician.name || "الفني"} من مزامنة سطح المكتب.`,
          },
        };
      }
    }

    if (
      typeof resolveImportedTechnicianTarget !== "function"
      || typeof readTechnicianExcelCodeLookup !== "function"
      || typeof readTechnicianAutoAssignmentContext !== "function"
    ) {
      return { district, city, notes, technician: null, assignmentSource: "", assignmentAuditEntry: null };
    }

    const technicianCodeLookup = options.technicianCodeLookup || await readTechnicianExcelCodeLookup(env);
    let autoAssignmentContext = options.autoAssignmentContext;
    if (!autoAssignmentContext) {
      const areaClusters = options.areaClusters || await readInternalAreaClusters(env);
      autoAssignmentContext = await readTechnicianAutoAssignmentContext(env, areaClusters, [{ city, district }]);
      options.autoAssignmentContext = autoAssignmentContext;
      options.areaClusters = areaClusters;
      options.technicianCodeLookup = technicianCodeLookup;
    }

    const assignmentTarget = resolveImportedTechnicianTarget(
      {
        city,
        district,
        notes,
        techId: String(item?.techId || item?.tech_id || item?.technicianCode || item?.technician_code || item?.technician || "").trim(),
        requestNumber: String(item?.soId || item?.externalOrderId || "").trim(),
      },
      {
        technicianCodeLookup,
        autoAssignmentContext,
        allowExcelCodeAssignment: true,
        allowCoverageFallback: true,
      }
    );
    const technician = assignmentTarget.technician;
    const assignmentAuditEntry =
      typeof buildImportedAssignmentAuditEntry === "function"
        ? buildImportedAssignmentAuditEntry(
            { city, district, notes, techId: String(item?.techId || item?.technicianCode || item?.technician || "").trim() },
            technician,
            assignmentTarget.source,
            assignmentTarget.assignmentMatch
          )
        : null;

    return {
      district,
      city,
      notes,
      technician,
      assignmentSource: assignmentTarget.source || "",
      assignmentAuditEntry,
      autoAssignmentContext,
      technicianCodeLookup,
    };
  }

  async function notifyTechnicianAboutDesktopAssignment(env, technician, order, message, kind = "assignment") {
    const technicianUserId = Number(technician?.userId || 0);
    if (!technicianUserId || typeof createNotification !== "function") {
      return;
    }
    const body =
      typeof buildTechnicianTaskNotificationBody === "function"
        ? await buildTechnicianTaskNotificationBody(env, technician.id, message)
        : message;
    await createNotification(
      env,
      technicianUserId,
      "Task automatically assigned",
      body,
      kind,
      Number(order?.id || 0),
      "technician"
    );
  }

  async function applyDesktopSyncAssignmentToExistingOrder(env, order, item, user, options = {}) {
    if (Number(order?.technician_id || 0) > 0) {
      return { assigned: false, reason: "already_assigned" };
    }

    if (env.ASSIGNMENT_POLICY_HTTP_ENABLED === "true") {
      if (typeof assignPersistedOrderByPolicy !== "function") throw new Error("Assignment policy intake required");
      const assignmentResult = await assignPersistedOrderByPolicy(env, {
        orderId:Number(order.id),actor:user,source:{kind:"desktop"},
      });
      return {assigned:assignmentResult.action === "assigned",assignmentSource:"assignment_policy",assignmentResult};
    }

    const assignment = await resolveDesktopSyncAssignment(env, item, options);
    if (!assignment.technician?.id) {
      return { assigned: false, reason: "no_match" };
    }

    const baseAuditLog = normalizeAuditLogEntries(parseJsonArray(order.audit_log_json));
    const nextAuditLog = normalizeAuditLogEntries([
      ...baseAuditLog,
      ...(assignment.assignmentAuditEntry ? [assignment.assignmentAuditEntry] : []),
    ]);

    const assigned = await serviceOrderStore(env).updateById(
      Number(order.id),
      {
        technician_id: Number(assignment.technician.id),
        audit_log_json: nextAuditLog,
      },
      { onlyIfUnassigned: true }
    );
    if (!assigned) {
      return { assigned: false, reason: "already_assigned" };
    }

    if (typeof registerAutoAssignedOrderLoad === "function" && assignment.autoAssignmentContext) {
      registerAutoAssignedOrderLoad(assignment.autoAssignmentContext, {
        city: assignment.city || order.city,
        district: assignment.district || order.district,
        scheduledDate: order.scheduled_date || order.scheduledDate,
        preferredDate: order.preferred_date || order.preferredDate,
        createdAt: order.created_at || order.createdAt,
        acCount: order.ac_count || order.acCount,
      }, assignment.technician.id);
    }

    await notifyTechnicianAboutDesktopAssignment(
      env,
      assignment.technician,
      order,
      `Task ${order.request_number || order.id} was automatically assigned to you by desktop synchronization.`
    );

    return {
      assigned: true,
      technicianId: Number(assignment.technician.id),
      assignmentSource: assignment.assignmentSource || "",
    };
  }

  async function createServiceOrderFromDesktopSync(env, item, status, user, options = {}) {
    const now = new Date().toISOString();
    const soId = resolveBatchOrderReference(item, "soId");
    if (!soId) {
      throw new Error("missing_so_id");
    }
    const providerFields = normalizeProviderSyncFields(item);
    const installationDate = String(item?.installationDate || item?.installation_date || item?.taskDate || "").trim();
    const pickupDate = String(item?.pickupDate || item?.pickup_date || "").trim();
    const orderDate = String(item?.orderDate || item?.order_date || "").trim();
    const scheduledDate = installationDate || pickupDate || "";
    const preferredDate = installationDate || pickupDate || "";
    const nextServiceItems = normalizeDesktopDevices(item);
    const nextAcType = resolvePrimaryAcType(item, nextServiceItems);
    const inferredDeviceCount = nextServiceItems.reduce((sum, entry) => sum + (Number(entry?.quantity) || 1), 0);
    const deviceCount = Math.max(0, Number(item?.deviceCount ?? item?.acCount ?? inferredDeviceCount) || inferredDeviceCount);
    const customerName = String(item?.customer || item?.customerName || "").trim() || "عميل غير محدد";
    const phone = String(item?.phone || "").trim();
    const address = String(item?.address || "").trim();
    const providerId = providerFields.providerId || String(options.exportProvider || SOURCE_COMPANIES.ZAMIL).trim();
    const importSource = providerFields.importSource || INPUT_METHODS.DESKTOP_SYNC;
    const externalOrderId = providerFields.externalOrderId || soId;
    const externalWorkOrderId = providerFields.externalWorkOrderId || resolveBatchOrderReference(item, "woId");
    if(providerId==='zamil'&&capturedZamilSource(env)) {
      const assignment=options.skipAssignment?null:await resolveDesktopSyncAssignment(env,item,options);
      const result=await capturedZamilSource(env).ingest({workOrderId:externalWorkOrderId,actor:user,importSource,
        technicianId:assignment?.technician?.id||null});
      return {id:Number(result.order.id),status:result.order.status,assigned:Boolean(result.order.technician_id),assignmentSource:assignment?.assignmentSource||''};
    }
    const returnFields = resolveReturnFieldsFromSyncItem(item, status);
    const zamilStatus = returnFields.zamilStatus || String(item?.zamilStatus || item?.zamil_status || item?.status || "").trim();
    const assignment = options.skipAssignment
      ? {
          district: String(item?.district || "").trim(),
          city: String(item?.city || "").trim(),
          notes: buildDesktopSyncNotes(item, zamilStatus),
          technician: null,
          assignmentSource: "",
          assignmentAuditEntry: null,
        }
      : await resolveDesktopSyncAssignment(env, item, options);
    const city = String(assignment.city || item?.city || "").trim();
    const district = String(assignment.district || item?.district || "").trim();
    const notes = String(assignment.notes || buildDesktopSyncNotes(item, zamilStatus)).trim();
    const linkedTechnicianId = Number(assignment.technician?.id || 0) || null;
    const auditLog = normalizeAuditLogEntries([
      {
        type: "created",
        actor: "desktop_sync",
        source: options.batchSource || "desktop-zamil-sync",
        message: `تم إنشاء الطلب ${soId} من مزامنة زامل في سطح المكتب.`,
        siteStatus: status,
        zamilStatus,
        providerId,
        importSource,
        externalOrderId,
        externalWorkOrderId,
        installationDate,
        pickupDate,
        orderDate,
        createdAt: now,
        user: user?.email || user?.role || "",
      },
      ...(assignment.assignmentAuditEntry ? [assignment.assignmentAuditEntry] : []),
    ]);

    let cityResolution = null;
    if (env.ASSIGNMENT_POLICY_HTTP_ENABLED === "true") {
      const cityResolver = options.assignmentCityResolver || createAssignmentCityResolver((await getDatabase(env).referenceCatalogs.listActive()).cities);
      cityResolution = cityResolver.resolveOrder({city,cityCode:item?.cityCode || item?.city_code});
    }
    const { id: createdId } = await serviceOrderStore(env).create({
      ...(cityResolution ? {city_code:cityResolution.action === "resolved" ? cityResolution.cityCode : null} : {}),
      customer_name: customerName,
      request_number: soId,
      phone,
      secondary_phone: "",
      whatsapp_phone: phone,
      district,
      city,
      address,
      address_text: address,
      landmark: "",
      map_link: "",
      ac_type: nextAcType,
      service_category: "internal_request",
      standard_duration_minutes: 120,
      work_type: "Installation",
      ac_count: deviceCount,
      status,
      priority: "normal",
      delivery_type: "scheduled",
      preferred_date: preferredDate,
      preferred_time: "",
      scheduled_date: scheduledDate,
      scheduled_time: "",
      coordination_note: "",
      source: options.batchSource || "desktop-zamil-sync",
      notes,
      customer_action: "none",
      reschedule_reason: "",
      cancellation_reason: "",
      canceled_at: status === "canceled" ? now : null,
      completed_at: status === "completed" ? now : null,
      technician_id: linkedTechnicianId,
      copper_meters: 0,
      base_included: false,
      extras_total: 0,
      service_items_json: nextServiceItems,
      audit_log_json: auditLog,
      provider_id: providerId,
      import_source: importSource,
      external_order_id: externalOrderId,
      external_work_order_id: externalWorkOrderId,
      zamil_status: zamilStatus,
      return_phase: returnFields.returnPhase,
      return_started_at: returnFields.returnStartedAt,
      return_deadline: returnFields.returnPhase === "none" ? "" : returnDeadlineValue(returnFields.returnDeadline, returnFields.returnStartedAt || now),
      return_source: returnFields.returnSource,
      created_by_user_id: Number(user?.sub || 0) || null,
    });
    if (createdId && typeof notifyOperationsManagersAboutNewOrder === "function") {
      await notifyOperationsManagersAboutNewOrder(
        env,
        {
          requestNumber: soId,
          customerName,
          preferredDate: scheduledDate,
          deliveryType: "scheduled",
          city,
          district,
        },
        createdId
      );
    }
    if (linkedTechnicianId && assignment.technician) {
      if (typeof registerAutoAssignedOrderLoad === "function" && assignment.autoAssignmentContext) {
        registerAutoAssignedOrderLoad(assignment.autoAssignmentContext, {
          city,
          district,
          scheduledDate,
          preferredDate,
          acCount: deviceCount,
        }, linkedTechnicianId);
      }
      await notifyTechnicianAboutDesktopAssignment(
        env,
        assignment.technician,
        { id: createdId, request_number: soId },
        `Task SO ID ${soId} was automatically assigned to you by desktop synchronization.`,
        "task_received"
      );
    }

    return {
      id: createdId,
      assigned: Boolean(linkedTechnicianId),
      assignmentSource: assignment.assignmentSource || "",
    };
  }

  async function updateServiceOrderStatusBatch(request, env) {
    const user = await requireRoles(request, env, ["admin", "operations_manager"]);
    if (!user) {
      return json({ message: "Admin or operations manager access required" }, 401, request, env);
    }

    const body = await readJson(request);
    const orders = Array.isArray(body.orders) ? body.orders : [];
    if (!orders.length) {
      return json({ message: "No orders supplied", updated: 0, skipped: 0, missing: [] }, 400, request, env);
    }

    const matchBy = String(body?.matchBy || "soId").trim();
    const secondaryMatchBy = String(body?.secondaryMatchBy || "").trim();
    const batchSource = resolveBatchSyncSource(body);
    const exportProvider = String(body?.exportProvider || "").trim();

    const report = {
      received: orders.length,
      matchBy,
      source: batchSource,
      exportProvider,
      secondaryMatchBy,
      updated: 0,
      created: 0,
      assigned: 0,
      matched: 0,
      unchanged: 0,
      skipped: 0,
      notFound: [],
      duplicate: 0,
      failed: [],
      items: [],
    };

    const desktopBatch = isDesktopZamilSyncSource(batchSource);
    const assignmentOptions = {};
    if (desktopBatch && env.ASSIGNMENT_POLICY_HTTP_ENABLED === "true") {
      assignmentOptions.assignmentCityResolver = createAssignmentCityResolver((await getDatabase(env).referenceCatalogs.listActive()).cities);
    }
    if (desktopBatch && env.ASSIGNMENT_POLICY_HTTP_ENABLED !== "true" && typeof readTechnicianExcelCodeLookup === "function") {
      assignmentOptions.technicianCodeLookup = await readTechnicianExcelCodeLookup(env);
      assignmentOptions.areaClusters = await readInternalAreaClusters(env);
    }

    async function finalizeDesktopSyncAssignment(orderId, item) {
      if (!desktopBatch || !orderId) {
        return null;
      }
      const refreshed = await serviceOrderStore(env).getById(Number(orderId));
      if (!refreshed) {
        return null;
      }
      try {
        return await applyDesktopSyncAssignmentToExistingOrder(env, refreshed, item, user, assignmentOptions);
      } catch (error) {
        if (env.ASSIGNMENT_POLICY_HTTP_ENABLED !== "true") throw error;
        return {assigned:false,assignmentSource:"assignment_policy",assignmentResult:{
          action:"error",orderId:Number(orderId),sourceSaved:true,evidenceSaved:false,
          reasonCodes:["ASSIGNMENT_POLICY_UNAVAILABLE"],retryable:true,
        }};
      }
    }

    for (const item of orders) {
      const reference = resolveBatchOrderReference(item, matchBy);
      const requestedStatus = normalizeMobileStatus(item);
      if (!reference) {
        report.skipped += 1;
        report.failed.push({ reference: "", reason: "missing_reference" });
        continue;
      }
      if (!requestedStatus) {
        report.skipped += 1;
        report.failed.push({
          reference,
          reason: "unsupported_status",
          status: item?.status || "",
          siteStatus: item?.siteStatus || "",
          zamilStatus: item?.zamilStatus || "",
        });
        continue;
      }

      const order = await findServiceOrderByMobileReference(env, reference, matchBy)
        || (secondaryMatchBy ? await findServiceOrderByMobileReference(env, resolveBatchOrderReference(item, secondaryMatchBy), secondaryMatchBy) : null);
      if (!order) {
        try {
          const createResult = await createServiceOrderFromDesktopSync(env, item, requestedStatus, user, {
            batchSource,
            exportProvider,
            ...assignmentOptions,
          });
          const createdId = Number(createResult?.id || 0);
          report.created += 1;
          report.matched += 1;
          const assignResult = createResult?.assigned
            ? createResult
            : await finalizeDesktopSyncAssignment(createdId, item);
          if (assignResult?.assigned) {
            report.assigned += 1;
          }
          report.items.push({
            reference,
            id: createdId,
            status: createResult.status||requestedStatus,
            providerId: normalizeProviderSyncFields(item).providerId,
            result: assignResult?.assigned ? "created_assigned" : "created",
            assigned: assignResult?.assigned === true,
            assignmentSource: assignResult?.assignmentSource || "",
            ...(assignResult?.assignmentResult ? {assignmentResult:assignResult.assignmentResult} : {}),
          });
          continue;
        } catch (error) {
          report.notFound.push({
            soId: resolveBatchOrderReference(item, "soId"),
            woId: resolveBatchOrderReference(item, "woId"),
            status: item?.zamilStatus || item?.status || "",
            reason: error?.message || "not_found",
          });
          continue;
        }
      }

      try {
        const changed = await applyStatusUpdateFromMobile(env, order, requestedStatus, item, user, {
          batchSource,
          exportProvider,
          matchBy,
          assignmentCityResolver: assignmentOptions.assignmentCityResolver,
        });
        const assignResult = await finalizeDesktopSyncAssignment(order.id, item);
        const persistedStatus=capturedZamilSource(env)&&isZamilProviderOrder(order)
          ?(await serviceOrderStore(env).getById(order.id))?.status||order.status:requestedStatus;
        if (assignResult?.assigned) {
          report.assigned += 1;
        }
        if (!changed) {
          report.unchanged += 1;
          report.matched += 1;
          report.items.push({
            reference,
            id: order.id,
            status: persistedStatus,
            providerId: normalizeProviderSyncFields(item).providerId,
            result: assignResult?.assigned ? "assigned" : "unchanged",
            assigned: assignResult?.assigned === true,
            assignmentSource: assignResult?.assignmentSource || "",
            ...(assignResult?.assignmentResult ? {assignmentResult:assignResult.assignmentResult} : {}),
          });
          continue;
        }
        report.updated += 1;
        report.matched += 1;
        report.items.push({
          reference,
          id: order.id,
          oldStatus: order.status,
          status: persistedStatus,
          providerId: normalizeProviderSyncFields(item).providerId,
          result: assignResult?.assigned ? "updated_assigned" : "updated",
          assigned: assignResult?.assigned === true,
          assignmentSource: assignResult?.assignmentSource || "",
          ...(assignResult?.assignmentResult ? {assignmentResult:assignResult.assignmentResult} : {}),
        });
      } catch (error) {
        report.skipped += 1;
        report.failed.push({ reference, id: order.id, reason: error?.message || "update_failed" });
      }
    }

    try {
      await maybeNotifyOperationsManagersAboutReturnOverdue(env);
    } catch (error) {
      console.error("Return overdue notification failed", error);
    }

    return json({
      message: `تم استلام ${report.received}، تم تحديث ${report.updated + report.created}، غير موجود ${report.notFound.length}`,
      ...report,
      notFoundCount: report.notFound.length,
    }, 200, request, env);
  }

  async function syncServiceOrdersFromAndroid(request, env) {
    const user = await requireRoles(request, env, ["admin", "operations_manager"]);
    if (!user) {
      return json({ message: "Admin or operations manager access required" }, 401, request, env);
    }

    const body = await readJson(request);
    const orders = Array.isArray(body.orders) ? body.orders : [];
    if (!orders.length) {
      return json({ message: "No orders supplied", created: 0, updated: 0, unchanged: 0, skipped: 0, failed: [] }, 400, request, env);
    }

    const policyMode = env.ASSIGNMENT_POLICY_HTTP_ENABLED === "true";
    const assignmentOptions = policyMode ? {
      cityResolver:createAssignmentCityResolver((await getDatabase(env).referenceCatalogs.listActive()).cities),
    } : {};
    async function finalizePolicyAssignment(orderId) {
      if (!policyMode) return {};
      try {
        if (typeof assignPersistedOrderByPolicy !== "function") throw new Error("Assignment policy intake required");
        const assignmentResult = await assignPersistedOrderByPolicy(env, {orderId:Number(orderId),actor:user,source:{kind:"android"}});
        return {assignmentResult};
      } catch {
        return {assignmentResult:{action:"error",orderId:Number(orderId),sourceSaved:true,evidenceSaved:false,
          reasonCodes:["ASSIGNMENT_POLICY_UNAVAILABLE"],retryable:true}};
      }
    }
    const report = {
      received: orders.length,
      created: 0,
      updated: 0,
      unchanged: 0,
      ...(policyMode ? {assigned:0} : {}),
      skipped: 0,
      failed: [],
      items: [],
    };

    const seenWorkOrderIds = new Set();
    for (const rawItem of orders) {
      try {
        const item = normalizeAndroidOrderForSync(rawItem, policyMode);
        if (!item.woId) {
          report.skipped += 1;
          report.failed.push({ soId: item.soId, woId: "", reason: "missing_wo_id" });
          continue;
        }

        if (item.assignmentFactsError) {
          report.skipped += 1;
          report.failed.push({soId:item.soId,woId:item.woId,reason:item.assignmentFactsError});
          continue;
        }

        const workOrderKey = normalizeExternalSoId(item.woId);
        if (seenWorkOrderIds.has(workOrderKey)) {
          report.skipped += 1;
          report.failed.push({ soId: item.soId, woId: item.woId, reason: "duplicate_wo_id_in_batch" });
          continue;
        }
        seenWorkOrderIds.add(workOrderKey);

        const existing = await findServiceOrderByAndroidWorkOrderId(env, item.woId);
        if (existing) {
          const changed = await updateServiceOrderFromAndroid(env, existing, item, user, assignmentOptions);
          const assignment = await finalizePolicyAssignment(existing.id);
          const persistedStatus=capturedZamilSource(env)&&isZamilProviderOrder(existing)
            ?(await serviceOrderStore(env).getById(existing.id))?.status||existing.status:item.status;
          if (assignment.assignmentResult?.action === "assigned") report.assigned += 1;
          if (changed) {
            report.updated += 1;
            report.items.push({ soId: item.soId, woId: item.woId, id: Number(existing.id), status: persistedStatus, result: "updated", matchKey: "woId", ...assignment });
          } else {
            report.unchanged += 1;
            report.items.push({ soId: item.soId, woId: item.woId, id: Number(existing.id), status: persistedStatus, result: "unchanged", matchKey: "woId", ...assignment });
          }
          continue;
        }

        const orderId = await createServiceOrderFromAndroid(env, item, user, assignmentOptions);
        const assignment = await finalizePolicyAssignment(orderId);
        const persistedStatus=capturedZamilSource(env)&&String(item.providerId||'zamil').toLowerCase()==='zamil'
          ?(await serviceOrderStore(env).getById(orderId))?.status||item.status:item.status;
        if (assignment.assignmentResult?.action === "assigned") report.assigned += 1;
        report.created += 1;
        report.items.push({ soId: item.soId, woId: item.woId, id: orderId, status: persistedStatus, result: "created", matchKey: "woId", ...assignment });
      } catch (error) {
        report.skipped += 1;
        const fallbackSoId = String(rawItem?.soId || rawItem?.requestNumber || "").trim();
        const fallbackWoId = String(rawItem?.woId || rawItem?.externalWorkOrderId || rawItem?.external_work_order_id || "").trim();
        report.failed.push({ soId: fallbackSoId, woId: fallbackWoId, reason: error?.message || "sync_failed" });
      }
    }

    const successCount = report.created + report.updated + report.unchanged;
    const statusCode = successCount > 0 ? 200 : 400;
    return json({
      message: successCount > 0
        ? "Android order sync processed"
        : "Android order sync failed for all orders",
      ...report,
      successCount,
    }, statusCode, request, env);
  }

  const PROVIDER_SYNC_LOOKUP_CHUNK_SIZE = 50;
  const PROVIDER_SYNC_RESPONSE_ITEM_LIMIT = 1000;
  const PROVIDER_SYNC_MAX_ORDERS = 1000;
  const PROVIDER_SYNC_MAX_ACTUAL_UPSERT_ORDERS = 25;

  function nowMs() {
    return Date.now();
  }

  function elapsedMs(startedAt) {
    return Math.max(0, Math.round(nowMs() - startedAt));
  }

  function appendProviderSyncResponseItem(items, totalItems, item) {
    const nextTotal = totalItems + 1;
    if (items.length < PROVIDER_SYNC_RESPONSE_ITEM_LIMIT) {
      items.push(item);
    }
    return nextTotal;
  }

  function normalizeProviderSyncMode(value) {
    return String(value || "").trim().toLowerCase() === "upsert" ? "upsert" : "updateOnly";
  }

  async function providerSyncOrders(request, env) {
    const startedAt = nowMs();
    const timingMs = {
      validation: 0,
      lookup: 0,
      processing: 0,
      total: 0,
    };

    if (!hasValidProviderSyncToken(request, env)) {
      return json({ message: "Unauthorized" }, 401, request, env);
    }

    const validationStartedAt = nowMs();
    const body = await readJson(request);
    const providerId = String(body?.providerId || "").trim();
    const source = String(body?.source || "").trim();
    const dryRun = body?.dryRun !== false;
    const mode = normalizeProviderSyncMode(body?.mode);
    const orders = Array.isArray(body?.orders) ? body.orders : null;

    if (!providerId) {
      return json({ message: "providerId is required" }, 400, request, env);
    }
    if (!source) {
      return json({ message: "source is required" }, 400, request, env);
    }
    if (!Array.isArray(orders)) {
      return json({ message: "orders must be an array" }, 400, request, env);
    }
    if (orders.length > PROVIDER_SYNC_MAX_ORDERS) {
      return json(
        {
          message: `orders exceeds the maximum batch size of ${PROVIDER_SYNC_MAX_ORDERS}`,
          maxOrders: PROVIDER_SYNC_MAX_ORDERS,
          received: orders.length,
        },
        413,
        request,
        env
      );
    }
    if (!dryRun && mode === "upsert" && orders.length > PROVIDER_SYNC_MAX_ACTUAL_UPSERT_ORDERS) {
      return json(
        {
          message: `actual upsert batch exceeds the maximum size of ${PROVIDER_SYNC_MAX_ACTUAL_UPSERT_ORDERS}`,
          maxOrders: PROVIDER_SYNC_MAX_ACTUAL_UPSERT_ORDERS,
          received: orders.length,
          dryRun,
          mode,
        },
        413,
        request,
        env
      );
    }

    const summary = {
      received: orders.length,
      inserted: 0,
      updated: 0,
      skipped: 0,
      failed: 0,
    };
    const items = [];
    let totalItems = 0;
    const actor = { role: USER_ROLES.PROVIDER_SYNC, email: source };
    const normalizedItems = [];
    const seenRequestKeys = new Set();

    for (const rawItem of orders) {
      const item = normalizeProviderSyncOrderItem(rawItem, { providerId, source });
      if (!item.externalOrderId && !item.externalWorkOrderId) {
        summary.failed += 1;
        totalItems = appendProviderSyncResponseItem(items, totalItems, {
          externalOrderId: "",
          externalWorkOrderId: "",
          action: "failed",
          success: false,
          message: "externalOrderId or externalWorkOrderId is required.",
        });
        continue;
      }

      const requestKey = getProviderSyncRequestKey(item);
      if (seenRequestKeys.has(requestKey)) {
        summary.skipped += 1;
        totalItems = appendProviderSyncResponseItem(items, totalItems, {
          externalOrderId: item.externalOrderId,
          externalWorkOrderId: item.externalWorkOrderId,
          action: "skipped_duplicate",
          success: true,
          message: "Duplicate order reference in the same request. First occurrence was processed.",
        });
        continue;
      }

      seenRequestKeys.add(requestKey);
      normalizedItems.push(item);
    }
    timingMs.validation = elapsedMs(validationStartedAt);

    const lookupStartedAt = nowMs();
    const matchIndex = await buildProviderSyncMatchIndex(env, providerId, normalizedItems);
    timingMs.lookup = elapsedMs(lookupStartedAt);

    const processingStartedAt = nowMs();
    for (const item of normalizedItems) {
      try {
        const match = resolveProviderSyncMatch(matchIndex, item);
        if (match.conflict) {
          summary.failed += 1;
          totalItems = appendProviderSyncResponseItem(items, totalItems, {
            externalOrderId: item.externalOrderId,
            externalWorkOrderId: item.externalWorkOrderId,
            action: "failed",
            success: false,
            message: "Multiple matching orders found. Manual review required.",
          });
          continue;
        }

        if (match.order && ["completed", "canceled", "cancelled"].includes(String(match.order.status || "").trim().toLowerCase())) {
          summary.skipped += 1;
          totalItems = appendProviderSyncResponseItem(items, totalItems, {
            externalOrderId: item.externalOrderId,
            externalWorkOrderId: item.externalWorkOrderId,
            action: dryRun ? "would_skip_closed" : "skipped_closed",
            success: true,
            message: "Closed order retained. No provider snapshot changes applied.",
          });
          continue;
        }

        if (dryRun) {
          if (match.order) {
            summary.updated += 1;
            totalItems = appendProviderSyncResponseItem(items, totalItems, {
              externalOrderId: item.externalOrderId,
              externalWorkOrderId: item.externalWorkOrderId,
              action: "would_update",
              success: true,
              message: "Dry run only. No data saved.",
            });
          } else if (mode === "upsert") {
            summary.inserted += 1;
            totalItems = appendProviderSyncResponseItem(items, totalItems, {
              externalOrderId: item.externalOrderId,
              externalWorkOrderId: item.externalWorkOrderId,
              action: "would_insert",
              success: true,
              message: "Dry run only. No data saved.",
            });
          } else {
            summary.skipped += 1;
            totalItems = appendProviderSyncResponseItem(items, totalItems, {
              externalOrderId: item.externalOrderId,
              externalWorkOrderId: item.externalWorkOrderId,
              action: "would_skip_missing",
              success: true,
              message: "Update-only mode. No matching order found; no data would be saved.",
            });
          }
          continue;
        }

        if (match.order) {
          const changed = await updateServiceOrderFromProviderSync(env, match.order, item, actor);
          if (changed) {
            summary.updated += 1;
          } else {
            summary.skipped += 1;
          }
          totalItems = appendProviderSyncResponseItem(items, totalItems, {
            externalOrderId: item.externalOrderId,
            externalWorkOrderId: item.externalWorkOrderId,
            action: changed ? "updated" : "skipped",
            success: true,
            message: changed ? "Order updated." : "Order already up to date.",
          });
          continue;
        }

        if (mode !== "upsert") {
          summary.skipped += 1;
          totalItems = appendProviderSyncResponseItem(items, totalItems, {
            externalOrderId: item.externalOrderId,
            externalWorkOrderId: item.externalWorkOrderId,
            action: "skipped_missing",
            success: true,
            message: "Update-only mode. No matching order found; no data saved.",
          });
          continue;
        }

        await createServiceOrderFromDesktopSync(env, item, item.siteStatus, actor, {
          batchSource: source,
          exportProvider: providerId,
          skipAssignment: true,
        });
        summary.inserted += 1;
        totalItems = appendProviderSyncResponseItem(items, totalItems, {
          externalOrderId: item.externalOrderId,
          externalWorkOrderId: item.externalWorkOrderId,
          action: "inserted",
          success: true,
          message: "Order inserted.",
        });
      } catch (error) {
        summary.failed += 1;
        totalItems = appendProviderSyncResponseItem(items, totalItems, {
          externalOrderId: item.externalOrderId,
          externalWorkOrderId: item.externalWorkOrderId,
          action: "failed",
          success: false,
          message: error?.message || "Provider sync failed.",
        });
      }
    }
    timingMs.processing = elapsedMs(processingStartedAt);
    timingMs.total = elapsedMs(startedAt);

    return json(
      {
        success: summary.failed === 0,
        dryRun,
        mode,
        providerId,
        source,
        summary,
        items,
        itemsTruncated: totalItems > PROVIDER_SYNC_RESPONSE_ITEM_LIMIT,
        itemsReturned: items.length,
        timingMs,
      },
      200,
      request,
      env
    );
  }

  function normalizeProviderSyncOrderItem(rawItem = {}, requestFields = {}) {
    const externalOrderId = normalizeExternalSoId(rawItem?.externalOrderId || rawItem?.external_order_id || rawItem?.soId || "");
    const externalWorkOrderId = String(
      rawItem?.externalWorkOrderId || rawItem?.external_work_order_id || rawItem?.woId || rawItem?.zamilWorkOrderId || ""
    ).trim();
    const rawStatus = String(rawItem?.status || "").trim();
    const zamilStatus = String(rawItem?.zamilStatus || rawItem?.zamil_status || rawStatus || "").trim();
    const status = normalizeSiteOperationalStatus(rawStatus) || normalizeZamilStatusForSite(rawStatus) || "pending";
    const inferredDeviceCount = Array.isArray(rawItem?.devices)
      ? rawItem.devices.reduce((sum, entry) => sum + Math.max(1, Number(entry?.quantity) || 1), 0)
      : 0;
    const deviceCount = Math.max(0, Number(rawItem?.deviceCount ?? rawItem?.acCount ?? inferredDeviceCount) || inferredDeviceCount);
    const installationDate = normalizeImportedDateValue(rawItem?.installationDate || rawItem?.installation_date || rawItem?.taskDate || "");
    const pickupDate = normalizeImportedDateValue(rawItem?.pickupDate || rawItem?.pickup_date || "");
    const orderDate = normalizeImportedDateValue(rawItem?.orderDate || rawItem?.order_date || rawItem?.date || "");
    const inferredReturnStartedAt =
      String(rawItem?.returnStartedAt || rawItem?.return_started_at || "").trim()
      || (isZamilOpenReturnStatus(zamilStatus) ? pickupDate || installationDate || orderDate : "");
    const technicianCode = String(
      rawItem?.technicianCode
      || rawItem?.technician_code
      || rawItem?.techId
      || rawItem?.tech_id
      || rawItem?.courierCode
      || rawItem?.courier_code
      || ""
    ).trim();
    const technicianName = String(rawItem?.technician || rawItem?.technicianName || rawItem?.technician_name || "").trim();

    return {
      ...rawItem,
      providerId: requestFields.providerId,
      importSource: requestFields.source,
      source: requestFields.source,
      externalOrderId,
      externalWorkOrderId,
      soId: externalOrderId,
      woId: externalWorkOrderId,
      customerName: String(rawItem?.customerName || rawItem?.customer || "").trim() || "عميل غير محدد",
      phone: String(rawItem?.phone || "").trim(),
      city: String(rawItem?.city || "").trim(),
      district: String(rawItem?.district || "").trim(),
      address: String(rawItem?.address || "").trim(),
      installationDate,
      pickupDate,
      orderDate,
      status: rawStatus,
      siteStatus: status,
      zamilStatus,
      returnStartedAt: inferredReturnStartedAt,
      return_started_at: inferredReturnStartedAt,
      technician: technicianName,
      technicianCode,
      techId: String(rawItem?.techId || rawItem?.tech_id || technicianCode || "").trim(),
      deviceCount,
      acCount: deviceCount,
    };
  }

  function getProviderSyncRequestKey(item = {}) {
    const externalWorkOrderId = String(item.externalWorkOrderId || "").trim().toLowerCase();
    if (externalWorkOrderId) {
      return `wo:${externalWorkOrderId}`;
    }

    const externalOrderId = normalizeExternalSoId(item.externalOrderId || "");
    if (externalOrderId) {
      return `so:${externalOrderId}`;
    }

    return "";
  }

  async function buildProviderSyncMatchIndex(env, providerId, items = []) {
    const externalOrderIds = [
      ...new Set(items.map((item) => normalizeExternalSoId(item.externalOrderId || "")).filter(Boolean)),
    ];
    const externalWorkOrderIds = [
      ...new Set(items.map((item) => String(item.externalWorkOrderId || "").trim()).filter(Boolean)),
    ];
    const byExternalOrderId = new Map();
    const byExternalWorkOrderId = new Map();

    const soRows = await readProviderSyncMatchesBulk(env, providerId, "external_order_id", externalOrderIds);
    for (const row of soRows) {
      addProviderSyncMatch(byExternalOrderId, normalizeExternalSoId(row.external_order_id || ""), row);
    }

    const requestNumberRows = await readProviderSyncMatchesByRequestNumbers(env, externalOrderIds);
    for (const row of requestNumberRows) {
      addProviderSyncMatch(byExternalOrderId, normalizeExternalSoId(row.request_number || ""), row);
    }

    const woRows = await readProviderSyncMatchesBulk(env, providerId, "external_work_order_id", externalWorkOrderIds);
    for (const row of woRows) {
      addProviderSyncMatch(byExternalWorkOrderId, String(row.external_work_order_id || "").trim(), row);
    }

    return {
      byExternalOrderId,
      byExternalWorkOrderId,
    };
  }

  async function readProviderSyncMatchesBulk(env, providerId, column, values = []) {
    const safeColumn = column === "external_work_order_id" ? "external_work_order_id" : "external_order_id";
    const rows = [];

    for (const chunk of chunkArray(values, PROVIDER_SYNC_LOOKUP_CHUNK_SIZE)) {
      if (!chunk.length) {
        continue;
      }

      const { results } = await serviceOrderStore(env).listByFieldValues({
        field: safeColumn,
        values: chunk,
        providerId,
      });

      rows.push(...(results || []));
    }

    return rows;
  }

  async function readProviderSyncMatchesByRequestNumbers(env, requestNumbers = []) {
    const rows = [];

    for (const chunk of chunkArray(requestNumbers, PROVIDER_SYNC_LOOKUP_CHUNK_SIZE)) {
      if (!chunk.length) {
        continue;
      }

      const { results } = await serviceOrderStore(env).listByFieldValues({
        field: "request_number",
        values: chunk,
      });

      rows.push(...(results || []));
    }

    return rows;
  }

  function addProviderSyncMatch(map, key, row) {
    if (!key) {
      return;
    }

    const rows = map.get(key) || [];
    if (!rows.some((existing) => Number(existing.id) === Number(row.id))) {
      rows.push(row);
    }
    map.set(key, rows);
  }

  function resolveProviderSyncMatch(matchIndex, item = {}) {
    const externalOrderId = normalizeExternalSoId(item.externalOrderId || "");
    const externalWorkOrderId = String(item.externalWorkOrderId || "").trim();

    if (externalWorkOrderId) {
      const rows = matchIndex.byExternalWorkOrderId.get(externalWorkOrderId) || [];
      if (rows.length > 1) {
        return { order: null, conflict: true };
      }
      if (rows.length === 1) {
        return { order: rows[0], conflict: false };
      }
    }

    if (externalOrderId) {
      const rows = matchIndex.byExternalOrderId.get(externalOrderId) || [];
      if (rows.length > 1) {
        return { order: null, conflict: true };
      }
      if (rows.length === 1) {
        return { order: rows[0], conflict: false };
      }
    }

    return { order: null, conflict: false };
  }

  function chunkArray(values = [], size = 100) {
    const chunks = [];
    for (let index = 0; index < values.length; index += size) {
      chunks.push(values.slice(index, index + size));
    }
    return chunks;
  }

  async function updateServiceOrderFromProviderSync(env, existing, item, actor = {}) {
    if(item.providerId==='zamil'&&capturedZamilSource(env)) {
      const result=await capturedZamilSource(env).ingest({workOrderId:item.externalWorkOrderId||existing.external_work_order_id,existing,actor});
      return result.action==='updated';
    }
    const status = item.siteStatus || "pending";
    const returnFields = resolveReturnFieldsFromSyncItem(item, status);
    const serviceItems = normalizeDesktopDevices(item);
    const nextAcType = resolvePrimaryAcType(item, serviceItems, String(existing.ac_type || "split"));
    const storedServiceItems = parseJsonArray(existing.service_items_json);
    const storedServiceItemsJson = JSON.stringify(storedServiceItems);
    const nextServiceItemsJson = serviceItems.length ? JSON.stringify(serviceItems) : storedServiceItemsJson;
    // JSONB object-key order is not a content change; array order remains significant.
    const canonicalItems = (items) => JSON.stringify(items, (_key, value) =>
      value && typeof value === "object" && !Array.isArray(value)
        ? Object.fromEntries(Object.entries(value).sort(([left], [right]) => left.localeCompare(right)))
        : value);
    const now = new Date().toISOString();
    const completedAt = status === "completed" ? existing.completed_at || now : null;
    const canceledAt = status === "canceled" ? existing.canceled_at || now : null;
    const nextNotes = mergeDesktopSyncNotes(existing.notes, item, returnFields.zamilStatus || item.zamilStatus);
    const nextScheduledDate = item.installationDate || item.pickupDate || String(existing.scheduled_date || existing.preferred_date || "").trim();
    const nextPreferredDate = item.installationDate || item.pickupDate || String(existing.preferred_date || existing.scheduled_date || "").trim();
    const nextDeviceCount = Number(item.deviceCount ?? existing.ac_count ?? 0) || 0;
    const nextReturnDeadline = returnFields.returnPhase === "none" ? ""
      : returnDeadlineValue(returnFields.returnDeadline, returnFields.returnStartedAt || existing.return_started_at || now);

    const changed =
      String(existing.customer_name || "") !== item.customerName ||
      String(existing.phone || "") !== item.phone ||
      String(existing.whatsapp_phone || "") !== item.phone ||
      String(existing.city || "") !== item.city ||
      String(existing.district || "") !== item.district ||
      String(existing.address_text || "") !== item.address ||
      Number(existing.ac_count || 0) !== nextDeviceCount ||
      String(existing.ac_type || "") !== nextAcType ||
      String(existing.status || "") !== status ||
      String(existing.scheduled_date || "") !== nextScheduledDate ||
      String(existing.preferred_date || "") !== nextPreferredDate ||
      String(existing.source || "") !== item.source ||
      String(existing.provider_id || "") !== item.providerId ||
      String(existing.import_source || "") !== item.importSource ||
      String(existing.external_order_id || "") !== item.externalOrderId ||
      String(existing.external_work_order_id || "") !== item.externalWorkOrderId ||
      String(existing.notes || "") !== nextNotes ||
      canonicalItems(storedServiceItems) !== canonicalItems(serviceItems.length ? serviceItems : storedServiceItems) ||
      String(existing.zamil_status || "") !== String(returnFields.zamilStatus || "") ||
      String(existing.return_phase || "") !== String(returnFields.returnPhase || "") ||
      String(existing.return_started_at || "") !== String(returnFields.returnStartedAt || "") ||
      String(existing.return_deadline || "").slice(0, 10) !== String(nextReturnDeadline || "") ||
      String(existing.return_source || "") !== String(returnFields.returnSource || "");

    if (!changed) {
      return false;
    }

    const auditLog = normalizeAuditLogEntries([
      ...parseJsonArray(existing.audit_log_json),
      {
        type: "sync",
        actor: "provider_sync",
        source: item.source,
        message: `تم تحديث الطلب ${item.externalOrderId || item.externalWorkOrderId} من مزامنة مزود الخدمة.`,
        siteStatus: status,
        providerId: item.providerId,
        importSource: item.importSource,
        externalOrderId: item.externalOrderId,
        externalWorkOrderId: item.externalWorkOrderId,
        createdAt: now,
        user: actor?.email || actor?.role || "",
      },
    ]);

    const applied = await serviceOrderStore(env).updateById(Number(existing.id), {
      customer_name: item.customerName,
      phone: item.phone,
      whatsapp_phone: item.phone,
      city: item.city,
      district: item.district,
      address: item.address,
      address_text: item.address,
      ac_count: nextDeviceCount,
      ac_type: nextAcType,
      status,
      preferred_date: nextPreferredDate,
      scheduled_date: nextScheduledDate,
      source: item.source,
      provider_id: item.providerId,
      import_source: item.importSource,
      external_order_id: item.externalOrderId,
      external_work_order_id: item.externalWorkOrderId,
      notes: nextNotes,
      service_items_json: nextServiceItemsJson,
      zamil_status: returnFields.zamilStatus,
      return_phase: returnFields.returnPhase,
      return_started_at: returnFields.returnStartedAt,
      return_deadline: nextReturnDeadline,
      return_source: returnFields.returnSource,
      completed_at: completedAt,
      canceled_at: canceledAt,
      audit_log_json: auditLog,
    }, {
      expect: {
        status: existing.status,
        technician_id: existing.technician_id,
        scheduled_date: existing.scheduled_date,
        ...(existing.updated_at ? { updated_at: existing.updated_at } : {}),
        ...(Number.isSafeInteger(existing.control_version) ? { control_version: existing.control_version } : {}),
      },
    });
    if (!applied) throw new Error("PROVIDER_SYNC_ORDER_CONFLICT");

    return true;
  }

  async function findServiceOrderByMobileReference(env, reference, matchBy = "soId") {
    const normalized = normalizeExternalSoId(reference);
    if (!normalized) {
      return null;
    }
    const key = String(matchBy || "soId").trim().toLowerCase();
    if (key === "woid" || key === "wo_id") {
      return serviceOrderStore(env).findByReference({ reference: normalized, matchBy: "woId" });
    }

    return serviceOrderStore(env).findByReference({ reference: normalized, matchBy: "soId" });
  }

  async function findServiceOrderByAndroidWorkOrderId(env, woId) {
    const normalized = String(woId || "").trim();
    if (!normalized) {
      return null;
    }

    return serviceOrderStore(env).findByReference({ reference: normalized, matchBy: "woId" });
  }

  function normalizeMobileStatus(item) {
    const phase = String(item?.returnPhase || item?.return_phase || "").trim();
    if (phase === "open") {
      return "return_request";
    }

    const directSiteStatus = normalizeSiteOperationalStatus(item?.siteStatus || item?.site_status);
    if (directSiteStatus) {
      return directSiteStatus;
    }

    const zamilStatus = String(item?.zamilStatus || item?.zamil_status || "").trim();
    if (zamilStatus) {
      return normalizeZamilStatusForSite(zamilStatus);
    }

    return normalizeLegacyMobileStatus(item?.status);
  }

  function normalizeSiteOperationalStatus(value) {
    const text = String(value || "").trim().toLowerCase();
    if (!text) return "";
    if (["completed", "scheduled", "in_transit", "pending", "canceled", "return_request"].includes(text)) return text;
    if (isZamilUncompletedStatus(text)) return "pending";
    if (text.includes("complete") || text.includes("done") || text.includes("مكتمل") || text.includes("منجز")) return "completed";
    if (text.includes("transit") || text.includes("route") || text.includes("on the way") || text.includes("في الطريق")) return "in_transit";
    if (text.includes("schedule") || text.includes("resched") || text.includes("assigned") || text.includes("مجدول") || text.includes("معاد")) return "scheduled";
    if (text.includes("cancel") || text.includes("ملغي")) return "canceled";
    if (text.includes("wait") || text.includes("partial") || text.includes("open") || text.includes("pending") || text.includes("انتظار")) return "pending";
    return "";
  }

  function normalizeZamilStatusForSite(value) {
    return String(value||'').trim()?normalizeZamilOperationalStatus(value):'';
  }

  function normalizeLegacyMobileStatus(value) {
    return normalizeSiteOperationalStatus(value) || normalizeZamilStatusForSite(value);
  }

  async function applyStatusUpdateFromMobile(env, order, status, sourceItem, user, options = {}) {
    const batchSource = resolveBatchSyncSource({ source: options.batchSource }, sourceItem);
    const desktopSync = isDesktopZamilSyncSource(batchSource);
    if(isZamilProviderOrder(order)&&capturedZamilSource(env)) {
      const result=await capturedZamilSource(env).ingest({workOrderId:order.external_work_order_id||resolveBatchOrderReference(sourceItem,'woId'),existing:order,actor:user});
      return result.action==='updated';
    }
    const providerFields = normalizeProviderSyncFields(sourceItem);
    const installationDate = String(
      sourceItem?.installationDate
      || sourceItem?.installation_date
      || sourceItem?.taskDate
      || ""
    ).trim();
    const pickupDate = String(sourceItem?.pickupDate || sourceItem?.pickup_date || "").trim();
    const nextCustomerName = String(sourceItem?.customer || sourceItem?.customerName || "").trim();
    const nextPhone = String(sourceItem?.phone || "").trim();
    const nextCity = String(sourceItem?.city || "").trim();
    const nextDistrict = String(sourceItem?.district || "").trim();
    const nextAddress = String(sourceItem?.address || "").trim();
    const nextAcCount = Number(sourceItem?.deviceCount || sourceItem?.acCount || 0) || null;
    const nextServiceItems = normalizeDesktopDevices(sourceItem);
    const nextAcType = resolvePrimaryAcType(sourceItem, nextServiceItems, String(order.ac_type || "split"));
    const nextScheduledDate = installationDate || String(order.scheduled_date || "").trim();
    const nextProviderId = providerFields.providerId || String(order.provider_id || "").trim();
    const nextImportSource = providerFields.importSource || String(order.import_source || "").trim();
    const nextExternalOrderId = providerFields.externalOrderId || String(order.external_order_id || order.request_number || "").trim();
    const nextExternalWorkOrderId = providerFields.externalWorkOrderId || String(order.external_work_order_id || "").trim();
    const nextSource = desktopSync ? "desktop-zamil-sync" : String(order.source || "work-orders-android").trim();
    const returnFields = resolveReturnFieldsFromSyncItem(sourceItem, status);
    const nextZamilStatus = returnFields.zamilStatus || String(sourceItem?.zamilStatus || sourceItem?.zamil_status || sourceItem?.status || order.zamil_status || "").trim();
    const nextReturnPhase = status === ORDER_STATUSES.CANCELED ? "canceled" : returnFields.returnPhase || String(order.return_phase || "none").trim();
    const nextReturnStartedAt = status === "canceled" ? "" : returnFields.returnStartedAt || String(order.return_started_at || "").trim();
    const nextReturnDeadline = status === "canceled" ? "" : returnFields.returnDeadline || String(order.return_deadline || "").trim();
    const nextReturnSource = returnFields.returnSource || String(order.return_source || "").trim();
    const nextNotes = desktopSync
      ? mergeDesktopSyncNotes(order.notes, sourceItem, nextZamilStatus)
      : String(order.notes || "").trim();
    const nextServiceItemsJson = nextServiceItems.length
      ? JSON.stringify(nextServiceItems)
      : String(order.service_items_json || "[]");
    const nextAcCountValue = nextAcCount && nextAcCount > 0 ? nextAcCount : Number(order.ac_count || 1) || 1;

    const changed =
      String(order.status || "").trim() !== status ||
      String(order.customer_name || "") !== (nextCustomerName || order.customer_name || "") ||
      String(order.phone || "") !== (nextPhone || order.phone || "") ||
      String(order.city || "") !== (nextCity || order.city || "") ||
      String(order.district || "") !== (nextDistrict || order.district || "") ||
      String(order.notes || "") !== nextNotes ||
      String(order.address_text || "") !== (nextAddress || order.address_text || "") ||
      String(order.scheduled_date || "") !== nextScheduledDate ||
      Number(order.ac_count || 1) !== nextAcCountValue ||
      String(order.ac_type || "") !== nextAcType ||
      String(order.provider_id || "") !== nextProviderId ||
      String(order.import_source || "") !== nextImportSource ||
      String(order.external_order_id || "") !== nextExternalOrderId ||
      String(order.external_work_order_id || "") !== nextExternalWorkOrderId ||
      String(order.service_items_json || "[]") !== nextServiceItemsJson ||
      String(order.zamil_status || "") !== nextZamilStatus ||
      String(order.return_phase || "") !== nextReturnPhase ||
      String(order.return_started_at || "") !== nextReturnStartedAt ||
      String(order.return_deadline || "") !== nextReturnDeadline ||
      String(order.return_source || "") !== nextReturnSource;

    if (!changed) {
      return false;
    }

    const baseAuditLog = normalizeAuditLogEntries(parseJsonArray(order.audit_log_json));
    const nextAuditLog = normalizeAuditLogEntries([
      ...baseAuditLog,
      {
        type: "status",
        actor: desktopSync ? "desktop_sync" : "mobile_app",
        message: desktopSync
          ? `تم تحديث الطلب من برنامج سطح المكتب إلى حالة ${mapOrderStatusLabel(status)}`
          : `تم تحديث الطلب من تطبيق الجوال إلى حالة ${mapOrderStatusLabel(status)}`,
        source: batchSource,
        siteStatus: status,
        zamilStatus: nextZamilStatus,
        returnPhase: nextReturnPhase,
        returnStartedAt: nextReturnStartedAt,
        returnDeadline: nextReturnDeadline,
        returnSource: nextReturnSource,
        mobileStatus: String(sourceItem?.status || "").trim(),
        providerId: nextProviderId,
        importSource: nextImportSource,
        externalOrderId: nextExternalOrderId,
        externalWorkOrderId: nextExternalWorkOrderId,
        installationDate,
        pickupDate,
        notes: String(sourceItem?.notes || "").trim(),
        taskDate: installationDate || String(sourceItem?.taskDate || "").trim(),
        createdAt: new Date().toISOString(),
        user: user?.email || user?.role || "",
      },
    ]);
    const statusChangedAt = new Date().toISOString();
    const completedAt = status === "completed" ? statusChangedAt : null;
    const canceledAt = status === "canceled" ? statusChangedAt : null;

    let cityPatch = {};
    if (desktopSync && env.ASSIGNMENT_POLICY_HTTP_ENABLED === "true" && nextCity && nextCity !== order.city) {
      const resolver = options.assignmentCityResolver || createAssignmentCityResolver((await getDatabase(env).referenceCatalogs.listActive()).cities);
      const resolved = resolver.resolveOrder({city:nextCity,cityCode:sourceItem?.cityCode || sourceItem?.city_code});
      cityPatch = {city_code:resolved.action === "resolved" ? resolved.cityCode : null};
    }
    await serviceOrderStore(env).updateById(Number(order.id), {
      ...cityPatch,
      status,
      customer_name: nextCustomerName || order.customer_name || "عميل غير محدد",
      phone: nextPhone || order.phone || "",
      whatsapp_phone: nextPhone || order.phone || "",
      city: nextCity || order.city || "",
      district: nextDistrict || order.district || "",
      notes: nextNotes,
      address: nextAddress || order.address || order.address_text || "",
      address_text: nextAddress || order.address_text || order.address || "",
      scheduled_date: nextScheduledDate,
      preferred_date: nextScheduledDate || order.preferred_date || "",
      ac_count: nextAcCountValue,
      ac_type: nextAcType,
      service_items_json: nextServiceItemsJson,
      source: nextSource,
      provider_id: nextProviderId,
      import_source: nextImportSource,
      external_order_id: nextExternalOrderId,
      external_work_order_id: nextExternalWorkOrderId,
      zamil_status: nextZamilStatus,
      return_phase: nextReturnPhase,
      return_started_at: nextReturnStartedAt,
      return_deadline: returnDeadlineValue(nextReturnDeadline, nextReturnStartedAt || statusChangedAt),
      return_source: nextReturnSource,
      completed_at: completedAt,
      canceled_at: canceledAt,
      audit_log_json: nextAuditLog,
    });

    if (status !== String(order.status || "").trim()) {
      await notifyOperationsManagersAboutStatusChange(
        env,
        desktopSync ? "Desktop status update" : "Mobile status update",
        desktopSync
          ? `Task ${order.request_number || order.customer_name} status: ${status} via desktop synchronization.`
          : `Task ${order.request_number || order.customer_name} status: ${status} via the mobile app.`,
        Number(order.id)
      );
    }

    return true;
  }

  async function createServiceOrderFromAndroid(env, item, user, options = {}) {
    if(String(item.providerId||'zamil').trim().toLowerCase()==='zamil'&&capturedZamilSource(env)) {
      const result=await capturedZamilSource(env).ingest({workOrderId:item.woId||item.externalWorkOrderId,actor:user,importSource:'work-orders-android'});
      return Number(result.order.id);
    }
    const now = new Date().toISOString();
    const policyMode = env.ASSIGNMENT_POLICY_HTTP_ENABLED === "true";
    const technicianId = policyMode ? null : await resolveAndroidTechnicianId(env, item.technician);
    const city = policyMode ? options.cityResolver.resolveOrder(item) : null;
    const returnFields = resolveReturnFieldsFromSyncItem(item, item.status);
    const auditLog = normalizeAuditLogEntries([
      {
        type: "created",
        actor: "mobile_app",
        source: "work-orders-android",
        message: `تم إنشاء الطلب ${item.soId} من تطبيق الجوال بعد مزامنة الزامل.`,
        createdAt: now,
      },
      {
        type: "status",
        actor: "mobile_app",
        source: "work-orders-android",
        message: `حالة الزامل عند المزامنة: ${item.zamilStatus || item.status}.`,
        createdAt: now,
      },
    ]);

    const { id } = await serviceOrderStore(env).create({
      ...(city ? {city_code:city.action === "resolved" ? city.cityCode : null} : {}),
      customer_name: item.customerName,
      request_number: item.woId,
      phone: item.phone,
      secondary_phone: "",
      whatsapp_phone: item.phone,
      district: item.district,
      city: item.city,
      address: item.mapLink || item.address,
      address_text: item.address,
      landmark: "",
      map_link: item.mapLink,
      ac_type: item.acType,
      service_category: "internal_request",
      standard_duration_minutes: 120,
      work_type: item.workType,
      ac_count: item.acCount,
      status: item.status,
      priority: "normal",
      delivery_type: item.deliveryType,
      preferred_date: item.taskDate,
      preferred_time: "",
      scheduled_date: item.taskDate,
      scheduled_time: "",
      coordination_note: "",
      source: "work-orders-android",
      notes: buildAndroidOrderNotes(item),
      customer_action: "none",
      reschedule_reason: "",
      cancellation_reason: "",
      canceled_at: item.status === "canceled" ? now : null,
      completed_at: item.status === "completed" ? now : null,
      technician_id: technicianId,
      copper_meters: 0,
      base_included: false,
      extras_total: 0,
      service_items_json: item.serviceItems,
      audit_log_json: auditLog,
      provider_id: item.providerId || "zamil",
      import_source: item.importSource || "work-orders-android",
      external_order_id: item.soId,
      external_work_order_id: item.woId,
      zamil_status: returnFields.zamilStatus,
      return_phase: returnFields.returnPhase,
      return_started_at: returnFields.returnStartedAt,
      return_deadline: returnDeadlineValue(returnFields.returnDeadline, returnFields.returnStartedAt || now),
      return_source: returnFields.returnSource,
      created_by_user_id: Number(user?.sub || 0) || null,
    });

    return Number(id || 0);
  }

  async function updateServiceOrderFromAndroid(env, existing, item, user, options = {}) {
    if(isZamilProviderOrder(existing)&&capturedZamilSource(env)) {
      const result=await capturedZamilSource(env).ingest({workOrderId:existing.external_work_order_id||item.woId,existing,actor:user});
      return result.action==='updated';
    }
    const now = new Date().toISOString();
    const policyMode = env.ASSIGNMENT_POLICY_HTTP_ENABLED === "true";
    const technicianId = policyMode ? null : await resolveAndroidTechnicianId(env, item.technician);
    const next = {
      customerName: item.customerName || existing.customer_name || "عميل غير محدد",
      phone: item.phone || existing.phone || "",
      district: item.district || existing.district || "",
      city: item.city || existing.city || "",
      address: item.address || existing.address_text || existing.address || "",
      mapLink: item.mapLink || existing.map_link || existing.address || "",
      acType: item.acType || existing.ac_type || "غير محدد",
      workType: item.workType || existing.work_type || "",
      acCount: item.acCount || Number(existing.ac_count || 1) || 1,
      status: item.status || existing.status || "pending",
      taskDate: item.taskDate || existing.scheduled_date || existing.preferred_date || "",
      technicianId: technicianId || existing.technician_id || null,
      serviceItems: item.serviceItems.length ? item.serviceItems : parseJsonArray(existing.service_items_json),
      notes: mergeAndroidOrderNotes(existing.notes, item),
      providerId: item.providerId || "zamil",
      importSource: item.importSource || "work-orders-android",
      externalOrderId: item.soId,
      externalWorkOrderId: item.woId,
    };
    const returnFields = resolveReturnFieldsFromSyncItem(item, next.status);

    const changed =
      String(existing.customer_name || "") !== next.customerName ||
      String(existing.phone || "") !== next.phone ||
      String(existing.whatsapp_phone || "") !== next.phone ||
      String(existing.district || "") !== next.district ||
      String(existing.city || "") !== next.city ||
      String(existing.address_text || "") !== next.address ||
      String(existing.map_link || "") !== next.mapLink ||
      String(existing.ac_type || "") !== next.acType ||
      String(existing.work_type || "") !== next.workType ||
      Number(existing.ac_count || 1) !== next.acCount ||
      String(existing.status || "") !== next.status ||
      String(existing.scheduled_date || "") !== next.taskDate ||
      Number(existing.technician_id || 0) !== Number(next.technicianId || 0) ||
      JSON.stringify(parseJsonArray(existing.service_items_json)) !== JSON.stringify(next.serviceItems) ||
      String(existing.notes || "") !== next.notes ||
      String(existing.provider_id || "") !== next.providerId ||
      String(existing.import_source || "") !== next.importSource ||
      String(existing.external_order_id || "") !== next.externalOrderId ||
      String(existing.external_work_order_id || "") !== next.externalWorkOrderId ||
      String(existing.zamil_status || "") !== String(returnFields.zamilStatus || "") ||
      String(existing.return_phase || "") !== String(returnFields.returnPhase || "") ||
      String(existing.return_started_at || "") !== String(returnFields.returnStartedAt || "") ||
      String(existing.return_deadline || "") !== String(returnFields.returnDeadline || "") ||
      String(existing.return_source || "") !== String(returnFields.returnSource || "");

    if (!changed) {
      return false;
    }

    const auditLog = normalizeAuditLogEntries([
      ...parseJsonArray(existing.audit_log_json),
      {
        type: "sync",
        actor: "mobile_app",
        source: "work-orders-android",
        message:
          String(existing.status || "") === next.status
            ? `تم تحديث بيانات تشغيل الطلب ${item.soId} من تطبيق الجوال.`
            : `تم تحديث الطلب ${item.soId} من تطبيق الجوال من حالة ${mapOrderStatusLabel(existing.status)} إلى ${mapOrderStatusLabel(next.status)}.`,
        createdAt: now,
        user: user?.email || user?.role || "",
      },
    ]);

    const city = policyMode && next.city !== existing.city ? options.cityResolver.resolveOrder({city:next.city,cityCode:item.cityCode}) : null;
    await serviceOrderStore(env).updateById(Number(existing.id), {
      ...(city ? {city_code:city.action === "resolved" ? city.cityCode : null} : {}),
      customer_name: next.customerName,
      phone: next.phone,
      whatsapp_phone: next.phone,
      district: next.district,
      city: next.city,
      address: next.mapLink || next.address,
      address_text: next.address,
      map_link: next.mapLink,
      ac_type: next.acType,
      work_type: next.workType,
      ac_count: next.acCount,
      status: next.status,
      preferred_date: next.taskDate,
      scheduled_date: next.taskDate,
      source: "work-orders-android",
      notes: next.notes,
      canceled_at: next.status === "canceled" ? now : null,
      completed_at: next.status === "completed" ? now : null,
      ...(!policyMode ? {technician_id:next.technicianId} : {}),
      service_items_json: next.serviceItems,
      audit_log_json: auditLog,
      provider_id: next.providerId,
      import_source: next.importSource,
      external_order_id: next.externalOrderId,
      external_work_order_id: next.externalWorkOrderId,
      zamil_status: returnFields.zamilStatus,
      return_phase: returnFields.returnPhase,
      return_started_at: returnFields.returnStartedAt,
      return_deadline: returnDeadlineValue(returnFields.returnDeadline, returnFields.returnStartedAt || now),
      return_source: returnFields.returnSource,
    });

    return true;
  }

  function normalizeAndroidOrderForSync(rawItem = {}, policyMode = false) {
    const facts = policyMode ? readAndroidAssignmentFacts(rawItem) : null;
    const soId = String(rawItem?.soId || rawItem?.requestNumber || "").trim();
    const woId = String(rawItem?.woId || "").trim();
    const requestedStatus = normalizeMobileStatus(rawItem) || "pending";
    const installationDate = normalizeImportedDateValue(rawItem?.installationDate || rawItem?.instDs || "");
    const deliveryDate = normalizeImportedDateValue(rawItem?.deliveryDate || rawItem?.delivDs || "");
    const taskDate = normalizeImportedDateValue(rawItem?.taskDate || "") || installationDate || deliveryDate || new Date().toISOString().slice(0, 10);
    const serviceItems = normalizeAndroidServiceItems(rawItem);
    const acCount = Math.max(
      1,
      Number(rawItem?.acCount || rawItem?.devCount || 0) ||
        serviceItems.reduce((sum, item) => sum + (Number(item.quantity) || 1), 0) ||
        1
    );
    const address = firstNonEmptyString(rawItem?.address, rawItem?.addressText, rawItem?.mapLink);
    const mapLink = firstNonEmptyString(rawItem?.mapLink, looksLikeUrl(address) ? address : "");
    const workType = firstNonEmptyString(rawItem?.orderType, rawItem?.workType, rawItem?.serviceCategory);

    return {
      assignmentPolicyMode:policyMode,
      assignmentFactsError:facts?.error || "",
      cityCode:firstNonEmptyString(rawItem?.cityCode,rawItem?.city_code),
      soId,
      woId,
      customerName: firstNonEmptyString(rawItem?.customer, rawItem?.customerName, "عميل غير محدد"),
      phone: normalizePhoneForSync(firstNonEmptyString(rawItem?.phone, rawItem?.whatsappPhone)),
      city: firstNonEmptyString(rawItem?.city, "غير محدد"),
      district: firstNonEmptyString(rawItem?.district),
      address,
      mapLink,
      acType: resolvePrimaryAcType(rawItem, serviceItems, "split"),
      workType,
      acCount:facts ? facts.acCount : acCount,
      status: requestedStatus,
      zamilStatus: firstNonEmptyString(rawItem?.zamilStatus, rawItem?.status),
      mobileStatus: firstNonEmptyString(rawItem?.status),
      technician: firstNonEmptyString(rawItem?.technician, rawItem?.techId, rawItem?.technicianName),
      installationDate,
      deliveryDate,
      pickupDate: normalizeImportedDateValue(rawItem?.pickupDate || rawItem?.pickDs || ""),
      taskDate:facts ? facts.taskDate : taskDate,
      notes: firstNonEmptyString(rawItem?.notes, rawItem?.chatLog),
      courier: firstNonEmptyString(rawItem?.courier),
      courierNum: firstNonEmptyString(rawItem?.courierNum, rawItem?.courierNumber),
      withinSLA: firstNonEmptyString(rawItem?.withinSLA, rawItem?.withinSla),
      exceedSLA: firstNonEmptyString(rawItem?.exceedSLA, rawItem?.exceedSla),
      serviceItems,
      deliveryType: isDeliveryOnlyAndroidOrder(rawItem, workType) ? "delivery_only" : "none",
      providerId: firstNonEmptyString(rawItem?.providerId, rawItem?.provider_id, "zamil"),
      importSource: firstNonEmptyString(
        rawItem?.importSource,
        rawItem?.import_source,
        rawItem?.sourceChannel,
        rawItem?.source_channel,
        "work-orders-android"
      ),
      siteStatus: firstNonEmptyString(rawItem?.siteStatus, rawItem?.site_status),
      returnPhase: firstNonEmptyString(rawItem?.returnPhase, rawItem?.return_phase),
      returnStartedAt: firstNonEmptyString(rawItem?.returnStartedAt, rawItem?.return_started_at),
      returnDeadline: firstNonEmptyString(rawItem?.returnDeadline, rawItem?.return_deadline),
      returnSource: firstNonEmptyString(rawItem?.returnSource, rawItem?.return_source),
    };
  }

  function readAndroidAssignmentFacts(rawItem) {
    const taskDate = normalizeImportedDateValue(firstNonEmptyString(rawItem.taskDate,rawItem.installationDate,rawItem.instDs,rawItem.deliveryDate,rawItem.delivDs));
    if (!isAssignmentDate(taskDate)) return {error:"INVALID_TASK_DATE"};
    const positive = value => {
      if (typeof value !== "number" && (typeof value !== "string" || !/^\d+$/.test(value.trim()))) return null;
      const count = Number(value);
      return Number.isSafeInteger(count) && count > 0 ? count : null;
    };
    const explicit = rawItem.acCount ?? rawItem.devCount;
    let acCount = null;
    if (explicit !== undefined && explicit !== null) {
      acCount = positive(explicit);
    } else {
      const items = parseAndroidItems(rawItem.serviceItems || rawItem.acDetails || rawItem.devList || []);
      const counts = items.map(item=>item && typeof item === "object" ? positive(item.quantity ?? item.qty) : null);
      if (counts.length && counts.every(count=>count!==null)) acCount = counts.reduce((sum,count)=>sum+count,0);
    }
    if (!Number.isSafeInteger(acCount) || acCount <= 0) return {error:"INVALID_DEVICE_COUNT"};
    return {taskDate,acCount};
  }

  function normalizeAndroidServiceItems(rawItem = {}) {
    const rawItems = parseAndroidItems(rawItem?.serviceItems || rawItem?.acDetails || rawItem?.devList || []);
    const items = [];
    rawItems.forEach((entry, index) => {
      if (entry && typeof entry === "object" && !Array.isArray(entry)) {
        const description = firstNonEmptyString(entry.name, entry.description, entry.model, entry.label, entry.type);
        if (!description) {
          return;
        }
        items.push({
          id: firstNonEmptyString(entry.id, `android-${index + 1}`),
          type: detectAcTypeFromDeviceName(
            [entry.name, entry.description, entry.model, entry.label, entry.type].filter(Boolean).join(" ")
          ) || "split",
          description,
          price: Number(entry.price || 0) || 0,
          unit: firstNonEmptyString(entry.unit, "unit"),
          quantity: Math.max(1, Number(entry.quantity || entry.qty || 1) || 1),
          totalPrice: Number(entry.totalPrice || entry.total || 0) || 0,
        });
        return;
      }

      const description = String(entry || "").trim();
      if (description) {
        items.push({
          id: `android-${index + 1}`,
          type: detectAcTypeFromDeviceName(description) || "split",
          description,
          price: 0,
          unit: "unit",
          quantity: 1,
          totalPrice: 0,
        });
      }
    });

    if (!items.length) {
      const fallbackDescription = firstNonEmptyString(rawItem?.devRaw, rawItem?.orderType, "AC service");
      items.push({
        id: "android-1",
        type: detectAcTypeFromDeviceName(fallbackDescription) || "split",
        description: fallbackDescription,
        price: 0,
        unit: "unit",
        quantity: Math.max(1, Number(rawItem?.acCount || rawItem?.devCount || 1) || 1),
        totalPrice: 0,
      });
    }

    return items;
  }

  function parseAndroidItems(value) {
    if (Array.isArray(value)) {
      return value;
    }
    if (value && typeof value === "object") {
      return [value];
    }
    const text = String(value || "").trim();
    if (!text) {
      return [];
    }
    try {
      const parsed = JSON.parse(text);
      return Array.isArray(parsed) ? parsed : [parsed];
    } catch {
      return text
        .split(/\r?\n|،|,/)
        .map((entry) => entry.trim())
        .filter(Boolean);
    }
  }

  async function resolveAndroidTechnicianId(env, technician) {
    const text = String(technician || "").trim();
    if (!text) {
      return null;
    }
    const row = await serviceOrderStore(env).findTechnician({ code: text, name: text });
    return row?.id ? Number(row.id) : null;
  }

  function buildAndroidOrderNotes(item) {
    return normalizeNotesLines([
      item.soId ? `SO ID: ${item.soId}` : "",
      item.woId ? `WO ID: ${item.woId}` : "",
      item.installationDate ? `Installation date: ${item.installationDate}` : "",
      item.deliveryDate ? `Delivery date: ${item.deliveryDate}` : "",
      item.pickupDate ? `Pickup date: ${item.pickupDate}` : "",
      item.zamilStatus ? `Excel status: ${item.zamilStatus}` : "",
      item.assignmentPolicyMode && item.technician ? `Tech ID: ${item.technician}` : "",
      item.technician ? `Imported technician: ${item.technician}` : "",
      item.courier ? `Courier: ${item.courier}` : "",
      item.courierNum ? `Courier number: ${item.courierNum}` : "",
      item.withinSLA ? `Completed within SLA: ${item.withinSLA}` : "",
      item.exceedSLA ? `Completed Exceed SLA: ${item.exceedSLA}` : "",
      item.notes ? `Chat Log: ${item.notes}` : "",
    ]);
  }

  function mergeAndroidOrderNotes(existingNotes, item) {
    const existing = item.assignmentPolicyMode
      ? String(existingNotes || "").split(/\r?\n/).filter(line=>!/^\s*(Tech ID|Area Code|Tech Code|Chat Log|Chat message)\s*:/i.test(line)).join("\n").trim()
      : String(existingNotes || "").trim();
    const incoming = buildAndroidOrderNotes(item);
    if (!existing) {
      return incoming;
    }
    if (!incoming) {
      return existing;
    }
    const existingLines = new Set(existing.split(/\r?\n/).map((line) => line.trim()).filter(Boolean));
    const additions = incoming
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter(Boolean)
      .filter((line) => !existingLines.has(line));
    return normalizeNotesLines([existing, ...additions]);
  }

  function normalizeNotesLines(lines = []) {
    return (lines || [])
      .map((line) => String(line || "").trim())
      .filter(Boolean)
      .join("\n");
  }

  function firstNonEmptyString(...values) {
    for (const value of values) {
      const text = String(value ?? "").trim();
      if (text) {
        return text;
      }
    }
    return "";
  }

  function normalizePhoneForSync(value) {
    return String(value || "").replace(/[^\d+]/g, "").trim();
  }

  function looksLikeUrl(value) {
    return /^https?:\/\//i.test(String(value || "").trim());
  }

  function isDeliveryOnlyAndroidOrder(rawItem, workType) {
    const text = `${rawItem?.orderType || ""} ${rawItem?.workType || ""} ${rawItem?.serviceCategory || ""} ${workType || ""}`.toLowerCase();
    return text.includes("delivery") || text.includes("توصيل") || text.includes("تسليم");
  }

  async function quickUpdateCompactOrderStatus(request, id, env) {
    const user = await requireRoles(request, env, ["admin", "operations_manager"]);
    if (!user) {
      return json({ message: "Admin or operations manager access required" }, 401, request, env);
    }

    const orderId = Number(id);
    if (!Number.isInteger(orderId) || orderId <= 0) {
      return json({ message: "Invalid order id" }, 400, request, env);
    }

    const body = await readJson(request);
    const requestedStatus = String(body.status || "").trim();
    const status = requestedStatus === "rescheduled" ? "scheduled" : requestedStatus;

    if (!["completed", "scheduled"].includes(status) || !["completed", "rescheduled"].includes(requestedStatus)) {
      return json({ message: "Invalid compact order status" }, 400, request, env);
    }

    const order = await serviceOrderStore(env).getById(orderId);

    if (!order) {
      return json({ message: "Order not found" }, 404, request, env);
    }

    const currentStatus = String(order.status || "").trim().toLowerCase();
    if (["completed", "canceled", "cancelled"].includes(currentStatus)) {
      return json({ message: "Closed orders cannot be updated from the compact table", code: "ORDER_CLOSED" }, 409, request, env);
    }
    let closureDateCheck = null;
    if (status === "completed") {
      if (currentStatus === "return_request") {
        return json({ message: "Resolve the return instead of completing it", code: "ORDER_RETURN_REQUIRES_RESOLUTION" }, 409, request, env);
      }
      if (isZamilProviderOrder(order)) {
        return json({ message: "Provider orders require the provider closure flow", code: "ORDER_PROVIDER_CLOSURE_REQUIRED" }, 409, request, env);
      }
      closureDateCheck = await checkOrderClosureDate(request, env, order, user, { allowOwnerOverride: true });
      if (closureDateCheck.response) return closureDateCheck.response;
    }

    if (status === currentStatus) {
      return json({ order: await readServiceOrderById(env, orderId) }, 200, request, env);
    }

    const nextAuditLog = normalizeAuditLogEntries([
      ...normalizeAuditLogEntries(parseJsonArray(order.audit_log_json)),
      {
        type: "status",
        actor: user.role === "admin" ? "admin" : "operations_manager",
        message:
          requestedStatus === "rescheduled"
            ? "تمت إعادة جدولة الطلب من الجدول المختصر."
            : `تم تحديث الطلب إلى حالة ${mapOrderStatusLabel(status)} من الجدول المختصر.`,
        createdAt: new Date().toISOString(),
      },
      closureDateCheck?.ownerOverride
        ? buildClosureDateOverrideAuditEntry(user, closureDateCheck, now().toISOString())
        : null,
    ].filter(Boolean));
    const nextCompletedAt = status === "completed" ? new Date().toISOString() : null;

    const applied = await serviceOrderStore(env).updateById(orderId, {
      status,
      completed_at: nextCompletedAt,
      audit_log_json: nextAuditLog,
    }, {
      expect: {
        status: order.status,
        scheduled_date: order.scheduled_date,
        technician_id: order.technician_id,
        closure_policy: order.closure_policy,
        ...(order.updated_at ? { updated_at: order.updated_at } : {}),
      },
    });
    if (!applied) {
      return json({ message: "Order changed; reload before updating it", code: "ORDER_STATUS_CONFLICT" }, 409, request, env);
    }
    if (closureDateCheck?.ownerOverride) {
      await writeClosureDateOverrideAudit(request, env, user, orderId, closureDateCheck);
    }

    if (requestedStatus === "rescheduled") {
      await notifyUsersByRoles(
        env,
        ["admin", "customer_service"],
        "Task rescheduled",
        `Task rescheduled: ${order.request_number || order.customer_name}.`,
        orderId
      );
    }

    if (requestedStatus === "completed") {
      await notifyUsersByRoles(
        env,
        ["admin", "customer_service"],
        "Task completed",
        `Task ${order.request_number || order.customer_name} was completed successfully.`,
        orderId
      );
    }

    const updated = await readServiceOrderById(env, orderId);
    return json({ order: updated }, 200, request, env);
  }

  async function requestServiceOrderClosure(request, id, env) {
    const user = await requireRoles(request, env, ["technician"]);
    if (!user) {
      return json({ message: "Technician access required" }, 403, request, env);
    }

    const orderId = Number(id);
    if (!Number.isInteger(orderId) || orderId <= 0) {
      return json({ message: "Invalid order id" }, 400, request, env);
    }

    let order = await serviceOrderStore(env).getById(orderId);

    if (!order) {
      return json({ message: "Order not found" }, 404, request, env);
    }

    const closureActor = await authorizeClosureActor(env, user, order);
    if (!closureActor.allowed) {
      return json({ message: "This order is not assigned to you" }, 403, request, env);
    }

    if (String(order.closure_policy || "provider_otp") !== "provider_otp") {
      return json({ message: "This order must use direct internal completion" }, 409, request, env);
    }

    if (["completed", "canceled", "suspended"].includes(String(order.status || ""))) {
      return json({ message: "This order cannot enter the closure flow" }, 409, request, env);
    }

    const workOrderId = resolveClosureWorkOrderId(order);
    if (!workOrderId) {
      return json({ message: "This order is not linked to a valid provider work order" }, 409, request, env);
    }

    const closureDate = await checkOrderClosureDate(request, env, order, user);
    if (closureDate.response) return closureDate.response;
    order = closureDate.order;

    const body = await readJson(request);
    const delayNote = String(body.delayNote || "").trim();
    const workStartedAt = order.work_started_at || now().toISOString();
    const localClosureStatus = String(order.zamil_closure_status || "idle");
    const decision = decideZamilClosureRequest({
      localClosureStatus,
      live: readZamilLiveStatus(closureDate.liveRecord),
    });

    if (decision.action === "reconcile_closed") {
      await finalizeProviderClosure(env, order, now().toISOString());
      return json({ order: await readServiceOrderById(env, orderId), closed: true }, 200, request, env);
    }
    if (decision.action === "reject") {
      return zamilClosureRejection(decision.reason, request, env);
    }
    if (decision.action === "already_closed") {
      return json({ order: await readServiceOrderById(env, orderId), closed: true }, 200, request, env);
    }
    if (decision.action === "already_requested") {
      return json({ order: await readServiceOrderById(env, orderId), alreadyRequested: true }, 200, request, env);
    }

    const requestedAt = now().toISOString();
    if (decision.action === "send_installed") {
      const claimed = await serviceOrderStore(env).updateById(
        orderId,
        { zamil_close_requested_at: requestedAt },
        { expect:captureOrderExpectation(order),closureClaim: { statuses: [localClosureStatus], requestedBefore: zamilClosureRequestLeaseCutoff(now()) } }
      );
      if (!claimed) {
        return json(
          {
            code: "ZAMIL_CLOSURE_IN_PROGRESS",
            message: "طلب رمز الإغلاق قيد التنفيذ بالفعل. انتظر دقيقة ثم حدّث الطلب.",
          },
          409,
          request,
          env
        );
      }

      try {
        await requestProvider(
          env,
          `installation-teams/work-orders/${encodeURIComponent(workOrderId)}/change-status`,
          { method: "POST", body: { status: "installed", notes: "" } }
        );
      } catch (error) {
        // A definite rejection releases the lease; an unknown outcome keeps it so
        // the next attempt re-reads Zamil instead of re-sending "installed".
        if (!isRetryableProviderError(error)) {
          await serviceOrderStore(env).updateById(orderId, { zamil_close_requested_at: order.zamil_close_requested_at || null });
        }
        return providerClosureErrorResponse(error, request, env, json, false);
      }
    }

    const nextAuditLog = normalizeAuditLogEntries([
      ...parseJsonArray(order.audit_log_json),
      {
        type: "zamil_request",
        actor: closureActor.actor,
        message: decision.providerAlreadyInstalled
          ? "طلب الفني بدء إغلاق الزامل؛ الطلب في حالة تم التركيب لدى الزامل مسبقاً فلم تُرسل الحالة مرة أخرى"
          : "طلب الفني بدء إغلاق الزامل",
        createdAt: requestedAt,
      },
    ]);

    await serviceOrderStore(env).updateById(orderId, {
      status: ["pending", "scheduled"].includes(String(order.status || ""))
        ? "in_transit"
        : String(order.status || "in_transit"),
      work_started_at: workStartedAt,
      delay_note: delayNote,
      zamil_closure_status: "requested",
      zamil_close_requested_at: requestedAt,
      zamil_otp_code: "",
      zamil_otp_submitted_at: null,
      zamil_closed_at: null,
      approval_status: "pending",
      proof_status: "pending_review",
      audit_log_json: nextAuditLog,
    });

    const updated = await readServiceOrderById(env, orderId);
    return json({ order: updated }, 200, request, env);
  }

  async function submitServiceOrderClosureOtp(request, id, env) {
    const user = await requireRoles(request, env, ["technician"]);
    if (!user) {
      return json({ message: "Technician access required" }, 403, request, env);
    }

    const orderId = Number(id);
    if (!Number.isInteger(orderId) || orderId <= 0) {
      return json({ message: "Invalid order id" }, 400, request, env);
    }

    let order = await serviceOrderStore(env).getById(orderId);

    if (!order) {
      return json({ message: "Order not found" }, 404, request, env);
    }

    const closureActor = await authorizeClosureActor(env, user, order);
    if (!closureActor.allowed) {
      return json({ message: "This order is not assigned to you" }, 403, request, env);
    }

    if (String(order.closure_policy || "provider_otp") !== "provider_otp") {
      return json({ message: "This order must use direct internal completion" }, 409, request, env);
    }

    if (String(order.zamil_closure_status || "idle") === "closed") {
      return json({ order: await readServiceOrderById(env, orderId), closed: true, alreadyClosed: true }, 200, request, env);
    }

    if (!["requested", "otp_submitted"].includes(String(order.zamil_closure_status || "idle"))) {
      return json({ message: "Request the Zamil OTP first" }, 409, request, env);
    }

    const body = await readJson(request);
    const otpCode = normalizeOtpCode(body.otpCode);

    if (!/^\d{4,8}$/.test(otpCode)) {
      return json({ message: "OTP code must contain 4 to 8 digits" }, 422, request, env);
    }

    const workOrderId = resolveClosureWorkOrderId(order);
    if (!workOrderId) {
      return json({ message: "This order is not linked to a valid provider work order" }, 409, request, env);
    }

    const closureDate = await checkOrderClosureDate(request, env, order, user);
    if (closureDate.response) return closureDate.response;
    order = closureDate.order;

    const decision = decideZamilClosureVerify({ live: readZamilLiveStatus(closureDate.liveRecord) });
    if (decision.action === "reconcile_closed") {
      await finalizeProviderClosure(env, order, now().toISOString());
      return json({ order: await readServiceOrderById(env, orderId), closed: true }, 200, request, env);
    }
    if (decision.action === "reject") {
      return zamilClosureRejection(decision.reason, request, env);
    }
    if (decision.action === "reset_request") {
      await serviceOrderStore(env).updateById(orderId, {
        zamil_closure_status: "idle",
        zamil_close_requested_at: null,
        audit_log_json: normalizeAuditLogEntries([
          ...parseJsonArray(order.audit_log_json),
          {
            type: "zamil_request_reset",
            actor: "system",
            message: "حالة الطلب لدى الزامل لم تعد «تم التركيب»؛ يلزم طلب رمز جديد",
            createdAt: now().toISOString(),
          },
        ]),
      });
      return json(
        {
          code: "ZAMIL_OTP_REQUEST_REQUIRED",
          message: "حالة الطلب لدى الزامل لم تعد «تم التركيب». اطلب رمز OTP جديداً.",
          order: await readServiceOrderById(env, orderId),
        },
        409,
        request,
        env
      );
    }

    const previousSubmittedAt=order.zamil_otp_submitted_at||null;
    const otpClaim=await serviceOrderStore(env).updateById(orderId,{zamil_otp_submitted_at:now().toISOString()},
      {expect:captureOrderExpectation(order),closureOtpClaim:{submittedBefore:zamilClosureRequestLeaseCutoff(now())}});
    if(!otpClaim)return json({code:'ZAMIL_CLOSURE_IN_PROGRESS',message:'تغير الطلب أو يجري التحقق من الرمز. حدّث الطلب وأعد المحاولة.'},409,request,env);
    order={...order,...otpClaim};
    try {
      await requestProvider(
        env,
        `installation-teams/work-orders/${encodeURIComponent(workOrderId)}/verify-installation-otp`,
        { method: "POST", body: { otp: otpCode } }
      );
    } catch (error) {
      if(!isRetryableProviderError(error))await serviceOrderStore(env).updateById(orderId,{zamil_otp_submitted_at:previousSubmittedAt});
      if (isRetryableProviderError(error)) {
        const recheck = await readZamilScheduleDate(env, workOrderId, order);
        if (readZamilLiveStatus(recheck.record).phase === "completed") {
          await finalizeProviderClosure(env, order, now().toISOString());
          return json({ order: await readServiceOrderById(env, orderId), closed: true }, 200, request, env);
        }
      }
      return providerClosureErrorResponse(error, request, env, json, true);
    }

    await finalizeProviderClosure(env, order, now().toISOString(), {
      actor: closureActor.actor,
      type: "zamil_otp",
      message: "تحقق الفني من رمز OTP وأغلق المهمة لدى المزود",
    });

    const updated = await readServiceOrderById(env, orderId);
    return json({ order: updated }, 200, request, env);
  }

  async function listClosureMonitor(request, env) {
    const user = await requireRoles(request, env, ["admin", "operations_manager"]);
    if (!user) {
      return json({ message: "Operations access required" }, 403, request, env);
    }
    const store = serviceOrderStore(env);
    if (typeof store.listClosureMonitorRows !== "function") {
      return json({ message: "Closure monitor is unavailable" }, 503, request, env);
    }
    const [{ results }, areaClusters] = await Promise.all([
      store.listClosureMonitorRows({ limit: 200 }),
      readInternalAreaClusters(env),
    ]);
    const orders = (results || []).map((row) => mapServiceOrderRow(row, areaClusters, []));
    return json({ orders, generatedAt: now().toISOString() }, 200, request, env);
  }

  async function reconcileServiceOrderClosure(request, id, env) {
    const user = await requireRoles(request, env, ["admin", "operations_manager"]);
    if (!user) {
      return json({ message: "Operations access required" }, 403, request, env);
    }

    const orderId = Number(String(id || "").replace(/^ORD-/i, ""));
    if (!Number.isInteger(orderId) || orderId <= 0) {
      return json({ message: "Invalid order id" }, 400, request, env);
    }

    const order = await serviceOrderStore(env).getById(orderId);
    if (!order) {
      return json({ message: "Order not found" }, 404, request, env);
    }
    if (String(order.closure_policy || "provider_otp") !== "provider_otp") {
      return json({ message: "Only provider OTP orders can be reconciled with Zamil" }, 409, request, env);
    }
    const workOrderId = resolveClosureWorkOrderId(order);
    if (!workOrderId) {
      return json({ message: "This order is not linked to a valid provider work order" }, 409, request, env);
    }

    const observation=await readZamilScheduleDate(env, workOrderId, order);
    if(observation.error){const failure=zamilCaptureFailure(observation.error);return json(failure,failure.status,request,env,{'x-rentit-incident-detail':zamilCaptureFailureDetail(observation.error)});}
    const live = readZamilLiveStatus(observation.record);
    const decision = decideZamilClosureReconcile({
      localStatus: order.status,
      localClosureStatus: order.zamil_closure_status,
      live,
    });
    if (decision.action === "unavailable") {
      return json({ message: "تعذر قراءة حالة الطلب من الزامل. أعد المحاولة لاحقاً." }, 503, request, env);
    }

    const reconciledAt = now().toISOString();
    const actorLabel = String(user.name || user.email || user.role || "operations").trim();
    const auditMessage = {
      close: `طابق ${actorLabel} الطلب مع الزامل: مكتمل لدى الزامل فأُغلق محلياً`,
      reopen_awaiting_otp: `طابق ${actorLabel} الطلب مع الزامل: ما زال بانتظار رمز العميل فأُعيد فتحه`,
      reset_request: `طابق ${actorLabel} الطلب مع الزامل: لم يعد في حالة تم التركيب فأُلغي طلب الرمز`,
    }[decision.action];

    if (decision.action === "close") {
      await finalizeProviderClosure(env, order, reconciledAt, { type: "zamil_reconciled", message: auditMessage });
    } else if (decision.action === "reopen_awaiting_otp" || decision.action === "reset_request") {
      const reopening = String(order.status || "") === "completed";
      await serviceOrderStore(env).updateById(orderId, {
        ...(reopening ? { status: "in_transit", completed_at: null, approved_at: null } : {}),
        approval_status: "pending",
        proof_status: "pending_review",
        zamil_closure_status: decision.action === "reopen_awaiting_otp" ? "requested" : "idle",
        zamil_close_requested_at: decision.action === "reopen_awaiting_otp" ? order.zamil_close_requested_at || reconciledAt : null,
        zamil_otp_submitted_at: null,
        zamil_closed_at: null,
        audit_log_json: normalizeAuditLogEntries([
          ...parseJsonArray(order.audit_log_json),
          { type: "zamil_reconciled", actor: user.role, message: auditMessage, createdAt: reconciledAt },
        ]),
      });
    }

    if (auditMessage && typeof writeAuditLog === "function") {
      await writeAuditLog(env, request, {
        eventType: AUDIT_EVENT_TYPES.ORDER_STATUS_CHANGE,
        actor: user,
        action: "order_closure_reconcile",
        targetType: "service_order",
        targetId: String(orderId),
        targetLabel: String(order.request_number || orderId),
        before: { status: order.status, zamilClosureStatus: order.zamil_closure_status },
        after: { outcome: decision.action, zamilStatus: live.status },
        metadata: { workOrderId },
      });
    }

    return json(
      { outcome: decision.action, zamilStatus: live.status, order: await readServiceOrderById(env, orderId) },
      200,
      request,
      env
    );
  }

  async function finalizeProviderClosure(env, order, closedAt, entry = {
    type: "zamil_reconciled",
    message: "تأكد النظام من إغلاق الطلب لدى الزامل فأغلقه دون إعادة إرسال الرمز",
  }) {
    const nextAuditLog = normalizeAuditLogEntries([
      ...parseJsonArray(order.audit_log_json),
      { ...entry, actor: entry.actor || (entry.type === "zamil_otp" ? "technician" : "system"), createdAt: closedAt },
    ]);
    await serviceOrderStore(env).updateById(Number(order.id), {
      status: "completed",
      approval_status: "approved",
      proof_status: "approved",
      approved_at: closedAt,
      exception_status: "none",
      zamil_closure_status: "closed",
      zamil_otp_code: "",
      zamil_otp_submitted_at: closedAt,
      zamil_closed_at: closedAt,
      completed_at: closedAt,
      audit_log_json: nextAuditLog,
    });
  }

  function zamilClosureRejection(reason, request, env) {
    if (reason === "provider_canceled") {
      return json({ code: "ZAMIL_ORDER_CANCELED", message: "الطلب ملغى لدى الزامل ولا يمكن إغلاقه." }, 409, request, env);
    }
    return json(
      { code: "ZAMIL_TRANSITION_NOT_ALLOWED", message: "حالة الطلب الحالية لدى الزامل لا تسمح بالتركيب." },
      409,
      request,
      env
    );
  }

  async function completeInternalServiceOrder(request, id, env) {
    const user = await requireRoles(request, env, ["technician"]);
    if (!user) {
      return json({ message: "Technician access required" }, 403, request, env);
    }

    const orderId = Number(String(id || "").replace(/^ORD-/i, ""));
    if (!Number.isInteger(orderId) || orderId <= 0) {
      return json({ message: "Invalid order id" }, 400, request, env);
    }

    const database = getDatabase(env);
    const technician = await database.operations?.getTechnicianRowForUser?.(user.sub);
    if (!technician?.id || !["available", "busy"].includes(String(technician.status || "available"))) {
      return json({ message: "An active technician profile is required" }, 403, request, env);
    }
    if (typeof database.operations?.completeInternalOrder !== "function") {
      return json({ message: "Direct internal completion is unavailable" }, 503, request, env);
    }

    const existingOrder = await serviceOrderStore(env).getById(orderId);
    if (!existingOrder) return json({ message: "Order not found" }, 404, request, env);
    const closureActor = await authorizeClosureActor(env, user, existingOrder);
    if (!closureActor.allowed) return json({ message: "This order is not assigned to you" }, 403, request, env);
    // The appointment-day rule applies to every closer, not only the assigned technician.
    const closureDate = await checkOrderClosureDate(request, env, existingOrder, user);
    if (closureDate.response) return closureDate.response;

    const result = await database.operations.completeInternalOrder({
      orderId,
      actorUserId: Number(user.sub),
      actorTechnicianId: Number(technician.id),
      requestId: String(request.headers.get("x-request-id") || "").slice(0, 100),
    });

    if (result?.outcome === "not_found") return json({ message: "Order not found" }, 404, request, env);
    if (result?.outcome === "wrong_policy") {
      return json({ message: "Provider orders must be closed with OTP" }, 409, request, env);
    }
    if (result?.outcome === "not_assigned") {
      return json({ message: "This order is not assigned to you" }, 403, request, env);
    }
    if (result?.outcome === "inactive") {
      return json({ message: "This order cannot be completed" }, 409, request, env);
    }
    if (result?.outcome !== "completed" || !result.order) {
      return json({ message: "Unable to complete the internal order" }, 409, request, env);
    }
    return json({ order: result.order }, 200, request, env);
  }

  async function approveServiceOrderClosure(request, id, env) {
    const admin = await requireAdmin(request, env);
    if (!admin) {
      return json({ message: "Admin access required" }, 403, request, env);
    }

    const orderId = Number(id);
    if (!Number.isInteger(orderId) || orderId <= 0) {
      return json({ message: "Invalid order id" }, 400, request, env);
    }

    let order = await serviceOrderStore(env).getById(orderId);

    if (!order) {
      return json({ message: "Order not found" }, 404, request, env);
    }

    if (String(order.zamil_closure_status || "idle") !== "otp_submitted") {
      return json({ message: "OTP has not been submitted yet" }, 409, request, env);
    }

    const closureDate = await checkOrderClosureDate(request, env, order, admin, { allowOwnerOverride: true });
    if (closureDate.response) return closureDate.response;
    order = closureDate.order;

    const approvedAt = new Date().toISOString();
    const adminName = String(admin.name || admin.email || "admin").trim();
    const nextAuditLog = normalizeAuditLogEntries([
      ...parseJsonArray(order.audit_log_json),
      {
        type: "zamil_closed",
        actor: "admin",
        message: "اعتمدت الإدارة إغلاق الطلب بعد قبول OTP في بوابة الزامل",
        createdAt: approvedAt,
      },
      closureDate.ownerOverride ? buildClosureDateOverrideAuditEntry(admin, closureDate, approvedAt) : null,
    ].filter(Boolean));

    await serviceOrderStore(env).updateById(orderId, {
      status: "completed",
      approval_status: "approved",
      proof_status: "approved",
      approved_at: approvedAt,
      approved_by: adminName,
      exception_status: "none",
      zamil_closure_status: "closed",
      zamil_closed_at: approvedAt,
      audit_log_json: nextAuditLog,
    });

    if (order.technician_user_id) {
      await createNotification(
        env,
        order.technician_user_id,
        "Task closed",
        `Task #${orderId} has been approved. You may leave the site.`,
        "status_update",
        orderId,
        "technician"
      );
    }

    const updated = await readServiceOrderById(env, orderId);
    return json({ order: updated }, 200, request, env);
  }

  async function uploadServiceOrderPhoto(request, id, env) {
    const user = await requireRoles(request, env, ["admin", "technician"]);
    if (!user) {
      return json({ message: "Unauthorized" }, 401, request, env);
    }

    const orderId = Number(id);
    if (!Number.isInteger(orderId) || orderId <= 0) {
      return json({ message: "Invalid order id" }, 400, request, env);
    }

    const contentType = String(request.headers.get("content-type") || "").toLowerCase();
    if (!contentType.includes("multipart/form-data")) {
      return json({ message: "multipart/form-data is required" }, 415, request, env);
    }

    const declaredSize = Number(request.headers.get("content-length") || 0);
    if (declaredSize > MAX_INSTALLATION_PHOTO_BYTES + 256 * 1024) {
      return json({ message: "Photo must be 8 MB or smaller" }, 413, request, env);
    }

    const existingOrder = await serviceOrderStore(env).getById(orderId);
    if (!existingOrder) {
      return json({ message: "Order not found" }, 404, request, env);
    }
    if (user.role === "technician" && Number(existingOrder.technician_user_id || 0) !== Number(user.sub || user.id || 0)) {
      return json({ message: "This order is assigned to another technician" }, 403, request, env);
    }

    const formData = await request.formData();
    const photo = formData.get("photo");
    if (!photo || typeof photo.arrayBuffer !== "function") {
      return json({ message: "Photo file is required" }, 400, request, env);
    }

    const mimeType = String(photo.type || "").toLowerCase();
    if (!SAFE_PHOTO_MIME_TYPES.has(mimeType)) {
      return json({ message: "Only JPEG, PNG, or WebP images are allowed" }, 415, request, env);
    }
    if (!Number(photo.size || 0) || Number(photo.size || 0) > MAX_INSTALLATION_PHOTO_BYTES) {
      return json({ message: "Photo must be 8 MB or smaller" }, 413, request, env);
    }

    const fileBuffer = new Uint8Array(await photo.arrayBuffer());
    if (!fileBuffer.byteLength || fileBuffer.byteLength > MAX_INSTALLATION_PHOTO_BYTES) {
      return json({ message: "Photo must be 8 MB or smaller" }, 413, request, env);
    }
    if (!photoBytesMatchMimeType(fileBuffer, mimeType)) {
      return json({ message: "Photo content does not match its image type" }, 415, request, env);
    }

    const name = sanitizePhotoFileName(photo.name || `proof-${Date.now()}.jpg`);
    const storageFileName = `order-${orderId}-proof-${Date.now()}-${name}`;
    let storageResult;
    try {
      storageResult = await uploadServicePhoto(env, fileBuffer, storageFileName, mimeType);
    } catch (storageError) {
      console.warn("Service order photo storage failed", {
        orderId,
        message: storageError?.message || String(storageError),
      });
      return json({ message: "Photo storage is unavailable" }, 503, request, env);
    }

    const storageUrl = String(storageResult?.url || "").trim();
    if (!storageUrl || storageUrl.startsWith("data:")) {
      console.warn("Service order photo storage returned an invalid reference", { orderId });
      return json({ message: "Photo storage is unavailable" }, 503, request, env);
    }

    await serviceOrderStore(env).createPhoto({
      orderId,
      imageName: name,
      imageUrl: storageUrl,
      uploadedByUserId: Number(user.sub || user.id) || null,
    });

    const order = await readServiceOrderById(env, orderId);
    return json({ order }, 201, request, env);
  }

  async function uploadTechnicianInstallationPhotos(request, id, env) {
    const user = await requireRoles(request, env, ["technician"]);
    if (!user) {
      return json({ message: "Technician login required" }, 401, request, env);
    }

    const orderRef = normalizeOrderReference(id);
    if (!orderRef) {
      return json({ message: "Invalid work order id" }, 400, request, env);
    }

    const orderRow = await resolveServiceOrderForTechnicianPhotoUpload(env, orderRef);
    if (!orderRow) {
      return json({ message: "Order file not found" }, 404, request, env);
    }

    const assignedUserId = Number(orderRow.technician_user_id || 0);
    const currentUserId = Number(user.sub || user.id || 0);
    if (!assignedUserId || !currentUserId || assignedUserId !== currentUserId) {
      return json({ message: "This order is assigned to another technician" }, 403, request, env);
    }

    const contentType = String(request.headers.get("content-type") || "").toLowerCase();
    if (!contentType.includes("multipart/form-data")) {
      return json({ message: "multipart/form-data is required" }, 415, request, env);
    }

    const formData = await request.formData();
    const completionNote = String(formData.get("completionNote") || "").trim();
    if (completionNote.length > 2000) {
      return json({ message: "Completion note must be 2000 characters or fewer" }, 400, request, env);
    }
    const photos = [...formData.getAll("photos"), ...formData.getAll("photo")]
      .filter((item) => item && typeof item.arrayBuffer === "function");
    if (!photos.length) {
      return json({ message: "At least one photo is required" }, 400, request, env);
    }
    if (photos.length > MAX_INSTALLATION_PHOTOS_PER_UPLOAD) {
      return json({ message: `Upload up to ${MAX_INSTALLATION_PHOTOS_PER_UPLOAD} photos at a time` }, 413, request, env);
    }

    const uploaded = [];
    for (let index = 0; index < photos.length; index += 1) {
      const photo = photos[index];
      const mimeType = String(photo.type || "image/jpeg").toLowerCase();
      if (!SAFE_PHOTO_MIME_TYPES.has(mimeType)) {
        return json({ message: "Only JPEG, PNG, or WebP images are allowed" }, 415, request, env);
      }
      if (Number(photo.size || 0) > MAX_INSTALLATION_PHOTO_BYTES) {
        return json({ message: "Each photo must be 8 MB or smaller" }, 413, request, env);
      }

      const fileBuffer = new Uint8Array(await photo.arrayBuffer());
      if (!fileBuffer.byteLength || fileBuffer.byteLength > MAX_INSTALLATION_PHOTO_BYTES) {
        return json({ message: "Each photo must be 8 MB or smaller" }, 413, request, env);
      }
      if (!photoBytesMatchMimeType(fileBuffer, mimeType)) {
        return json({ message: "Photo content does not match its image type" }, 415, request, env);
      }

      const originalName = sanitizePhotoFileName(photo.name || `installation-photo-${index + 1}.jpg`);
      const fileName = `order-${orderRow.id}-installation-${Date.now()}-${index + 1}-${originalName}`;
      const storageResult = await uploadServicePhotoToStorage(env, fileBuffer, fileName, mimeType);
      await insertServiceOrderPhoto(env, {
        orderId: Number(orderRow.id),
        imageName: originalName,
        imageUrl: storageResult.url,
        uploadedByUserId: currentUserId || null,
      });
      uploaded.push({
        name: originalName,
        url: storageResult.url,
      });
    }

    if (completionNote) {
      await serviceOrderStore(env).updateById(Number(orderRow.id), { completion_note: completionNote });
    }

    const order = await readServiceOrderById(env, Number(orderRow.id));
    return json({ order, photos: uploaded }, 201, request, env);
  }

  /**
   * One logical photo upload from the field app (POST /api/technician/orders/:id/photos).
   *
   * The Idempotency-Key is a client UUID stored with the photo row and bound to the
   * uploading account, the order and the content hash. A retry with the same key
   * returns the first result; the same key with other content or another order is
   * rejected. The object key is derived from (order, account, key, hash), so two
   * concurrent requests write the same object, and the database function decides
   * under the order row lock that only one row exists.
   */
  async function uploadTechnicianOrderPhoto(request, id, env) {
    const user = await requireRoles(request, env, ["technician"]);
    if (!user) return json({ message: "Technician access required", code: "PHOTO_FORBIDDEN" }, 403, request, env);
    const actorUserId = Number(user.sub || user.id || 0);

    const orderId = Number(String(id || "").replace(/^ORD-/i, ""));
    if (!Number.isInteger(orderId) || orderId <= 0) {
      return json({ message: "Invalid order id", code: "ORDER_NOT_FOUND" }, 400, request, env);
    }

    const uploadKey = String(request.headers.get("idempotency-key") || "").trim().toLowerCase();
    if (!PHOTO_UPLOAD_KEY_PATTERN.test(uploadKey)) {
      return json({ message: "A UUID Idempotency-Key is required", code: "PHOTO_KEY_REQUIRED" }, 400, request, env);
    }

    const contentType = String(request.headers.get("content-type") || "").toLowerCase();
    if (!contentType.includes("multipart/form-data")) {
      return json({ message: "multipart/form-data is required", code: "PHOTO_REQUIRED" }, 415, request, env);
    }

    let form;
    try {
      form = await readBoundedPhotoForm(request, MAX_INSTALLATION_PHOTO_BYTES + PHOTO_FORM_OVERHEAD_BYTES);
    } catch (error) {
      if (error?.status === 413) return json({ message: "Photo must be 8 MB or smaller", code: "PHOTO_TOO_LARGE" }, 413, request, env);
      return json({ message: "Multipart form required", code: "PHOTO_REQUIRED" }, 400, request, env);
    }
    const files = [...form.getAll("photo"), ...form.getAll("photos")].filter((item) => item && typeof item.arrayBuffer === "function");
    if (files.length !== 1) {
      return json({ message: "Send exactly one photo per request", code: "PHOTO_REQUIRED" }, 400, request, env);
    }
    const photo = files[0];
    const mimeType = String(photo.type || "").toLowerCase();
    if (!SAFE_PHOTO_MIME_TYPES.has(mimeType)) {
      return json({ message: "Only JPEG, PNG, or WebP images are allowed", code: "PHOTO_TYPE_NOT_ALLOWED" }, 415, request, env);
    }
    const bytes = new Uint8Array(await photo.arrayBuffer());
    if (!bytes.byteLength || bytes.byteLength > MAX_INSTALLATION_PHOTO_BYTES) {
      return json({ message: "Photo must be 8 MB or smaller", code: "PHOTO_TOO_LARGE" }, 413, request, env);
    }
    if (!photoBytesMatchMimeType(bytes, mimeType)) {
      return json({ message: "Photo content does not match its image type", code: "PHOTO_TYPE_NOT_ALLOWED" }, 415, request, env);
    }
    const sha256 = await sha256Hex(bytes);
    const imageName = sanitizePhotoFileName(photo.name || `photo.${PHOTO_EXTENSIONS[mimeType]}`);

    const store = serviceOrderStore(env);
    if (typeof store.registerPhotoUpload !== "function") {
      return json({ message: "Photo upload is unavailable", code: "PHOTO_STORAGE_UNAVAILABLE" }, 503, request, env);
    }

    // Preflight: an earlier result for this key is returned without touching storage.
    const prior = await store.getPhotoUpload(actorUserId, uploadKey);
    if (prior) {
      if (Number(prior.order_id) === orderId && prior.content_sha256 === sha256) {
        return json(photoUploadResult(prior, true), 200, request, env);
      }
      return json({ message: "This upload key was already used for a different photo", code: "PHOTO_KEY_CONFLICT" }, 409, request, env);
    }

    const order = await store.getById(orderId);
    if (!order) return json({ message: "Order not found", code: "ORDER_NOT_FOUND" }, 404, request, env);
    const technician = await getDatabase(env).operations?.getTechnicianRowForUser?.(actorUserId);
    if (!technician?.id || !["available", "busy"].includes(String(technician.status || "available"))) {
      return json({ message: "An active technician profile is required", code: "PHOTO_FORBIDDEN" }, 403, request, env);
    }
    const actor = await authorizeClosureActor(env, user, order);
    if (!actor.allowed) return json({ message: "This order is not assigned to you", code: "PHOTO_FORBIDDEN" }, 403, request, env);
    if (["canceled", "cancelled"].includes(String(order.status || ""))) {
      return json({ message: "This order is canceled", code: "ORDER_INACTIVE" }, 409, request, env);
    }
    if (await store.countPhotos(orderId) >= MAX_PHOTOS_PER_ORDER) {
      return json({ message: `An order can hold up to ${MAX_PHOTOS_PER_ORDER} photos`, code: "PHOTO_LIMIT_REACHED", maxPhotos: MAX_PHOTOS_PER_ORDER }, 409, request, env);
    }

    let storage;
    try {
      storage = createPhotoStorage(env);
    } catch {
      return json({ message: "Photo storage is unavailable", code: "PHOTO_STORAGE_UNAVAILABLE" }, 503, request, env);
    }
    const objectKey = `service-photos/orders/${orderId}/uploads/${actorUserId}/${uploadKey}/${sha256}.${PHOTO_EXTENSIONS[mimeType]}`;
    let createdObject = false;
    let imageUrl;
    try {
      // Same key and content always map to the same object: a concurrent duplicate
      // overwrites identical bytes instead of adding a second object.
      const exists = typeof storage.fileExists === "function" && await storage.fileExists(objectKey);
      const stored = await storage.uploadFile(bytes, objectKey, mimeType);
      createdObject = !exists;
      imageUrl = String(stored?.url || "").trim();
    } catch (error) {
      console.warn("Field photo storage failed", { orderId, message: String(error?.message || error).slice(0, 200) });
      return json({ message: "Photo storage is unavailable", code: "PHOTO_STORAGE_UNAVAILABLE" }, 503, request, env);
    }
    if (!imageUrl || imageUrl.startsWith("data:")) {
      return json({ message: "Photo storage is unavailable", code: "PHOTO_STORAGE_UNAVAILABLE" }, 503, request, env);
    }

    let result;
    try {
      result = await store.registerPhotoUpload({
        orderId, actorUserId, actorTechnicianId: Number(technician.id), uploadKey, sha256,
        sizeBytes: bytes.byteLength, contentType: mimeType, imageName, objectKey, imageUrl,
        maxPhotos: MAX_PHOTOS_PER_ORDER,
      });
    } catch (error) {
      // The row may exist already. Keep the object: a retry with the same key
      // replays or completes against it.
      console.warn("Field photo registration outcome unknown", { orderId, message: String(error?.message || error).slice(0, 200) });
      return json({ message: "Could not confirm the photo; retry with the same key", code: "PHOTO_OUTCOME_UNKNOWN", outcomeUnknown: true }, 503, request, env);
    }

    const outcome = String(result?.outcome || "");
    if (outcome === "created" || outcome === "replayed") {
      return json(photoUploadResult(result.photo, outcome === "replayed", result.photoCount), outcome === "created" ? 201 : 200, request, env);
    }

    // A definitive rejection: remove the object this request added, unless a row uses it.
    if (createdObject) {
      try {
        if (!await store.photoObjectReferenced(objectKey)) await storage.deleteFile(objectKey);
      } catch (error) {
        console.warn("Field photo cleanup failed", { orderId, message: String(error?.message || error).slice(0, 200) });
      }
    }
    const rejection = {
      key_conflict: [409, "PHOTO_KEY_CONFLICT", "This upload key was already used for a different photo"],
      limit_reached: [409, "PHOTO_LIMIT_REACHED", `An order can hold up to ${MAX_PHOTOS_PER_ORDER} photos`],
      forbidden: [403, "PHOTO_FORBIDDEN", "This order is not assigned to you"],
      not_found: [404, "ORDER_NOT_FOUND", "Order not found"],
      inactive: [409, "ORDER_INACTIVE", "This order is canceled"],
    }[outcome] || [503, "PHOTO_OUTCOME_UNKNOWN", "Could not confirm the photo; retry with the same key"];
    return json({ message: rejection[2], code: rejection[1], ...(rejection[1] === "PHOTO_LIMIT_REACHED" ? { maxPhotos: MAX_PHOTOS_PER_ORDER } : {}), ...(rejection[0] === 503 ? { outcomeUnknown: true } : {}) }, rejection[0], request, env);
  }

  function photoUploadResult(row, replayed, photoCount) {
    return {
      replayed: Boolean(replayed),
      ...(Number.isInteger(photoCount) ? { photoCount } : {}),
      photo: {
        id: `photo-${row.id}`,
        uploadKey: row.upload_key,
        orderId: Number(row.order_id),
        name: row.image_name,
        sizeBytes: Number(row.size_bytes || 0),
        contentType: row.content_type,
        sha256: row.content_sha256,
        uploadedAt: row.created_at,
        accessUrl: `/api/operations/order-photos/${row.id}/view`,
      },
    };
  }

  async function viewServiceOrderPhoto(request, id, env) {
    const user = await requireRoles(request, env, ["admin", "operations_manager", "customer_service", "technician"]);
    if (!user) {
      return json({ message: "Internal photo access required" }, 401, request, env);
    }

    const photoId = normalizePhotoId(id);
    if (!Number.isInteger(photoId) || photoId <= 0) {
      return json({ message: "Invalid photo id" }, 400, request, env);
    }

    const photo = await readServiceOrderPhotoById(env, photoId);
    if (!photo) {
      return json({ message: "Photo not found" }, 404, request, env);
    }

    if (user.role === "technician") {
      const currentOrder = await serviceOrderStore(env).getById(Number(photo.order_id));
      const access = currentOrder ? await authorizeClosureActor(env, user, currentOrder) : { allowed: false };
      if (!access.allowed) {
        return json({ message: "This photo is outside your current team scope" }, 403, request, env);
      }
    }

    try {
      const storageResponse = await readServicePhotoFromStorageUrl(env, photo.image_url);
      return new Response(storageResponse.body, {
        status: 200,
        headers: {
          ...buildSecurityHeaders(),
          ...buildCorsHeaders(request, env),
          "Content-Type": storageResponse.headers.get("content-type") || inferPhotoContentType(photo.image_name),
          "Cache-Control": "private, max-age=300",
        },
      });
    } catch (error) {
      const directUrl = readSafeHttpUrl(photo.image_url);
      if (directUrl) {
        return new Response(null, {
          status: 302,
          headers: {
            ...buildSecurityHeaders(),
            ...buildCorsHeaders(request, env),
            Location: directUrl,
            "Cache-Control": "private, no-store",
          },
        });
      }
      console.warn("Service order photo view failed", {
        photoId,
        orderId: photo.order_id,
        message: error?.message || String(error),
      });
      return json({ message: "Photo file is unavailable" }, 404, request, env);
    }
  }

  async function insertServiceOrderPhoto(env, photo) {
    await serviceOrderStore(env).createPhoto(photo);
  }

  async function readServiceOrderPhotoById(env, photoId) {
    return serviceOrderStore(env).getPhoto(photoId);
  }

  async function resolveServiceOrderForTechnicianPhotoUpload(env, reference) {
    const numericId = Number(reference);
    const internalId = Number.isSafeInteger(numericId) && numericId > 0 ? numericId : null;
    if (internalId) {
      const byId = await serviceOrderStore(env).getById(internalId);
      if (byId) return byId;
    }
    return serviceOrderStore(env).findByReference({ reference, matchBy: "woId" });
  }

  async function readServiceOrderPhotosByOrderIds(env, orderIds = []) {
    const normalizedOrderIds = Array.from(
      new Set(
        (orderIds || [])
          .map((value) => Number(value))
          .filter((value) => Number.isInteger(value) && value > 0)
      )
    );

    const photosByOrderId = new Map();
    if (!normalizedOrderIds.length) {
      return photosByOrderId;
    }

    const db = getDatabase(env);
    for (let index = 0; index < normalizedOrderIds.length; index += 50) {
      const chunk = normalizedOrderIds.slice(index, index + 50);
      const { results } = await db.operations.listServiceOrderPhotoRows(chunk);

      for (const photo of results || []) {
        const orderId = Number(photo.order_id);
        if (!photosByOrderId.has(orderId)) {
          photosByOrderId.set(orderId, []);
        }
        photosByOrderId.get(orderId).push(photo);
      }
    }

    return photosByOrderId;
  }

  function buildServiceOrderImportMeta(row = {}, references = {}, importedTechnician = {}) {
    const excelStatus = extractExcelStatusFromNotes(row.notes) || String(row.zamil_status || "").trim();
    return {
      soId: String(references.soId || row.external_order_id || row.request_number || "").trim(),
      woId: String(references.woId || row.external_work_order_id || "").trim(),
      email: extractImportReferenceValue(row, "Email"),
      deliveryDate: extractImportReferenceValue(row, "Delivery date"),
      pickupDate: extractImportReferenceValue(row, "Pickup date"),
      installationDate: extractImportReferenceValue(row, "Installation date"),
      excelStatus,
      withinSLA: extractImportReferenceValue(row, "Completed within SLA"),
      exceedSLA: extractImportReferenceValue(row, "Completed Exceed SLA"),
      courier: extractImportReferenceValue(row, "Courier"),
      courierNum: extractImportReferenceValue(row, "Courier number"),
      chatLog: extractImportReferenceValue(row, "Chat Log") || extractImportReferenceValue(row, "Chat message"),
      techId: importedTechnician.techId || "",
      areaCode: importedTechnician.areaCode || "",
      techCode: importedTechnician.techCode || "",
      areaName: importedTechnician.areaName || extractImportReferenceValue(row, "Area Name"),
      techShortName: importedTechnician.techShortName || extractImportReferenceValue(row, "Tech Short Name"),
      source: String(row.import_source || row.source || "").trim(),
    };
  }

  function mapServiceOrderRow(row, areaClusters = [], photos = []) {
    const references = readServiceOrderReferenceIds({
      request_number: row.request_number,
      external_order_id: row.external_order_id,
      external_work_order_id: row.external_work_order_id,
      notes: row.notes,
    });
    const importedTechnician = readImportedTechnicianAssignment({ notes: row.notes });
    const auditLog = parseJsonArray(row.audit_log_json);
    const assignmentMeta = deriveOrderAssignmentPresentation(row, importedTechnician, auditLog);
    const importMeta = buildServiceOrderImportMeta(row, references, importedTechnician);

    return {
      id: `ORD-${row.id}`,
      numericId: row.id,
      archivedAt: row.archived_at || null,
      archivedByUserId: row.archived_by_user_id || null,
      archiveReason: row.archive_reason || '',
      requestNumber: row.request_number || row.customer_name,
      soId: importMeta.soId,
      woId: importMeta.woId,
      providerId: String(row.provider_id || "").trim(),
      importSource: String(row.import_source || "").trim(),
      externalOrderId: String(row.external_order_id || "").trim(),
      externalWorkOrderId: String(row.external_work_order_id || "").trim(),
      customerName: row.customer_name,
      email: importMeta.email,
      phone: row.phone,
      secondaryPhone: row.secondary_phone || "",
      whatsappPhone: row.whatsapp_phone || row.phone,
      district: row.district || "",
      city: row.city || "",
      cityCode: String(row.city_code || "").trim(),
      ...resolveOrderRegionFields(row.city || ""),
      ...resolveInternalAreaCluster({ city: row.city, district: row.district }, areaClusters),
      addressText: row.address_text || "",
      landmark: row.landmark || "",
      mapLink: row.map_link || row.address,
      address: row.address,
      acType: row.ac_type,
      warehouseReceivedAt: row.warehouse_received_at
        ? String(row.warehouse_received_at).trim()
        : null,
      warehouseReceivedByUserId: row.warehouse_received_by_user_id ? String(row.warehouse_received_by_user_id) : "",
      serviceCategory: row.service_category || "split_installation",
      standardDurationMinutes: Math.max(1, Number(row.standard_duration_minutes) || 120),
      workStartedAt: row.work_started_at,
      completionNote: row.completion_note || "",
      delayReason: row.delay_reason || "",
      delayNote: row.delay_note || "",
      workType: row.work_type || "",
      acCount: Number(row.ac_count || 1),
      status: row.status,
      zamilStatus: importMeta.excelStatus,
      returnPhase: String(row.return_phase || "").trim(),
      returnStartedAt: String(row.return_started_at || "").trim(),
      returnDeadline: String(row.return_deadline || "").trim(),
      returnSource: String(row.return_source || "").trim(),
      externalStatus: importMeta.excelStatus,
      priority: row.priority || "normal",
      deliveryType: normalizeDeliveryType(row.delivery_type),
      taskDate: getOrderTaskDate(row),
      preferredDate: row.preferred_date || row.scheduled_date,
      preferredTime: row.preferred_time || row.scheduled_time || "",
      deliveryDate: importMeta.deliveryDate,
      pickupDate: importMeta.pickupDate,
      installationDate: importMeta.installationDate,
      scheduledDate: row.scheduled_date,
      scheduledTime: row.scheduled_time || "",
      coordinationNote: row.coordination_note || "",
      source: row.source || INPUT_METHODS.MANUAL,
      sourceChannel: row.source || INPUT_METHODS.MANUAL,
      orderSourceCode: String(row.order_source_code || "").trim(),
      intakeChannelCode: String(row.intake_channel_code || "").trim(),
      importMethodCode: String(row.import_method_code || "").trim(),
      notes: row.notes,
      customerAction: row.customer_action || "none",
      rescheduleReason: row.reschedule_reason || "",
      cancellationReason: row.cancellation_reason || "",
      canceledAt: row.canceled_at,
      completedAt: row.completed_at || row.updated_at,
      approvalStatus: row.approval_status || "pending",
      proofStatus: row.proof_status || "pending_review",
      approvedAt: row.approved_at,
      approvedBy: row.approved_by || "",
      clientSignature: row.client_signature || "",
      zamilClosureStatus: row.zamil_closure_status || "idle",
      closurePolicy: row.closure_policy || "provider_otp",
      zamilCloseRequestedAt: row.zamil_close_requested_at,
      zamilOtpSubmittedAt: row.zamil_otp_submitted_at,
      zamilClosedAt: row.zamil_closed_at,
      suspensionReason: row.suspension_reason || "",
      suspensionNote: row.suspension_note || "",
      suspendedAt: row.suspended_at,
      exceptionStatus: row.exception_status || "none",
      auditLog,
      zamilHistory: readZamilHistory(row.zamil_history_json),
      technicianId: row.technician_id ? String(row.technician_id) : "",
      technicianName: row.technician_name || "غير معين",
      assignmentSource: assignmentMeta.source || "",
      assignmentReason: assignmentMeta.reason || "",
      assignmentAuto: assignmentMeta.autoAssigned === true,
      assignmentCreatedAt: assignmentMeta.createdAt || "",
      withinSLA: importMeta.withinSLA,
      exceedSLA: importMeta.exceedSLA,
      courier: importMeta.courier,
      courierNum: importMeta.courierNum,
      chatLog: importMeta.chatLog,
      techId: importMeta.techId,
      areaCode: importMeta.areaCode,
      techCode: importMeta.techCode,
      areaName: importMeta.areaName,
      techShortName: importMeta.techShortName,
      importMeta,
      controlVersion: Math.max(0, Number(row.control_version) || 0),
      createdAt: row.created_at,
      updatedAt: row.updated_at,
      acDetails: parseAcDetails(row),
      extras: {
        copperMeters: Number(row.copper_meters || 0),
        baseIncluded: Boolean(row.base_included),
        totalPrice: Number(row.extras_total || 0),
      },
      serviceItems: parseServiceItems(row),
      photos: (photos || []).map((photo) => ({
        id: `photo-${photo.id}`,
        name: photo.image_name,
        url: photo.image_url,
        accessUrl: `/api/operations/order-photos/${photo.id}/view`,
        uploadedAt: photo.created_at,
      })),
    };
  }

  function reconcileAcDetailType(item, serviceText = "") {
    const itemType = resolveAcDetailType(item);
    const serviceType = inferAcTypeFromDeviceName(serviceText);
    if (!serviceText) {
      return itemType;
    }
    if (serviceType !== "split" && itemType === "split") {
      return serviceType;
    }
    return itemType;
  }

  function parseAcDetails(row) {
    const devicesText =
      extractImportReferenceValue(row, "Devices") ||
      String(row.work_type || "").trim();

    try {
      const parsed = parseJsonValue(row.service_items_json)
        .map((item, index) => {
          const sourceText = [item?.name, item?.description, item?.type]
            .map((value) => String(value || "").trim())
            .filter(Boolean)
            .join(" ");
          if (!sourceText && !devicesText) {
            return null;
          }
          return {
            id: String(item?.id || `ac-${row.id}-${index}`),
            type: reconcileAcDetailType(item, devicesText),
            name: String(item?.name || item?.description || "").trim(),
            description: String(item?.description || item?.name || "").trim(),
            quantity: Math.max(1, Number(item?.quantity) || 1),
          };
        })
        .filter(Boolean);

      if (parsed.length) {
        return parsed;
      }
    } catch {
      // Fall through to derived device details.
    }

    return buildAcDetailsFromDeviceText(devicesText, Number(row.ac_count || 0) || 1);
  }

  function parseServiceItems(row) {
    try {
      return normalizeServiceItems(parseJsonValue(row.service_items_json));
    } catch {
      return [];
    }
  }

  function parseJsonValue(value) {
    if (Array.isArray(value)) {
      return value;
    }
    if (value && typeof value === "object") {
      return [value];
    }
    return JSON.parse(value || "[]");
  }

  function readOrdersPagination(url) {
    const page = Math.max(1, Math.min(100000, Number.parseInt(url.searchParams.get("page") || "1", 10) || 1));
    const requestedPageSize = Number.parseInt(url.searchParams.get("pageSize") || url.searchParams.get("limit") || "50", 10);
    const pageSize = Math.max(1, Math.min(200, Number.isFinite(requestedPageSize) ? requestedPageSize : 50));
    return {
      page,
      pageSize,
      offset: (page - 1) * pageSize,
    };
  }

  function readOrdersCursor(url) {
    const rawCursor = String(url.searchParams.get("cursor") || "").trim();
    if (!rawCursor) {
      return null;
    }

    try {
      const decoded = JSON.parse(atob(rawCursor));
      const id = Number(decoded?.id || 0);
      const value = String(decoded?.value || "").trim();
      const sortBy = String(decoded?.sortBy || "").trim();
      const direction = String(decoded?.direction || "").trim().toLowerCase();
      if (!Number.isInteger(id) || id <= 0 || !value || !sortBy || !["asc", "desc"].includes(direction)) {
        return null;
      }

      return { id, value, sortBy, direction };
    } catch {
      return null;
    }
  }

  function readOrdersFilters(url) {
    const get = (key) => String(url.searchParams.get(key) || "").trim();
    return {
      status: get("status"),
      city: get("city"),
      technicianId: get("technicianId"),
      dateFrom: get("dateFrom") || get("from"),
      dateTo: get("dateTo") || get("to"),
      search: get("search") || get("q"),
      source: get("source"),
    };
  }

  async function buildServiceOrdersWhereClause(env, user, filters) {
    const clauses = [];
    const bindings = [];
    const taskDateExpression = buildTaskDateSqlExpression();

    if (filters.status) {
      const statuses = filters.status
        .split(",")
        .map((item) => String(item || "").trim())
        .filter(Boolean)
        .slice(0, 12);
      if (statuses.length) {
        clauses.push(`o.status IN (${statuses.map(() => "?").join(", ")})`);
        bindings.push(...statuses);
      }
    }

    const cityValues = Array.isArray(filters.cityValues) && filters.cityValues.length
      ? filters.cityValues
      : filters.city ? resolveServiceOrderCityFilter(filters.city).cities : [];
    if (cityValues.length) {
      if (cityValues.length > 1) {
        clauses.push(`o.city IN (${cityValues.map(() => "?").join(", ")})`);
        bindings.push(...cityValues);
      } else {
        clauses.push("LOWER(o.city) = LOWER(?)");
        bindings.push(cityValues[0]);
      }
    }

    const acTypes = Array.isArray(filters.acTypes) ? filters.acTypes.map(String).filter(Boolean).slice(0, 12) : [];
    if (acTypes.length) {
      clauses.push(`LOWER(o.ac_type) IN (${acTypes.map(() => "LOWER(?)").join(", ")})`);
      bindings.push(...acTypes);
    }

    if (filters.warehouseReceipt === "received") clauses.push("o.warehouse_received_at IS NOT NULL");
    if (filters.warehouseReceipt === "not_received") clauses.push("o.warehouse_received_at IS NULL");

    if (filters.source) {
      clauses.push("LOWER(o.source) = LOWER(?)");
      bindings.push(filters.source);
    }

    if (filters.dateFrom) {
      clauses.push(`${taskDateExpression} >= ?`);
      bindings.push(filters.dateFrom.slice(0, 10));
    }

    if (filters.dateTo) {
      clauses.push(`${taskDateExpression} <= ?`);
      bindings.push(filters.dateTo.slice(0, 10));
    }

    if (filters.search) {
      const searchValue = `${filters.search.replace(/[%_]/g, "\\$&")}%`;
      clauses.push(
        `(o.request_number LIKE ? ESCAPE '\\' OR o.external_order_id LIKE ? ESCAPE '\\' OR o.external_work_order_id LIKE ? ESCAPE '\\' OR o.phone LIKE ? ESCAPE '\\' OR o.secondary_phone LIKE ? ESCAPE '\\' OR o.whatsapp_phone LIKE ? ESCAPE '\\' OR o.customer_name LIKE ? ESCAPE '\\')`
      );
      bindings.push(searchValue, searchValue, searchValue, searchValue, searchValue, searchValue, searchValue);
    }

    const technicianIds = Array.isArray(filters.technicianIds)
      ? filters.technicianIds.map(Number).filter((id) => Number.isInteger(id) && id > 0).slice(0, 100)
      : [];
    if (technicianIds.length) {
      clauses.push(`o.technician_id IN (${technicianIds.map(() => "?").join(", ")})`);
      bindings.push(...technicianIds);
    } else if (filters.technicianId) {
      if (filters.technicianId === "unassigned") {
        clauses.push("o.technician_id IS NULL");
      } else {
        const technicianId = Number(filters.technicianId);
        if (Number.isInteger(technicianId) && technicianId > 0) {
          clauses.push("o.technician_id = ?");
          bindings.push(technicianId);
        }
      }
    }

    if (filters.slaRisk) {
      clauses.push("(o.status IN ('delayed', 'suspended') OR LOWER(COALESCE(o.notes, '')) LIKE '%completed exceed sla:%yes%')");
    }

    if (user.role === "technician") {
      const technician = await getDatabase(env).operations.getTechnicianRowForUser(
        Number(user.sub || user.id || 0)
      );
      if (!technician) {
        clauses.push("1 = 0");
      } else {
        clauses.push("o.technician_id = ?");
        bindings.push(Number(technician.id));
      }
    }

    return {
      sql: clauses.length ? `WHERE ${clauses.join(" AND ")}` : "",
      bindings,
    };
  }

  function resolveServiceOrderCityFilter(value) {
    const option = getTechnicianCoverageByKey(value);
    if (!option) {
      return { cities: [String(value || "").trim()] };
    }

    if (option.type === "region") {
      return {
        cities: uniqueServiceOrderCityFilterValues(
          (technicianCoverageRegionMembers[option.key] || [])
            .flatMap((key) => getCoverageCityFilterValues(getTechnicianCoverageByKey(key)))
        ),
      };
    }

    return { cities: uniqueServiceOrderCityFilterValues(getCoverageCityFilterValues(option)) };
  }

  function getCoverageCityFilterValues(option) {
    if (!option) {
      return [];
    }
    return [option.ar, option.en, option.key, ...(option.aliases || [])]
      .map((item) => String(item || "").trim())
      .filter(Boolean);
  }

  function uniqueServiceOrderCityFilterValues(values = []) {
    return Array.from(new Set(values.map((item) => String(item || "").trim()).filter(Boolean)));
  }

  function readOrdersSort(url) {
    const sortBy = String(url.searchParams.get("sortBy") || "scheduledDate").trim();
    const direction = String(url.searchParams.get("sortDir") || "desc").toLowerCase() === "asc" ? "asc" : "desc";
    const taskDateExpression = buildTaskDateSqlExpression();
    const sortColumns = {
      id: "o.id",
      createdAt: "o.created_at",
      updatedAt: "o.updated_at",
      scheduledDate: taskDateExpression,
      status: "o.status",
      city: "o.city",
      customerName: "o.customer_name",
    };
    const column = sortColumns[sortBy] || sortColumns.scheduledDate;
    const tieBreakDirection = direction === "asc" ? "ASC" : "DESC";
    return {
      by: sortColumns[sortBy] ? sortBy : "scheduledDate",
      column,
      direction,
      sql: `ORDER BY ${column} ${tieBreakDirection}, o.id ${tieBreakDirection}`,
    };
  }

  function buildOrdersCursorWhereClause(cursor, sort) {
    if (!cursor || cursor.sortBy !== sort.by || cursor.direction !== sort.direction) {
      return { sql: "", bindings: [] };
    }

    const operator = sort.direction === "asc" ? ">" : "<";
    return {
      sql: `(${sort.column} ${operator} ? OR (${sort.column} = ? AND o.id ${operator} ?))`,
      bindings: [cursor.value, cursor.value, cursor.id],
    };
  }

  function combineWhereClauses(primary, extra) {
    const clauses = [];
    if (primary.sql) {
      clauses.push(primary.sql.replace(/^WHERE\s+/i, ""));
    }
    if (extra.sql) {
      clauses.push(extra.sql.replace(/^WHERE\s+/i, ""));
    }

    return {
      sql: clauses.length ? `WHERE ${clauses.join(" AND ")}` : "",
      bindings: [...(primary.bindings || []), ...(extra.bindings || [])],
    };
  }

  function createOrdersCursor(row, sort) {
    const value =
      sort.by === "id"
        ? String(row.id || "")
        : sort.by === "createdAt"
          ? String(row.created_at || "")
          : sort.by === "updatedAt"
            ? String(row.updated_at || "")
            : sort.by === "status"
              ? String(row.status || "")
              : sort.by === "city"
                ? String(row.city || "")
                : sort.by === "customerName"
                  ? String(row.customer_name || "")
                  : getOrderTaskDate(row);

    if (!value || !row.id) {
      return null;
    }

    return btoa(JSON.stringify({ sortBy: sort.by, direction: sort.direction, value, id: Number(row.id) }));
  }

  function getOrderTaskDate(row) {
    if (String(row?.closure_policy || "").trim() === "internal_direct") {
      const localDate = normalizeImportedDateValue(row?.scheduled_date) || normalizeImportedDateValue(row?.preferred_date);
      if (localDate) return localDate;
    }
    return (
      normalizeImportedDateValue(extractImportReferenceValue(row, "Installation date")) ||
      normalizeImportedDateValue(row?.scheduled_date) ||
      normalizeImportedDateValue(row?.preferred_date) ||
      normalizeImportedDateValue(extractImportReferenceValue(row, "Delivery date")) ||
      normalizeImportedDateValue(extractImportReferenceValue(row, "Pickup date")) ||
      normalizeImportedDateValue(row?.created_at) ||
      ""
    );
  }

  function normalizeImportedDateValue(value) {
    const text = String(value || "").trim();
    if (!text) {
      return "";
    }

    const iso = text.match(/(\d{4})-(\d{1,2})-(\d{1,2})/);
    if (iso) {
      return `${iso[1]}-${String(iso[2]).padStart(2, "0")}-${String(iso[3]).padStart(2, "0")}`;
    }

    const dmy = text.match(/(\d{1,2})[-/](\d{1,2})[-/](\d{4})/);
    if (dmy) {
      return `${dmy[3]}-${String(dmy[2]).padStart(2, "0")}-${String(dmy[1]).padStart(2, "0")}`;
    }

    return "";
  }

  function normalizeOrderReference(value) {
    return String(value || "")
      .trim()
      .replace(/^ORD-/i, "")
      .replace(/[^\w-]+/g, "")
      .slice(0, 120);
  }

  /** The assigned technician, or the top-level team manager when the order belongs to the
   *  manager or to a direct member of the manager's team. The internal completion function
   *  re-checks the same rule inside its row lock. */
  async function authorizeClosureActor(env, user, order) {
    if (Number(order.technician_user_id) === Number(user.sub)) return { allowed: true, actor: "technician" };
    const operations = getDatabase(env).operations || {};
    if (typeof operations.getTechnicianRowForUser !== "function") return { allowed: false };
    const actor = await operations.getTechnicianRowForUser(user.sub || user.id);
    const orderTechnicianId = Number(order.technician_id || 0);
    if (!actor || !isTechnicianTeamManager(actor) || !orderTechnicianId) return { allowed: false };
    if (orderTechnicianId === Number(actor.id)) return { allowed: true, actor: "technician_manager" };
    const team = typeof operations.listTeamTechnicianRows === "function"
      ? (await operations.listTeamTechnicianRows(actor.id)).results || []
      : [];
    const isDirectMember = team.some((member) => Number(member.id) === orderTechnicianId
      && String(member.team_role || "") === "member"
      && Number(member.manager_technician_id || 0) === Number(actor.id));
    return isDirectMember ? { allowed: true, actor: "technician_manager" } : { allowed: false };
  }

  function isTechnicianTeamManager(technician = {}) {
    return (
      String(technician.team_role || "") === "manager" &&
      !technician.manager_technician_id
    );
  }

  function sanitizePhotoFileName(value) {
    const cleaned = String(value || "")
      .trim()
      .replace(/[\\/]/g, "-")
      .replace(/[^a-zA-Z0-9._-]+/g, "-")
      .replace(/-+/g, "-")
      .replace(/^\.+/, "")
      .slice(0, 120);
    return cleaned || "installation-photo.jpg";
  }

  function normalizePhotoId(value) {
    const normalized = String(value || "").trim().replace(/^photo-/i, "");
    const numeric = Number(normalized);
    return Number.isInteger(numeric) ? numeric : NaN;
  }

  function readSafeHttpUrl(value) {
    const text = String(value || "").trim();
    if (!/^https?:\/\//i.test(text)) {
      return "";
    }
    try {
      const url = new URL(text);
      return url.protocol === "http:" || url.protocol === "https:" ? url.toString() : "";
    } catch {
      return "";
    }
  }

  function inferPhotoContentType(value) {
    const name = String(value || "").toLowerCase();
    if (name.endsWith(".png")) return "image/png";
    if (name.endsWith(".webp")) return "image/webp";
    if (name.endsWith(".gif")) return "image/gif";
    return "image/jpeg";
  }

  function buildTaskDateSqlExpression() {
    return [
      "COALESCE(",
      "CASE WHEN o.closure_policy = 'internal_direct' THEN COALESCE(NULLIF(o.scheduled_date, ''), NULLIF(o.preferred_date, '')) END,",
      buildNoteDateSqlExpression("Installation date"),
      ",",
      "NULLIF(o.scheduled_date, '')",
      ",",
      "NULLIF(o.preferred_date, '')",
      ",",
      buildNoteDateSqlExpression("Delivery date"),
      ",",
      buildNoteDateSqlExpression("Pickup date"),
      ",",
      "DATE(o.created_at)",
      ")",
    ].join(" ");
  }

  function buildNoteDateSqlExpression(label) {
    const escapedLabel = String(label || "").replace(/'/g, "''");
    const marker = `${escapedLabel}:`;
    const start = `instr(o.notes, '${marker}')`;
    const valueStart = `${start} + ${marker.length}`;
    const tail = `substr(o.notes, ${valueStart})`;
    const rawValue = `trim(substr(o.notes, ${valueStart}, CASE WHEN instr(${tail}, char(10)) > 0 THEN instr(${tail}, char(10)) - 1 ELSE length(o.notes) END))`;
    return `NULLIF(CASE WHEN ${start} > 0 AND ${rawValue} GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]*' THEN substr(${rawValue}, 1, 10) WHEN ${start} > 0 AND ${rawValue} GLOB '[0-9][0-9]-[0-9][0-9]-[0-9][0-9][0-9][0-9]*' THEN substr(${rawValue}, 7, 4) || '-' || substr(${rawValue}, 4, 2) || '-' || substr(${rawValue}, 1, 2) ELSE '' END, '')`;
  }

  function normalizeExternalWorkOrderId(value) {
    const normalized = String(value || "").replace(/\D+/g, "").trim();
    return /^\d{10,14}$/.test(normalized) ? normalized : "";
  }

  async function readZamilScheduleDate(env, workOrderId, order = null) {
    if(order&&capturedZamilSource(env)) {
      try {
        const result=await capturedZamilSource(env).observe(order);
        return {ok:true,date:result.date,record:result.record,order:{...order,...result.order},captured:true};
      }catch(error){return {ok:false,date:error.proposedDate||'',record:null,error};}
    }
    try {
      const response = await requestProvider(
        env,
        `installation-teams/work-orders/${encodeURIComponent(workOrderId)}`,
        { method: "GET" }
      );
      const body = response?.body;
      const record = body && typeof body === "object" ? body.workOrder || body.record || body : null;
      if (!record || typeof record !== "object" || !Object.keys(record).length) {
        return { ok: false, date: "", record: null };
      }
      const info = resolveZamilTaskDateInfo(record);
      return { ok: true, date: info.basis === "fallback" ? "" : normalizeClosureDate(info.date), record };
    } catch (error) {
      console.warn("Zamil schedule date read failed; using the stored order date", {
        workOrderId,
        message: String(error?.message || error || "").slice(0, 300),
      });
      return { ok: false, date: "", record: null };
    }
  }

  async function syncOrderScheduleDateFromZamil(env, order, zamilDate) {
    const localDate = normalizeClosureDate(order.scheduled_date);
    if (!zamilDate || zamilDate === localDate) return order;
    const syncedAt = now().toISOString();
    const auditLog = normalizeAuditLogEntries([
      ...parseJsonArray(order.audit_log_json),
      {
        type: "zamil_date_sync",
        actor: "system",
        source: "zamil",
        message: `تم تحديث تاريخ الطلب من موقع الزامل من ${localDate || "بدون تاريخ"} إلى ${zamilDate}.`,
        createdAt: syncedAt,
      },
    ]);
    await serviceOrderStore(env).updateById(Number(order.id), {
      scheduled_date: zamilDate,
      preferred_date: zamilDate,
      audit_log_json: auditLog,
    });
    return { ...order, scheduled_date: zamilDate, preferred_date: zamilDate, audit_log_json: auditLog };
  }

  // Closing is allowed only on the order's scheduled date (Asia/Riyadh). Zamil orders
  // read the live provider date first and store it locally when it changed.
  async function checkOrderClosureDate(request, env, order, actor, { allowOwnerOverride = false } = {}) {
    let current = order;
    let liveRecord = null;
    const providerSource = isZamilProviderOrder(order);
    let effectiveDate = normalizeClosureDate(order.scheduled_date);
    if (providerSource) {
      const workOrderId = resolveClosureWorkOrderId(order);
      if (workOrderId) {
        const live = await readZamilScheduleDate(env, workOrderId, order);
        if(live.error&&!readAssignmentWriteConflict(live.error)){
          const failure=zamilCaptureFailure(live.error);
          return {order,ownerOverride:false,response:json(failure,failure.status,request,env,{'x-rentit-incident-detail':zamilCaptureFailureDetail(live.error)})};
        }
        if(live.order)current=live.order;
        liveRecord = live.record;
        if (live.ok||live.error) {
          effectiveDate = live.date;
          if (live.date) {
            try {
              if(live.error)throw live.error;
              if(!live.captured)current = await syncOrderScheduleDateFromZamil(env, order, live.date);
            } catch (error) {
              const conflict = readAssignmentWriteConflict(error);
              if (!conflict) throw error;
              if (typeof writeAuditLog !== "function") throw new Error("Schedule conflict audit persistence is required");
              await writeAuditLog(env, request, {
                required: true,
                eventType: AUDIT_EVENT_TYPES.ORDER_UPDATE,
                actor,
                action: "zamil_schedule_sync_conflict",
                targetType: "service_order",
                targetId: String(order.id),
                targetLabel: String(order.request_number || order.id),
                before: {
                  scheduledDate: normalizeClosureDate(order.scheduled_date),
                  preferredDate: normalizeClosureDate(order.preferred_date),
                  technicianId: Number(order.technician_id || 0) || null,
                },
                metadata: {
                  source: "zamil", workOrderId, proposedScheduledDate: live.date,
                  localUpdateApplied: false, ...conflict,
                },
              });
              return {
                order, ownerOverride: false,
                response: json({
                  code: "ZAMIL_SCHEDULE_ASSIGNMENT_CONFLICT",
                  message: conflict.retryable
                    ? "تعذر تحديث موعد الزامل بسبب تعديل متزامن. أعد المحاولة بعد تحديث الطلب."
                    : "موعد الزامل يتعارض مع سياسة الإسناد أو سعة المدير. سُجل التعارض للمراجعة قبل الإغلاق.",
                  orderId: Number(order.id),
                  localScheduledDate: normalizeClosureDate(order.scheduled_date),
                  proposedScheduledDate: live.date,
                  ...conflict,
                }, 409, request, env),
              };
            }
          }
        }
      }
    }

    const rejection = evaluateOrderClosureDate({
      scheduledDate: effectiveDate,
      today: getClosureTodayString(now()),
      providerSource,
    });
    if (!rejection) return { order: current, liveRecord, ownerOverride: false, response: null };

    const ownerOverride = allowOwnerOverride
      && String(actor?.role || "").trim() === "admin"
      && await isSystemOwner(env, actor?.sub ?? actor?.id);
    if (ownerOverride) {
      return { order: current, liveRecord, ownerOverride: true, overriddenCode: rejection.body.code, response: null };
    }
    return { order: current, ownerOverride: false, response: json(rejection.body, rejection.status, request, env) };
  }

  async function writeClosureDateOverrideAudit(request, env, actor, orderId, closureDate) {
    if (typeof writeAuditLog !== "function") return;
    await writeAuditLog(env, request, {
      eventType: AUDIT_EVENT_TYPES.ORDER_STATUS_CHANGE,
      actor,
      action: "order_closure_date_override",
      targetType: "service_order",
      targetId: String(orderId),
      targetLabel: String(closureDate.order?.request_number || orderId),
      before: { scheduledDate: closureDate.order?.scheduled_date || "" },
      after: { status: "completed" },
      metadata: { overriddenCode: closureDate.overriddenCode, authority: "system_owner" },
    });
  }

  function buildClosureDateOverrideAuditEntry(actor, closureDate, createdAt) {
    return {
      type: "closure_date_override",
      actor: "system_owner",
      user: String(actor?.email || actor?.name || actor?.sub || ""),
      message: `أغلق مالك النظام الطلب رغم أن تاريخه ليس تاريخ اليوم (${closureDate.overriddenCode}).`,
      createdAt,
    };
  }

  function resolveClosureWorkOrderId(order = {}) {
    const direct = normalizeExternalWorkOrderId(order.external_work_order_id);
    if (direct || typeof readServiceOrderReferenceIds !== "function") return direct;
    const references = readServiceOrderReferenceIds(order) || {};
    return normalizeExternalWorkOrderId(references.woId || references.workOrderId);
  }

  function isRetryableProviderError(error) {
    const status = Number(error?.httpStatus || 0);
    return !status || [408, 425, 429].includes(status) || status >= 500 || error?.retryable === true;
  }

  function providerClosureErrorResponse(error, request, env, jsonResponse, otpWasSubmitted) {
    const status = Number(error?.httpStatus || 0);
    const message = String(error?.message || "").toLowerCase();

    if (isRetryableProviderError(error)) {
      return jsonResponse(
        {
          message: otpWasSubmitted
            ? "تعذر تأكيد نتيجة رمز التحقق. حدّث الطلب قبل أي محاولة جديدة."
            : "تعذر تأكيد طلب الإغلاق لدى المزود. حدّث الطلب قبل المحاولة مجدداً.",
          outcomeUnknown: true,
        },
        503,
        request,
        env
      );
    }
    if (status === 400 || status === 409 || status === 422 || message.includes("otp") || message.includes("code")) {
      return jsonResponse({ message: otpWasSubmitted ? "الرمز غير صحيح أو منتهي الصلاحية." : "حالة المزود لا تسمح بطلب الإغلاق." }, 422, request, env);
    }
    return jsonResponse({ message: "تعذر إكمال الإغلاق لدى المزود." }, 502, request, env);
  }

  return {
    listServiceOrders,
    getTechnicianOrders,
    getTechnicianOrderById,
    updateTechnicianWarehouseReceipt,
    cancelServiceOrder,
    updateServiceOrderStatus,
    updateServiceOrderStatusBatch,
    syncServiceOrdersFromAndroid,
    providerSyncOrders,
    quickUpdateCompactOrderStatus,
    requestServiceOrderClosure,
    submitServiceOrderClosureOtp,
    completeInternalServiceOrder,
    approveServiceOrderClosure,
    listClosureMonitor,
    reconcileServiceOrderClosure,
    updateServiceOrderExtras,
    uploadServiceOrderPhoto,
    uploadTechnicianInstallationPhotos,
    uploadTechnicianOrderPhoto,
    viewServiceOrderPhoto,
    readServiceOrderById,
    readDashboardServiceOrders,
    readServiceOrderPhotosByOrderIds,
    mapServiceOrderRow,
  };
}
