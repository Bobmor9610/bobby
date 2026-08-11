import { AUDIT_ACTIONS, AUDIT_EVENT_TYPES } from "./auditService.js";
import { buildCorsHeaders, buildSecurityHeaders, hasValidProviderSyncToken } from "../modules/securityGateway.js";
import { INPUT_METHODS, ORDER_STATUSES, SOURCE_COMPANIES, USER_ROLES } from "../constants/index.js";
import { isZamilClosedReturnStatus, isZamilOpenReturnStatus, resolveReturnFieldsFromSyncItem } from "./returnsService.js";
import { readServicePhotoFromStorageUrl, uploadServicePhotoToStorage } from "./r2StorageService.js";
import { requestZamilWithEnv } from "./zamilTechnicianService.js";

const MAX_INSTALLATION_PHOTOS_PER_UPLOAD = 8;
const MAX_INSTALLATION_PHOTO_BYTES = 8 * 1024 * 1024;
const MAX_TECHNICIAN_ORDER_MERGE_WINDOW = 1000;

function normalizeTechnicianOrderDate(value = "") {
  const match = String(value || "").match(/\d{4}-\d{2}-\d{2}/);
  return match?.[0] || "";
}

function readTechnicianOrderNoteValue(row = {}, label = "") {
  const escaped = String(label || "").replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const match = String(row?.notes || "").match(new RegExp(`(?:^|\\n)${escaped}\\s*:\\s*(.+?)(?:\\n|$)`, "i"));
  return String(match?.[1] || "").trim();
}

function getTechnicianOrderTaskDate(row = {}) {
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

export function filterTechnicianOrderRows(rows = [], filters = {}) {
  const statuses = String(filters.status || "")
    .split(",")
    .map((status) => status.trim().toLowerCase())
    .filter(Boolean)
    .slice(0, 12);
  const allowedStatuses = new Set(statuses);
  const dateFrom = normalizeTechnicianOrderDate(filters.dateFrom);
  const dateTo = normalizeTechnicianOrderDate(filters.dateTo);
  const operationalDate = normalizeTechnicianOrderDate(filters.operationalDate);
  const workQueue = ["follow-up", "returns"].includes(filters.workQueue) ? filters.workQueue : "";

  return (rows || []).filter((row) => {
    const status = String(row?.status || "").trim().toLowerCase();
    if (allowedStatuses.size && !allowedStatuses.has(status)) return false;
    const taskDate = getTechnicianOrderTaskDate(row);
    if (dateFrom && (!taskDate || taskDate < dateFrom)) return false;
    if (dateTo && (!taskDate || taskDate > dateTo)) return false;
    const openReturn = isOpenTechnicianReturn(row);
    if (workQueue === "returns") return openReturn;
    if (workQueue === "follow-up") {
      const closureStatus = String(row?.zamil_closure_status || "").trim().toLowerCase();
      return (
        openReturn ||
        ["suspended", "rescheduled", "in_transit"].includes(status) ||
        ["requested", "otp_submitted"].includes(closureStatus) ||
        Boolean(operationalDate && taskDate && taskDate < operationalDate)
      );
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
  return {
    results: merged.slice(offset, offset + pageSize),
    hasMore: offset + pageSize < merged.length,
  };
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
    calculateElapsedMinutes,
    createNotification,
    notifyUsersByRoles,
    notifyOperationsManagersAboutNewOrder,
    notifyOperationsManagersAboutStatusChange,
    maybeNotifyOperationsManagersAboutReturnOverdue,
    writeAuditLog,
    getDatabase,
    resolveImportedTechnicianTarget,
    buildImportedAssignmentAuditEntry,
    readTechnicianExcelCodeLookup,
    readTechnicianAutoAssignmentContext,
    registerAutoAssignedOrderLoad,
    buildTechnicianTaskNotificationBody,
    requestProvider = requestZamilWithEnv,
  } = deps;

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

    const pagination = readOrdersPagination(url);
    const filters = readOrdersFilters(url);
    const sort = readOrdersSort(url);
    const cursor = readOrdersCursor(url);
    const includeTotal = String(url.searchParams.get("includeTotal") || "true").toLowerCase() !== "false";

    const db = getDatabase(env);
    if (db.provider !== "d1" && typeof db.operations.listServiceOrderRowsForApi === "function") {
      const { results, total, hasMore } = await db.operations.listServiceOrderRowsForApi({
        filters,
        sort,
        pagination,
        includeTotal,
        user,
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
      const reportedTotal = includeTotal ? Number(total || 0) : pagination.offset + items.length + (hasMore ? 1 : 0);
      const totalPages = includeTotal && pagination.pageSize > 0 ? Math.ceil(reportedTotal / pagination.pageSize) : null;
      const nextCursor = hasMore && rawRows.length && !cursor ? createOrdersCursor(rawRows[rawRows.length - 1], sort) : null;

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

    const countRow = includeTotal
      ? await env.DB.prepare(`SELECT COUNT(*) AS total FROM service_orders o ${where.sql}`)
          .bind(...where.bindings)
          .first()
      : null;
    const total = includeTotal ? Number(countRow?.total || 0) : null;
    const rowsLimit = includeTotal ? pagination.pageSize : pagination.pageSize + 1;

    const rowsStatement = env.DB.prepare(
      `SELECT
        o.id, o.customer_name, o.request_number, o.phone, o.secondary_phone, o.whatsapp_phone, o.district, o.city, o.address,
        o.address_text, o.landmark, o.map_link, o.ac_type, o.service_category,
        o.standard_duration_minutes, o.work_started_at, o.completion_note, o.delay_reason, o.delay_note,
        o.work_type, o.ac_count, o.status, o.priority, o.delivery_type, o.preferred_date, o.preferred_time, o.scheduled_date, o.scheduled_time,
        o.coordination_note, o.source, o.notes, o.customer_action, o.reschedule_reason, o.cancellation_reason, o.canceled_at,
        o.completed_at, o.approval_status,
        o.proof_status, o.approved_at, o.approved_by, o.client_signature, o.zamil_closure_status, o.zamil_close_requested_at,
        o.zamil_otp_code, o.zamil_otp_submitted_at, o.zamil_closed_at, o.suspension_reason, o.suspension_note,
        o.suspended_at, o.exception_status, o.audit_log_json, o.copper_meters, o.base_included, o.extras_total,
        o.service_items_json, o.provider_id, o.import_source, o.external_order_id, o.external_work_order_id,
        o.zamil_status, o.return_phase, o.return_started_at, o.return_deadline, o.return_source,
        o.created_at, o.updated_at,
        t.id AS technician_id, t.name AS technician_name, t.user_id AS technician_user_id
       FROM service_orders o
       LEFT JOIN technicians t ON t.id = o.technician_id
       ${queryWhere.sql}
       ${sort.sql}
       LIMIT ? OFFSET ?`
    ).bind(...queryWhere.bindings, rowsLimit, cursor ? 0 : pagination.offset);

    const { results } = await rowsStatement.all();
    const rawRows = includeTotal ? results || [] : (results || []).slice(0, pagination.pageSize);
    const hasMore = includeTotal
      ? pagination.offset + (results || []).length < total
      : (results || []).length > pagination.pageSize;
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
    const row = await env.DB.prepare(
      `SELECT
        o.id, o.customer_name, o.request_number, o.phone, o.secondary_phone, o.whatsapp_phone, o.district, o.city, o.address,
        o.address_text, o.landmark, o.map_link, o.ac_type, o.service_category,
        o.standard_duration_minutes, o.work_started_at, o.completion_note, o.delay_reason, o.delay_note,
        o.work_type, o.ac_count, o.status, o.priority, o.delivery_type, o.preferred_date, o.preferred_time, o.scheduled_date, o.scheduled_time,
        o.coordination_note, o.source, o.notes, o.customer_action, o.reschedule_reason, o.cancellation_reason, o.canceled_at,
        o.completed_at, o.approval_status,
        o.proof_status, o.approved_at, o.approved_by, o.client_signature, o.zamil_closure_status, o.zamil_close_requested_at,
        o.zamil_otp_code, o.zamil_otp_submitted_at, o.zamil_closed_at, o.suspension_reason, o.suspension_note,
        o.suspended_at, o.exception_status, o.audit_log_json, o.copper_meters, o.base_included, o.extras_total,
        o.service_items_json, o.provider_id, o.import_source, o.external_order_id, o.external_work_order_id,
        o.zamil_status, o.return_phase, o.return_started_at, o.return_deadline, o.return_source,
        o.created_at, o.updated_at,
        t.id AS technician_id, t.name AS technician_name, t.user_id AS technician_user_id
       FROM service_orders o
       LEFT JOIN technicians t ON t.id = o.technician_id
       WHERE o.id = ?`
    )
      .bind(Number(orderId))
      .first();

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
    const pagination = readOrdersPagination(url);
    const requestFilters = readOrdersFilters(url);
    const includeCompleted = String(url.searchParams.get("includeCompleted") || "").toLowerCase() === "true";
    const requestedCompletedLimit = Number.parseInt(url.searchParams.get("completedLimit") || "50", 10);
    const completedPagination = {
      page: 1,
      pageSize: Math.max(1, Math.min(100, Number.isFinite(requestedCompletedLimit) ? requestedCompletedLimit : 50)),
      offset: 0,
    };
    if (pagination.offset + pagination.pageSize > MAX_TECHNICIAN_ORDER_MERGE_WINDOW) {
      return json(
        { message: "Requested technician order page is too deep; narrow the date or queue filter" },
        400,
        request,
        env
      );
    }
    const expandedPagination = {
      page: 1,
      pageSize: pagination.offset + pagination.pageSize,
      offset: 0,
    };
    const db = getDatabase(env);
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
      const teamRows = typeof db.operations.listTeamTechnicianRows === "function"
        ? (await db.operations.listTeamTechnicianRows(technician.id)).results || []
        : [];
      const teamTechnicians = (teamRows || []).map((row) => mapTechnician(row));
      const isRegionalLead = isTechnicianTeamManager(technician);
      const scopedTechnicianIds = Array.from(
        new Set(
          isRegionalLead
            ? [Number(technician.id), ...teamTechnicians.map((item) => Number(item.id)).filter(Boolean)]
            : [Number(technician.id)]
        )
      ).filter(Boolean);
      const scopedUser = { ...user, role: "technician", technicianIds: scopedTechnicianIds };
      const [orderPage, completedOrderPage] = await Promise.all([
        db.operations.listServiceOrderRowsForApi({
          filters: { ...requestFilters, technicianIds: scopedTechnicianIds },
          sort: { by: "id", direction: "desc" },
          pagination: expandedPagination,
          includeTotal: false,
          user: scopedUser,
        }),
        includeCompleted
          ? db.operations.listServiceOrderRowsForApi({
              filters: { ...requestFilters, status: "completed", workQueue: "", technicianIds: scopedTechnicianIds },
              sort: { by: "id", direction: "desc" },
              pagination: completedPagination,
              includeTotal: false,
              user: scopedUser,
            })
          : Promise.resolve({ results: [], hasMore: false }),
      ]);
      const exceptionTechnicians = isRegionalLead
        ? [technician, ...teamRows]
        : [technician];
      const exceptionRows = await readTechnicianImportedExceptionOrderRows(env, exceptionTechnicians);
      const filteredExceptions = filterTechnicianOrderRows(exceptionRows, requestFilters);
      const filteredPrimaryRows = filterTechnicianOrderRows(orderPage.results || [], requestFilters);
      const scopedPage = paginateTechnicianOrderRows(filteredPrimaryRows, filteredExceptions, pagination);
      const completedFilters = { ...requestFilters, status: "completed", workQueue: "" };
      const completedExceptions = filterTechnicianOrderRows(exceptionRows, completedFilters);
      const completedPrimaryRows = filterTechnicianOrderRows(completedOrderPage.results || [], completedFilters);
      const completedPage = paginateTechnicianOrderRows(
        completedPrimaryRows,
        completedExceptions,
        completedPagination
      );
      const scopedResults = scopedPage.results;
      const completedResults = completedPage.results;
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
            page: pagination.page,
            pageSize: pagination.pageSize,
            hasMore: Boolean(orderPage.hasMore || scopedPage.hasMore),
          },
          completedPagination: includeCompleted
            ? { page: 1, pageSize: completedPagination.pageSize, hasMore: Boolean(completedOrderPage.hasMore || completedPage.hasMore) }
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
          pagination: expandedPagination,
          includeTotal: false,
        }),
        includeCompleted
          ? db.operations.listServiceOrderRowsForApi({
              filters: { ...requestFilters, status: "completed", workQueue: "" },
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
      const filteredExceptions = filterTechnicianOrderRows(exceptionRows, requestFilters);
      const filteredPrimaryRows = filterTechnicianOrderRows(orderPage.results || [], requestFilters);
      const scopedPage = paginateTechnicianOrderRows(filteredPrimaryRows, filteredExceptions, pagination);
      const completedFilters = { ...requestFilters, status: "completed", workQueue: "" };
      const completedExceptions = filterTechnicianOrderRows(exceptionRows, completedFilters);
      const completedPrimaryRows = filterTechnicianOrderRows(completedOrderPage.results || [], completedFilters);
      const completedPage = paginateTechnicianOrderRows(
        completedPrimaryRows,
        completedExceptions,
        completedPagination
      );
      const scopedResults = scopedPage.results;
      const completedResults = completedPage.results;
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
            hasMore: Boolean(orderPage.hasMore || scopedPage.hasMore),
          },
          completedPagination: includeCompleted
            ? { page: 1, pageSize: completedPagination.pageSize, hasMore: Boolean(completedOrderPage.hasMore || completedPage.hasMore) }
            : null,
        },
        200,
        request,
        env
      );
    }

    const technician = await env.DB.prepare(
      `SELECT
        t.id,
        t.user_id,
        t.name,
        t.phone,
        t.zone,
        t.coverage_json,
        t.status,
        COALESCE(t.notes, '') AS notes,
        COALESCE(t.excel_technician_code, '') AS excel_technician_code,
        t.manager_technician_id,
        t.team_role,
        u.email
       FROM technicians t
       LEFT JOIN users u ON u.id = t.user_id
       WHERE t.user_id = ?`
    )
      .bind(Number(user.sub))
      .first();

    if (!technician) {
      return json({ message: "Profile not found" }, 404, request, env);
    }

    const { results: teamRows } = await env.DB.prepare(
      `SELECT
        id,
        user_id,
        name,
        phone,
        zone,
        coverage_json,
        status,
        COALESCE(notes, '') AS notes,
        COALESCE(excel_technician_code, '') AS excel_technician_code,
        manager_technician_id,
        team_role
       FROM technicians
       WHERE manager_technician_id = ? AND team_role = 'member'
       ORDER BY name ASC`
    )
      .bind(Number(technician.id))
      .all();

    const teamTechnicians = (teamRows || []).map((row) => mapTechnician(row));
    const isRegionalLead = isTechnicianTeamManager(technician);
    const scopedTechnicianIds = Array.from(
      new Set(
        isRegionalLead
          ? [Number(technician.id), ...teamTechnicians.map((item) => Number(item.id)).filter(Boolean)]
          : [Number(technician.id)]
      )
    );
    const technicianPlaceholders = scopedTechnicianIds.map(() => "?").join(", ");

    const statement = env.DB.prepare(
      `SELECT
        o.id, o.customer_name, o.request_number, o.phone, o.secondary_phone, o.whatsapp_phone, o.district, o.city, o.address,
        o.address_text, o.landmark, o.map_link, o.ac_type, o.service_category, o.standard_duration_minutes,
        o.work_started_at, o.completion_note, o.delay_reason, o.delay_note, o.work_type, o.ac_count, o.status, o.priority,
        o.delivery_type, o.preferred_date, o.preferred_time, o.scheduled_date, o.scheduled_time, o.coordination_note, o.source,
        o.notes, o.customer_action, o.reschedule_reason, o.cancellation_reason, o.canceled_at, o.completed_at, o.approval_status,
        o.proof_status, o.approved_at, o.approved_by, o.client_signature, o.zamil_closure_status, o.zamil_close_requested_at,
        o.zamil_otp_code, o.zamil_otp_submitted_at, o.zamil_closed_at, o.suspension_reason, o.suspension_note, o.suspended_at,
        o.exception_status, o.audit_log_json, o.copper_meters, o.base_included, o.extras_total, o.service_items_json,
        o.provider_id, o.import_source, o.external_order_id, o.external_work_order_id,
        o.zamil_status, o.return_phase, o.return_started_at, o.return_deadline, o.return_source,
        o.created_at, o.updated_at, t.id AS technician_id, t.name AS technician_name, t.user_id AS technician_user_id
       FROM service_orders o
       LEFT JOIN technicians t ON t.id = o.technician_id
       WHERE o.technician_id IN (${technicianPlaceholders})
       ORDER BY o.id DESC`
    ).bind(...scopedTechnicianIds);

    const { results } = await statement.all();
    const mergedScopedResults = mergeOrderRowsById(
      results || [],
      await readTechnicianImportedExceptionOrderRows(env, [technician, ...teamTechnicians])
    );
    const filteredScopedResults = filterTechnicianOrderRows(mergedScopedResults, requestFilters);
    const scopedPage = paginateTechnicianOrderRows(filteredScopedResults, [], pagination);
    const scopedResults = scopedPage.results;
    const completedFilteredResults = includeCompleted
      ? filterTechnicianOrderRows(mergedScopedResults, { ...requestFilters, status: "completed", workQueue: "" })
      : [];
    const completedPage = paginateTechnicianOrderRows(completedFilteredResults, [], completedPagination);
    const completedResults = completedPage.results;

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
          ? { page: 1, pageSize: completedPagination.pageSize, hasMore: completedPage.hasMore }
          : null,
        pagination: {
          page: pagination.page,
          pageSize: pagination.pageSize,
          hasMore: scopedPage.hasMore,
        },
      },
      200,
      request,
      env
    );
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
    const existing = await env.DB.prepare(
      `SELECT o.id, o.service_items_json, t.user_id AS technician_user_id
       FROM service_orders o
       LEFT JOIN technicians t ON t.id = o.technician_id
       WHERE o.id = ?`
    )
      .bind(orderId)
      .first();

    if (!existing) {
      return json({ message: "Order not found" }, 404, request, env);
    }

    if (user.role === "technician" && Number(existing.technician_user_id) !== Number(user.sub)) {
      return json({ message: "This order is not assigned to you" }, 403, request, env);
    }

    const extrasTotal =
      calculateExtrasTotal(copperMeters, Boolean(baseIncluded)) +
      calculateServiceItemsTotal(parseStoredServiceItems(existing.service_items_json));

    await env.DB.prepare(
      `UPDATE service_orders
       SET copper_meters = ?, base_included = ?, extras_total = ?, updated_at = CURRENT_TIMESTAMP
       WHERE id = ?`
    )
      .bind(copperMeters, baseIncluded, extrasTotal, orderId)
      .run();

    const order = await readServiceOrderById(env, orderId);
    return json({ order }, 200, request, env);
  }

  async function readTechnicianImportedExceptionOrderRows(env, technicians = []) {
    const technicianMatches = buildTechnicianImportMatchList(technicians);
    if (!technicianMatches.length) {
      return [];
    }

    const db = getDatabase(env);
    if (db.provider !== "d1" && typeof db.operations.listTechnicianImportedExceptionCandidateRows === "function") {
      const requestedCodes = technicianMatches.flatMap((technician) => [
        technician.excelCode,
        technician.techId,
        technician.techCode,
      ]).filter(Boolean);
      const { results } = await db.operations.listTechnicianImportedExceptionCandidateRows(requestedCodes);
      return (results || []).filter((row) => doesImportedOrderBelongToTechnicians(row, technicianMatches));
    }

    const { results } = await env.DB.prepare(
      `SELECT
        o.id, o.customer_name, o.request_number, o.phone, o.secondary_phone, o.whatsapp_phone, o.district, o.city, o.address,
        o.address_text, o.landmark, o.map_link, o.ac_type, o.service_category, o.standard_duration_minutes,
        o.work_started_at, o.completion_note, o.delay_reason, o.delay_note, o.work_type, o.ac_count, o.status, o.priority,
        o.delivery_type, o.preferred_date, o.preferred_time, o.scheduled_date, o.scheduled_time, o.coordination_note, o.source,
        o.notes, o.customer_action, o.reschedule_reason, o.cancellation_reason, o.canceled_at, o.completed_at, o.approval_status,
        o.proof_status, o.approved_at, o.approved_by, o.client_signature, o.zamil_closure_status, o.zamil_close_requested_at,
        o.zamil_otp_code, o.zamil_otp_submitted_at, o.zamil_closed_at, o.suspension_reason, o.suspension_note, o.suspended_at,
        o.exception_status, o.audit_log_json, o.copper_meters, o.base_included, o.extras_total, o.service_items_json,
        o.provider_id, o.import_source, o.external_order_id, o.external_work_order_id,
        o.zamil_status, o.return_phase, o.return_started_at, o.return_deadline, o.return_source,
        o.created_at, o.updated_at, t.id AS technician_id, t.name AS technician_name, t.user_id AS technician_user_id
       FROM service_orders o
       LEFT JOIN technicians t ON t.id = o.technician_id
       WHERE (o.technician_id IS NULL OR o.technician_id = 0)
         AND (
           o.status IN ('canceled', 'return_request')
           OR COALESCE(o.return_phase, '') IN ('open', 'resolved', 'canceled')
           OR lower(COALESCE(o.zamil_status, '')) LIKE '%return request%'
           OR lower(COALESCE(o.zamil_status, '')) LIKE '%return requested%'
           OR lower(COALESCE(o.zamil_status, '')) LIKE '%return in progress%'
           OR lower(COALESCE(o.zamil_status, '')) LIKE '%partially completed%'
           OR lower(COALESCE(o.zamil_status, '')) LIKE '%partial%'
           OR lower(COALESCE(o.notes, '')) LIKE '%excel status: return request%'
           OR lower(COALESCE(o.notes, '')) LIKE '%excel status: partially completed%'
         )
       ORDER BY o.id DESC
       LIMIT 500`
    ).all();

    return (results || []).filter((row) => doesImportedOrderBelongToTechnicians(row, technicianMatches));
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

  function normalizeTechnicianImportCode(value) {
    return String(value || "")
      .trim()
      .toUpperCase()
      .replace(/\s+/g, "")
      .replace(/[–—]/g, "-");
  }

  async function cancelServiceOrder(request, id, env) {
    const user = await requireRoles(request, env, ["admin", "technician"]);
    if (!user) {
      return json({ message: "Unauthorized" }, 401, request, env);
    }

    const orderId = Number(id);
    if (!Number.isInteger(orderId) || orderId <= 0) {
      return json({ message: "Invalid order id" }, 400, request, env);
    }

    const existing = await env.DB.prepare(
      `SELECT
        o.id,
        o.customer_name,
        o.notes,
        o.technician_id,
        t.user_id AS technician_user_id
       FROM service_orders o
       LEFT JOIN technicians t ON t.id = o.technician_id
       WHERE o.id = ?`
    )
      .bind(orderId)
      .first();

    if (!existing) {
      return json({ message: "Order not found" }, 404, request, env);
    }

    if (user.role === "technician" && Number(existing.technician_user_id) !== Number(user.sub)) {
      return json({ message: "This order is not assigned to you" }, 403, request, env);
    }

    const body = await readJson(request);
    const reason = String(body.reason || "").trim();
    const nextNotes = [existing.notes, reason].filter(Boolean).join(" | ");

    await env.DB.prepare(
      "UPDATE service_orders SET status = 'canceled', notes = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?"
    )
      .bind(nextNotes, orderId)
      .run();

    if (user.role !== "operations_manager") {
      await notifyOperationsManagersAboutStatusChange(
        env,
        "تم إلغاء الطلب",
        `تم إلغاء الطلب #${orderId}${reason ? ` بسبب: ${reason}` : ""}.`,
        orderId
      );
    }

    const updated = await readServiceOrderById(env, orderId);
    return json({ order: updated }, 200, request, env);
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
    const database = getDatabase(env);
    const hasSupabaseStatusWriter =
      database.provider !== "d1" && typeof database.operations.updateOrderStatus === "function";
    const hasReturnTransition =
      Object.prototype.hasOwnProperty.call(body, "returnPhase")
      || Object.prototype.hasOwnProperty.call(body, "return_phase");
    if (hasSupabaseStatusWriter && !hasReturnTransition) {
      const requestedStatus = String(body.status || "").trim();
      if (!["pending", "scheduled", "in_transit", "completed", "canceled", "return_request", "rescheduled"].includes(requestedStatus)) {
        return json({ message: "Invalid status" }, 400, request, env);
      }
      if (isTechnician && ["canceled", "return_request"].includes(requestedStatus)) {
        return json({ message: "Technicians cannot apply this status" }, 403, request, env);
      }
      if (requestedStatus === "rescheduled" && !isTechnician) {
        return json({ message: "This reschedule flow is reserved for technicians" }, 403, request, env);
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
      if (isTechnician && requestedStatus === "rescheduled") {
        await notifyUsersByRoles(
          env,
          ["admin", "customer_service"],
          "طلب إعادة جدولة من الفني",
          `طلب الفني إعادة جدولة الطلب بسبب: ${suspensionReason}.`,
          normalizedOrderId
        );
        await notifyOperationsManagersAboutStatusChange(
          env,
          "طلب إعادة جدولة من الفني",
          `طلب الفني إعادة جدولة الطلب بسبب: ${suspensionReason}.`,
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

    const order = await env.DB.prepare(
      `SELECT
        o.id, o.customer_name, o.request_number, o.status, o.audit_log_json,
        o.return_phase, o.return_started_at, o.return_deadline, o.return_source,
        o.suspension_reason, o.suspension_note, o.suspended_at, o.exception_status,
        t.user_id AS technician_user_id
       FROM service_orders o
       LEFT JOIN technicians t ON t.id = o.technician_id
       WHERE o.id = ?`
    )
      .bind(orderId)
      .first();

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

      await env.DB.prepare(
        `UPDATE service_orders
         SET status = ?, return_phase = ?, return_started_at = ?, return_source = ?,
             audit_log_json = ?, updated_at = CURRENT_TIMESTAMP
         WHERE id = ?`
      )
        .bind(
          nextStatus,
          requestedReturnPhase,
          nextReturnStartedAt,
          nextReturnSource,
          JSON.stringify(nextAuditLog),
          orderId
        )
        .run();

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

    const status = isTechnician && requestedStatus === "rescheduled" ? "suspended" : requestedStatus;
    const allowedStatuses = isTechnician
      ? ["pending", "scheduled", "in_transit", "completed", "rescheduled", "suspended"]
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

    if (String(order.status || "").trim() === "return_request" && status === "completed") {
      return json(
        { message: "Resolve the return with returnPhase=resolved; return requests cannot be completed" },
        409,
        request,
        env
      );
    }

    if (isTechnician && Number(order.technician_user_id) !== Number(user.sub)) {
      return json({ message: "This order is not assigned to you" }, 403, request, env);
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
    ]);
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

    await env.DB.prepare(
      `UPDATE service_orders
       SET status = ?, suspension_reason = ?, suspension_note = ?, suspended_at = ?, exception_status = ?,
           completed_at = ?, audit_log_json = ?, updated_at = CURRENT_TIMESTAMP
       WHERE id = ?`
    )
      .bind(status, suspensionReason, suspensionNote, suspendedAt, exceptionStatus, completedAt, JSON.stringify(nextAuditLog), orderId)
      .run();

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
        "الطلب في الطريق",
        `الطلب رقم ${order.request_number || order.customer_name} في الطريق للعميل الآن.`,
        orderId
      );
    }

    if (status === "completed") {
      await notifyUsersByRoles(
        env,
        ["admin", "customer_service"],
        "تم إنهاء الطلب من الفني",
        `قام الفني بإنهاء الطلب رقم ${order.request_number || order.customer_name}.`,
        orderId
      );
    }

    if (requestedStatus === "rescheduled") {
      await notifyUsersByRoles(
        env,
        ["admin", "customer_service"],
        "طلب إعادة جدولة من الفني",
        `طلب الفني إعادة جدولة الطلب رقم ${order.request_number || order.customer_name}${suspensionReason ? ` بسبب: ${suspensionReason}` : ""}.`,
        orderId
      );
    }

    if (status !== String(order.status || "").trim()) {
      await notifyOperationsManagersAboutStatusChange(
        env,
        requestedStatus === "rescheduled" ? "طلب إعادة جدولة من الفني" : "تم تحديث حالة الطلب",
        requestedStatus === "rescheduled"
          ? `طلب الفني إعادة جدولة الطلب رقم ${order.request_number || order.customer_name}${suspensionReason ? ` بسبب: ${suspensionReason}` : ""}.`
          : `تم تحديث حالة الطلب رقم ${order.request_number || order.customer_name} إلى ${mapOrderStatusLabel(status)}${suspensionReason ? ` بسبب: ${suspensionReason}` : ""}.`,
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

  function inferAcTypeFromDeviceName(value) {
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
    return "split";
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
      counts.set(type, (counts.get(type) || 0) + Math.max(1, Number(entry?.quantity) || 1));
    }

    const fallbackCount = Math.max(0, Number(item?.deviceCount || item?.acCount) || 0);
    if (!counts.size && fallbackCount > 0) {
      counts.set("split", fallbackCount);
    }

    return Array.from(counts.entries()).map(([type, quantity], index) => ({
      id: `device-${index}-${type}`,
      type,
      quantity: Math.max(1, Number(quantity) || 1),
    }));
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
    const row = await env.DB.prepare(
      "SELECT id, user_id, name FROM technicians WHERE id = ?"
    )
      .bind(numericId)
      .first();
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

  async function notifyTechnicianAboutDesktopAssignment(env, technician, order, message) {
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
      "تم إسناد مهمة لك تلقائيًا",
      body,
      "assignment",
      Number(order?.id || 0),
      "technician"
    );
  }

  async function applyDesktopSyncAssignmentToExistingOrder(env, order, item, user, options = {}) {
    if (Number(order?.technician_id || 0) > 0) {
      return { assigned: false, reason: "already_assigned" };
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

    await env.DB.prepare(
      "UPDATE service_orders SET technician_id = ?, audit_log_json = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ? AND technician_id IS NULL"
    )
      .bind(Number(assignment.technician.id), JSON.stringify(nextAuditLog), Number(order.id))
      .run();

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
      `تم إسناد الطلب رقم ${order.request_number || order.id} لك تلقائيًا من مزامنة سطح المكتب.`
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
    const deviceCount = Math.max(0, Number(item?.deviceCount ?? item?.acCount ?? nextServiceItems.length ?? 0) || 0);
    const customerName = String(item?.customer || item?.customerName || "").trim() || "عميل غير محدد";
    const phone = String(item?.phone || "").trim();
    const address = String(item?.address || "").trim();
    const providerId = providerFields.providerId || String(options.exportProvider || SOURCE_COMPANIES.ZAMIL).trim();
    const importSource = providerFields.importSource || INPUT_METHODS.DESKTOP_SYNC;
    const externalOrderId = providerFields.externalOrderId || soId;
    const externalWorkOrderId = providerFields.externalWorkOrderId || resolveBatchOrderReference(item, "woId");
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

    const result = await env.DB.prepare(
      `INSERT INTO service_orders (
        customer_name, request_number, phone, secondary_phone, whatsapp_phone, district, city, address, address_text,
        landmark, map_link, ac_type, service_category, standard_duration_minutes, work_type, ac_count, status, priority,
        delivery_type, preferred_date, preferred_time, scheduled_date, scheduled_time, coordination_note, source, notes,
        customer_action, reschedule_reason, cancellation_reason, canceled_at, completed_at, technician_id, copper_meters,
        base_included, extras_total, service_items_json, audit_log_json, provider_id, import_source, external_order_id,
        external_work_order_id, zamil_status, return_phase, return_started_at, return_deadline, return_source,
        created_by_user_id, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP)`
    )
      .bind(
        customerName,
        soId,
        phone,
        "",
        phone,
        district,
        city,
        address,
        address,
        "",
        "",
        "split",
        "internal_request",
        120,
        "Installation",
        deviceCount,
        status,
        "normal",
        "scheduled",
        preferredDate,
        "",
        scheduledDate,
        "",
        "",
        options.batchSource || "desktop-zamil-sync",
        notes,
        "none",
        "",
        "",
        status === "canceled" ? now : null,
        status === "completed" ? now : null,
        linkedTechnicianId,
        0,
        false,
        0,
        JSON.stringify(nextServiceItems),
        JSON.stringify(auditLog),
        providerId,
        importSource,
        externalOrderId,
        externalWorkOrderId,
        zamilStatus,
        returnFields.returnPhase,
        returnFields.returnStartedAt,
        returnDeadlineValue(returnFields.returnDeadline, returnFields.returnStartedAt || now),
        returnFields.returnSource,
        Number(user?.sub || 0) || null
      )
      .run();

    const createdId = Number(result?.meta?.last_row_id || 0);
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
        `تم إسناد الطلب رقم ${soId} لك تلقائيًا من مزامنة سطح المكتب.`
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
    if (desktopBatch && typeof readTechnicianExcelCodeLookup === "function") {
      assignmentOptions.technicianCodeLookup = await readTechnicianExcelCodeLookup(env);
      assignmentOptions.areaClusters = await readInternalAreaClusters(env);
    }

    async function finalizeDesktopSyncAssignment(orderId, item) {
      if (!desktopBatch || !orderId) {
        return null;
      }
      const refreshed = await env.DB.prepare(
        `SELECT id, request_number, city, district, notes, technician_id, audit_log_json
         FROM service_orders
         WHERE id = ?`
      )
        .bind(Number(orderId))
        .first();
      if (!refreshed) {
        return null;
      }
      return applyDesktopSyncAssignmentToExistingOrder(env, refreshed, item, user, assignmentOptions);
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
            status: requestedStatus,
            providerId: normalizeProviderSyncFields(item).providerId,
            result: assignResult?.assigned ? "created_assigned" : "created",
            assigned: assignResult?.assigned === true,
            assignmentSource: assignResult?.assignmentSource || "",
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
        });
        const assignResult = await finalizeDesktopSyncAssignment(order.id, item);
        if (assignResult?.assigned) {
          report.assigned += 1;
        }
        if (!changed) {
          report.unchanged += 1;
          report.matched += 1;
          report.items.push({
            reference,
            id: order.id,
            status: requestedStatus,
            providerId: normalizeProviderSyncFields(item).providerId,
            result: assignResult?.assigned ? "assigned" : "unchanged",
            assigned: assignResult?.assigned === true,
            assignmentSource: assignResult?.assignmentSource || "",
          });
          continue;
        }
        report.updated += 1;
        report.matched += 1;
        report.items.push({
          reference,
          id: order.id,
          oldStatus: order.status,
          status: requestedStatus,
          providerId: normalizeProviderSyncFields(item).providerId,
          result: assignResult?.assigned ? "updated_assigned" : "updated",
          assigned: assignResult?.assigned === true,
          assignmentSource: assignResult?.assignmentSource || "",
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

    const report = {
      received: orders.length,
      created: 0,
      updated: 0,
      unchanged: 0,
      skipped: 0,
      failed: [],
      items: [],
    };

    const seenWorkOrderIds = new Set();
    for (const rawItem of orders) {
      try {
        const item = normalizeAndroidOrderForSync(rawItem);
        if (!item.woId) {
          report.skipped += 1;
          report.failed.push({ soId: item.soId, woId: "", reason: "missing_wo_id" });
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
          const changed = await updateServiceOrderFromAndroid(env, existing, item, user);
          if (changed) {
            report.updated += 1;
            report.items.push({ soId: item.soId, woId: item.woId, id: Number(existing.id), status: item.status, result: "updated", matchKey: "woId" });
          } else {
            report.unchanged += 1;
            report.items.push({ soId: item.soId, woId: item.woId, id: Number(existing.id), status: item.status, result: "unchanged", matchKey: "woId" });
          }
          continue;
        }

        const orderId = await createServiceOrderFromAndroid(env, item, user);
        report.created += 1;
        report.items.push({ soId: item.soId, woId: item.woId, id: orderId, status: item.status, result: "created", matchKey: "woId" });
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
    const deviceCount = Math.max(0, Number(rawItem?.deviceCount ?? rawItem?.acCount ?? 0) || 0);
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

      const placeholders = chunk.map(() => "?").join(",");
      const { results } = await env.DB.prepare(
        `SELECT
          id, customer_name, request_number, phone, whatsapp_phone, district, city, address, address_text,
          ac_count, status, preferred_date, scheduled_date, source, notes, service_items_json, audit_log_json,
          provider_id, import_source, external_order_id, external_work_order_id, zamil_status,
          return_phase, return_started_at, return_deadline, return_source, canceled_at, completed_at
         FROM service_orders
         WHERE provider_id = ? AND ${safeColumn} IN (${placeholders})
         ORDER BY id DESC`
      )
        .bind(providerId, ...chunk)
        .all();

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

      const placeholders = chunk.map(() => "?").join(",");
      const { results } = await env.DB.prepare(
        `SELECT
          id, customer_name, request_number, phone, whatsapp_phone, district, city, address, address_text,
          ac_count, status, preferred_date, scheduled_date, source, notes, service_items_json, audit_log_json,
          provider_id, import_source, external_order_id, external_work_order_id, zamil_status,
          return_phase, return_started_at, return_deadline, return_source, canceled_at, completed_at
         FROM service_orders
         WHERE request_number IN (${placeholders})
         ORDER BY id DESC`
      )
        .bind(...chunk)
        .all();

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
    const status = item.siteStatus || "pending";
    const returnFields = resolveReturnFieldsFromSyncItem(item, status);
    const serviceItems = normalizeDesktopDevices(item);
    const nextServiceItemsJson = serviceItems.length ? JSON.stringify(serviceItems) : String(existing.service_items_json || "[]");
    const now = new Date().toISOString();
    const completedAt = status === "completed" ? existing.completed_at || now : null;
    const canceledAt = status === "canceled" ? existing.canceled_at || now : null;
    const nextNotes = mergeDesktopSyncNotes(existing.notes, item, returnFields.zamilStatus || item.zamilStatus);
    const nextScheduledDate = item.installationDate || item.pickupDate || String(existing.scheduled_date || existing.preferred_date || "").trim();
    const nextPreferredDate = item.installationDate || item.pickupDate || String(existing.preferred_date || existing.scheduled_date || "").trim();
    const nextDeviceCount = Number(item.deviceCount ?? existing.ac_count ?? 0) || 0;

    const changed =
      String(existing.customer_name || "") !== item.customerName ||
      String(existing.phone || "") !== item.phone ||
      String(existing.whatsapp_phone || "") !== item.phone ||
      String(existing.city || "") !== item.city ||
      String(existing.district || "") !== item.district ||
      String(existing.address_text || "") !== item.address ||
      Number(existing.ac_count || 0) !== nextDeviceCount ||
      String(existing.status || "") !== status ||
      String(existing.scheduled_date || "") !== nextScheduledDate ||
      String(existing.preferred_date || "") !== nextPreferredDate ||
      String(existing.source || "") !== item.source ||
      String(existing.provider_id || "") !== item.providerId ||
      String(existing.import_source || "") !== item.importSource ||
      String(existing.external_order_id || "") !== item.externalOrderId ||
      String(existing.external_work_order_id || "") !== item.externalWorkOrderId ||
      String(existing.notes || "") !== nextNotes ||
      String(existing.service_items_json || "[]") !== nextServiceItemsJson ||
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

    await env.DB.prepare(
      `UPDATE service_orders
       SET customer_name = ?,
           phone = ?,
           whatsapp_phone = ?,
           city = ?,
           district = ?,
           address = ?,
           address_text = ?,
           ac_count = ?,
           status = ?,
           preferred_date = ?,
           scheduled_date = ?,
           source = ?,
           provider_id = ?,
           import_source = ?,
           external_order_id = ?,
           external_work_order_id = ?,
           notes = ?,
           service_items_json = ?,
           zamil_status = ?,
           return_phase = ?,
           return_started_at = ?,
           return_deadline = ?,
           return_source = ?,
           completed_at = ?,
           canceled_at = ?,
           audit_log_json = ?,
           updated_at = CURRENT_TIMESTAMP
       WHERE id = ?`
    )
      .bind(
        item.customerName,
        item.phone,
        item.phone,
        item.city,
        item.district,
        item.address,
        item.address,
        nextDeviceCount,
        status,
        nextPreferredDate,
        nextScheduledDate,
        item.source,
        item.providerId,
        item.importSource,
        item.externalOrderId,
        item.externalWorkOrderId,
        nextNotes,
        nextServiceItemsJson,
        returnFields.zamilStatus,
        returnFields.returnPhase,
        returnFields.returnStartedAt,
        returnDeadlineValue(returnFields.returnDeadline, returnFields.returnStartedAt || new Date().toISOString()),
        returnFields.returnSource,
        completedAt,
        canceledAt,
        JSON.stringify(auditLog),
        Number(existing.id)
      )
      .run();

    return true;
  }

  async function findServiceOrderByMobileReference(env, reference, matchBy = "soId") {
    const normalized = normalizeExternalSoId(reference);
    if (!normalized) {
      return null;
    }
    const key = String(matchBy || "soId").trim().toLowerCase();
    if (key === "woid" || key === "wo_id") {
      return env.DB.prepare(
        `SELECT
          id, customer_name, request_number, phone, city, address, address_text, status,
          scheduled_date, preferred_date, ac_count, service_items_json, notes,
          provider_id, import_source, external_order_id, external_work_order_id,
          zamil_status, return_phase, return_started_at, return_deadline, return_source,
          canceled_at, completed_at, audit_log_json
         FROM service_orders
         WHERE external_work_order_id = ?
            OR request_number = ?
          OR REPLACE(REPLACE(TRIM(request_number), ' ', ''), '.0', '') = ?
            OR notes LIKE ?
         ORDER BY id DESC
         LIMIT 1`
      )
        .bind(normalized, normalized, normalized, `%${normalized}%`)
        .first();
    }

    return env.DB.prepare(
      `SELECT
        id, customer_name, request_number, phone, city, address, address_text, status,
        scheduled_date, preferred_date, ac_count, service_items_json, notes,
        provider_id, import_source, external_order_id, external_work_order_id,
        zamil_status, return_phase, return_started_at, return_deadline, return_source,
        canceled_at, completed_at, audit_log_json
       FROM service_orders
       WHERE request_number = ?
          OR external_order_id = ?
          OR REPLACE(REPLACE(TRIM(request_number), ' ', ''), '.0', '') = ?
          OR REPLACE(REPLACE(TRIM(external_order_id), ' ', ''), '.0', '') = ?
          OR notes LIKE ?
       ORDER BY id DESC
       LIMIT 1`
    )
      .bind(normalized, normalized, normalized, normalized, `%${normalized}%`)
      .first();
  }

  async function findServiceOrderByAndroidWorkOrderId(env, woId) {
    const normalized = String(woId || "").trim();
    if (!normalized) {
      return null;
    }

    return env.DB.prepare(
      `SELECT
        id, customer_name, request_number, phone, whatsapp_phone, district, city, address, address_text, map_link,
        ac_type, work_type, ac_count, status, preferred_date, scheduled_date, notes, completed_at, canceled_at,
        service_items_json, audit_log_json, technician_id, provider_id, import_source, external_order_id,
        external_work_order_id, zamil_status, return_phase, return_started_at, return_deadline, return_source
       FROM service_orders
       WHERE external_work_order_id = ?
          OR request_number = ?
          OR REPLACE(REPLACE(TRIM(external_work_order_id), ' ', ''), '.0', '') = ?
          OR REPLACE(REPLACE(TRIM(request_number), ' ', ''), '.0', '') = ?
       ORDER BY id DESC
       LIMIT 1`
    )
      .bind(normalized, normalized, normalizeExternalSoId(normalized), normalizeExternalSoId(normalized))
      .first();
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
    if (text.includes("complete") || text.includes("done") || text.includes("مكتمل") || text.includes("منجز")) return "completed";
    if (text.includes("transit") || text.includes("route") || text.includes("on the way") || text.includes("في الطريق")) return "in_transit";
    if (text.includes("schedule") || text.includes("resched") || text.includes("assigned") || text.includes("مجدول") || text.includes("معاد")) return "scheduled";
    if (text.includes("cancel") || text.includes("ملغي")) return "canceled";
    if (text.includes("wait") || text.includes("partial") || text.includes("open") || text.includes("pending") || text.includes("انتظار")) return "pending";
    return "";
  }

  function normalizeZamilStatusForSite(value) {
    const text = String(value || "").trim().toLowerCase();
    if (!text) return "";
    if (text.includes("cancel") || text.includes("ملغي")) return "canceled";
    if (isZamilClosedReturnStatus(text)) return "return_request";
    if (isZamilOpenReturnStatus(text)) return "return_request";
    if (text.includes("partial") || text.includes("partially") || text.includes("جزئ") || text.includes("wait") || text.includes("انتظار")) return "pending";
    if (text.includes("complete") || text.includes("closed") || text.includes("done") || text.includes("installed") || text.includes("delivered") || text.includes("مكتمل") || text.includes("مغلق") || text.includes("منجز")) return "completed";
    if (text.includes("schedule") || text.includes("resched") || text.includes("assigned") || text.includes("ready to pickup") || text.includes("pick up requested") || text.includes("مجدول") || text.includes("معاد")) return "scheduled";
    if (text.includes("open") || text.includes("pending") || text.includes("new") || text.includes("قيد الانتظار")) return "pending";
    return "pending";
  }

  function normalizeLegacyMobileStatus(value) {
    return normalizeSiteOperationalStatus(value) || normalizeZamilStatusForSite(value);
  }

  async function applyStatusUpdateFromMobile(env, order, status, sourceItem, user, options = {}) {
    const batchSource = resolveBatchSyncSource({ source: options.batchSource }, sourceItem);
    const desktopSync = isDesktopZamilSyncSource(batchSource);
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

    await env.DB.prepare(
      `UPDATE service_orders
       SET status = ?,
           customer_name = ?,
           phone = ?,
           whatsapp_phone = ?,
           city = ?,
           district = ?,
           notes = ?,
           address = ?,
           address_text = ?,
           scheduled_date = ?,
           preferred_date = ?,
           ac_count = ?,
           service_items_json = ?,
           source = ?,
           provider_id = ?,
           import_source = ?,
           external_order_id = ?,
           external_work_order_id = ?,
           zamil_status = ?,
           return_phase = ?,
           return_started_at = ?,
           return_deadline = ?,
           return_source = ?,
           completed_at = ?,
           canceled_at = ?,
           audit_log_json = ?,
           updated_at = CURRENT_TIMESTAMP
       WHERE id = ?`
    )
      .bind(
        status,
        nextCustomerName || order.customer_name || "عميل غير محدد",
        nextPhone || order.phone || "",
        nextPhone || order.phone || "",
        nextCity || order.city || "",
        nextDistrict || order.district || "",
        nextNotes,
        nextAddress || order.address || order.address_text || "",
        nextAddress || order.address_text || order.address || "",
        nextScheduledDate,
        nextScheduledDate || order.preferred_date || "",
        nextAcCountValue,
        nextServiceItemsJson,
        nextSource,
        nextProviderId,
        nextImportSource,
        nextExternalOrderId,
        nextExternalWorkOrderId,
        nextZamilStatus,
        nextReturnPhase,
        nextReturnStartedAt,
        returnDeadlineValue(nextReturnDeadline, nextReturnStartedAt || statusChangedAt),
        nextReturnSource,
        completedAt,
        canceledAt,
        JSON.stringify(nextAuditLog),
        Number(order.id)
      )
      .run();

    if (status !== String(order.status || "").trim()) {
      await notifyOperationsManagersAboutStatusChange(
        env,
        desktopSync ? "تحديث حالة من سطح المكتب" : "تحديث حالة من تطبيق الجوال",
        desktopSync
          ? `تم تحديث حالة الطلب رقم ${order.request_number || order.customer_name} إلى ${mapOrderStatusLabel(status)} من برنامج سطح المكتب.`
          : `تم تحديث حالة الطلب رقم ${order.request_number || order.customer_name} إلى ${mapOrderStatusLabel(status)} من تطبيق الجوال.`,
        Number(order.id)
      );
    }

    return true;
  }

  async function createServiceOrderFromAndroid(env, item, user) {
    const now = new Date().toISOString();
    const technicianId = await resolveAndroidTechnicianId(env, item.technician);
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

    const result = await env.DB.prepare(
      `INSERT INTO service_orders (
        customer_name, request_number, phone, secondary_phone, whatsapp_phone, district, city, address, address_text,
        landmark, map_link, ac_type, service_category, standard_duration_minutes, work_type, ac_count, status, priority,
        delivery_type, preferred_date, preferred_time, scheduled_date, scheduled_time, coordination_note, source, notes,
        customer_action, reschedule_reason, cancellation_reason, canceled_at, completed_at, technician_id, copper_meters,
        base_included, extras_total, service_items_json, audit_log_json, provider_id, import_source, external_order_id,
        external_work_order_id, zamil_status, return_phase, return_started_at, return_deadline, return_source,
        created_by_user_id, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP)`
    )
      .bind(
        item.customerName,
        item.woId,
        item.phone,
        "",
        item.phone,
        item.district,
        item.city,
        item.mapLink || item.address,
        item.address,
        "",
        item.mapLink,
        item.acType,
        "internal_request",
        120,
        item.workType,
        item.acCount,
        item.status,
        "normal",
        item.deliveryType,
        item.taskDate,
        "",
        item.taskDate,
        "",
        "",
        "work-orders-android",
        buildAndroidOrderNotes(item),
        "none",
        "",
        "",
        item.status === "canceled" ? now : null,
        item.status === "completed" ? now : null,
        technicianId,
        0,
        false,
        0,
        JSON.stringify(item.serviceItems),
        JSON.stringify(auditLog),
        item.providerId || "zamil",
        item.importSource || "work-orders-android",
        item.soId,
        item.woId,
        returnFields.zamilStatus,
        returnFields.returnPhase,
        returnFields.returnStartedAt,
        returnDeadlineValue(returnFields.returnDeadline, returnFields.returnStartedAt || now),
        returnFields.returnSource,
        Number(user?.sub || 0) || null
      )
      .run();

    return Number(result?.meta?.last_row_id || 0);
  }

  async function updateServiceOrderFromAndroid(env, existing, item, user) {
    const now = new Date().toISOString();
    const technicianId = await resolveAndroidTechnicianId(env, item.technician);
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

    await env.DB.prepare(
      `UPDATE service_orders
       SET customer_name = ?,
           phone = ?,
           whatsapp_phone = ?,
           district = ?,
           city = ?,
           address = ?,
           address_text = ?,
           map_link = ?,
           ac_type = ?,
           work_type = ?,
           ac_count = ?,
           status = ?,
           preferred_date = ?,
           scheduled_date = ?,
           source = 'work-orders-android',
           notes = ?,
           canceled_at = ?,
           completed_at = ?,
           technician_id = ?,
           service_items_json = ?,
           audit_log_json = ?,
           provider_id = ?,
           import_source = ?,
           external_order_id = ?,
           external_work_order_id = ?,
           zamil_status = ?,
           return_phase = ?,
           return_started_at = ?,
           return_deadline = ?,
           return_source = ?,
           updated_at = CURRENT_TIMESTAMP
       WHERE id = ?`
    )
      .bind(
        next.customerName,
        next.phone,
        next.phone,
        next.district,
        next.city,
        next.mapLink || next.address,
        next.address,
        next.mapLink,
        next.acType,
        next.workType,
        next.acCount,
        next.status,
        next.taskDate,
        next.taskDate,
        next.notes,
        next.status === "canceled" ? now : null,
        next.status === "completed" ? now : null,
        next.technicianId,
        JSON.stringify(next.serviceItems),
        JSON.stringify(auditLog),
        next.providerId,
        next.importSource,
        next.externalOrderId,
        next.externalWorkOrderId,
        returnFields.zamilStatus,
        returnFields.returnPhase,
        returnFields.returnStartedAt,
        returnDeadlineValue(returnFields.returnDeadline, returnFields.returnStartedAt || now),
        returnFields.returnSource,
        Number(existing.id)
      )
      .run();

    return true;
  }

  function normalizeAndroidOrderForSync(rawItem = {}) {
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
      soId,
      woId,
      customerName: firstNonEmptyString(rawItem?.customer, rawItem?.customerName, "عميل غير محدد"),
      phone: normalizePhoneForSync(firstNonEmptyString(rawItem?.phone, rawItem?.whatsappPhone)),
      city: firstNonEmptyString(rawItem?.city, "غير محدد"),
      district: firstNonEmptyString(rawItem?.district),
      address,
      mapLink,
      acType: firstNonEmptyString(rawItem?.acType, workType, serviceItems[0]?.type, "غير محدد"),
      workType,
      acCount,
      status: requestedStatus,
      zamilStatus: firstNonEmptyString(rawItem?.zamilStatus, rawItem?.status),
      mobileStatus: firstNonEmptyString(rawItem?.status),
      technician: firstNonEmptyString(rawItem?.technician, rawItem?.techId, rawItem?.technicianName),
      installationDate,
      deliveryDate,
      pickupDate: normalizeImportedDateValue(rawItem?.pickupDate || rawItem?.pickDs || ""),
      taskDate,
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

  function normalizeAndroidServiceItems(rawItem = {}) {
    const rawItems = parseAndroidItems(rawItem?.serviceItems || rawItem?.acDetails || rawItem?.devList || []);
    const items = [];
    rawItems.forEach((entry, index) => {
      if (entry && typeof entry === "object" && !Array.isArray(entry)) {
        const description = firstNonEmptyString(entry.description, entry.type, entry.name, entry.model, entry.label);
        if (!description) {
          return;
        }
        items.push({
          id: firstNonEmptyString(entry.id, `android-${index + 1}`),
          type: description,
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
          type: description,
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
        type: fallbackDescription,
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
    const row = await env.DB.prepare(
      `SELECT id
       FROM technicians
       WHERE excel_technician_code = ?
          OR name = ?
          OR lower(name) = lower(?)
       ORDER BY id DESC
       LIMIT 1`
    )
      .bind(text, text, text)
      .first();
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
      item.technician ? `Imported technician: ${item.technician}` : "",
      item.courier ? `Courier: ${item.courier}` : "",
      item.courierNum ? `Courier number: ${item.courierNum}` : "",
      item.withinSLA ? `Completed within SLA: ${item.withinSLA}` : "",
      item.exceedSLA ? `Completed Exceed SLA: ${item.exceedSLA}` : "",
      item.notes ? `Chat Log: ${item.notes}` : "",
    ]);
  }

  function mergeAndroidOrderNotes(existingNotes, item) {
    const existing = String(existingNotes || "").trim();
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

    const order = await env.DB.prepare(
      `SELECT
        o.id, o.customer_name, o.request_number, o.status, o.city, o.completed_at, o.audit_log_json
       FROM service_orders o
       WHERE o.id = ?`
    )
      .bind(orderId)
      .first();

    if (!order) {
      return json({ message: "Order not found" }, 404, request, env);
    }

    if (String(order.status || "").trim() === "canceled") {
      return json({ message: "Canceled orders cannot be updated from the compact table" }, 409, request, env);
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
    ]);
    const nextCompletedAt = status === "completed" ? new Date().toISOString() : null;

    await env.DB.prepare(
      `UPDATE service_orders
       SET status = ?, completed_at = ?, audit_log_json = ?, updated_at = CURRENT_TIMESTAMP
       WHERE id = ?`
    )
      .bind(status, nextCompletedAt, JSON.stringify(nextAuditLog), orderId)
      .run();

    if (requestedStatus === "rescheduled") {
      await notifyUsersByRoles(
        env,
        ["admin", "customer_service"],
        "تمت إعادة جدولة الطلب",
        `تمت إعادة جدولة الطلب رقم ${order.request_number || order.customer_name}.`,
        orderId
      );
    }

    if (requestedStatus === "completed") {
      await notifyUsersByRoles(
        env,
        ["admin", "customer_service"],
        "تم إنهاء الطلب",
        `تم الانتهاء من الطلب رقم ${order.request_number || order.customer_name} بنجاح.`,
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

    const order = await env.DB.prepare(
      `SELECT
        o.id, o.customer_name, o.status, o.audit_log_json, o.zamil_closure_status, o.standard_duration_minutes,
        o.work_started_at, o.completion_note, o.delay_reason, o.delay_note, o.external_work_order_id,
        o.external_order_id, o.request_number, o.notes,
        (SELECT COUNT(*) FROM service_order_photos p WHERE p.order_id = o.id) AS photo_count,
        t.user_id AS technician_user_id, t.name AS technician_name
       FROM service_orders o
       LEFT JOIN technicians t ON t.id = o.technician_id
       WHERE o.id = ?`
    )
      .bind(orderId)
      .first();

    if (!order) {
      return json({ message: "Order not found" }, 404, request, env);
    }

    if (Number(order.technician_user_id) !== Number(user.sub)) {
      return json({ message: "This order is not assigned to you" }, 403, request, env);
    }

    if (["completed", "canceled", "suspended"].includes(String(order.status || ""))) {
      return json({ message: "This order cannot enter the closure flow" }, 409, request, env);
    }

    if (Number(order.photo_count || 0) < 1) {
      return json({ message: "At least one installation photo is required before closing the order" }, 422, request, env);
    }

    const workOrderId = resolveClosureWorkOrderId(order);
    if (!workOrderId) {
      return json({ message: "This order is not linked to a valid provider work order" }, 409, request, env);
    }

    const body = await readJson(request);
    const completionNote = String(body.completionNote || "").trim();
    const delayReason = String(body.delayReason || "").trim();
    const delayNote = String(body.delayNote || "").trim();
    const workStartedAt = order.work_started_at || new Date().toISOString();
    const elapsedMinutes = calculateElapsedMinutes(workStartedAt, null);
    const standardDurationMinutes = Math.max(1, Number(order.standard_duration_minutes) || 120);

    if (elapsedMinutes > standardDurationMinutes && !delayReason) {
      return json({ message: "Delay reason is required before closing an overdue task" }, 400, request, env);
    }

    try {
      await requestProvider(
        env,
        `installation-teams/work-orders/${encodeURIComponent(workOrderId)}/change-status`,
        { method: "POST", body: { status: "installed", notes: completionNote } }
      );
    } catch (error) {
      return providerClosureErrorResponse(error, request, env, json, false);
    }

    const requestedAt = new Date().toISOString();
    const nextAuditLog = normalizeAuditLogEntries([
      ...parseJsonArray(order.audit_log_json),
      {
        type: "zamil_request",
        actor: "technician",
        message: "طلب الفني بدء إغلاق الزامل",
        createdAt: requestedAt,
      },
    ]);

    await env.DB.prepare(
      `UPDATE service_orders
       SET status = ?, work_started_at = ?, completion_note = ?, delay_reason = ?, delay_note = ?, zamil_closure_status = 'requested',
           zamil_close_requested_at = ?, zamil_otp_code = '', zamil_otp_submitted_at = NULL, zamil_closed_at = NULL,
           approval_status = 'pending', proof_status = 'pending_review', audit_log_json = ?, updated_at = CURRENT_TIMESTAMP
       WHERE id = ?`
    )
      .bind(
        ["pending", "scheduled"].includes(String(order.status || "")) ? "in_transit" : String(order.status || "in_transit"),
        workStartedAt,
        completionNote,
        delayReason,
        delayNote,
        requestedAt,
        JSON.stringify(nextAuditLog),
        orderId
      )
      .run();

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

    const order = await env.DB.prepare(
      `SELECT
        o.id, o.customer_name, o.audit_log_json, o.zamil_closure_status, o.external_work_order_id,
        o.external_order_id, o.request_number, o.notes,
        t.user_id AS technician_user_id, t.name AS technician_name
       FROM service_orders o
       LEFT JOIN technicians t ON t.id = o.technician_id
       WHERE o.id = ?`
    )
      .bind(orderId)
      .first();

    if (!order) {
      return json({ message: "Order not found" }, 404, request, env);
    }

    if (Number(order.technician_user_id) !== Number(user.sub)) {
      return json({ message: "This order is not assigned to you" }, 403, request, env);
    }

    if (!["requested", "otp_submitted"].includes(String(order.zamil_closure_status || "idle"))) {
      return json({ message: "Request the Zamil OTP first" }, 409, request, env);
    }

    const body = await readJson(request);
    const otpCode = String(body.otpCode || "")
      .replace(/\s+/g, "")
      .trim();

    if (!/^\d{4,8}$/.test(otpCode)) {
      return json({ message: "OTP code must contain 4 to 8 digits" }, 422, request, env);
    }

    const workOrderId = resolveClosureWorkOrderId(order);
    if (!workOrderId) {
      return json({ message: "This order is not linked to a valid provider work order" }, 409, request, env);
    }

    try {
      await requestProvider(
        env,
        `installation-teams/work-orders/${encodeURIComponent(workOrderId)}/verify-installation-otp`,
        { method: "POST", body: { otp: otpCode } }
      );
    } catch (error) {
      return providerClosureErrorResponse(error, request, env, json, true);
    }

    const submittedAt = new Date().toISOString();
    const nextAuditLog = normalizeAuditLogEntries([
      ...parseJsonArray(order.audit_log_json),
      {
        type: "zamil_otp",
        actor: "technician",
        message: "تحقق الفني من رمز OTP وأغلق المهمة لدى المزود",
        createdAt: submittedAt,
      },
    ]);

    await env.DB.prepare(
      `UPDATE service_orders
       SET status = 'completed', approval_status = 'approved', proof_status = 'approved', approved_at = ?,
           exception_status = 'none', zamil_closure_status = 'closed', zamil_otp_code = '',
           zamil_otp_submitted_at = ?, zamil_closed_at = ?, completed_at = ?, audit_log_json = ?,
           updated_at = CURRENT_TIMESTAMP
       WHERE id = ?`
    )
      .bind(submittedAt, submittedAt, submittedAt, submittedAt, JSON.stringify(nextAuditLog), orderId)
      .run();

    const updated = await readServiceOrderById(env, orderId);
    return json({ order: updated }, 200, request, env);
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

    const order = await env.DB.prepare(
      `SELECT
        o.id, o.customer_name, o.audit_log_json, o.zamil_closure_status, o.technician_id,
        t.user_id AS technician_user_id, t.name AS technician_name,
        u.name AS technician_user_name
       FROM service_orders o
       LEFT JOIN technicians t ON t.id = o.technician_id
       LEFT JOIN users u ON u.id = t.user_id
       WHERE o.id = ?`
    )
      .bind(orderId)
      .first();

    if (!order) {
      return json({ message: "Order not found" }, 404, request, env);
    }

    if (String(order.zamil_closure_status || "idle") !== "otp_submitted") {
      return json({ message: "OTP has not been submitted yet" }, 409, request, env);
    }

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
    ]);

    await env.DB.prepare(
      `UPDATE service_orders
       SET status = 'completed', approval_status = 'approved', proof_status = 'approved', approved_at = ?, approved_by = ?,
           exception_status = 'none', zamil_closure_status = 'closed', zamil_closed_at = ?, audit_log_json = ?,
           updated_at = CURRENT_TIMESTAMP
       WHERE id = ?`
    )
      .bind(approvedAt, adminName, approvedAt, JSON.stringify(nextAuditLog), orderId)
      .run();

    if (order.technician_user_id) {
      await createNotification(
        env,
        order.technician_user_id,
        "تم إغلاق المهمة",
        `تم اعتماد الطلب #${orderId} ويمكنك مغادرة الموقع الآن.`,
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

    const body = await readJson(request);
    const name = String(body.name || "").trim();
    let url = String(body.url || "").trim();

    if (!name) {
      return json({ message: "Photo name is required" }, 400, request, env);
    }

    // دعم تحميل الملف إلى R2 بشكل آمن
    let r2Url = null;
    if (body.fileData) {
      try {
        const fileBuffer = new Uint8Array(body.fileData);
        const r2FileName = `order-${orderId}-${Date.now()}-${name}`;
        const r2Result = await uploadServicePhotoToStorage(env, fileBuffer, r2FileName);
        r2Url = r2Result.url;
        url = r2Url; // استخدم R2 URL بدل الـ URL المقدم
        console.info("Service order photo uploaded to R2", { orderId, fileName: r2FileName, r2Url });
      } catch (storageError) {
        console.warn("R2 photo upload failed, using provided URL", storageError?.message);
        if (!url) {
          return json({ message: "Photo upload failed and no URL provided" }, 400, request, env);
        }
      }
    } else if (!url) {
      return json({ message: "Photo URL or file data is required" }, 400, request, env);
    }

    await env.DB.prepare(
      "INSERT INTO service_order_photos (order_id, image_name, image_url, uploaded_by_user_id) VALUES (?, ?, ?, ?)"
    )
      .bind(orderId, name, url, Number(user.sub))
      .run();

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
      if (!mimeType.startsWith("image/")) {
        return json({ message: "Only image files are allowed" }, 415, request, env);
      }
      if (Number(photo.size || 0) > MAX_INSTALLATION_PHOTO_BYTES) {
        return json({ message: "Each photo must be 8 MB or smaller" }, 413, request, env);
      }

      const fileBuffer = new Uint8Array(await photo.arrayBuffer());
      if (!fileBuffer.byteLength || fileBuffer.byteLength > MAX_INSTALLATION_PHOTO_BYTES) {
        return json({ message: "Each photo must be 8 MB or smaller" }, 413, request, env);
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
      await env.DB.prepare(
        "UPDATE service_orders SET completion_note = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?"
      )
        .bind(completionNote, Number(orderRow.id))
        .run();
    }

    const order = await readServiceOrderById(env, Number(orderRow.id));
    return json({ order, photos: uploaded }, 201, request, env);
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

    if (user.role === "technician" && Number(photo.technician_user_id || 0) !== Number(user.sub || user.id || 0)) {
      return json({ message: "This photo is not assigned to you" }, 403, request, env);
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
    await env.DB.prepare(
      "INSERT INTO service_order_photos (order_id, image_name, image_url, uploaded_by_user_id) VALUES (?, ?, ?, ?)"
    )
      .bind(photo.orderId, photo.imageName, photo.imageUrl, photo.uploadedByUserId)
      .run();
  }

  async function readServiceOrderPhotoById(env, photoId) {
    const db = getDatabase(env);
    if (db.provider !== "d1" && typeof db.operations.getServiceOrderPhotoRow === "function") {
      return db.operations.getServiceOrderPhotoRow(photoId);
    }

    return env.DB.prepare(
      `SELECT
        p.id, p.order_id, p.image_name, p.image_url, p.created_at,
        t.user_id AS technician_user_id
       FROM service_order_photos p
       LEFT JOIN service_orders o ON o.id = p.order_id
       LEFT JOIN technicians t ON t.id = o.technician_id
       WHERE p.id = ?
       LIMIT 1`
    )
      .bind(photoId)
      .first();
  }

  async function resolveServiceOrderForTechnicianPhotoUpload(env, reference) {
    const numericId = Number(reference);
    const internalId = Number.isSafeInteger(numericId) && numericId > 0 ? numericId : null;
    return env.DB.prepare(
      `SELECT
        o.id,
        o.request_number,
        o.external_order_id,
        o.external_work_order_id,
        t.user_id AS technician_user_id
       FROM service_orders o
       LEFT JOIN technicians t ON t.id = o.technician_id
       WHERE o.id = ?
          OR o.request_number = ?
          OR o.external_order_id = ?
          OR o.external_work_order_id = ?
          OR o.notes LIKE ?
       ORDER BY
        CASE
          WHEN o.external_work_order_id = ? THEN 1
          WHEN o.external_order_id = ? THEN 2
          WHEN o.request_number = ? THEN 3
          WHEN o.id = ? THEN 4
          ELSE 5
        END
       LIMIT 1`
    )
      .bind(
        internalId,
        reference,
        reference,
        reference,
        `%${reference}%`,
        reference,
        reference,
        reference,
        internalId
      )
      .first();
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
    if (db.provider !== "d1") {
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

    for (let index = 0; index < normalizedOrderIds.length; index += 50) {
      const chunk = normalizedOrderIds.slice(index, index + 50);
      const placeholders = chunk.map(() => "?").join(", ");
      const statement = env.DB.prepare(
        `SELECT id, order_id, image_name, image_url, created_at
         FROM service_order_photos
         WHERE order_id IN (${placeholders})
         ORDER BY id DESC`
      ).bind(...chunk);
      const { results } = await statement.all();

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
      taskDateBasis: extractImportReferenceValue(row, "Task date basis"),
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
      ...resolveOrderRegionFields(row.city || ""),
      ...resolveInternalAreaCluster({ city: row.city, district: row.district }, areaClusters),
      addressText: row.address_text || "",
      landmark: row.landmark || "",
      mapLink: row.map_link || row.address,
      address: row.address,
      acType: row.ac_type,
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
      exportCount: Math.max(0, Number(row.export_count || 0)),
      lastExportedAt: String(row.last_exported_at || "").trim(),
      lastExportedByUserId: row.last_exported_by_user_id ? String(row.last_exported_by_user_id) : "",
      lastExportedByName: String(row.last_exported_by_name || "").trim(),
      lastExportedByRole: String(row.last_exported_by_role || "").trim(),
      lastExportFormat: String(row.last_export_format || "").trim(),
      lastExportTabKey: String(row.last_export_tab_key || "").trim(),
      lastExportTabPosition: Math.max(0, Number(row.last_export_tab_position || 0)),
      externalStatus: importMeta.excelStatus,
      priority: row.priority || "normal",
      deliveryType: normalizeDeliveryType(row.delivery_type),
      taskDate: getOrderTaskDate(row),
      preferredDate: row.preferred_date || row.scheduled_date,
      preferredTime: row.preferred_time || row.scheduled_time || "",
      deliveryDate: importMeta.deliveryDate,
      pickupDate: importMeta.pickupDate,
      installationDate: importMeta.installationDate,
      taskDateBasis: importMeta.taskDateBasis,
      scheduledDate: row.scheduled_date,
      scheduledTime: row.scheduled_time || "",
      coordinationNote: row.coordination_note || "",
      source: row.source || INPUT_METHODS.MANUAL,
      sourceChannel: row.source || INPUT_METHODS.MANUAL,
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
      zamilCloseRequestedAt: row.zamil_close_requested_at,
      zamilOtpCode: row.zamil_otp_code || "",
      zamilOtpSubmittedAt: row.zamil_otp_submitted_at,
      zamilClosedAt: row.zamil_closed_at,
      suspensionReason: row.suspension_reason || "",
      suspensionNote: row.suspension_note || "",
      suspendedAt: row.suspended_at,
      exceptionStatus: row.exception_status || "none",
      auditLog,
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
    const requestedWorkQueue = get("workQueue").toLowerCase();
    const requestedOperationalDate = get("operationalDate").slice(0, 10);
    return {
      status: get("status"),
      city: get("city"),
      technicianId: get("technicianId"),
      dateFrom: get("dateFrom") || get("from"),
      dateTo: get("dateTo") || get("to"),
      search: get("search") || get("q"),
      source: get("source"),
      workQueue: ["follow-up", "returns"].includes(requestedWorkQueue) ? requestedWorkQueue : "",
      operationalDate: /^\d{4}-\d{2}-\d{2}$/.test(requestedOperationalDate) ? requestedOperationalDate : "",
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

    if (filters.city) {
      const cityFilter = resolveServiceOrderCityFilter(filters.city);
      if (cityFilter.cities.length > 1) {
        clauses.push(`o.city IN (${cityFilter.cities.map(() => "?").join(", ")})`);
        bindings.push(...cityFilter.cities);
      } else {
        clauses.push("LOWER(o.city) = LOWER(?)");
        bindings.push(cityFilter.cities[0] || filters.city);
      }
    }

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
      const searchValue = `%${filters.search.replace(/[%_]/g, "\\$&")}%`;
      clauses.push(
        `(o.request_number LIKE ? ESCAPE '\\' OR o.external_order_id LIKE ? ESCAPE '\\' OR o.external_work_order_id LIKE ? ESCAPE '\\' OR o.customer_name LIKE ? ESCAPE '\\' OR o.phone LIKE ? ESCAPE '\\' OR o.notes LIKE ? ESCAPE '\\' OR o.city LIKE ? ESCAPE '\\')`
      );
      bindings.push(searchValue, searchValue, searchValue, searchValue, searchValue, searchValue, searchValue);
    }

    if (filters.technicianId) {
      const technicianId = Number(filters.technicianId);
      if (Number.isInteger(technicianId) && technicianId > 0) {
        clauses.push("o.technician_id = ?");
        bindings.push(technicianId);
      }
    }

    if (user.role === "technician") {
      const technician = await env.DB.prepare("SELECT id FROM technicians WHERE user_id = ? LIMIT 1")
        .bind(Number(user.sub || user.id || 0))
        .first();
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
      sql: `ORDER BY ${column} ${tieBreakDirection}, o.id DESC`,
    };
  }

  function buildOrdersCursorWhereClause(cursor, sort) {
    if (!cursor || cursor.sortBy !== sort.by || cursor.direction !== sort.direction) {
      return { sql: "", bindings: [] };
    }

    const operator = sort.direction === "asc" ? ">" : "<";
    return {
      sql: `(${sort.column} ${operator} ? OR (${sort.column} = ? AND o.id < ?))`,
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

  function isTechnicianTeamManager(technician = {}) {
    return (
      String(technician.team_role || "manager") === "manager" &&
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

  function resolveClosureWorkOrderId(order = {}) {
    const direct = normalizeExternalWorkOrderId(order.external_work_order_id);
    if (direct || typeof readServiceOrderReferenceIds !== "function") return direct;
    const references = readServiceOrderReferenceIds(order) || {};
    return normalizeExternalWorkOrderId(references.woId || references.workOrderId);
  }

  function providerClosureErrorResponse(error, request, env, jsonResponse, otpWasSubmitted) {
    const status = Number(error?.httpStatus || 0);
    const message = String(error?.message || "").toLowerCase();
    const retryable = !status || [408, 425, 429].includes(status) || status >= 500 || error?.retryable === true;

    if (retryable) {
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
    cancelServiceOrder,
    updateServiceOrderStatus,
    updateServiceOrderStatusBatch,
    syncServiceOrdersFromAndroid,
    providerSyncOrders,
    quickUpdateCompactOrderStatus,
    requestServiceOrderClosure,
    submitServiceOrderClosureOtp,
    approveServiceOrderClosure,
    updateServiceOrderExtras,
    uploadServiceOrderPhoto,
    uploadTechnicianInstallationPhotos,
    viewServiceOrderPhoto,
    readServiceOrderById,
    readDashboardServiceOrders,
    readServiceOrderPhotosByOrderIds,
    mapServiceOrderRow,
  };
}
