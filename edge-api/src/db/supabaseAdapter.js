import { AW_V2_RPC, COPPER_RPC, DAFTRA_RPC, FINANCE_RPC, INSTALLATION_RPC, buildRpcBody } from "./awFinanceRpc.js";
import { buildSupabaseServiceHeaders, getSupabaseBackendKeys } from "../services/supabaseKeyTransport.js";
import { normalizeTechnicianCoverageAlias } from "../services/technicianCoverageService.js";
import { isZamilAwaitingOtpStatus } from "../services/zamilClosureEngine.js";
import { isZamilUncompletedStatus } from "../sync/sources/zamil/zamilStatusPolicy.js";

const DEFAULT_PAGE_SIZE = 1000;

const SERVICE_ORDER_COLUMNS = [
  "id",
  "customer_name",
  "request_number",
  "phone",
  "secondary_phone",
  "whatsapp_phone",
  "district",
  "city",
  "city_code",
  "address",
  "address_text",
  "landmark",
  "map_link",
  "ac_type",
  "service_category",
  "standard_duration_minutes",
  "work_started_at",
  "completion_note",
  "delay_reason",
  "delay_note",
  "work_type",
  "ac_count",
  "status",
  "priority",
  "delivery_type",
  "preferred_date",
  "preferred_time",
  "scheduled_date",
  "scheduled_time",
  "coordination_note",
  "source",
  "order_source_code",
  "intake_channel_code",
  "import_method_code",
  "closure_policy",
  "provider_id",
  "import_source",
  "external_order_id",
  "external_work_order_id",
  "notes",
  "customer_action",
  "reschedule_reason",
  "cancellation_reason",
  "canceled_at",
  "completed_at",
  "approval_status",
  "proof_status",
  "approved_at",
  "approved_by",
  "client_signature",
  "zamil_closure_status",
  "zamil_close_requested_at",
  "zamil_otp_code",
  "zamil_otp_submitted_at",
  "zamil_closed_at",
  "suspension_reason",
  "suspension_note",
  "suspended_at",
  "exception_status",
  "audit_log_json",
  "copper_meters",
  "base_included",
  "extras_total",
  "service_items_json",
  "zamil_status",
  "zamil_history_json",
  "warehouse_received_at",
  "warehouse_received_by_user_id",
  "return_phase",
  "return_started_at",
  "return_deadline",
  "return_source",
  "created_at",
  "updated_at",
  "technician_id",
  "archived_at",
  "archived_by_user_id",
  "archive_reason",
].join(",");

// The operations dashboard reads only what its counters, queue, teams and flow use.
const DASHBOARD_ORDER_COLUMNS = [
  "id", "request_number", "external_order_id", "external_work_order_id", "status", "zamil_status",
  "priority", "source", "closure_policy", "provider_id", "city", "technician_id",
  "scheduled_date", "preferred_date", "scheduled_time", "created_at", "updated_at", "completed_at",
  "work_started_at", "warehouse_received_at", "return_phase", "return_deadline",
].join(",");

const SERVICE_ORDER_WRITE_COLUMNS = new Set([
  ...SERVICE_ORDER_COLUMNS.split(",").filter((column) => !["id", "created_at", "technician_name", "technician_user_id", "archived_at", "archived_by_user_id", "archive_reason"].includes(column)),
  "created_by_user_id",
]);

const TECHNICIAN_COLUMNS =
  "id,user_id,name,phone,zone,coverage_json,status,notes,excel_technician_code,manager_technician_id,team_role";
const ORDER_REFERENCE_COLUMNS =
  "id,customer_name,request_number,external_order_id,external_work_order_id,notes";
const ARCHIVE_REFERENCE_COLUMNS =
  "id,original_order_id,customer_name,request_number,external_order_id,external_work_order_id,notes";

function buildProjectRegistryAggregates(rows = [], projectId = null) {
  const sites = (Array.isArray(rows) ? rows : []).filter((row) => (
    String(row?.site_type || "school").toLowerCase() === "school"
    && String(row?.status || "active").toLowerCase() === "active"
    && String(row?.source_presence_status || "present") === "present"
    && (row?.last_seen_import_id === undefined || row.last_seen_import_id !== null)
    && (row?.last_seen_import_status === undefined || String(row.last_seen_import_status).toLowerCase() === "committed")
    && (row?.last_seen_import_project_id === undefined || Number(row.last_seen_import_project_id) === Number(projectId))
    && (row?.project_area_status === undefined || ["planned", "active", "on_hold"].includes(String(row.project_area_status).toLowerCase()))
  ));
  const summary = {
    uniqueSchoolCount: sites.length,
    windowSchoolCount: 0,
    windowDeviceCount: 0,
    splitSchoolCount: 0,
    splitDeviceCount: 0,
  };
  const breakdown = new Map();
  for (const site of sites) {
    const relation = Array.isArray(site.project_area_cities) ? site.project_area_cities[0] : site.project_area_cities || {};
    const city = Array.isArray(relation.operational_cities) ? relation.operational_cities[0] : relation.operational_cities || {};
    const cityCode = String(relation.city_code || city.code || "").trim();
    const cityNameAr = String(city.name_ar || "").trim();
    const cityNameEn = String(city.name_en || "").trim();
    const office = String(site.education_office || "").trim();
    const key = `${cityCode}\u0000${office}`;
    const item = breakdown.get(key) || {
      cityCode,
      cityName: cityNameAr,
      ...(cityNameAr ? { cityNameAr } : {}),
      ...(cityNameEn ? { cityNameEn } : {}),
      educationOffice: office,
      uniqueSchoolCount: 0,
      windowSchoolCount: 0,
      windowDeviceCount: 0,
      splitSchoolCount: 0,
      splitDeviceCount: 0,
    };
    item.uniqueSchoolCount += 1;
    const targets = (Array.isArray(site.project_site_equipment_targets) ? site.project_site_equipment_targets : [])
      .filter((target) => target?.source_presence_status === undefined || String(target.source_presence_status).toLowerCase() === "present");
    for (const target of targets) {
      const code = String(target?.equipment_type_code || "").trim().toLowerCase();
      const units = Number(target?.baseline_unit_count ?? target?.planned_unit_count ?? 0);
      if (!Number.isInteger(units) || units <= 0) continue;
      if (code === "window") {
        summary.windowDeviceCount += units;
        item.windowDeviceCount += units;
        item.windowSchoolCount += 1;
      } else if (code === "split") {
        summary.splitDeviceCount += units;
        item.splitDeviceCount += units;
        item.splitSchoolCount += 1;
      }
    }
    breakdown.set(key, item);
  }
  for (const item of breakdown.values()) {
    summary.windowSchoolCount += item.windowSchoolCount;
    summary.splitSchoolCount += item.splitSchoolCount;
  }
  return {
    registrySummary: summary,
    cityBreakdown: [...breakdown.values()].sort((left, right) => (
      left.cityCode.localeCompare(right.cityCode) || left.educationOffice.localeCompare(right.educationOffice)
    )).slice(0, 500),
  };
}

function canonicalCity(relation = {}) {
  const projectCity = Array.isArray(relation) ? relation[0] || {} : relation || {};
  const catalog = Array.isArray(projectCity.operational_cities)
    ? projectCity.operational_cities[0] || {}
    : projectCity.operational_cities || {};
  return {
    code: String(projectCity.code || projectCity.city_code || catalog.code || "").trim(),
    nameAr: String(projectCity.nameAr || projectCity.name_ar || catalog.name_ar || "").trim(),
    nameEn: String(projectCity.nameEn || projectCity.name_en || catalog.name_en || "").trim(),
  };
}

export function createSupabaseDatabaseAdapter(env = {}) {
  const baseUrl = String(env.SUPABASE_URL || "").trim().replace(/\/+$/, "");
  const apiKeys = getSupabaseBackendKeys(env);
  const schema = String(env.SUPABASE_SCHEMA || "public").trim() || "public";

  if (!baseUrl || !apiKeys.length) {
    throw new Error("SUPABASE_URL and a backend Supabase API key are required for the Supabase adapter.");
  }

  async function request(table, options = {}) {
    const params = new URLSearchParams(options.params || {});
    const url = new URL(`${baseUrl}/rest/v1/${table}`);
    for (const [key, value] of params.entries()) {
      url.searchParams.append(key, value);
    }

    let lastError = null;
    for (const apiKey of apiKeys) {
      const response = await fetch(url, {
        method: options.method || "GET",
        headers: {
          Accept: "application/json",
          ...buildSupabaseServiceHeaders(apiKey),
          "Accept-Profile": schema,
          "Content-Profile": schema,
          ...(options.body !== undefined ? { "Content-Type": "application/json" } : {}),
          ...(options.headers || {}),
        },
        body: options.body === undefined ? undefined : JSON.stringify(options.body),
      });

      const text = await response.text();
      const body = text ? safeJsonParse(text) : null;
      if (response.ok) {
        return { body, headers: response.headers, status: response.status };
      }

      const message = body?.message || body?.hint || text || `Supabase REST request failed with ${response.status}`;
      lastError = new Error(`Supabase ${table} read failed: ${message}`);
      lastError.code = String(body?.code || "");
      lastError.details = String(body?.details || "");
      lastError.status = response.status;
      if (!shouldRetrySupabaseKey(message, response.status)) {
        throw lastError;
      }
    }

    throw lastError || new Error(`Supabase ${table} read failed`);
  }

  async function first(table, params = {}) {
    const { body } = await request(table, { params: { ...params, limit: "1" } });
    return Array.isArray(body) ? body[0] || null : null;
  }

  async function all(table, params = {}) {
    const { body } = await request(table, { params });
    return { results: Array.isArray(body) ? body : [] };
  }

  async function optionalAll(table, params = {}) {
    try {
      return await all(table, params);
    } catch (error) {
      if (!isMissingRelationError(error) && !isMissingColumnError(error)) throw error;
      return { results: [] };
    }
  }

  async function fetchAll(table, params = {}, pageSize = DEFAULT_PAGE_SIZE) {
    const parsedPageSize = Number.parseInt(String(pageSize), 10);
    const effectivePageSize = Number.isInteger(parsedPageSize) && parsedPageSize > 0
      ? parsedPageSize
      : DEFAULT_PAGE_SIZE;
    const parsedLimit = Number.parseInt(String(params.limit ?? ""), 10);
    const maxRows = Number.isInteger(parsedLimit) && parsedLimit >= 0 ? parsedLimit : null;
    const parsedOffset = Number.parseInt(String(params.offset ?? ""), 10);
    const initialOffset = Number.isInteger(parsedOffset) && parsedOffset >= 0 ? parsedOffset : 0;
    const baseParams = { ...params };
    delete baseParams.limit;
    delete baseParams.offset;

    if (maxRows === 0) {
      return [];
    }

    const results = [];
    for (let offset = initialOffset; ;) {
      const remaining = maxRows === null ? effectivePageSize : maxRows - results.length;
      const requestLimit = Math.min(effectivePageSize, remaining);
      const { body } = await request(table, {
        params: { ...baseParams, limit: String(requestLimit), offset: String(offset) },
      });
      const rows = Array.isArray(body) ? body : [];
      results.push(...rows.slice(0, requestLimit));
      if (rows.length < requestLimit || (maxRows !== null && results.length >= maxRows)) {
        break;
      }
      offset += requestLimit;
    }
    return results;
  }

  async function fetchTechniciansById(rows = []) {
    const technicianIds = normalizeIds((Array.isArray(rows) ? rows : []).map((row) => row?.technician_id));
    if (!technicianIds.length) return new Map();
    const technicians = await fetchAll("technicians", {
      select: "id,user_id,name",
      id: `in.(${technicianIds.join(",")})`,
      order: "id.asc",
      limit: String(technicianIds.length),
    }, technicianIds.length);
    return new Map(technicians.map((row) => [String(row.id), row]));
  }

  async function fetchCompatibleTechnicians() {
    try {
      return await fetchAll("technicians", {
        select: TECHNICIAN_COLUMNS,
        order: "id.asc",
      });
    } catch (error) {
      if (!isMissingColumnError(error)) throw error;
      try {
        const rows = await fetchAll("technicians", {
          select: "id,user_id,name,phone,zone,coverage_json,status,notes,excel_technician_code",
          order: "id.asc",
        });
        return rows.map((row) => ({
          ...row,
          notes: row.notes || "",
          excel_technician_code: row.excel_technician_code || "",
          manager_technician_id: null,
          team_role: "manager",
        }));
      } catch (fallbackError) {
        if (!isMissingColumnError(fallbackError)) throw fallbackError;
        const rows = await fetchAll("technicians", {
          select: "id,user_id,employee_code,display_name,phone,active,legacy_id,created_at,updated_at",
          order: "display_name.asc",
        });
        return rows.map((row) => ({
          id: row.id,
          user_id: row.user_id,
          name: row.display_name,
          phone: row.phone || "",
          zone: "",
          coverage_json: [],
          status: row.active === false ? "offline" : "available",
          notes: "",
          excel_technician_code: row.employee_code || "",
          manager_technician_id: null,
          team_role: "manager",
        }));
      }
    }
  }

  function normalizeTechnicianRow(row = {}, email = null) {
    return {
      ...row,
      notes: row.notes || "",
      excel_technician_code: row.excel_technician_code || "",
      manager_technician_id: row.manager_technician_id || null,
      team_role: row.team_role || "manager",
      email,
    };
  }

  async function fetchTechnicianForUser(userId) {
    const normalizedUserId = String(userId || "").trim();
    if (!normalizedUserId) {
      return null;
    }

    try {
      let technician = await first("technicians", {
        select: TECHNICIAN_COLUMNS,
        user_id: `eq.${normalizedUserId}`,
      });
      if (!technician) {
        const unlinked = await fetchAll("technicians", {
          select: TECHNICIAN_COLUMNS,
          user_id: "is.null",
          limit: "2",
        });
        technician = unlinked.length === 1 ? unlinked[0] : null;
      }
      if (!technician) {
        return null;
      }
      let user = null;
      if (technician.user_id) {
        user = await first("users", { select: "id,email", id: `eq.${String(technician.user_id)}` });
      }
      return normalizeTechnicianRow(technician, user?.email || null);
    } catch (error) {
      if (!isMissingColumnError(error)) throw error;
      const technicians = await fetchCompatibleTechnicians();
      let technician = technicians.find((row) => String(row.user_id) === normalizedUserId);
      if (!technician) {
        const unlinked = technicians.filter((row) => !row.user_id);
        technician = unlinked.length === 1 ? unlinked[0] : null;
      }
      return technician ? normalizeTechnicianRow(technician) : null;
    }
  }

  async function fetchCompatibleServiceOrders() {
    try {
      return await fetchAll("service_orders", { select: SERVICE_ORDER_COLUMNS, order: "id.desc" });
    } catch (error) {
      if (!isMissingRelationError(error)) throw error;
      const rows = await fetchAll("orders", {
        select: "id,order_number,customer_name,customer_phone,city,appointment_at,device_count,device_type,service_type,status_id,current_technician_id,priority,notes,metadata,external_status,source,created_at,updated_at,order_status(code,name_ar)",
        order: "created_at.desc",
      });
      return rows.map(mapOpsioOrderToServiceOrder);
    }
  }

  const snapshotFlagKey = (operationalDate) => `operations_day_snapshots:${String(operationalDate || "").slice(0, 10)}`;

  const mapFlagSnapshotToRow = (item = {}, operationalDate = "") => ({
    id: item.id,
    operational_date: item.operationalDate || operationalDate,
    title: item.title || "",
    summary_json: item.summary || {},
    technician_rows_json: item.technicianRows || [],
    city_rows_json: item.cityRows || [],
    status_rows_json: item.statusRows || [],
    attention_orders_json: item.attentionOrders || [],
    orders_json: item.orders || [],
    created_by_user_id: item.createdByUserId || null,
    created_by_role: item.createdByRole || "",
    created_by_email: item.createdByEmail || "",
    created_at: item.createdAt || "",
  });

  async function listEndOfDaySnapshotsFromFlags(operationalDate = "", limit = 20) {
    const date = String(operationalDate || "").slice(0, 10);
    const row = await first("app_runtime_flags", {
      select: "flag_value",
      flag_key: `eq.${snapshotFlagKey(date)}`,
    });
    const snapshots = safeJsonParse(row?.flag_value || "[]");
    const rows = (Array.isArray(snapshots) ? snapshots : [])
      .slice()
      .sort((left, right) => String(right.createdAt || "").localeCompare(String(left.createdAt || "")))
      .slice(0, Math.max(1, Math.min(50, Number(limit) || 20)))
      .map((item) => mapFlagSnapshotToRow(item, date));
    return { results: rows };
  }

  async function createEndOfDaySnapshotInFlags(row = {}) {
    const operationalDate = String(row.operational_date || "").slice(0, 10);
    const now = new Date().toISOString();
    const key = snapshotFlagKey(operationalDate);
    const existing = await first("app_runtime_flags", {
      select: "flag_value",
      flag_key: `eq.${key}`,
    });
    const current = safeJsonParse(existing?.flag_value || "[]");
    const snapshots = Array.isArray(current) ? current : [];
    const snapshot = {
      id: `flag-${operationalDate}-${Date.now()}`,
      operationalDate,
      title: row.title || "",
      summary: row.summary_json || {},
      technicianRows: row.technician_rows_json || [],
      cityRows: row.city_rows_json || [],
      statusRows: row.status_rows_json || [],
      attentionOrders: row.attention_orders_json || [],
      orders: row.orders_json || [],
      createdByUserId: row.created_by_user_id || null,
      createdByRole: row.created_by_role || "",
      createdByEmail: row.created_by_email || "",
      createdAt: now,
    };
    const nextSnapshots = [snapshot, ...snapshots].slice(0, 40);
    if (existing) {
      await request("app_runtime_flags", {
        method: "PATCH",
        params: { flag_key: `eq.${key}` },
        headers: { Prefer: "return=minimal" },
        body: {
          flag_value: JSON.stringify(nextSnapshots),
          description: "End-of-day report snapshots fallback storage",
          updated_at: now,
        },
      });
    } else {
      await request("app_runtime_flags", {
        method: "POST",
        headers: { Prefer: "return=minimal" },
        body: {
          flag_key: key,
          flag_value: JSON.stringify(nextSnapshots),
          description: "End-of-day report snapshots fallback storage",
          updated_at: now,
        },
      });
    }
    return mapFlagSnapshotToRow(snapshot, operationalDate);
  }

  async function updateOpsioOrderStatus(orderId, status, metadataChanges = {}, options = {}) {
    const statusCode = toOpsioStatus(status);
    const statusRow = await first("order_status", { select: "id,code", code: `eq.${statusCode}` });
    if (!statusRow) throw new Error(`Supabase order status is not configured: ${statusCode}`);
    const current = await first("orders", {
      select: "id,metadata,current_technician_id",
      id: `eq.${String(orderId)}`,
    });
    if (!current) return null;
    const expectedTechnicianId = String(options.expectedTechnicianId || "").trim();
    if (
      expectedTechnicianId &&
      String(current.current_technician_id || "") !== expectedTechnicianId
    ) {
      return null;
    }
    const { body: updatedRows } = await request("orders", {
      method: "PATCH",
      params: {
        id: `eq.${String(orderId)}`,
        ...(expectedTechnicianId
          ? { current_technician_id: `eq.${expectedTechnicianId}` }
          : {}),
      },
      headers: { Prefer: "return=representation" },
      body: {
        status_id: statusRow.id,
        external_status: statusCode,
        metadata: {
          ...(current.metadata && typeof current.metadata === "object" ? current.metadata : {}),
          ...metadataChanges,
        },
        updated_at: new Date().toISOString(),
      },
    });
    if (expectedTechnicianId && (!Array.isArray(updatedRows) || updatedRows.length === 0)) {
      return null;
    }
    const updated = await first("orders", {
      select: "id,order_number,customer_name,customer_phone,city,appointment_at,device_count,device_type,service_type,status_id,current_technician_id,priority,notes,metadata,external_status,source,created_at,updated_at,order_status(code,name_ar)",
      id: `eq.${String(orderId)}`,
    });
    return updated ? mapOpsioOrderToServiceOrder(updated) : null;
  }

  async function getOpsioOrderStatusContext(orderId) {
    const current = await first("orders", {
      select: "id,current_technician_id,external_status,metadata",
      id: `eq.${String(orderId)}`,
    });
    if (!current) return null;
    return {
      id: current.id,
      currentTechnicianId: current.current_technician_id || null,
      status: isSuspendedOpsioMetadata(current.metadata)
        ? "suspended"
        : normalizeOpsioStatus(current.external_status),
    };
  }

  async function createOpsioOrder(input = {}, actor = {}) {
    const existing = await first("orders", {
      select: "id",
      order_number: `eq.${String(input.requestNumber || "")}`,
    });
    if (existing) return { conflict: true, order: null };
    const initialStatus = normalizeOpsioStatus(input.importStatus || "pending");
    const statusCode = toOpsioStatus(initialStatus);
    const statusRow = await first("order_status", { select: "id", code: `eq.${statusCode}` });
    if (!statusRow) throw new Error(`Supabase order status is not configured: ${statusCode}`);
    const appointmentAt = input.preferredDate
      ? `${input.preferredDate}T${input.preferredTime || "09:00"}:00`
      : null;
    const technicianId = Number(input.technicianId || input.technician_id || 0) || null;
    if (technicianId) {
      const technician = await first("technicians", { select: "id", id: `eq.${String(technicianId)}` });
      if (!technician) throw new Error("Technician not found");
    }
    const metadata = {
      district: input.district || "",
      address: input.addressText || "",
      address_text: input.addressText || "",
      map_link: input.mapLink || "",
      landmark: input.landmark || "",
      secondary_phone: normalizeSaudiPhoneNumber(input.secondaryPhone),
      whatsapp_phone: normalizeSaudiPhoneNumber(input.whatsappPhone || input.phone),
      so_id: input.soId || input.requestNumber || "",
      wo_id: input.woId || "",
      provider_id: input.providerId || "",
      import_source: input.importSource || input.sourceChannel || "manual",
      external_order_id: input.externalOrderId || input.soId || input.requestNumber || "",
      external_work_order_id: input.externalWorkOrderId || input.woId || "",
      zamil_status: input.zamilStatus || "",
      return_phase: input.returnPhase || input.return_phase || "none",
      return_started_at: input.returnStartedAt || input.return_started_at || "",
      return_deadline: input.returnDeadline || input.return_deadline || "",
      return_source: input.returnSource || input.return_source || "",
      preferred_date: input.preferredDate || "",
      preferred_time: input.preferredTime || "",
      delivery_type: input.deliveryType || "none",
      service_items: input.acDetails || [],
      audit_log: [
        {
          id: `audit-${Date.now()}`,
          type: "created",
          actor: actor.role || "customer_service",
          message: `تم إنشاء الطلب ${input.requestNumber || ""} عبر ${input.sourceChannel || input.source || "manual"}.`,
          createdAt: new Date().toISOString(),
        },
      ],
      complaint_category: input.complaintCategory || "",
      complaint_details: input.complaintDetails || "",
      created_by: actor.id || null,
      created_by_role: actor.role || "customer_service",
      closure_policy: String(input.closurePolicy || input.closure_policy || "internal_direct"),
    };
    const orderSourceCode = String(input.orderSourceCode || "").trim();
    const source = String(input.legacySource || orderSourceCode || input.sourceChannel || input.source || "manual").trim() || "manual";
    const { body } = await request("orders", {
      method: "POST",
      headers: { Prefer: "return=representation" },
      body: {
        order_number: input.requestNumber,
        customer_name: input.customerName,
        customer_phone: input.phone,
        city: input.city,
        appointment_at: appointmentAt,
        device_count: Number(input.totalQuantity || 1),
        device_type: input.primaryAcType || "",
        service_type: input.serviceSummary || "internal_request",
        status_id: statusRow.id,
        priority: 0,
        notes: input.notes || "",
        metadata,
        external_status: statusCode,
        source,
        current_technician_id: technicianId,
      },
    });
    const created = Array.isArray(body) ? body[0] : body;
    if (!created?.id) throw new Error("Supabase did not return the created order id");
    const full = await first("orders", {
      select: "id,order_number,customer_name,customer_phone,city,appointment_at,device_count,device_type,service_type,status_id,current_technician_id,priority,notes,metadata,external_status,source,created_at,updated_at,order_status(code,name_ar)",
      id: `eq.${String(created.id)}`,
    });
    return { conflict: false, order: full ? mapOpsioOrderToServiceOrder(full) : null };
  }

  async function createCompatibleServiceOrder(input = {}, actor = {}) {
    try {
      return await createServiceOrder(input, actor);
    } catch (error) {
      if (!isMissingRelationError(error)) throw error;
      return createOpsioOrder(input, actor);
    }
  }

  async function createServiceOrder(input = {}, actor = {}) {
    const requestNumber = String(input.requestNumber || "").trim();
    if (!requestNumber) throw new Error("Service order request number is required");
    const existing = await first("service_orders", {
      select: "id",
      request_number: `eq.${requestNumber}`,
    });
    if (existing) return { conflict: true, order: null };

    const now = new Date().toISOString();
    const status = normalizeServiceOrderStatus(input.importStatus || input.status || "pending");
    const returnPhase = status === "return_request" ? "open" : "none";
    const orderSourceCode = String(input.orderSourceCode || "").trim();
    const source = String(input.legacySource || orderSourceCode || input.sourceChannel || input.source || "manual").trim() || "manual";
    const providerId = String(input.providerId || "").trim();
    const importSource = String(input.importSource || source).trim() || source;
    const serviceItems = Array.isArray(input.acDetails) ? input.acDetails : [];
    const taskDate = String(input.preferredDate || "").trim() || now.slice(0, 10);
    const technicianId = Number(input.technicianId || input.technician_id || 0) || null;
    if (technicianId) {
      const technician = await first("technicians", { select: "id", id: `eq.${String(technicianId)}` });
      if (!technician) throw new Error("Technician not found");
    }
    const auditLog = [
      {
        id: `audit-${Date.now()}`,
        type: "created",
        actor: actor.role || "customer_service",
        message: `تم إنشاء الطلب ${requestNumber} عبر ${source}.`,
        createdAt: now,
      },
      ...(technicianId
        ? [
            {
              id: `audit-${Date.now()}-assignment`,
              type: "assignment",
              actor: actor.role || "customer_service",
              source: "manual_customer_service",
              technicianId,
              message: "تم تعيين الفني أثناء إنشاء الطلب من خدمة العملاء.",
              createdAt: now,
            },
          ]
        : []),
    ];

    const { body } = await request("service_orders", {
      method: "POST",
      headers: { Prefer: "return=representation" },
      body: {
        customer_name: String(input.customerName || "").trim(),
        request_number: requestNumber,
        phone: normalizeSaudiPhoneNumber(input.phone),
        secondary_phone: normalizeSaudiPhoneNumber(input.secondaryPhone),
        whatsapp_phone: normalizeSaudiPhoneNumber(input.whatsappPhone || input.phone),
        district: String(input.district || input.city || "").trim(),
        city: String(input.city || "").trim(),
        city_code: String(input.cityCode || "").trim() || null,
        address: String(input.mapLink || input.addressText || "").trim(),
        address_text: String(input.addressText || "").trim(),
        landmark: String(input.landmark || "").trim(),
        map_link: String(input.mapLink || "").trim(),
        ac_type: String(input.primaryAcType || "split").trim() || "split",
        service_category: "internal_request",
        standard_duration_minutes: 120,
        work_type: String(input.workType || input.serviceSummary || "").trim(),
        ac_count: Math.max(1, Number(input.totalQuantity || serviceItems.length || 1) || 1),
        status,
        priority: String(input.priority || "normal").trim() || "normal",
        delivery_type: String(input.deliveryType || "none").trim() || "none",
        preferred_date: taskDate,
        preferred_time: String(input.preferredTime || "").trim(),
        scheduled_date: taskDate,
        scheduled_time: ["scheduled", "completed"].includes(status) ? String(input.preferredTime || "").trim() : "",
        coordination_note: "",
        source,
        order_source_code: orderSourceCode || null,
        intake_channel_code: String(input.intakeChannelCode || "").trim() || null,
        import_method_code: String(input.importMethodCode || "").trim() || null,
        closure_policy: String(input.closurePolicy || input.closure_policy || "internal_direct"),
        provider_id: providerId,
        import_source: importSource,
        external_order_id: String(input.soId || requestNumber).trim(),
        external_work_order_id: String(input.woId || "").trim(),
        notes: String(input.notes || "").trim(),
        customer_action: "none",
        reschedule_reason: "",
        cancellation_reason: "",
        canceled_at: status === "canceled" ? now : null,
        completed_at: status === "completed" ? now : null,
        technician_id: technicianId,
        audit_log_json: auditLog,
        copper_meters: 0,
        base_included: false,
        extras_total: 0,
        service_items_json: serviceItems,
        zamil_status: String(input.zamilStatus || "").trim(),
        return_phase: returnPhase,
        return_started_at: returnPhase === "open" ? now : "",
        return_deadline: "",
        return_source: returnPhase === "open" ? "customer_service" : "",
        created_by_user_id: Number(actor.id || 0) || null,
        updated_at: now,
      },
    });

    const created = Array.isArray(body) ? body[0] : body;
    if (!created?.id) throw new Error("Supabase did not return the created service order id");
    return { conflict: false, order: created };
  }

  async function assignOpsioOrder(orderId, technicianId, actor = {}) {
    try {
      const currentServiceOrder = await first("service_orders", {
        select: SERVICE_ORDER_COLUMNS,
        id: `eq.${String(orderId)}`,
      });
      if (!currentServiceOrder) return null;
      if (technicianId) {
        const technician = await first("technicians", { select: "id", id: `eq.${String(technicianId)}` });
        if (!technician) throw new Error("Technician not found");
      }
      const auditLog = Array.isArray(currentServiceOrder.audit_log_json)
        ? currentServiceOrder.audit_log_json
        : safeJsonParse(currentServiceOrder.audit_log_json || "[]");
      await request("service_orders", {
        method: "PATCH",
        params: { id: `eq.${String(orderId)}` },
        headers: { Prefer: "return=minimal" },
        body: {
          technician_id: technicianId || null,
          audit_log_json: [
            ...(Array.isArray(auditLog) ? auditLog : []),
            {
              type: "assignment",
              actor: actor.role || "operations_manager",
              technicianId: technicianId || null,
              createdAt: new Date().toISOString(),
            },
          ],
          updated_at: new Date().toISOString(),
        },
      });
      return await first("service_orders", {
        select: SERVICE_ORDER_COLUMNS,
        id: `eq.${String(orderId)}`,
      });
    } catch (error) {
      if (!isMissingRelationError(error) && !isMissingColumnError(error)) throw error;
    }

    const current = await first("orders", { select: "id,metadata", id: `eq.${String(orderId)}` });
    if (!current) return null;
    if (technicianId) {
      const technician = await first("technicians", { select: "id", id: `eq.${String(technicianId)}` });
      if (!technician) throw new Error("Technician not found");
    }
    const oldMetadata = current.metadata && typeof current.metadata === "object" ? current.metadata : {};
    const auditLog = Array.isArray(oldMetadata.audit_log) ? oldMetadata.audit_log : [];
    await request("orders", {
      method: "PATCH",
      params: { id: `eq.${String(orderId)}` },
      headers: { Prefer: "return=minimal" },
      body: {
        current_technician_id: technicianId || null,
        metadata: {
          ...oldMetadata,
          audit_log: [
            ...auditLog,
            {
              type: "assignment",
              actor: actor.role || "operations_manager",
              technicianId: technicianId || null,
              createdAt: new Date().toISOString(),
            },
          ],
        },
        updated_at: new Date().toISOString(),
      },
    });
    const updated = await first("orders", {
      select: "id,order_number,customer_name,customer_phone,city,appointment_at,device_count,device_type,service_type,status_id,current_technician_id,priority,notes,metadata,external_status,source,created_at,updated_at,order_status(code,name_ar)",
      id: `eq.${String(orderId)}`,
    });
    return updated ? mapOpsioOrderToServiceOrder(updated) : null;
  }

  function mergeTechnician(order, techniciansById) {
    const technician = techniciansById.get(String(order.technician_id || ""));
    return {
      ...order,
      technician_id: order.technician_id || technician?.id || null,
      technician_name: technician?.name || null,
      technician_user_id: technician?.user_id || null,
    };
  }

  async function listServiceOrderRowsForApi(options = {}) {
    const filters = options.filters || {};
    const sort = options.sort || {};
    const cursor = options.cursor || null;
    const pagination = options.pagination || { pageSize: 50, offset: 0 };
    const includeTotal = options.includeTotal !== false;
    const user = options.user || {};
    const useEffectiveTaskDatePagination = options.useEffectiveTaskDatePagination === true;

    const pagedRows = await listServiceOrderRowsWithSupabaseFilters({
      filters, sort, cursor, pagination, includeTotal, user, useEffectiveTaskDatePagination,
    });
    if (pagedRows) {
      return pagedRows;
    }

    let rows = await fetchCompatibleServiceOrders();

    rows = filterServiceOrders(rows, filters);
    if (user.role === "technician") {
      let technician = (await fetchAll("technicians", {
        select: "id,user_id",
        user_id: `eq.${String(user.sub || user.id || "")}`,
        limit: "1",
      }))[0];
      if (!technician) {
        const unlinked = await fetchAll("technicians", {
          select: "id,user_id",
          user_id: "is.null",
          limit: "2",
        });
        technician = unlinked.length === 1 ? unlinked[0] : null;
      }
      rows = technician ? rows.filter((row) => String(row.technician_id) === String(technician.id)) : [];
    }

    rows = sortServiceOrders(rows, sort);
    const total = includeTotal ? rows.length : null;
    rows = applyServiceOrderCursor(rows, cursor, sort);
    const offset = cursor ? 0 : Math.max(0, Number(pagination.offset || 0));
    const pageSize = Math.max(1, Number(pagination.pageSize || 50));
    const pageWindow = rows.slice(offset, offset + (includeTotal && !cursor ? pageSize : pageSize + 1));
    const pageRows = includeTotal && !cursor ? pageWindow : pageWindow.slice(0, pageSize);
    const techniciansById = await fetchTechniciansById(pageRows);

    return {
      results: pageRows.map((row) => mergeTechnician(withServiceOrderCursorValue(row, sort), techniciansById)),
      total,
      hasMore: cursor
        ? pageWindow.length > pageSize
        : includeTotal
          ? offset + pageRows.length < total
          : pageWindow.length > pageSize,
    };
  }

  async function listServiceOrderRowsWithSupabaseFilters(options = {}) {
    const filters = options.filters || {};
    const sort = options.sort || {};
    const cursor = options.cursor || null;
    const pagination = options.pagination || { pageSize: 50, offset: 0 };
    const includeTotal = options.includeTotal !== false;
    const user = options.user || {};
    const useEffectiveTaskDatePagination = options.useEffectiveTaskDatePagination === true;

    try {
      if (useEffectiveTaskDatePagination && (!sort.by || sort.by === "scheduledDate")) {
        return await listEffectiveTaskDateRowsWithSupabaseFilters({
          filters, sort: { ...sort, by: "scheduledDate" }, cursor, pagination, includeTotal, user,
        });
      }
      const pageSize = Math.max(1, Number(pagination.pageSize || 50));
      const rowsLimit = Math.min(1000, includeTotal && !cursor ? pageSize : pageSize + 1);
      const params = {
        select: SERVICE_ORDER_COLUMNS,
        limit: String(rowsLimit),
        offset: String(cursor ? 0 : Math.max(0, Number(pagination.offset || 0))),
        order: buildSupabaseServiceOrderSort(sort),
      };

      applySupabaseServiceOrderFilters(params, filters);
      await applySupabaseServiceOrderUserFilter(params, user);
      applySupabaseServiceOrderCursor(params, cursor, sort);

      const totalPromise = includeTotal && cursor
        ? readFilteredServiceOrderTotal(filters, user)
        : Promise.resolve(null);
      const [{ body, headers }, cursorTotal] = await Promise.all([
        request("service_orders", {
          params,
          headers: includeTotal && !cursor ? { Prefer: "count=exact" } : undefined,
        }),
        totalPromise,
      ]);
      const rows = Array.isArray(body) ? body : [];
      const rawRows = includeTotal && !cursor ? rows : rows.slice(0, pageSize);
      const techniciansById = await fetchTechniciansById(rawRows);
      const total = includeTotal
        ? cursor ? cursorTotal : parseSupabaseContentRangeTotal(headers, rows.length)
        : null;

      return {
        results: rawRows.map((row) => mergeTechnician(row, techniciansById)),
        total,
        hasMore: cursor
          ? rows.length > pageSize
          : includeTotal
            ? Math.max(0, Number(pagination.offset || 0)) + rawRows.length < total
            : rows.length > pageSize,
      };
    } catch (error) {
      if (!isMissingRelationError(error) && !isMissingColumnError(error)) throw error;
      return null;
    }
  }

  async function listEffectiveTaskDateRowsWithSupabaseFilters(options = {}) {
    const filters = options.filters || {};
    const sort = options.sort || { by: "scheduledDate", direction: "desc" };
    const cursor = options.cursor || null;
    const pagination = options.pagination || { pageSize: 50, offset: 0 };
    const includeTotal = options.includeTotal !== false;
    const user = options.user || {};
    const direction = sort.direction === "asc" ? "asc" : "desc";
    const pageSize = Math.max(1, Number(pagination.pageSize || 50));
    const rowsLimit = pageSize + 1;
    const baseParams = { select: SERVICE_ORDER_COLUMNS, limit: String(rowsLimit), offset: "0" };
    applySupabaseServiceOrderFilters(baseParams, filters);
    await applySupabaseServiceOrderUserFilter(baseParams, user);

    const branches = [
      { column: "scheduled_date", filters: { scheduled_date: "not.is.null" } },
      { column: "preferred_date", filters: { scheduled_date: "is.null", preferred_date: "not.is.null" } },
      { column: "created_at", filters: { scheduled_date: "is.null", preferred_date: "is.null" } },
    ];
    const totalPromise = includeTotal ? readFilteredServiceOrderTotal(filters, user) : Promise.resolve(null);
    const [branchResponses, total] = await Promise.all([
      Promise.all(branches.map(async (branch) => {
        const params = { ...baseParams, ...branch.filters, order: `${branch.column}.${direction},id.${direction}` };
        applySupabaseEffectiveTaskDateCursor(params, cursor, branch.column, direction);
        const { body } = await request("service_orders", { params });
        return (Array.isArray(body) ? body : []).map((row) => withEffectiveTaskDateCursorValue(row, branch.column));
      })),
      totalPromise,
    ]);
    const candidatesById = new Map();
    for (const row of branchResponses.flat()) candidatesById.set(String(row.id), row);
    const candidates = sortRowsByCursorValue([...candidatesById.values()], direction);
    const rawRows = candidates.slice(0, pageSize);
    const techniciansById = await fetchTechniciansById(rawRows);
    return {
      results: rawRows.map((row) => mergeTechnician(row, techniciansById)),
      total: includeTotal ? total : null,
      hasMore: candidates.length > pageSize,
    };
  }

  async function readFilteredServiceOrderTotal(filters = {}, user = {}) {
    const params = { select: "id", limit: "1", offset: "0" };
    applySupabaseServiceOrderFilters(params, filters);
    await applySupabaseServiceOrderUserFilter(params, user);
    const { body, headers } = await request("service_orders", {
      params,
      headers: { Prefer: "count=exact" },
    });
    return parseSupabaseContentRangeTotal(headers, Array.isArray(body) ? body.length : 0);
  }

  function applySupabaseServiceOrderFilters(params, filters = {}) {
    params.archived_at = filters.archive === 'only' ? 'not.is.null' : 'is.null';
    const booleanExpressions = [];
    if (filters.status) {
      const statuses = String(filters.status)
        .split(",")
        .map((item) => item.trim())
        .filter((item) => /^[a-z0-9_-]+$/i.test(item))
        .slice(0, 12);
      if (statuses.length) {
        params.status = `in.(${statuses.join(",")})`;
      }
    }
    if (filters.city || (Array.isArray(filters.cityValues) && filters.cityValues.length)) {
      const selectedCities = Array.isArray(filters.cityValues) && filters.cityValues.length
        ? uniqueStringValues(filters.cityValues)
        : [filters.city];
      const cityValues = uniqueStringValues(selectedCities.flatMap((city) => getSupabaseCityFilterValues(city)));
      if (cityValues.length) {
        const cityCodes = uniqueStringValues(selectedCities.map(normalizeSupabaseCityKey)).map(formatPostgrestInValue).join(",");
        booleanExpressions.push(`or(city_code.in.(${cityCodes}),${cityValues.map((city) => `city.ilike.${formatPostgrestFilterValue(city)}`).join(",")})`);
      }
    }
    if (Array.isArray(filters.acTypes) && filters.acTypes.length) {
      const acTypes = uniqueStringValues(filters.acTypes);
      if (acTypes.length) params.ac_type = `in.(${acTypes.map(formatPostgrestFilterValue).join(",")})`;
    }
    if (Array.isArray(filters.sources) && filters.sources.length) {
      const sources = uniqueStringValues(filters.sources).slice(0, 12);
      if (sources.length) {
        const values = sources.map(formatPostgrestFilterValue).join(",");
        booleanExpressions.push(`or(order_source_code.in.(${values}),source.in.(${values}))`);
      }
    }
    if (Array.isArray(filters.importMethods) && filters.importMethods.length) {
      const importMethods = uniqueStringValues(filters.importMethods).slice(0, 12);
      if (importMethods.length) {
        params.import_method_code = `in.(${importMethods.map(formatPostgrestFilterValue).join(",")})`;
      }
    }
    if (filters.warehouseReceipt === "received") params.warehouse_received_at = "not.is.null";
    if (filters.warehouseReceipt === "not_received") params.warehouse_received_at = "is.null";
    if (filters.district) {
      params.district = `eq.${String(filters.district).trim()}`;
    }
    if (filters.source) {
      params.source = `eq.${String(filters.source).trim()}`;
    }
    const technicianIds = Array.isArray(filters.technicianIds)
      ? normalizeIds(filters.technicianIds)
      : [];
    if (technicianIds.length) {
      params.technician_id = `in.(${technicianIds.join(",")})`;
    } else if (filters.technicianId) {
      if (filters.technicianId === "unassigned") {
        params.technician_id = "is.null";
      } else {
        const technicianId = Number(filters.technicianId);
        if (Number.isInteger(technicianId) && technicianId > 0) params.technician_id = `eq.${String(technicianId)}`;
      }
    }
    if (filters.search) {
      const search = String(filters.search || "")
        .trim()
        .slice(0, 80);
      if (search) {
        const pattern = formatPostgrestFilterValue(`${search}*`);
        booleanExpressions.push(`or(${[
          `request_number.ilike.${pattern}`,
          `external_order_id.ilike.${pattern}`,
          `external_work_order_id.ilike.${pattern}`,
          `phone.ilike.${pattern}`,
          `secondary_phone.ilike.${pattern}`,
          `whatsapp_phone.ilike.${pattern}`,
          `customer_name.ilike.${pattern}`,
        ].join(",")})`);
      }
    }
    const dateExpression = buildSupabaseServiceOrderDateExpression(filters);
    if (dateExpression) booleanExpressions.push(dateExpression);
    if (filters.slaRisk) booleanExpressions.push("or(status.in.(delayed,suspended),notes.ilike.*completed exceed sla:*yes*)");
    if (filters.workQueue === "active") booleanExpressions.push("status.not.in.(completed,canceled,cancelled)");
    if (filters.workQueue === "completed") booleanExpressions.push("status.in.(completed,returned)");
    if (filters.workQueue === "follow-up") {
      booleanExpressions.push(
        "or(status.in.(suspended,rescheduled,in_transit,delayed,return,return_request),return_phase.eq.open,zamil_closure_status.in.(requested,otp_submitted),exception_status.not.in.(\"\",none,closed,resolved))"
      );
    }
    if (filters.workQueue === "returns") {
      booleanExpressions.push(
        "or(status.in.(return_request,return,returned),return_phase.eq.open,zamil_status.ilike.*return request*,zamil_status.ilike.*return requested*,zamil_status.ilike.*return in progress*,zamil_status.ilike.*partially completed*,zamil_status.ilike.*partial*)"
      );
    }
    if (filters.workQueue === "closure") {
      // Closure center: orders due today plus any order still waiting for the customer OTP.
      booleanExpressions.push("status.not.in.(canceled,cancelled,suspended)");
      const dueToday = filters.operationalDate
        ? buildSupabaseServiceOrderDateExpression({ dateFrom: filters.operationalDate, dateTo: filters.operationalDate })
        : "";
      booleanExpressions.push(
        `or(zamil_closure_status.in.(requested,otp_submitted)${dueToday ? `,and(status.not.in.(completed,returned,return,return_request),return_phase.neq.open,${dueToday})` : ""})`
      );
    }
    if (filters.operationalDate && filters.workQueue === "follow-up") {
      const operationalDateExpression = buildSupabaseServiceOrderDateExpression({ dateTo: filters.operationalDate });
      if (operationalDateExpression) booleanExpressions.push(operationalDateExpression);
    }
    for (const expression of booleanExpressions) appendPostgrestBooleanExpression(params, expression);
  }

  function buildSupabaseServiceOrderDateExpression(filters = {}) {
    const dateFrom = filters.dateFrom ? String(filters.dateFrom).slice(0, 10) : "";
    const dateTo = filters.dateTo ? String(filters.dateTo).slice(0, 10) : "";
    if (!dateFrom && !dateTo) return "";

    const dateComparisons = (column) => [
      dateFrom ? `${column}.gte.${dateFrom}` : "",
      dateTo ? `${column}.lte.${dateTo}` : "",
    ].filter(Boolean).join(",");
    const createdAtComparisons = [
      dateFrom ? `created_at.gte.${dateFrom}T00:00:00.000Z` : "",
      dateTo ? `created_at.lt.${addIsoDateDays(dateTo, 1)}T00:00:00.000Z` : "",
    ].filter(Boolean).join(",");

    const conditions = [
      `and(${dateComparisons("scheduled_date")})`,
      `and(scheduled_date.is.null,${dateComparisons("preferred_date")})`,
      `and(scheduled_date.is.null,preferred_date.is.null,${createdAtComparisons})`,
    ].filter((item) => !item.includes("and()"));
    return `or(${conditions.join(",")})`;
  }

  function appendPostgrestBooleanExpression(params, expression) {
    const normalized = String(expression || "").trim();
    if (!normalized) return;
    if (params.or) {
      const existingOr = `or${params.or}`;
      delete params.or;
      const existingAnd = String(params.and || "").replace(/^\(|\)$/g, "");
      params.and = `(${[existingAnd, existingOr, normalized].filter(Boolean).join(",")})`;
      return;
    }
    if (params.and) {
      const existingAnd = String(params.and).replace(/^\(|\)$/g, "");
      params.and = `(${[existingAnd, normalized].filter(Boolean).join(",")})`;
      return;
    }
    if (normalized.startsWith("or(")) {
      params.or = `(${normalized.slice(3, -1)})`;
      return;
    }
    params.and = `(${normalized})`;
  }

  async function applySupabaseServiceOrderUserFilter(params, user = {}) {
    if (user.role !== "technician") {
      return;
    }
    if (Array.isArray(user.technicianIds)) {
      const technicianIds = normalizeIds(user.technicianIds);
      params.technician_id = technicianIds.length ? `in.(${technicianIds.join(",")})` : "eq.0";
      return;
    }
    const technicianId = Number(user.technicianId || 0);
    if (Number.isInteger(technicianId) && technicianId > 0) {
      params.technician_id = `eq.${String(technicianId)}`;
      return;
    }
    let technician = (await fetchAll("technicians", {
      select: "id,user_id",
      user_id: `eq.${String(user.sub || user.id || "")}`,
      limit: "1",
    }))[0];
    if (!technician) {
      const unlinked = await fetchAll("technicians", {
        select: "id,user_id",
        user_id: "is.null",
        limit: "2",
      });
      technician = unlinked.length === 1 ? unlinked[0] : null;
    }
    params.technician_id = technician ? `eq.${String(technician.id)}` : "eq.0";
  }

  function buildSupabaseServiceOrderSort(sort = {}) {
    const direction = sort.direction === "asc" ? "asc" : "desc";
    const columns = {
      id: "id",
      createdAt: "created_at",
      updatedAt: "updated_at",
      scheduledDate: "scheduled_date",
      status: "status",
      city: "city",
      customerName: "customer_name",
    };
    const column = columns[sort.by] || columns.scheduledDate;
    return column === "id" ? `id.${direction}` : `${column}.${direction},id.${direction}`;
  }

  function applySupabaseServiceOrderCursor(params, cursor, sort = {}) {
    if (!cursor) return;
    const columns = {
      id: "id", createdAt: "created_at", updatedAt: "updated_at", scheduledDate: "scheduled_date",
      status: "status", city: "city", customerName: "customer_name",
    };
    const column = columns[sort.by] || columns.scheduledDate;
    const operator = sort.direction === "asc" ? "gt" : "lt";
    if (column === "id") {
      params.id = `${operator}.${Number(cursor.id)}`;
      return;
    }
    const value = formatPostgrestFilterValue(cursor.value);
    appendPostgrestBooleanExpression(params,
      `or(${column}.${operator}.${value},and(${column}.eq.${value},id.${operator}.${Number(cursor.id)}))`
    );
  }

  function applySupabaseEffectiveTaskDateCursor(params, cursor, column, direction) {
    if (!cursor) return;
    const operator = direction === "asc" ? "gt" : "lt";
    const normalized = normalizeEffectiveTaskDateSortValue(cursor.value, "created_at");
    if (column === "created_at") {
      appendPostgrestBooleanExpression(params,
        `or(${column}.${operator}.${formatPostgrestFilterValue(normalized)},and(${column}.eq.${formatPostgrestFilterValue(normalized)},id.${operator}.${Number(cursor.id)}))`
      );
      return;
    }
    const date = normalized.slice(0, 10);
    const dayStart = `${date}T00:00:00.000Z`;
    if (normalized === dayStart) {
      appendPostgrestBooleanExpression(params,
        `or(${column}.${operator}.${formatPostgrestFilterValue(date)},and(${column}.eq.${formatPostgrestFilterValue(date)},id.${operator}.${Number(cursor.id)}))`
      );
      return;
    }
    const comparison = direction === "asc" ? "gt" : "lte";
    appendPostgrestBooleanExpression(params, `${column}.${comparison}.${formatPostgrestFilterValue(date)}`);
  }

  function parseSupabaseContentRangeTotal(headers, fallback = 0) {
    const contentRange = String(headers?.get?.("content-range") || "").trim();
    const match = contentRange.match(/\/(\d+)$/);
    return match ? Number(match[1]) : Number(fallback || 0);
  }

  function addIsoDateDays(value, days) {
    const date = new Date(`${String(value).slice(0, 10)}T00:00:00.000Z`);
    if (Number.isNaN(date.getTime())) {
      return String(value).slice(0, 10);
    }
    date.setUTCDate(date.getUTCDate() + Number(days || 0));
    return date.toISOString().slice(0, 10);
  }

  async function listDashboardServiceOrderRows() {
    let orders = [];
    try {
      orders = await fetchAll("service_orders", {
        select: SERVICE_ORDER_COLUMNS,
        status: "not.in.(completed,canceled)",
        order: "updated_at.desc.nullslast,id.desc",
        limit: "500",
      }, 500);
    } catch (error) {
      if (!isMissingRelationError(error) && !isMissingColumnError(error)) throw error;
      orders = (await fetchCompatibleServiceOrders()).slice(0, 500);
    }
    const techniciansById = await fetchTechniciansById(orders);

    return { results: orders.map((row) => mergeTechnician(row, techniciansById)) };
  }

  async function getOperationsSummaryRow() {
    try {
      const { body } = await request("rpc/operations_summary", {
        method: "POST",
        body: {},
      });
      const row = Array.isArray(body) ? body[0] : body;
      if (row) {
        return row;
      }
    } catch (error) {
      if (/could not find the function|schema cache|does not exist/i.test(String(error?.message || error || ""))) {
        const contractError = new Error(
          "Supabase operations_summary RPC is required. Apply migration 20260717045500_operations_summary_rpc.sql before serving dashboard summaries.",
          { cause: error }
        );
        contractError.code = "SUPABASE_OPERATIONS_SUMMARY_RPC_MISSING";
        throw contractError;
      }
      throw error;
    }

    const contractError = new Error("Supabase operations_summary RPC returned no summary row.");
    contractError.code = "SUPABASE_OPERATIONS_SUMMARY_RPC_EMPTY";
    throw contractError;
  }

  function normalizeServiceOrderWrite(values = {}) {
    const row = Object.fromEntries(
      Object.entries(values).filter(([column, value]) => SERVICE_ORDER_WRITE_COLUMNS.has(column) && value !== undefined)
    );
    for (const column of ["audit_log_json", "service_items_json", "zamil_history_json"]) {
      if (typeof row[column] === "string") {
        row[column] = safeJsonParse(row[column] || "[]");
      }
    }
    return row;
  }

  async function getServiceOrderRowById(id) {
    const orderId = Number(id || 0);
    if (!Number.isInteger(orderId) || orderId <= 0) return null;
    const order = await first("service_orders", {
      select: `${SERVICE_ORDER_COLUMNS},control_version`,
      id: `eq.${String(orderId)}`,
    });
    if (!order) return null;
    const technician = order.technician_id
      ? await first("technicians", {
          select: "id,user_id,name",
          id: `eq.${String(order.technician_id)}`,
        })
      : null;
    return mergeTechnician(order, new Map(technician ? [[String(technician.id), technician]] : []));
  }

  async function updateServiceOrderRowById(id, values = {}, options = {}) {
    const orderId = Number(id || 0);
    if (!Number.isInteger(orderId) || orderId <= 0) return null;
    const body = normalizeServiceOrderWrite({
      ...values,
      updated_at: values.updated_at || new Date().toISOString(),
    });
    const params = { id: `eq.${String(orderId)}` };
    if (options.onlyIfUnassigned) params.technician_id = "is.null";
    // Compare-and-set: the write applies only if these columns still hold what was read.
    for (const [column, value] of Object.entries(options.expect || {})) {
      if (!SERVICE_ORDER_WRITE_COLUMNS.has(column) && !["updated_at","control_version"].includes(column)) throw new Error(`Unsupported expectation: ${column}`);
      params[column] = value === null || value === undefined || value === "" ? "is.null" : `eq.${String(value)}`;
    }
    if (options.closureClaim) {
      const statuses = (options.closureClaim.statuses || []).map((status) => formatPostgrestInValue(status));
      params.zamil_closure_status = `in.(${statuses.join(",")})`;
      params.or = `(zamil_close_requested_at.is.null,zamil_close_requested_at.lt.${options.closureClaim.requestedBefore})`;
    }
    if(options.closureOtpClaim) {
      params.zamil_closure_status='in.(requested,otp_submitted)';
      params.or=`(zamil_otp_submitted_at.is.null,zamil_otp_submitted_at.lt.${options.closureOtpClaim.submittedBefore})`;
    }
    const { body: rows } = await request("service_orders", {
      method: "PATCH",
      params,
      headers: { Prefer: "return=representation" },
      body,
    });
    if (!Array.isArray(rows) || !rows.length) return null;
    return getServiceOrderRowById(orderId);
  }

  async function createServiceOrderRow(values = {}) {
    const { body } = await request("service_orders", {
      method: "POST",
      headers: { Prefer: "return=representation" },
      body: normalizeServiceOrderWrite({
        ...values,
        updated_at: values.updated_at || new Date().toISOString(),
      }),
    });
    const row = Array.isArray(body) ? body[0] || null : body;
    return { id: Number(row?.id || 0), row: row?.id ? await getServiceOrderRowById(row.id) : row };
  }

  async function listServiceOrdersByFieldValues({ field = "", values = [], providerId = "" } = {}) {
    const safeField = ["external_order_id", "external_work_order_id", "request_number"].includes(field)
      ? field
      : "request_number";
    const normalized = Array.from(new Set(values.map((value) => String(value || "").trim()).filter(Boolean))).slice(0, 100);
    if (!normalized.length) return { results: [] };
    const params = {
      select: SERVICE_ORDER_COLUMNS,
      [safeField]: `in.(${normalized.map(formatPostgrestInValue).join(",")})`,
      order: "id.desc",
      limit: String(Math.max(100, normalized.length * 4)),
    };
    if (providerId) params.provider_id = `eq.${String(providerId).trim()}`;
    const { results } = await all("service_orders", params);
    return { results };
  }

  async function findServiceOrderByReference({ reference = "", matchBy = "soId" } = {}) {
    const normalized = String(reference || "").trim();
    if (!normalized) return null;
    const compact = normalized.replace(/\s+/g, "").replace(/\.0$/, "");
    const workOrder = ["woid", "wo_id"].includes(String(matchBy || "").toLowerCase());
    const fields = workOrder
      ? ["external_work_order_id", "request_number"]
      : ["request_number", "external_order_id"];
    const lookups = fields.flatMap((field) => [normalized, compact].map((value) =>
      all("service_orders", {
        select: SERVICE_ORDER_COLUMNS,
        [field]: `eq.${value}`,
        order: "id.desc",
        limit: "5",
      })
    ));
    const safeNote = compact.replace(/[,*()]/g, " ").replace(/\s+/g, " ").slice(0, 80);
    if (safeNote) {
      lookups.push(all("service_orders", {
        select: SERVICE_ORDER_COLUMNS,
        notes: `ilike.*${safeNote}*`,
        order: "id.desc",
        limit: "10",
      }));
    }
    const results = (await Promise.all(lookups)).flatMap((result) => result.results || []);
    const rows = Array.from(new Map(results.map((row) => [String(row.id), row])).values())
      .sort((left, right) => Number(right.id || 0) - Number(left.id || 0));
    const exact = rows.find((row) => fields.some((field) => String(row[field] || "").trim() === normalized));
    if (exact) return exact;
    return rows.find((row) => fields.some((field) =>
      String(row[field] || "").replace(/\s+/g, "").replace(/\.0$/, "") === compact
    )) || rows[0] || null;
  }

  async function readProjectConfigurationSnapshot(projectId, configurationVersionId) {
    const common = {
      project_id: `eq.${Number(projectId)}`,
      configuration_version_id: `eq.${Number(configurationVersionId)}`,
    };
    const [areas, targets, siteTargets] = await Promise.all([
      fetchAll("project_configuration_areas", {
        select: "id,project_id,configuration_version_id,project_area_id,code,name,status,start_date,target_completion_date,team_count,daily_capacity,parallel_group_code,sort_order,change_status",
        ...common,
        order: "sort_order.asc,project_area_id.asc",
        limit: "200",
      }, 200),
      fetchAll("project_configuration_targets", {
        select: "id,project_id,configuration_version_id,project_area_id,equipment_type_id,target_unit_count,target_school_count,units_per_team_day,risk_buffer_percent,schedule_constraints_json",
        ...common,
        order: "project_area_id.asc,equipment_type_id.asc",
        limit: "2000",
      }),
      fetchAll("project_configuration_site_targets", {
        select: "id,project_id,configuration_version_id,project_area_id,project_site_id,equipment_type_id,baseline_unit_count,source_revision,source_import_id,source_presence_status,project_sites!inner(site_code,name)",
        ...common,
        order: "project_site_id.asc,equipment_type_id.asc",
        limit: "20000",
      }),
    ]);
    return { areas, targets, siteTargets };
  }

  async function projectConfigurationRpc(name, payload = {}) {
    const bodyPayload = { ...payload };
    delete bodyPayload.requestId;
    const { body } = await request(`rpc/${name}`, { method: "POST", body: bodyPayload });
    return Array.isArray(body) ? body[0] || null : body;
  }

  function buildCustomerEngagementSubjectContext(subject = {}) {
    const kind = String(subject.kind || "").trim();
    const subjectId = Number(subject.id);
    if (!Number.isInteger(subjectId) || subjectId <= 0) {
      throw new Error("Customer engagement subject is invalid");
    }

    if (kind === "order") {
      return {
        queryParams: { service_order_id: `eq.${subjectId}` },
        rpcParams: {
          p_service_order_id: subjectId,
          p_complaint_case_id: null,
          p_project_id: null,
          p_project_site_id: null,
        },
      };
    }

    if (kind === "complaint") {
      return {
        queryParams: { complaint_case_id: `eq.${subjectId}` },
        rpcParams: {
          p_service_order_id: null,
          p_complaint_case_id: subjectId,
          p_project_id: null,
          p_project_site_id: null,
        },
      };
    }

    if (kind === "project-site") {
      const projectId = Number(subject.projectId);
      if (!Number.isInteger(projectId) || projectId <= 0) {
        throw new Error("Customer engagement subject is invalid");
      }
      return {
        queryParams: {
          project_id: `eq.${projectId}`,
          project_site_id: `eq.${subjectId}`,
        },
        rpcParams: {
          p_service_order_id: null,
          p_complaint_case_id: null,
          p_project_id: projectId,
          p_project_site_id: subjectId,
        },
      };
    }

    throw new Error("Customer engagement subject is invalid");
  }

  function buildCustomerEngagementCursorFilter(before = null) {
    if (!before) return null;
    const occurredAt = String(before.occurredAt || "").trim();
    const id = Number(before.id);
    if (!occurredAt || !Number.isInteger(id) || id <= 0) {
      throw new Error("Customer engagement cursor is invalid");
    }
    return `(occurred_at.lt.${occurredAt},and(occurred_at.eq.${occurredAt},id.lt.${id}))`;
  }

  return {
    provider: "supabase",
    requestRpc: (name, body) => request(`rpc/${name}`, { method: "POST", body }),
    whatsapp: {
      beginSend: async (actor, key, token, payload) => (await request("rpc/begin_whatsapp_send", { method: "POST", body: {
        p_actor: Number(actor.sub || actor.id), p_role: actor.role, p_key: key, p_token: token, p_payload: payload,
      } })).body,
      finishSend: async (id, token, state, entry = null) => (await request("rpc/finish_whatsapp_send", { method: "POST", body: {
        p_id: id, p_token: token, p_state: state, p_entry: entry,
      } })).body,
      attempts: async (orderId, phone, actorId, role) => (await request("rpc/list_whatsapp_send_attempts", { method: "POST", body: {
        p_actor: Number(actorId), p_role: role, p_phone: phone, p_order: Number(orderId),
      } })).body,
      triage: async (phone, { linked = false, cursor = null, limit = 25 } = {}) => {
        const params = { select: "id,body,from_phone,contact_name,service_order_id,version:link_version,created_at,message_type",
          phone_number_id: `eq.${phone}`, ingest_version: "eq.1", direction: "eq.inbound",
          service_order_id: linked ? "not.is.null" : "is.null", order: "id.desc", limit: String(limit + 1) };
        if (linked) params.link_origin = "eq.manual";
        if (cursor) params.id = `lt.${Number(cursor)}`;
        const rows = (await all("whatsapp_messages", params)).results;
        return { messages: rows.slice(0, limit), nextCursor: rows.length > limit ? String(rows[limit - 1].id) : null };
      },
      link: async (actor, phone, messageId, command) => (await request("rpc/command_whatsapp_link", { method: "POST", body: {
        p_actor: Number(actor.sub || actor.id), p_role: actor.role, p_phone: phone, p_message: messageId,
        p_order: command.orderId ?? null, p_version: command.expectedVersion, p_key: command.idempotencyKey, p_reason: command.reason,
      } })).body,
      ingest: async (phone, event) => (await request("rpc/ingest_whatsapp_event", { method: "POST", body: { p_phone: phone, p_event: event } })).body,
      recordOutbound: async (entry) => (await request("rpc/record_whatsapp_outbound", { method: "POST", body: { p_entry: entry } })).body,
      listForOrder: async (orderId, phone, limit = 100) => (await all("whatsapp_messages", {
        select: "*", service_order_id: `eq.${Number(orderId)}`, phone_number_id: `eq.${phone}`,
        ingest_version: "eq.1", order: "created_at.desc,id.desc", limit: String(Math.max(1, Math.min(Number(limit) || 100, 200))),
      })).results.reverse(),
      latestInbound: (recipient, phone) => first("whatsapp_messages", {
        select: "source_timestamp", direction: "eq.inbound", from_phone: `eq.${recipient}`, phone_number_id: `eq.${phone}`,
        ingest_version: "eq.1", source_timestamp: `lte.${new Date().toISOString()}`, order: "source_timestamp.desc", limit: "1",
      }),
    },
    systemAuthority: {
      getActiveGrantForUser: (userId, authority) => first("system_authority_grants", {
        select: "id,user_id,authority,granted_at",
        user_id: `eq.${Number(userId)}`,
        authority: `eq.${String(authority)}`,
        revoked_at: "is.null",
      }),
      // Active system owners (an unrevoked system_owner grant on an active user).
      listActiveSystemOwners: async () => {
        const { results: grants } = await all("system_authority_grants", {
          select: "user_id",
          authority: "eq.system_owner",
          revoked_at: "is.null",
          limit: "20",
        });
        const userIds = normalizeIds(grants.map((row) => row.user_id));
        if (!userIds.length) return [];
        const { results: users } = await all("users", {
          select: "id,role",
          id: `in.(${userIds.join(",")})`,
          status: "eq.active",
          limit: String(userIds.length),
        });
        return users.map((row) => ({ id: Number(row.id), role: String(row.role || "") }));
      },
    },
    // Exactly-once claims for the day-close reminder and summary (one row per kind and date).
    dayCloseNotifications: {
      listForDate: async ({ operationalDate } = {}) => (await all("day_close_notifications", {
        select: "kind,status",
        operational_date: `eq.${String(operationalDate || "").slice(0, 10)}`,
        limit: "10",
      })).results,
      claim: async ({ kind, operationalDate, triggerSource = "" } = {}) => {
        const { body } = await request("day_close_notifications", {
          method: "POST",
          params: { on_conflict: "kind,operational_date" },
          headers: { Prefer: "resolution=ignore-duplicates,return=representation" },
          body: {
            kind: String(kind || ""),
            operational_date: String(operationalDate || "").slice(0, 10),
            trigger_source: String(triggerSource || "").slice(0, 40),
          },
        });
        return Array.isArray(body) ? body.length > 0 : Boolean(body);
      },
      complete: ({ kind, operationalDate, recipientCount = 0, deliveredCount = 0 } = {}) => request("day_close_notifications", {
        method: "PATCH",
        params: { kind: `eq.${String(kind || "")}`, operational_date: `eq.${String(operationalDate || "").slice(0, 10)}` },
        headers: { Prefer: "return=minimal" },
        body: {
          status: "sent",
          recipient_count: Math.max(0, Number(recipientCount) || 0),
          delivered_count: Math.max(0, Number(deliveredCount) || 0),
          sent_at: new Date().toISOString(),
        },
      }),
      // Only a still-claimed row is released; a row already marked sent stays.
      release: ({ kind, operationalDate } = {}) => request("day_close_notifications", {
        method: "DELETE",
        params: {
          kind: `eq.${String(kind || "")}`,
          operational_date: `eq.${String(operationalDate || "").slice(0, 10)}`,
          status: "eq.claimed",
        },
        headers: { Prefer: "return=minimal" },
      }),
    },
    identity: {
      getLegacyUserByEmail: async (email) => {
        try {
          return await first("users", {
            select: "id,name,email,password_hash,role,status,session_version,auth_user_id,must_change_password,password_changed_at",
            email: `eq.${String(email || "")}`,
          });
        } catch (error) {
          if (!isMissingColumnError(error)) throw error;
          return first("users", {
            select: "id,name,email,password_hash,role,status",
            email: `eq.${String(email || "")}`,
          });
        }
      },
      getManagedUserById: async (userId) => {
        try {
          return await first("users", {
            select: "id,name,email,password_hash,role,status,auth_user_id,session_version,must_change_password,password_changed_at",
            id: `eq.${Number(userId || 0)}`,
          });
        } catch (error) {
          if (!isMissingColumnError(error)) throw error;
          return first("users", {
            select: "id,name,email,password_hash,role,status",
            id: `eq.${Number(userId || 0)}`,
          });
        }
      },
      findUserByEmail: (email, excludeUserId = 0) => first("users", {
        select: "id",
        email: `eq.${String(email || "").trim().toLowerCase()}`,
        ...(Number(excludeUserId) ? { id: `neq.${Number(excludeUserId)}` } : {}),
      }),
      listWorkspaceRoles: (userId) => all("user_workspace_roles", {
        select: "role",
        user_id: `eq.${Number(userId || 0)}`,
        order: "role.asc",
      }),
      replaceWorkspaceRoles: async (userId, roles = []) => {
        const normalizedUserId = Number(userId || 0);
        await request("user_workspace_roles", {
          method: "DELETE",
          params: { user_id: `eq.${normalizedUserId}` },
          headers: { Prefer: "return=minimal" },
        });
        const normalizedRoles = Array.from(new Set(
          (Array.isArray(roles) ? roles : []).map((role) => String(role || "").trim()).filter(Boolean)
        ));
        if (normalizedRoles.length) {
          await request("user_workspace_roles", {
            method: "POST",
            headers: { Prefer: "return=minimal" },
            body: normalizedRoles.map((role) => ({ user_id: normalizedUserId, role })),
          });
        }
      },
      completePasswordChange: async ({ userId, authUserId } = {}) => {
        const { body } = await request("rpc/complete_user_password_change", {
          method: "POST",
          body: {
            p_user_id: Number(userId || 0),
            p_auth_user_id: String(authUserId || ""),
          },
        });
        return body || null;
      },
      requirePasswordChange: async ({ userId, authUserId } = {}) => {
        await request("rpc/require_user_password_change", {
          method: "POST",
          body: {
            p_user_id: Number(userId || 0),
            p_auth_user_id: String(authUserId || ""),
          },
        });
      },
      updateManagedProfile: async ({ id, name, passwordHash = "", role, status, workspaceRoles } = {}) => {
        const { body } = await request("rpc/update_managed_user_profile", {
          method: "POST",
          body: {
            p_user_id: Number(id || 0),
            p_name: String(name || ""),
            p_password_hash: String(passwordHash || "") || null,
            p_role: String(role || ""),
            p_status: String(status || ""),
            p_roles: Array.isArray(workspaceRoles) ? workspaceRoles : null,
          },
        });
        return body || null;
      },
      deleteManagedUser: (userId) => request("users", {
        method: "DELETE",
        params: { id: `eq.${Number(userId || 0)}` },
        headers: { Prefer: "return=minimal" },
      }),
      getTechnicianAccountById: async (technicianId) => {
        const technician = await first("technicians", {
          select: TECHNICIAN_COLUMNS,
          id: `eq.${Number(technicianId || 0)}`,
        });
        if (!technician) return null;
        const user = await first("users", {
          select: "id,email,password_hash,role,status,auth_user_id,session_version",
          id: `eq.${Number(technician.user_id || 0)}`,
        });
        return user ? {
          ...technician,
          email: user.email,
          password_hash: user.password_hash,
          role: user.role,
          user_status: user.status,
          auth_user_id: user.auth_user_id,
          session_version: user.session_version,
        } : null;
      },
      findTechnicianCodeCandidates: (code, excludeTechnicianId = 0) => all("technicians", {
        select: "id,excel_technician_code",
        excel_technician_code: `ilike.*${String(code || "").trim()}*`,
        ...(Number(excludeTechnicianId) ? { id: `neq.${Number(excludeTechnicianId)}` } : {}),
        limit: "1000",
      }),
      getTechnicianChild: (managerTechnicianId) => first("technicians", {
        select: "id",
        manager_technician_id: `eq.${Number(managerTechnicianId || 0)}`,
      }),
      getActiveTechnicianOrder: (technicianId) => first("service_orders", {
        select: "id",
        technician_id: `eq.${Number(technicianId || 0)}`,
        status: "in.(pending,scheduled,in_transit)",
      }),
      createManagedTechnicianAccount: async (input = {}) => {
        const { body } = await request("rpc/create_managed_technician_account", {
          method: "POST",
          body: {
            p_name: String(input.name || ""),
            p_email: String(input.email || ""),
            p_password_hash: String(input.passwordHash || ""),
            p_role: String(input.role || "technician"),
            p_user_status: String(input.userStatus || "active"),
            p_auth_user_id: String(input.authUserId || "") || null,
            p_roles: Array.isArray(input.workspaceRoles) ? input.workspaceRoles : ["technician"],
            p_phone: String(input.phone || ""),
            p_zone: String(input.zone || ""),
            p_coverage: Array.isArray(input.coverageKeys) ? input.coverageKeys : [],
            p_technician_status: String(input.technicianStatus || "available"),
            p_notes: String(input.notes || ""),
            p_excel_code: String(input.excelTechnicianCode || ""),
            p_manager_id: Number(input.managerTechnicianId || 0) || null,
            p_team_role: String(input.teamRole || "manager"),
          },
        });
        return body || null;
      },
      updateManagedTechnicianAccount: async (input = {}) => {
        const { body } = await request("rpc/update_managed_technician_account", {
          method: "POST",
          body: {
            p_user_id: Number(input.userId || 0),
            p_technician_id: Number(input.technicianId || 0) || null,
            p_name: String(input.name || ""),
            p_email: String(input.email || ""),
            p_password_hash: String(input.passwordHash || "") || null,
            p_role: String(input.role || "technician"),
            p_user_status: String(input.userStatus || "active"),
            p_roles: Array.isArray(input.workspaceRoles) ? input.workspaceRoles : ["technician"],
            p_phone: String(input.phone || ""),
            p_zone: String(input.zone || ""),
            p_coverage: Array.isArray(input.coverageKeys) ? input.coverageKeys : [],
            p_technician_status: String(input.technicianStatus || "available"),
            p_notes: String(input.notes || ""),
            p_excel_code: String(input.excelTechnicianCode || ""),
            p_manager_id: Number(input.managerTechnicianId || 0) || null,
            p_team_role: String(input.teamRole || "manager"),
            p_remove_technician: Boolean(input.removeTechnician),
          },
        });
        return body || null;
      },
      getTechnicianByUserId: async (userId) => {
        try {
          return await first("technicians", {
            select: TECHNICIAN_COLUMNS,
            user_id: `eq.${Number(userId || 0)}`,
          });
        } catch (error) {
          if (!isMissingColumnError(error)) throw error;
          return first("technicians", {
            select: "id,user_id,name,phone,zone,coverage_json,status,notes,excel_technician_code",
            user_id: `eq.${Number(userId || 0)}`,
          });
        }
      },
    },
    imports: {
      getJobById: (jobId) => first("import_jobs", {
        select: "*",
        id: `eq.${String(jobId || "")}`,
      }),
      getLatestActiveZamilJob: () => first("import_jobs", {
        select: "*",
        file_name: "like.zamil-source-sync-*",
        status: "in.(pending,processing)",
        order: "created_at.desc",
      }),
      getPreviewById: (previewId) => first("import_previews", {
        select: "id,file_name,orders_json,created_by_user_id,created_by_role",
        id: `eq.${String(previewId || "")}`,
      }),
      getChunkProgress: async (jobId) => {
        const rows = await fetchAll("import_job_chunks", {
          select: "chunk_index,processed_at,processing_at,attempt_count,last_error",
          job_id: `eq.${String(jobId || "")}`,
          order: "chunk_index.asc",
          limit: "1000",
        }, 1000);
        const pending = rows.filter((row) => !row.processed_at);
        return {
          total_chunks: rows.length,
          processed_chunks: rows.length - pending.length,
          pending_chunks: pending.length,
          claimed_chunks: pending.filter((row) => row.processing_at).length,
          max_attempts: rows.reduce((max, row) => Math.max(max, Number(row.attempt_count || 0)), 0),
          next_pending_chunk: pending.length ? Number(pending[0].chunk_index) : null,
          last_error: pending.map((row) => String(row.last_error || "")).find(Boolean) || "",
        };
      },
      createPreview: ({ id, fileName, orders, createdByUserId, createdByRole, now } = {}) =>
        request("import_previews", {
          method: "POST",
          headers: { Prefer: "return=minimal" },
          body: {
            id: String(id || ""),
            file_name: String(fileName || "Excel"),
            orders_json: Array.isArray(orders) ? orders : [],
            created_by_user_id: Number(createdByUserId || 0) || null,
            created_by_role: String(createdByRole || ""),
            created_at: now,
            updated_at: now,
          },
        }),
      createJob: async ({ job, chunks, previewId } = {}) => {
        const { body } = await request("rpc/create_import_job", {
          method: "POST",
          body: {
            p_job: job && typeof job === "object" ? job : {},
            p_chunks: Array.isArray(chunks) ? chunks : [],
            p_preview_id: String(previewId || "") || null,
          },
        });
        return body || null;
      },
      claimChunk: async ({ jobId, staleBefore, claimToken } = {}) => {
        const { body } = await request("rpc/claim_import_job_chunk", {
          method: "POST",
          body: {
            p_job_id: String(jobId || ""),
            p_stale_before: staleBefore,
            p_claim_token: claimToken,
          },
        });
        return body || { outcome: "not_found" };
      },
      completeChunk: async ({ jobId, chunkIndex, claimToken, processedCount, remainingOrders, report } = {}) => {
        const { body } = await request("rpc/complete_import_job_chunk", {
          method: "POST",
          body: {
            p_job_id: String(jobId || ""),
            p_chunk_index: Number(chunkIndex),
            p_claim_token: claimToken,
            p_processed_count: Number(processedCount || 0),
            p_remaining_orders: Array.isArray(remainingOrders) ? remainingOrders : [],
            p_report: report && typeof report === "object" ? report : {},
          },
        });
        return body || { outcome: "claim_lost" };
      },
      failChunk: async ({ jobId, chunkIndex, claimToken, error, maxAttempts } = {}) => {
        const { body } = await request("rpc/fail_import_job_chunk", {
          method: "POST",
          body: {
            p_job_id: String(jobId || ""),
            p_chunk_index: Number(chunkIndex),
            p_claim_token: claimToken,
            p_error: String(error || "Import job failed").slice(0, 1000),
            p_max_attempts: Number(maxAttempts || 3),
          },
        });
        return body || { outcome: "claim_lost" };
      },
    },
    serviceOrders: {
      getById: getServiceOrderRowById,
      updateById: updateServiceOrderRowById,
      listClosureMonitorRows: async ({ limit = 200 } = {}) => {
        const { results } = await all("service_orders", {
          select: SERVICE_ORDER_COLUMNS,
          zamil_closure_status: "in.(requested,otp_submitted)",
          status: "not.in.(canceled,cancelled)",
          order: "zamil_close_requested_at.asc.nullslast,id.asc",
          limit: String(Math.max(1, Math.min(500, Number(limit) || 200))),
        });
        const techniciansById = await fetchTechniciansById(results);
        return { results: results.map((row) => mergeTechnician(row, techniciansById)) };
      },
      create: createServiceOrderRow,
      listReferenceRows: ({ references = [], excludeOrderId = null } = {}) => {
        const normalized = normalizeReferenceValues(references);
        if (!normalized.length) return { results: [] };
        const values = normalized.map(formatPostgrestInValue).join(",");
        return all("service_orders", {
          select: ORDER_REFERENCE_COLUMNS,
          or: `(request_number.in.(${values}),external_order_id.in.(${values}),external_work_order_id.in.(${values}))`,
          ...(Number(excludeOrderId) > 0 ? { id: `neq.${Number(excludeOrderId)}` } : {}),
          order: "id.desc",
          limit: "1000",
        });
      },
      listByIds: async (ids = []) => {
        const normalized = normalizeIds(ids);
        if (!normalized.length) return { results: [] };
        const { results } = await all("service_orders", {
          select: SERVICE_ORDER_COLUMNS,
          id: `in.(${normalized.join(",")})`,
          order: "id.desc",
        });
        const techniciansById = await fetchTechniciansById(results);
        return { results: results.map((row) => mergeTechnician(row, techniciansById)) };
      },
      listByFieldValues: listServiceOrdersByFieldValues,
      findByReference: findServiceOrderByReference,
      listMessages: async (orderId) => {
        const page = await all("order_messages", {
          select: "id,order_id,body,kind,visibility,actor_user_id,actor_name,actor_role,created_at",
          order_id: `eq.${Number(orderId || 0)}`,
          order: "created_at.desc,id.desc",
          limit: "200",
        });
        return { ...page, results: [...page.results].reverse() };
      },
      appendInternalMessage: async (input = {}) => {
        const { body } = await request("rpc/append_order_message", {
          method: "POST",
          body: {
            p_order_id: Number(input.orderId || 0),
            p_body: String(input.body || ""),
            p_actor_user_id: Number(input.actorUserId || 0) || null,
            p_actor_name: String(input.actorName || "System"),
            p_actor_role: String(input.actorRole || ""),
            p_audit_entry: input.auditEntry && typeof input.auditEntry === "object" ? input.auditEntry : {},
            // Sent only with a key, so unkeyed calls work before and after the idempotency migration.
            ...(input.clientMessageId ? { p_client_message_id: String(input.clientMessageId) } : {}),
          },
        });
        return body || null;
      },
      getTechnicianById: async (id) => {
        const technicianId = Number(id || 0);
        if (!Number.isInteger(technicianId) || technicianId <= 0) return null;
        return first("technicians", {
          select: TECHNICIAN_COLUMNS,
          id: `eq.${String(technicianId)}`,
        });
      },
      findTechnician: async ({ code = "", name = "" } = {}) => {
        const normalizedCode = String(code || "").trim().slice(0, 120);
        const normalizedName = String(name || "").trim().slice(0, 120);
        if (!normalizedCode && !normalizedName) return null;
        if (normalizedCode) {
          const exactCode = await first("technicians", {
            select: "id,user_id,name,excel_technician_code",
            excel_technician_code: `eq.${normalizedCode}`,
          });
          if (exactCode) return exactCode;
        }
        if (normalizedName) {
          const exactName = await first("technicians", {
            select: "id,user_id,name,excel_technician_code",
            name: `eq.${normalizedName}`,
          });
          if (exactName) return exactName;
        }
        const fuzzy = (normalizedCode || normalizedName).replace(/[,*()]/g, " ").replace(/\s+/g, " ");
        if (!fuzzy) return null;
        return first("technicians", {
          select: "id,user_id,name,excel_technician_code",
          [normalizedCode ? "excel_technician_code" : "name"]: `ilike.*${fuzzy}*`,
          order: "id.asc",
        });
      },
      createPhoto: async (photo = {}) => {
        const { body } = await request("service_order_photos", {
          method: "POST",
          headers: { Prefer: "return=representation" },
          body: {
            order_id: Number(photo.orderId),
            image_name: photo.imageName,
            image_url: photo.imageUrl,
            uploaded_by_user_id: Number(photo.uploadedByUserId),
          },
        });
        const row = Array.isArray(body) ? body[0] || null : body;
        return { id: Number(row?.id || 0) || null, row };
      },
      // Field-app uploads: one row per (uploader, upload key), decided under the order lock.
      registerPhotoUpload: async (upload = {}) => {
        const { body } = await request("rpc/register_service_order_photo_upload", {
          method: "POST",
          body: {
            p_order_id: Number(upload.orderId || 0),
            p_actor_user_id: Number(upload.actorUserId || 0),
            p_actor_technician_id: Number(upload.actorTechnicianId || 0),
            p_upload_key: String(upload.uploadKey || ""),
            p_content_sha256: String(upload.sha256 || ""),
            p_size_bytes: Number(upload.sizeBytes || 0),
            p_content_type: String(upload.contentType || ""),
            p_image_name: String(upload.imageName || ""),
            p_object_key: String(upload.objectKey || ""),
            p_image_url: String(upload.imageUrl || ""),
            p_max_photos: Number(upload.maxPhotos || 0),
          },
        });
        return body || { outcome: "not_found" };
      },
      getPhotoUpload: async (userId, uploadKey) => first("service_order_photos", {
        select: "id,order_id,image_name,uploaded_by_user_id,upload_key,content_sha256,size_bytes,content_type,object_key,created_at",
        uploaded_by_user_id: `eq.${Number(userId || 0)}`,
        upload_key: `eq.${String(uploadKey || "")}`,
      }),
      countPhotos: async (orderId) => {
        const { results } = await all("service_order_photos", {
          select: "id",
          order_id: `eq.${Number(orderId || 0)}`,
          limit: "1000",
        });
        return (results || []).length;
      },
      photoObjectReferenced: async (objectKey) => Boolean(await first("service_order_photos", {
        select: "id",
        object_key: `eq.${String(objectKey || "")}`,
      })),
      getPhoto: async (photoId) => {
        const id = Number(photoId || 0);
        if (!Number.isInteger(id) || id <= 0) return null;
        const photo = await first("service_order_photos", {
          select: "id,order_id,image_name,image_url,uploaded_by_user_id,created_at",
          id: `eq.${String(id)}`,
        });
        if (!photo) return null;
        const order = await getServiceOrderRowById(photo.order_id);
        return { ...photo, technician_user_id: order?.technician_user_id || null };
      },
    },
    projects: {
      listRows: ({ limit = 100 } = {}) =>
        all("projects", {
          select:
            "id,project_code,name,description,status,source_revision,transport_methodology,installation_start_date,target_completion_date,created_at,updated_at",
          order: "updated_at.desc,id.desc",
          status: "neq.canceled",
          limit: String(Math.max(1, Math.min(100, Number(limit) || 100))),
        }),
      listUploaderRows: async (userId) => {
        const rows = await all("project_uploader_access", {
          select: "projects!inner(id,project_code,name,description,status,source_revision,transport_methodology,installation_start_date,target_completion_date,created_at,updated_at)",
          user_id: `eq.${Number(userId)}`,
          status: "eq.active",
          "projects.status": "neq.canceled",
          order: "updated_at.desc,id.desc",
          limit: "100",
        });
        return { results: rows.results.map((row) => row.projects).filter(Boolean) };
      },
      hasUploaderAccess: async ({ projectId, userId }) => Boolean(await first("project_uploader_access", {
        select: "id",
        project_id: `eq.${Number(projectId)}`,
        user_id: `eq.${Number(userId)}`,
        status: "eq.active",
        limit: "1",
      })),
      getById: (projectId) =>
        first("projects", {
          select:
            "id,project_code,name,description,status,source_revision,transport_methodology,installation_start_date,target_completion_date,created_at,updated_at",
          id: `eq.${Number(projectId)}`,
        }),
      listAreaRows: (projectId) =>
        all("project_areas", {
          select:
            "id,project_id,code,name,status,planned_start_date,target_completion_date,allocated_team_count,parallel_group_code,sort_order,created_at,updated_at",
          project_id: `eq.${Number(projectId)}`,
          order: "sort_order.asc,id.asc",
          limit: "200",
        }),
      listAreaTargetRows: (projectId) =>
        all("project_area_targets", {
          select:
            "id,project_id,project_area_id,equipment_type_code,equipment_type_name,unit_count,site_allocation_count,created_at,updated_at",
          project_id: `eq.${Number(projectId)}`,
          order: "project_area_id.asc,equipment_type_code.asc",
          limit: "1000",
        }),
      countSiteRows: async (projectId) => {
        const { body, headers } = await request("project_sites", {
          params: {
            select: "id",
            project_id: `eq.${Number(projectId)}`,
            limit: "1",
          },
          headers: { Prefer: "count=exact" },
        });
        return parseSupabaseContentRangeTotal(headers, Array.isArray(body) ? body.length : 0);
      },
      createWorkspace: async ({ project, areas, createdByUserId, actor, actorMetadata, idempotencyKey, commandFingerprint } = {}) => {
        const { body } = await request("rpc/create_project_workspace", {
          method: "POST",
          body: {
            p_project: project && typeof project === "object" ? project : {},
            p_areas: Array.isArray(areas) ? areas : [],
            p_created_by_user_id: Number(createdByUserId || 0) || null,
            p_actor: actorMetadata && typeof actorMetadata === "object" ? { ...actorMetadata, role: actor?.role || "" } : {},
            p_actor_role: String(actor?.role || ""),
            p_idempotency_key: String(idempotencyKey || ""),
            p_command_fingerprint: String(commandFingerprint || ""),
          },
        });
        return Array.isArray(body) ? body[0] || null : body;
      },
    },
    projectGeography: {
      getReferenceData: async () => {
        const [regions, cities] = await Promise.all([
          all("operational_regions", {
            select: "code,name_ar,name_en,sort_order",
            is_active: "eq.true",
            order: "sort_order.asc,code.asc",
            limit: "50",
          }),
          all("operational_cities", {
            select: "code,region_code,name_ar,name_en,sort_order",
            is_active: "eq.true",
            order: "sort_order.asc,code.asc",
            limit: "500",
          }),
        ]);
        return { regions: regions.results, cities: cities.results };
      },
      getProjectGeography: async ({ projectId } = {}) => {
        const normalizedProjectId = Number(projectId);
        const project = await first("projects", {
          select: "id,project_code,name,scope_type,country_code,scope_region_code,geography_version",
          id: `eq.${normalizedProjectId}`,
        });
        if (!project) return { project: null, areas: [], cities: [] };
        const [areas, cities, sites, facetRows] = await Promise.all([
          all("project_areas", {
            select: "id,project_id,code,name,status,region_code,sort_order",
            project_id: `eq.${normalizedProjectId}`,
            status: "neq.canceled",
            order: "sort_order.asc,id.asc",
            limit: "50",
          }),
          all("project_area_cities", {
            select: "id,project_id,project_area_id,city_code,status,sort_order,version,operational_cities(code,region_code,name_ar,name_en,is_active,sort_order)",
            project_id: `eq.${normalizedProjectId}`,
            order: "project_area_id.asc,sort_order.asc,id.asc",
            limit: "500",
          }),
          fetchAll("project_sites", {
            select: "id,project_area_id,project_area_city_id,site_type,status,last_seen_import_id,education_office,source_presence_status,project_areas!inner(status),project_site_imports!inner(id,project_id,status),project_area_cities(city_code,operational_cities(code,region_code,name_ar,name_en)),project_site_equipment_targets(equipment_type_code,planned_unit_count,baseline_unit_count,source_presence_status)",
            project_id: `eq.${normalizedProjectId}`,
            site_type: "eq.school",
            status: "eq.active",
            source_presence_status: "eq.present",
            last_seen_import_id: "not.is.null",
            "project_areas.status": "in.(planned,active,on_hold)",
            "project_site_imports.status": "eq.committed",
            "project_site_imports.project_id": `eq.${normalizedProjectId}`,
            order: "id.asc",
            limit: "5000",
          }),
          fetchAll("project_sites", {
            select: "project_area_city_id,education_office,site_type,status,last_seen_import_id,source_presence_status,project_areas!inner(status),project_site_imports!inner(id,project_id,status),project_area_cities!inner(city_code,operational_cities(code,region_code,name_ar,name_en))",
            project_id: `eq.${normalizedProjectId}`,
            "project_areas.status": "in.(planned,active,on_hold)",
            site_type: "eq.school",
            status: "in.(active,inactive)",
            last_seen_import_id: "not.is.null",
            "project_site_imports.status": "eq.committed",
            "project_site_imports.project_id": `eq.${normalizedProjectId}`,
            limit: "5000",
          }),
        ]);
        const educationOfficeFacets = [...new Map((facetRows || [])
          .filter((row) => (
            String(row?.site_type || "school").toLowerCase() === "school"
            && ["active", "inactive"].includes(String(row?.status || "active").toLowerCase())
            && ["present", "missing_from_latest"].includes(String(row?.source_presence_status || "present").toLowerCase())
            && (row?.last_seen_import_id === undefined || row.last_seen_import_id !== null)
            && (row?.last_seen_import_status === undefined || String(row.last_seen_import_status).toLowerCase() === "committed")
            && (row?.last_seen_import_project_id === undefined || Number(row.last_seen_import_project_id) === Number(normalizedProjectId))
            && (row?.project_area_status === undefined || ["planned", "active", "on_hold"].includes(String(row.project_area_status).toLowerCase()))
          ))
          .map((row) => {
            const relation = Array.isArray(row.project_area_cities) ? row.project_area_cities[0] : row.project_area_cities || {};
            const city = Array.isArray(relation.operational_cities) ? relation.operational_cities[0] : relation.operational_cities || {};
            return [`${relation.city_code || city.code || ""}\u0000${row.education_office || ""}`, {
              cityCode: String(relation.city_code || city.code || "").trim(),
              cityNameAr: String(city.name_ar || "").trim(),
              cityNameEn: String(city.name_en || "").trim(),
              educationOffice: String(row.education_office || "").trim(),
            }];
          })
          .filter(([key, row]) => key !== "\u0000" && row.educationOffice)
        ).values()].slice(0, 500);
        return {
          project,
          areas: areas.results,
          cities: cities.results,
          ...buildProjectRegistryAggregates(sites, normalizedProjectId),
          educationOfficeFacets,
        };
      },
      save: async (payload = {}) => {
        const { body } = await request("rpc/save_project_geography", {
          method: "POST",
          body: payload,
        });
        return Array.isArray(body) ? body[0] || null : body;
      },
    },
    projectConfiguration: {
      getValidationContext: async ({ projectId } = {}) => {
        const normalizedProjectId = Number(projectId);
        const areaParams = {
          select: "id,status",
          project_id: `eq.${normalizedProjectId}`,
          status: "in.(planned,active,on_hold)",
          order: "id.asc",
        };
        const equipmentTypeParams = {
          select: "id,code,status",
          project_id: `eq.${normalizedProjectId}`,
          status: "eq.active",
          order: "id.asc",
        };
        const siteParams = {
          select: "id,project_area_id,site_type,status,source_presence_status,source_revision,last_seen_import_id,project_site_imports!inner(id,status),project_site_equipment_targets(equipment_type_id,equipment_type_code,baseline_unit_count,planned_unit_count,source_import_id,source_presence_status)",
          project_id: `eq.${normalizedProjectId}`,
          site_type: "eq.school",
          status: "eq.active",
          source_presence_status: "eq.present",
          "project_site_imports.status": "eq.committed",
          order: "id.asc",
        };
        const [project, areaCountResponse, equipmentTypeCountResponse, siteCountResponse] = await Promise.all([
          first("projects", { select: "id,source_revision", id: `eq.${normalizedProjectId}` }),
          request("project_areas", {
            params: { ...areaParams, select: "id", limit: "1" },
            headers: { Prefer: "count=exact" },
          }),
          request("project_equipment_types", {
            params: { ...equipmentTypeParams, select: "id", limit: "1" },
            headers: { Prefer: "count=exact" },
          }),
          request("project_sites", {
            // Keep the inner embed: the committed-import filter is invalid without it (PostgREST PGRST108).
            params: { ...siteParams, select: "id,project_site_imports!inner(id)", limit: "1" },
            headers: { Prefer: "count=exact" },
          }),
        ]);
        const areaCount = parseSupabaseContentRangeTotal(areaCountResponse.headers, Array.isArray(areaCountResponse.body) ? areaCountResponse.body.length : 0);
        const equipmentTypeCount = parseSupabaseContentRangeTotal(equipmentTypeCountResponse.headers, Array.isArray(equipmentTypeCountResponse.body) ? equipmentTypeCountResponse.body.length : 0);
        const siteCount = parseSupabaseContentRangeTotal(siteCountResponse.headers, Array.isArray(siteCountResponse.body) ? siteCountResponse.body.length : 0);
        const areasOverflow = areaCount > 200;
        const equipmentTypesOverflow = equipmentTypeCount > 200;
        const sitesOverflow = siteCount > 20000;
        const [areas, equipmentTypes, sites] = await Promise.all([
          project && !areasOverflow ? fetchAll("project_areas", { ...areaParams, limit: "200" }, 200) : [],
          project && !equipmentTypesOverflow ? fetchAll("project_equipment_types", { ...equipmentTypeParams, limit: "200" }, 200) : [],
          project && !sitesOverflow ? fetchAll("project_sites", { ...siteParams, limit: "20000" }) : [],
        ]);
        return { project, areas, equipmentTypes, sites, areaCount, equipmentTypeCount, siteCount, areasOverflow, equipmentTypesOverflow, sitesOverflow };
      },
      getConfiguration: async ({ projectId, configurationVersionId = null } = {}) => {
        const normalizedProjectId = Number(projectId);
        const project = await first("projects", {
          select: "id,project_code,name,status,source_revision,configuration_catalog_version,installation_start_date,target_completion_date,updated_at",
          id: `eq.${normalizedProjectId}`,
        });
        if (!project) return { project: null, configuration: null, equipmentTypes: [], areas: [], targets: [], siteTargets: [] };
        const configuration = await first("project_configuration_versions", {
          select: "id,project_id,version_number,source_revision,status,reason,impact_summary,version,created_at,proposed_at,published_at,rejected_at",
          project_id: `eq.${normalizedProjectId}`,
          ...(configurationVersionId ? { id: `eq.${Number(configurationVersionId)}` } : {}),
          order: "version_number.desc,id.desc",
        });
        const equipmentTypesPromise = all("project_equipment_types", {
          select: "id,project_id,code,name_ar,name_en,unit_name,status,sort_order",
          project_id: `eq.${normalizedProjectId}`,
          order: "sort_order.asc,id.asc",
          limit: "200",
        });
        if (!configuration) {
          const equipmentTypes = await equipmentTypesPromise;
          return { project, configuration: null, equipmentTypes: equipmentTypes.results, areas: [], targets: [], siteTargets: [] };
        }
        const snapshotPromise = readProjectConfigurationSnapshot(normalizedProjectId, Number(configuration.id));
        const [equipmentTypes, snapshot] = await Promise.all([equipmentTypesPromise, snapshotPromise]);
        return { project, configuration, equipmentTypes: equipmentTypes.results, ...snapshot };
      },
      getVersionSnapshot: async ({ projectId, configurationVersionId } = {}) => {
        const normalizedProjectId = Number(projectId);
        const normalizedVersionId = Number(configurationVersionId);
        const version = await first("project_configuration_versions", {
          select: "id,project_id,version_number,source_revision,status,reason,impact_summary,version,created_at,proposed_at,published_at,rejected_at",
          project_id: `eq.${normalizedProjectId}`,
          id: `eq.${normalizedVersionId}`,
        });
        if (!version) return { version: null, areas: [], targets: [], siteTargets: [] };
        return { version, ...(await readProjectConfigurationSnapshot(normalizedProjectId, normalizedVersionId)) };
      },
      listVersions: async ({ projectId, limit = 50, offset = 0 } = {}) => {
        const { body, headers } = await request("project_configuration_versions", {
          params: {
            select: "id,project_id,version_number,source_revision,status,reason,impact_summary,version,created_at,proposed_at,published_at,rejected_at",
            project_id: `eq.${Number(projectId)}`,
            order: "version_number.desc,id.desc",
            limit: String(Math.max(1, Math.min(100, Number(limit) || 50))),
            offset: String(Math.max(0, Number(offset) || 0)),
          },
          headers: { Prefer: "count=exact" },
        });
        const results = Array.isArray(body) ? body : [];
        return { results, total: parseSupabaseContentRangeTotal(headers, results.length) };
      },
      listChangeRequests: async ({ projectId, status = "", limit = 50, offset = 0 } = {}) => {
        const { body, headers } = await request("project_change_requests", {
          params: {
            select: "id,project_id,request_type,base_configuration_version_id,proposed_configuration_version_id,reason,expected_impact,before_json,after_json,status,requested_by_user_id,decided_by_user_id,applied_by_user_id,proposed_at,decided_at,applied_at,decision_reason,version,created_at,updated_at",
            project_id: `eq.${Number(projectId)}`,
            ...(status ? { status: `eq.${status}` } : {}),
            order: "updated_at.desc,id.desc",
            limit: String(Math.max(1, Math.min(100, Number(limit) || 50))),
            offset: String(Math.max(0, Number(offset) || 0)),
          },
          headers: { Prefer: "count=exact" },
        });
        const results = Array.isArray(body) ? body : [];
        return { results, total: parseSupabaseContentRangeTotal(headers, results.length) };
      },
      saveDraft: (payload) => projectConfigurationRpc("save_project_configuration_draft", payload),
      adjustBaseline: (payload) => projectConfigurationRpc("adjust_project_site_baseline", payload),
      saveCatalog: (payload) => projectConfigurationRpc("save_project_configuration_catalog", payload),
      proposeDraft: (payload) => projectConfigurationRpc("propose_project_configuration", payload),
      publishVersion: (payload) => projectConfigurationRpc("publish_project_configuration", payload),
      saveChangeRequest: (payload) => projectConfigurationRpc("save_project_change_request_draft", payload),
      proposeChangeRequest: (payload) => projectConfigurationRpc("propose_project_change_request", payload),
      decideChangeRequest: (payload) => projectConfigurationRpc("decide_project_change_request", payload),
      applyChangeRequest: (payload) => projectConfigurationRpc("apply_project_change_request", payload),
    },
    projectReporting: {
      readProgress: async ({ projectId, scope = {} } = {}) => {
        const { body } = await request("rpc/read_project_progress", {
          method: "POST",
          body: {
            p_project_id: Number(projectId),
            p_scope: {
              areaId: scope.areaId ?? null,
              teamId: scope.teamId ?? null,
              equipmentTypeId: scope.equipmentTypeId ?? null,
              customerUserId: scope.customerUserId ?? null,
              limit: Math.max(1, Math.min(100, Number(scope.limit) || 50)),
              offset: Math.max(0, Number(scope.offset) || 0),
            },
          },
        });
        return Array.isArray(body) ? body[0] || null : body;
      },
    },
    // Technician site problems: service-role RPCs only (20261112160000_order_site_issues.sql).
    siteIssues: {
      report: async ({ orderId, actorUserId, category, note, idempotencyKey, workerRequestId = "" }) =>
        (await request("rpc/report_order_site_issue", { method: "POST", body: {
          p_order_id: orderId, p_actor_user_id: actorUserId, p_category: category, p_note: note,
          p_idempotency_key: idempotencyKey, p_worker_request_id: workerRequestId,
        } })).body,
      resolve: async ({ issueId, actorUserId, actorRole, resolutionNote, workerRequestId = "" }) =>
        (await request("rpc/resolve_order_site_issue", { method: "POST", body: {
          p_issue_id: issueId, p_actor_user_id: actorUserId, p_actor_role: actorRole,
          p_resolution_note: resolutionNote, p_worker_request_id: workerRequestId,
        } })).body,
      readForOrder: async ({ orderId }) =>
        (await request("rpc/read_order_site_issues", { method: "POST", body: { p_order_id: orderId } })).body,
      readOpen: async ({ limit = 50 } = {}) =>
        (await request("rpc/read_open_site_issues", { method: "POST", body: { p_limit: limit } })).body,
    },
    // Technician field guide: service-role RPCs only (20261113120000_field_guide.sql).
    fieldGuide: {
      readCurrent: async ({ actorUserId }) =>
        (await request("rpc/read_current_field_guide", { method: "POST", body: { p_actor_user_id: actorUserId } })).body,
      acknowledge: async ({ actorUserId, version, workerRequestId = "" }) =>
        (await request("rpc/acknowledge_field_guide", { method: "POST", body: {
          p_actor_user_id: actorUserId, p_version: version, p_worker_request_id: workerRequestId,
        } })).body,
      readAdmin: async ({ actorUserId, actorRole }) =>
        (await request("rpc/read_field_guide_admin", { method: "POST", body: { p_actor_user_id: actorUserId, p_actor_role: actorRole } })).body,
      publish: async ({ actorUserId, actorRole, expectedVersion, title, sections, requiresAcknowledgement, changeNote, workerRequestId = "" }) =>
        (await request("rpc/publish_field_guide", { method: "POST", body: {
          p_actor_user_id: actorUserId, p_actor_role: actorRole, p_expected_version: expectedVersion, p_title: title,
          p_sections: sections, p_requires_acknowledgement: requiresAcknowledgement, p_change_note: changeNote,
          p_worker_request_id: workerRequestId,
        } })).body,
      readAcknowledgements: async ({ actorUserId, actorRole, version }) =>
        (await request("rpc/read_field_guide_acknowledgements", { method: "POST", body: {
          p_actor_user_id: actorUserId, p_actor_role: actorRole, p_version: version,
        } })).body,
    },
    // Work projects: service-role RPCs only (20261231121000_work_projects_site_commands.sql).
    workProjects: {
      createWorkProject: async ({ actorUserId, name, customerAccountId, startDate, targetDate, areas, requestId }) =>
        (await request("rpc/create_work_project", { method: "POST", body: {
          p_actor_user_id: actorUserId, p_name: name, p_customer_account_id: customerAccountId, p_start_date: startDate, p_target_date: targetDate, p_areas: areas, p_request_id: requestId,
        } })).body,
      addWorkAreas: async ({ actorUserId, projectId, names, requestId }) =>
        (await request("rpc/add_work_areas", { method: "POST", body: {
          p_actor_user_id: actorUserId, p_project_id: projectId, p_names: names, p_request_id: requestId,
        } })).body,
      addWorkSites: async ({ actorUserId, projectId, sites, source, requestId }) =>
        (await request("rpc/add_work_sites", { method: "POST", body: {
          p_actor_user_id: actorUserId, p_project_id: projectId, p_sites: sites, p_source: source, p_request_id: requestId,
        } })).body,
      updateWorkSite: async ({ actorUserId, siteId, expectedVersion, changes, requestId }) =>
        (await request("rpc/update_work_site", { method: "POST", body: {
          p_actor_user_id: actorUserId, p_site_id: siteId, p_expected_version: expectedVersion, p_changes: changes, p_request_id: requestId,
        } })).body,
      setWorkSiteLine: async ({ actorUserId, siteId, expectedVersion, equipmentTypeCode, plannedQty, reason, requestId }) =>
        (await request("rpc/set_work_site_line", { method: "POST", body: {
          p_actor_user_id: actorUserId, p_site_id: siteId, p_expected_version: expectedVersion, p_equipment_type_code: equipmentTypeCode, p_planned_qty: plannedQty, p_reason: reason, p_request_id: requestId,
        } })).body,
      cancelWorkSite: async ({ actorUserId, siteId, reason, requestId }) =>
        (await request("rpc/cancel_work_site", { method: "POST", body: {
          p_actor_user_id: actorUserId, p_site_id: siteId, p_reason: reason, p_request_id: requestId,
        } })).body,
      restoreWorkSite: async ({ actorUserId, siteId, reason, requestId }) =>
        (await request("rpc/restore_work_site", { method: "POST", body: {
          p_actor_user_id: actorUserId, p_site_id: siteId, p_reason: reason, p_request_id: requestId,
        } })).body,
      cancelWorkProject: async ({ actorUserId, projectId, reason, requestId }) =>
        (await request("rpc/cancel_work_project", { method: "POST", body: {
          p_actor_user_id: actorUserId, p_project_id: projectId, p_reason: reason, p_request_id: requestId,
        } })).body,
      completeWorkProject: async ({ actorUserId, projectId, requestId }) =>
        (await request("rpc/complete_work_project", { method: "POST", body: {
          p_actor_user_id: actorUserId, p_project_id: projectId, p_request_id: requestId,
        } })).body,
      readWorkProjects: async ({ actorUserId }) =>
        (await request("rpc/read_work_projects", { method: "POST", body: {
          p_actor_user_id: actorUserId,
        } })).body,
      readWorkProject: async ({ actorUserId, projectId }) =>
        (await request("rpc/read_work_project", { method: "POST", body: {
          p_actor_user_id: actorUserId, p_project_id: projectId,
        } })).body,
      readWorkSites: async ({ actorUserId, projectId }) =>
        (await request("rpc/read_work_sites", { method: "POST", body: {
          p_actor_user_id: actorUserId, p_project_id: projectId,
        } })).body,
      readWorkSite: async ({ actorUserId, siteId }) =>
        (await request("rpc/read_work_site", { method: "POST", body: {
          p_actor_user_id: actorUserId, p_site_id: siteId,
        } })).body,
      // Readiness, teams and deliveries (20270101121000_work_projects_readiness_commands.sql).
      setWorkSiteReadiness: async ({ actorUserId, projectId, siteIds, conditions, note, requestId }) =>
        (await request("rpc/set_work_site_readiness", { method: "POST", body: {
          p_actor_user_id: actorUserId, p_project_id: projectId, p_site_ids: siteIds, p_conditions: conditions, p_note: note, p_request_id: requestId,
        } })).body,
      setWorkSiteReadinessOverride: async ({ actorUserId, siteId, reason, requestId }) =>
        (await request("rpc/set_work_site_readiness_override", { method: "POST", body: {
          p_actor_user_id: actorUserId, p_site_id: siteId, p_reason: reason, p_request_id: requestId,
        } })).body,
      updateWorkProjectSettings: async ({ actorUserId, projectId, expectedVersion, readinessMandatory, capacities, requestId }) =>
        (await request("rpc/update_work_project_settings", { method: "POST", body: {
          p_actor_user_id: actorUserId, p_project_id: projectId, p_expected_version: expectedVersion, p_mandatory: readinessMandatory, p_capacities: capacities, p_request_id: requestId,
        } })).body,
      readWorkTeams: async ({ actorUserId, projectId }) =>
        (await request("rpc/read_work_teams", { method: "POST", body: {
          p_actor_user_id: actorUserId, p_project_id: projectId,
        } })).body,
      readWorkTeamCandidates: async ({ actorUserId, projectId }) =>
        (await request("rpc/read_work_team_candidates", { method: "POST", body: {
          p_actor_user_id: actorUserId, p_project_id: projectId,
        } })).body,
      addWorkTeam: async ({ actorUserId, projectId, managerTechnicianId, capacities, requestId }) =>
        (await request("rpc/add_work_team", { method: "POST", body: {
          p_actor_user_id: actorUserId, p_project_id: projectId, p_manager_technician_id: managerTechnicianId, p_capacities: capacities, p_request_id: requestId,
        } })).body,
      updateWorkTeam: async ({ actorUserId, teamId, expectedVersion, capacities, requestId }) =>
        (await request("rpc/update_work_team", { method: "POST", body: {
          p_actor_user_id: actorUserId, p_team_id: teamId, p_expected_version: expectedVersion, p_capacities: capacities, p_request_id: requestId,
        } })).body,
      setWorkTeamActive: async ({ actorUserId, teamId, expectedVersion, active, reason, requestId }) =>
        (await request("rpc/set_work_team_active", { method: "POST", body: {
          p_actor_user_id: actorUserId, p_team_id: teamId, p_expected_version: expectedVersion, p_active: active, p_reason: reason, p_request_id: requestId,
        } })).body,
      readWorkDeliveries: async ({ actorUserId, projectId, status }) =>
        (await request("rpc/read_work_deliveries", { method: "POST", body: {
          p_actor_user_id: actorUserId, p_project_id: projectId, p_status: status,
        } })).body,
      addWorkDelivery: async ({ actorUserId, siteId, delivery, requestId }) =>
        (await request("rpc/add_work_delivery", { method: "POST", body: {
          p_actor_user_id: actorUserId, p_site_id: siteId, p_delivery: delivery, p_request_id: requestId,
        } })).body,
      updateWorkDelivery: async ({ actorUserId, deliveryId, expectedVersion, changes, requestId }) =>
        (await request("rpc/update_work_delivery", { method: "POST", body: {
          p_actor_user_id: actorUserId, p_delivery_id: deliveryId, p_expected_version: expectedVersion, p_changes: changes, p_request_id: requestId,
        } })).body,
      // Work plan (20270103121000_work_plan_commands.sql).
      readWorkPlan: async ({ actorUserId, projectId, from, days }) =>
        (await request("rpc/read_work_plan", { method: "POST", body: {
          p_actor_user_id: actorUserId, p_project_id: projectId, p_from: from, p_days: days,
        } })).body,
      readWorkPlanInputs: async ({ actorUserId, projectId, from, days }) =>
        (await request("rpc/read_work_plan_inputs", { method: "POST", body: {
          p_actor_user_id: actorUserId, p_project_id: projectId, p_from: from, p_days: days,
        } })).body,
      createWorkPlanItem: async ({ actorUserId, projectId, item, requestId }) =>
        (await request("rpc/create_work_plan_item", { method: "POST", body: {
          p_actor_user_id: actorUserId, p_project_id: projectId, p_item: item, p_request_id: requestId,
        } })).body,
      readWorkPlanDraftsReceipt: async ({ actorUserId, projectId, from, to, includeFriday, requestId }) =>
        (await request("rpc/read_work_plan_drafts_receipt", { method: "POST", body: {
          p_actor_user_id: actorUserId, p_project_id: projectId, p_from: from, p_to: to, p_include_friday: includeFriday, p_request_id: requestId,
        } })).body,
      createWorkPlanDrafts: async ({ actorUserId, projectId, from, to, items, includeFriday, requestId }) =>
        (await request("rpc/create_work_plan_drafts", { method: "POST", body: {
          p_actor_user_id: actorUserId, p_project_id: projectId, p_from: from, p_to: to, p_items: items, p_include_friday: includeFriday, p_request_id: requestId,
        } })).body,
      updateWorkPlanItem: async ({ actorUserId, itemId, expectedVersion, changes, requestId }) =>
        (await request("rpc/update_work_plan_item", { method: "POST", body: {
          p_actor_user_id: actorUserId, p_item_id: itemId, p_expected_version: expectedVersion, p_changes: changes, p_request_id: requestId,
        } })).body,
      approveWorkPlan: async ({ actorUserId, projectId, itemIds, from, to, requestId }) =>
        (await request("rpc/approve_work_plan", { method: "POST", body: {
          p_actor_user_id: actorUserId, p_project_id: projectId, p_item_ids: itemIds, p_from: from, p_to: to, p_request_id: requestId,
        } })).body,
      moveWorkPlanItem: async ({ actorUserId, itemId, expectedVersion, changes, reason, requestId }) =>
        (await request("rpc/move_work_plan_item", { method: "POST", body: {
          p_actor_user_id: actorUserId, p_item_id: itemId, p_expected_version: expectedVersion, p_changes: changes, p_reason: reason, p_request_id: requestId,
        } })).body,
      withdrawWorkPlanItem: async ({ actorUserId, itemId, expectedVersion, reason, requestId }) =>
        (await request("rpc/withdraw_work_plan_item", { method: "POST", body: {
          p_actor_user_id: actorUserId, p_item_id: itemId, p_expected_version: expectedVersion, p_reason: reason, p_request_id: requestId,
        } })).body,
    },
    // Customer-paid installation orders: service-role RPCs only (20270102101000_customer_paid_orders_commands.sql).
    customerPaidOrders: {
      create: async ({ actorUserId, payload, idempotencyKey, fingerprint, workerRequestId = "" }) =>
        (await request("rpc/cpo_create_order", { method: "POST", body: {
          p_actor_user_id: actorUserId, p_payload: payload, p_idempotency_key: idempotencyKey, p_fingerprint: fingerprint, p_worker_request_id: workerRequestId,
        } })).body,
      submit: async ({ actorUserId, orderId, idempotencyKey, fingerprint, workerRequestId = "" }) =>
        (await request("rpc/cpo_submit_for_payment", { method: "POST", body: {
          p_actor_user_id: actorUserId, p_order_id: orderId, p_idempotency_key: idempotencyKey, p_fingerprint: fingerprint, p_worker_request_id: workerRequestId,
        } })).body,
      cancel: async ({ actorUserId, orderId, reason, idempotencyKey, fingerprint }) =>
        (await request("rpc/cpo_cancel_order", { method: "POST", body: {
          p_actor_user_id: actorUserId, p_order_id: orderId, p_reason: reason, p_idempotency_key: idempotencyKey, p_fingerprint: fingerprint,
        } })).body,
      confirmPrice: async ({ actorUserId, orderId, expectedVersion, idempotencyKey, fingerprint, workerRequestId = "" }) =>
        (await request("rpc/cpo_confirm_customer_price", { method: "POST", body: {
          p_actor_user_id: actorUserId, p_order_id: orderId, p_expected_version: expectedVersion, p_idempotency_key: idempotencyKey, p_fingerprint: fingerprint, p_worker_request_id: workerRequestId,
        } })).body,
      read: async ({ orderId }) =>
        (await request("rpc/cpo_read_order", { method: "POST", body: { p_order_id: orderId } })).body,
      listBySource: async ({ sourceOrderId }) =>
        (await request("rpc/cpo_list_by_source", { method: "POST", body: { p_source_order_id: sourceOrderId } })).body,
    },
    // AI tutor: settings and daily limits only (20261129100000_assistant_tutor.sql). No question or answer is stored.
    assistant: {
      claimQuestion: async ({ actorUserId }) =>
        (await request("rpc/claim_assistant_question", { method: "POST", body: { p_actor_user_id: actorUserId } })).body,
    },
    // Additional works: service-role RPCs only (20261111140000_additional_works_commands.sql).
    additionalWorks: {
      readCatalog: async ({ includeInactive = false } = {}) =>
        (await request("rpc/read_additional_work_catalog", { method: "POST", body: { p_include_inactive: Boolean(includeInactive) } })).body,
      saveCatalog: async ({ expectedCatalogVersion, items, actorUserId, actorRole, workerRequestId = "" }) =>
        (await request("rpc/save_additional_work_catalog", {
          method: "POST",
          body: {
            p_expected_catalog_version: expectedCatalogVersion,
            p_items: items,
            p_actor_user_id: actorUserId,
            p_actor_role: actorRole,
            p_worker_request_id: workerRequestId,
          },
        })).body,
      list: async ({ actorUserId, actorRole, status = null, technicianId = null, city = null, from = null, to = null, cursorSubmittedAt = null, cursorId = null, limit = 50 }) =>
        (await request("rpc/read_additional_work_requests", {
          method: "POST",
          body: {
            p_actor_user_id: actorUserId,
            p_actor_role: actorRole,
            p_status: status,
            p_technician_id: technicianId,
            p_city: city,
            p_submitted_from: from,
            p_submitted_to: to,
            p_cursor_submitted_at: cursorSubmittedAt,
            p_cursor_id: cursorId,
            p_limit: limit,
          },
        })).body,
      get: async ({ requestId, actorUserId, actorRole }) =>
        (await request("rpc/read_additional_work_request", {
          method: "POST",
          body: { p_request_id: requestId, p_actor_user_id: actorUserId, p_actor_role: actorRole },
        })).body,
      submit: async ({ serviceOrderId, lines, collectedAmount, technicianNote, idempotencyKey, fingerprint, actorUserId, workerRequestId = "" }) =>
        (await request("rpc/submit_additional_work_request", {
          method: "POST",
          body: {
            p_service_order_id: serviceOrderId,
            p_lines: lines,
            p_collected_amount: collectedAmount,
            p_technician_note: technicianNote,
            p_idempotency_key: idempotencyKey,
            p_fingerprint: fingerprint,
            p_actor_user_id: actorUserId,
            p_worker_request_id: workerRequestId,
          },
        })).body,
      resubmit: async ({ requestId, expectedVersion, lines, collectedAmount, technicianNote, actorUserId, workerRequestId = "" }) =>
        (await request("rpc/resubmit_additional_work_request", {
          method: "POST",
          body: {
            p_request_id: requestId,
            p_expected_version: expectedVersion,
            p_lines: lines,
            p_collected_amount: collectedAmount,
            p_technician_note: technicianNote,
            p_actor_user_id: actorUserId,
            p_worker_request_id: workerRequestId,
          },
        })).body,
      decide: async ({ requestId, expectedVersion, action, note, linePrices, actorUserId, actorRole, workerRequestId = "" }) =>
        (await request("rpc/decide_additional_work_request", {
          method: "POST",
          body: {
            p_request_id: requestId,
            p_expected_version: expectedVersion,
            p_action: action,
            p_note: note,
            p_line_prices: linePrices,
            p_actor_user_id: actorUserId,
            p_actor_role: actorRole,
            p_worker_request_id: workerRequestId,
          },
        })).body,
      void: async ({ requestId, expectedVersion, reason, actorUserId, workerRequestId = "" }) =>
        (await request("rpc/void_additional_work_request", {
          method: "POST",
          body: {
            p_request_id: requestId,
            p_expected_version: expectedVersion,
            p_reason: reason,
            p_actor_user_id: actorUserId,
            p_worker_request_id: workerRequestId,
          },
        })).body,
      attachFile: async ({ requestId, objectKey, fileName, contentType, sizeBytes, sha256, kind, actorUserId, workerRequestId = "" }) =>
        (await request("rpc/attach_additional_work_request_file", {
          method: "POST",
          body: {
            p_request_id: requestId,
            p_object_key: objectKey,
            p_file_name: fileName,
            p_content_type: contentType,
            p_size_bytes: sizeBytes,
            p_sha256: sha256,
            p_kind: kind,
            p_actor_user_id: actorUserId,
            p_worker_request_id: workerRequestId,
          },
        })).body,
    },
    schoolOperations: {
      read: async (payload) => (await request('rpc/read_school_operations', { method: 'POST', body: payload })).body,
      command: async (payload) => (await request('rpc/command_school_operations', { method: 'POST', body: payload })).body,
    },
    // Additional works accounting phase 1: service-role RPCs only (supabase/migrations/20261209*_aw_*.sql, *_fin_*.sql).
    awV2: Object.fromEntries(Object.entries(AW_V2_RPC).map(([method, rpc]) => [method,
      async (args = {}) => (await request(`rpc/${rpc.fn}`, { method: 'POST', body: buildRpcBody(rpc, args) })).body])),
    finance: {
      ...Object.fromEntries(Object.entries(FINANCE_RPC).map(([method, rpc]) => [method,
        async (args = {}) => (await request(`rpc/${rpc.fn}`, { method: 'POST', body: buildRpcBody(rpc, args) })).body])),
      getFile: async (id) => {
        if (!Number.isSafeInteger(id) || id <= 0) return null;
        return first('finance_files', { id: `eq.${id}`, select: 'id,purpose,object_key,content_type,file_name,uploaded_by_user_id' });
      },
    },
    // Installation accounting phases 2-6: service-role RPCs only (supabase/migrations/20261212160000_*.sql through 20261216160000_*.sql).
    installation: Object.fromEntries(Object.entries(INSTALLATION_RPC).map(([method, rpc]) => [method,
      async (args = {}) => (await request(`rpc/${rpc.fn}`, { method: 'POST', body: buildRpcBody(rpc, args) })).body])),
    // Zamil copper claims (copper A): service-role RPCs only (supabase/migrations/20261218100000_installation_copper_claims.sql).
    copper: Object.fromEntries(Object.entries(COPPER_RPC).map(([method, rpc]) => [method,
      async (args = {}) => (await request(`rpc/${rpc.fn}`, { method: 'POST', body: buildRpcBody(rpc, args) })).body])),
    // Daftra client sync D1: service-role RPCs only (supabase/migrations/20261217100000_daftra_client_sync.sql).
    daftra: Object.fromEntries(Object.entries(DAFTRA_RPC).map(([method, rpc]) => [method,
      async (args = {}) => (await request(`rpc/${rpc.fn}`, { method: 'POST', body: buildRpcBody(rpc, args) })).body])),
    projectExecution: {
      getDashboard: async ({
        projectId,
        teamIds = null,
        eligibleUserIds = null,
        includeEligibleTechnicians = false,
        areaId = null,
        siteId = null,
        teamId = null,
        stage = "",
        query = "",
        cityCode = "",
        limit = 50,
        offset = 0,
        assignedUserId = null,
        scheduledDate = null,
      } = {}) => {
        const normalizedProjectId = Number(projectId);
        const safeLimit = Math.max(1, Math.min(100, Number(limit) || 50));
        const safeOffset = Math.max(0, Number(offset) || 0);
        const scopedTeamIds = Array.isArray(teamIds)
          ? [...new Set(teamIds.map(Number).filter((id) => Number.isInteger(id) && id > 0))]
          : null;
        const requestedTeamId = Number(teamId);
        const effectiveTeamIds = Number.isInteger(requestedTeamId) && requestedTeamId > 0
          ? (!scopedTeamIds || scopedTeamIds.includes(requestedTeamId) ? [requestedTeamId] : [])
          : scopedTeamIds;
        const safeQuery = String(query || "").replace(/[,*()]/g, " ").trim();
        const safeCityCode = String(cityCode || "").trim().toLowerCase();
        const hasCityFilter = /^[a-z0-9][a-z0-9_-]{0,79}$/.test(safeCityCode);
        // Own nullable execution, search, city, stage, and count predicates in
        // one relational read model.  Do not represent unassigned with an
        // embedded PostgREST relation OR: it can diverge from the page query.
        const pageRequest = request("rpc/read_project_execution_sites_scheduled", {
          method: "POST",
          body: {
            p_project_id: normalizedProjectId,
            p_site_id: Number.isInteger(Number(siteId)) && Number(siteId) > 0 ? Number(siteId) : null,
            p_area_id: Number.isInteger(Number(areaId)) && Number(areaId) > 0 ? Number(areaId) : null,
            p_team_ids: effectiveTeamIds,
            p_stage: String(stage || "").trim(),
            p_query: safeQuery,
            p_city_code: hasCityFilter ? safeCityCode : "",
            p_limit: safeLimit,
            p_offset: safeOffset,
            p_scheduled_date: scheduledDate,
            p_assigned_user_id: Number.isInteger(Number(assignedUserId)) && Number(assignedUserId) > 0
              ? Number(assignedUserId)
              : null,
          },
        });
        const eligibleIds = Array.isArray(eligibleUserIds)
          ? [...new Set(eligibleUserIds.map(Number).filter((id) => Number.isInteger(id) && id > 0))]
          : null;

        const [project, areas, teams, eligibleTechnicians, sitePage] = await Promise.all([
          first("projects", {
            select: "id,project_code,name,description,status,source_revision,installation_start_date,target_completion_date,updated_at",
            id: `eq.${normalizedProjectId}`,
          }),
          all("project_areas", {
            select: "id,project_id,code,name,status,sort_order",
            project_id: `eq.${normalizedProjectId}`,
            order: "sort_order.asc,id.asc",
            limit: "200",
          }),
          all("project_execution_teams", {
            select: "id,project_id,project_area_id,team_code,name,status,version,created_at,updated_at,project_execution_team_members(id,user_id,member_role,status,users!project_execution_team_members_user_id_fkey(id,name,email,status))",
            project_id: `eq.${normalizedProjectId}`,
            ...(Array.isArray(scopedTeamIds) ? { id: scopedTeamIds.length ? `in.(${scopedTeamIds.join(",")})` : "eq.0" } : {}),
            order: "status.asc,name.asc,id.asc",
            limit: String(Array.isArray(scopedTeamIds) ? Math.max(1, Math.min(100, scopedTeamIds.length)) : 1000),
          }),
          includeEligibleTechnicians
            ? all("users", {
                select: "id,name,email,status,role",
                role: "eq.technician",
                status: "eq.active",
                ...(Array.isArray(eligibleIds) ? { id: eligibleIds.length ? `in.(${eligibleIds.join(",")})` : "eq.0" } : {}),
                order: "name.asc,id.asc",
                limit: String(Array.isArray(eligibleIds) ? Math.max(1, Math.min(100, eligibleIds.length)) : 1000),
          })
            : Promise.resolve({ results: [] }),
          pageRequest,
        ]);
        const pageData = Array.isArray(sitePage.body) ? sitePage.body[0] || {} : sitePage.body || {};
        const normalizedSites = (Array.isArray(pageData.rows) ? pageData.rows : []).map((row) => ({
          ...row,
          execution: row.execution || null,
          equipment: Array.isArray(row.equipment) ? row.equipment : [],
        }));
        const stageCounts = Object.fromEntries(
          ["unassigned", "assigned", "delivered", "installed", "correction_required", "inspected", "closed"]
            .map((stageName) => [
              stageName,
              Math.max(0, Number(pageData.stageCounts?.[stageName]) || 0),
            ]),
        );
        const sites = normalizedSites;
        const siteIds = sites.map((row) => Number(row.id)).filter((id) => Number.isInteger(id) && id > 0);
        const events = siteIds.length
          ? (await all("project_execution_events", {
              select: "id,project_id,project_area_id,project_site_id,execution_id,team_id,assigned_user_id,event_type,from_stage,to_stage,public_note,internal_note,actor_user_id,occurred_at,project_execution_evidence(id,file_name,content_type,size_bytes,evidence_kind,evidence_category,visibility,created_at)",
              project_id: `eq.${normalizedProjectId}`,
              project_site_id: `in.(${siteIds.join(",")})`,
              order: "occurred_at.desc,id.desc",
              limit: String(Math.min(500, safeLimit * 5)),
            })).results
          : [];
        return {
          project,
          areas: areas.results,
          teams: teams.results,
          eligibleTechnicians: eligibleTechnicians.results,
          sites,
          events,
          stageCounts,
          totalSites: Object.values(stageCounts).reduce((sum, value) => sum + value, 0),
          filteredTotal: Math.max(0, Number(pageData.page?.total) || 0),
          installedToday: Math.max(0, Number(pageData.installedToday) || 0),
        };
      },
      listTeamIdsForUser: async (projectId, userId) => {
        const rows = await all("project_execution_team_members", {
          select: "team_id",
          project_id: `eq.${Number(projectId)}`,
          user_id: `eq.${Number(userId)}`,
          status: "eq.active",
          order: "team_id.asc",
          limit: "1000",
        });
        return rows.results.map((row) => Number(row.team_id)).filter((id) => Number.isInteger(id) && id > 0);
      },
      getTechnicianManagerContext: async (userId) => {
        const manager = await first("technicians", {
          select: "id,user_id,team_role,manager_technician_id",
          user_id: `eq.${Number(userId)}`,
        });
        const isManager = Boolean(
          manager
          && String(manager.team_role || "manager") === "manager"
          && !manager.manager_technician_id
        );
        if (!isManager) {
          return {
            technicianId: Number(manager?.id || 0) || null,
            userId: Number(userId),
            isManager: false,
            memberUserIds: [Number(userId)].filter((id) => Number.isInteger(id) && id > 0),
          };
        }
        const children = await all("technicians", {
          select: "id,user_id,team_role,manager_technician_id",
          manager_technician_id: `eq.${Number(manager.id)}`,
          team_role: "eq.member",
          order: "id.asc",
          limit: "1000",
        });
        return {
          technicianId: Number(manager.id),
          userId: Number(userId),
          isManager: true,
          memberUserIds: [Number(userId), ...children.results.map((row) => Number(row.user_id))]
            .filter((id) => Number.isInteger(id) && id > 0),
        };
      },
      listManagedProjects: async (userId) => {
        const memberships = await all("project_execution_team_members", {
          select: "project_id,team_id",
          user_id: `eq.${Number(userId)}`,
          member_role: "eq.lead",
          status: "eq.active",
          order: "project_id.asc,team_id.asc",
          limit: "1000",
        });
        const projectTeamIds = new Map();
        for (const row of memberships.results) {
          const projectId = Number(row.project_id);
          const teamId = Number(row.team_id);
          if (!projectTeamIds.has(projectId)) projectTeamIds.set(projectId, []);
          if (Number.isInteger(teamId) && teamId > 0) projectTeamIds.get(projectId).push(teamId);
        }
        const projectIds = [...projectTeamIds.keys()].filter((id) => Number.isInteger(id) && id > 0);
        if (!projectIds.length) return [];
        const projects = await all("projects", {
          select: "id,project_code,name,description,status,installation_start_date,target_completion_date,updated_at",
          id: `in.(${projectIds.join(",")})`,
          status: "neq.canceled",
          order: "updated_at.desc,id.desc",
          limit: "1000",
        });
        return projects.results.map((project) => ({
          ...project,
          teamIds: projectTeamIds.get(Number(project.id)) || [],
        }));
      },
      isUserAssignedToSite: async (projectId, projectSiteId, userId) => {
        const execution = await first("project_site_executions", {
          select: "team_id,assigned_user_id",
          project_id: `eq.${Number(projectId)}`,
          project_site_id: `eq.${Number(projectSiteId)}`,
        });
        if (!execution?.team_id) return false;
        const membership = await first("project_execution_team_members", {
          select: "id,member_role",
          project_id: `eq.${Number(projectId)}`,
          team_id: `eq.${Number(execution.team_id)}`,
          user_id: `eq.${Number(userId)}`,
          status: "eq.active",
        });
        if (!membership) return false;
        if (String(membership.member_role || "") === "lead") return true;
        if (!execution.assigned_user_id) return false;
        return Number(execution.assigned_user_id) === Number(userId);
      },
      getSiteActionScope: async (projectId, projectSiteId, userId) => {
        const execution = await first("project_site_executions", {
          select: "id,team_id,assigned_user_id,stage,version",
          project_id: `eq.${Number(projectId)}`,
          project_site_id: `eq.${Number(projectSiteId)}`,
        });
        if (!execution) return null;
        const membership = execution.team_id && Number(userId) > 0
          ? await first("project_execution_team_members", {
              select: "member_role",
              project_id: `eq.${Number(projectId)}`,
              team_id: `eq.${Number(execution.team_id)}`,
              user_id: `eq.${Number(userId)}`,
              status: "eq.active",
            })
          : null;
        return {
          executionId: Number(execution.id),
          teamId: Number(execution.team_id) || null,
          assignedUserId: Number(execution.assigned_user_id) || null,
          stage: String(execution.stage || ""),
          version: Number(execution.version) || 0,
          membershipRole: membership?.member_role || null,
        };
      },
      listTechnicianTasks: async ({
        assignedUserId = null,
        teamIds = null,
        stage = "",
        query = "",
        limit = 50,
        offset = 0,
      } = {}) => {
        const safeLimit = Math.max(1, Math.min(100, Number(limit) || 50));
        const safeOffset = Math.max(0, Number(offset) || 0);
        const safeQuery = String(query || "").replace(/[,*()]/g, " ").trim().slice(0, 120);
        const scopedTeamIds = Array.isArray(teamIds)
          ? [...new Set(teamIds.map(Number).filter((id) => Number.isInteger(id) && id > 0))]
          : null;
        const params = {
          select: "id,project_id,project_site_id,team_id,assigned_user_id,stage,version,assigned_at,delivered_at,installed_at,inspected_at,closed_at,scheduled_installation_date,correction_reason,correction_requested_at,updated_at,project_sites!inner(id,project_id,project_area_id,site_code,name,address,latitude,longitude,status,source_presence_status,education_office,contact_name,contact_phone,engineer_name,engineer_phone,supervisor_name,supervisor_phone,guard_name,guard_phone,project_area_cities(city_code,operational_cities(code,name_ar,name_en)),projects!project_sites_project_fkey!inner(id,project_code,name,status),project_site_equipment_targets(equipment_type_id,baseline_unit_count,project_equipment_types(code,name_ar,name_en,unit_name)),project_site_equipment_executions(equipment_type_id,baseline_unit_count,delivered_unit_count,installed_unit_count,accepted_unit_count,version))",
          ...(Number(assignedUserId) > 0 ? { assigned_user_id: `eq.${Number(assignedUserId)}` } : {}),
          ...(Array.isArray(scopedTeamIds)
            ? { team_id: scopedTeamIds.length ? `in.(${scopedTeamIds.join(",")})` : "eq.0" }
            : {}),
          ...(stage ? { stage: `eq.${String(stage)}` } : {}),
          ...(safeQuery
            ? { "project_sites.or": `(site_code.ilike.*${safeQuery}*,name.ilike.*${safeQuery}*)` }
            : {}),
          "project_sites.projects.status": "neq.canceled",
          order: "updated_at.desc,id.desc",
          limit: String(safeLimit),
          offset: String(safeOffset),
        };
        const { body, headers } = await request("project_site_executions", {
          params,
          headers: { Prefer: "count=exact" },
        });
        const rows = Array.isArray(body) ? body : [];
        const results = rows.map((row) => {
          const site = Array.isArray(row.project_sites) ? row.project_sites[0] || {} : row.project_sites || {};
          return {
            siteId: Number(row.project_site_id),
            projectId: Number(row.project_id),
            siteCode: site.site_code || "",
            name: site.name || "",
            address: site.address || "",
            latitude: site.latitude ?? null,
            longitude: site.longitude ?? null,
            contactName: site.contact_name || "",
            contactPhone: site.contact_phone || "",
            engineerName: site.engineer_name || "",
            engineerPhone: site.engineer_phone || "",
            supervisorName: site.supervisor_name || "",
            supervisorPhone: site.supervisor_phone || "",
            guardName: site.guard_name || "",
            guardPhone: site.guard_phone || "",
            city: canonicalCity(site.project_area_cities),
            educationOffice: String(site.education_office || "").trim(),
            projectAreaId: Number(site.project_area_id) || null,
            project: Array.isArray(site.projects) ? site.projects[0] || null : site.projects || null,
            equipment: site.project_site_equipment_executions || [],
            baseline: site.project_site_equipment_targets || [],
            execution: {
              id: Number(row.id),
              teamId: Number(row.team_id) || null,
              assignedUserId: Number(row.assigned_user_id) || null,
              stage: row.stage,
              version: Number(row.version) || 0,
              assignedAt: row.assigned_at || null,
              deliveredAt: row.delivered_at || null,
              installedAt: row.installed_at || null,
              inspectedAt: row.inspected_at || null,
              closedAt: row.closed_at || null,
              scheduledInstallationDate: row.scheduled_installation_date || null,
              correctionReason: row.correction_reason || "",
              correctionRequestedAt: row.correction_requested_at || null,
              updatedAt: row.updated_at || null,
            },
          };
        });
        return { results, total: parseSupabaseContentRangeTotal(headers, results.length) };
      },
      upsertTeam: async (payload) => {
        const { body } = await request("rpc/upsert_project_execution_team", { method: "POST", body: payload });
        return Array.isArray(body) ? body[0] || null : body;
      },
      assignSites: async (payload) => {
        const { body } = await request("rpc/assign_project_sites_to_team", { method: "POST", body: payload });
        return Array.isArray(body) ? body[0] || null : body;
      },
      assignSiteTechnician: async (payload) => {
        const { body } = await request("rpc/assign_project_site_technician", { method: "POST", body: payload });
        return Array.isArray(body) ? body[0] || null : body;
      },
      transitionSite: async (payload) => {
        const { body } = await request("rpc/transition_project_site_execution", { method: "POST", body: payload });
        return Array.isArray(body) ? body[0] || null : body;
      },
      executeAction: async (payload) => {
        const { body } = await request("rpc/execute_project_site_action", { method: "POST", body: payload });
        return Array.isArray(body) ? body[0] || null : body;
      },
      addSiteEvidence: async (payload) => {
        const { body } = await request("rpc/add_project_site_evidence", { method: "POST", body: payload });
        return Array.isArray(body) ? body[0] || null : body;
      },
      getEvidenceById: async (projectId, evidenceId) => {
        const row = await first("project_execution_evidence", {
          select: "id,project_id,event_id,object_key,file_name,content_type,size_bytes,content_sha256,evidence_kind,evidence_category,visibility,created_at,project_execution_events!inner(project_site_id)",
          id: `eq.${Number(evidenceId)}`,
          project_id: `eq.${Number(projectId)}`,
        });
        if (!row) return null;
        return {
          ...row,
          project_site_id: Number(row.project_execution_events?.project_site_id || 0) || null,
        };
      },
      setEvidenceVisibility: async (payload) => {
        const { body } = await request("rpc/set_project_execution_evidence_visibility", { method: "POST", body: payload });
        return Array.isArray(body) ? body[0] || null : body;
      },
    },
    projectCustomers: {
      listProjectAccess: async (projectId) => {
        const [accessRows, customerRows] = await Promise.all([
          all("project_customer_access", {
            select: "id,project_id,user_id,status,can_view_evidence,created_at,updated_at,users!project_customer_access_user_id_fkey!inner(id,name,email,status,role)",
            project_id: `eq.${Number(projectId)}`,
            order: "status.asc,updated_at.desc,id.desc",
            limit: "1000",
          }),
          all("users", {
            select: "id,name,email,status,role",
            role: "eq.customer",
            status: "eq.active",
            order: "name.asc,id.asc",
            limit: "1000",
          }),
        ]);
        return { access: accessRows.results, customers: customerRows.results };
      },
      setAccess: async (payload) => {
        const { body } = await request("rpc/set_project_customer_access", { method: "POST", body: payload });
        return Array.isArray(body) ? body[0] || null : body;
      },
      canSubmitSchool: async (userId, projectId, siteId, internal = false) => {
        if (!internal && !await first('project_customer_access', { select: 'id', project_id: `eq.${projectId}`, user_id: `eq.${userId}`, status: 'eq.active' })) return false;
        if (!await first('projects', { select: 'id', id: `eq.${projectId}`, status: 'neq.canceled' })) return false;
        return Boolean(await first('project_sites', { select: 'id', id: `eq.${siteId}`, project_id: `eq.${projectId}`, site_type: 'eq.school', status: 'eq.active', source_presence_status: 'eq.present' }));
      },
      submitSchool: async (payload) => {
        const { body } = await request('rpc/submit_project_customer_school', { method: 'POST', body: payload });
        return body;
      },
      listSchoolSubmissions: async (projectId, siteId, userId, offset = 0) => {
        const { body, headers } = await request('project_customer_submissions', { params: {
          select: 'id,kind,details,created_at,complaint_case_id,complaint_cases(id,status,resolution_summary),project_customer_submission_files(id,file_name,content_type,size_bytes)',
          project_id: `eq.${projectId}`, project_site_id: `eq.${siteId}`,
          ...(userId ? { customer_user_id: `eq.${userId}` } : {}), order: 'created_at.desc,id.desc', limit: '20', offset: String(offset),
        }, headers: { Prefer: 'count=exact' } });
        const items = (Array.isArray(body) ? body : []).map((row) => ({
          id: row.id, kind: row.kind, details: row.details, createdAt: row.created_at,
          complaintId: row.complaint_case_id,
          status: row.complaint_cases?.status || '', resolution: row.complaint_cases?.resolution_summary || '',
          files: (row.project_customer_submission_files || []).map((f) => ({ id:f.id, fileName:f.file_name, contentType:f.content_type, sizeBytes:f.size_bytes })),
        }));
        return { items, page: { offset, limit: 20, total: parseSupabaseContentRangeTotal(headers, items.length) } };
      },
      getSchoolSubmissionFile: (projectId, siteId, userId, fileId) => first('project_customer_submission_files', {
        select: 'id,object_key,content_type,project_customer_submissions!inner(project_id,project_site_id,customer_user_id)',
        id: `eq.${fileId}`, 'project_customer_submissions.project_id': `eq.${projectId}`, 'project_customer_submissions.project_site_id': `eq.${siteId}`,
        ...(userId ? { 'project_customer_submissions.customer_user_id': `eq.${userId}` } : {}),
      }),
      listCustomerProjects: async (userId) => {
        const rows = await all("project_customer_access", {
          select: "can_view_evidence,projects!inner(id,project_code,name,description,status,installation_start_date,target_completion_date,updated_at)",
          user_id: `eq.${Number(userId)}`,
          status: "eq.active",
          "projects.status": "neq.canceled",
          order: "updated_at.desc,id.desc",
          limit: "100",
        });
        return rows.results.map((row) => ({ ...row.projects, canViewEvidence: row.can_view_evidence === true }));
      },
      getCustomerDashboard: async (userId, projectId, {
        query = "",
        stage = "",
        limit = 20,
        offset = 0,
        installedFrom = null,
        installedTo = null,
        scheduledDate = null,
      } = {}) => {
        const normalizedProjectId = Number(projectId);
        const safeLimit = Math.max(1, Math.min(50, Math.floor(Number(limit) || 20)));
        const safeOffset = Math.max(0, Math.floor(Number(offset) || 0));
        const safeQuery = String(query || "").replace(/[,*()]/g, " ").trim().slice(0, 120);
        const validStages = new Set(["unassigned", "assigned", "delivered", "installed", "correction_required", "inspected", "closed"]);
        const safeStage = validStages.has(String(stage || "").trim()) ? String(stage).trim() : "";
        const isoDate = /^\d{4}-\d{2}-\d{2}$/;
        const safeInstalledFrom = isoDate.test(String(installedFrom || "")) ? String(installedFrom) : null;
        const safeInstalledTo = isoDate.test(String(installedTo || "")) ? String(installedTo) : null;
        const access = await first("project_customer_access", {
          select: "id,project_id,user_id,status,can_view_evidence",
          project_id: `eq.${normalizedProjectId}`,
          user_id: `eq.${Number(userId)}`,
          status: "eq.active",
        });
        if (!access) return null;
        // This RPC intentionally owns the canonical city joins, query predicate,
        // stage predicate, exact committed-import membership, counts, and page.
        // PostgREST cannot safely express a top-level OR across nullable embeds
        // without allowing nested relation matches to escape the page predicate.
        const pageRequest = request("rpc/read_project_customer_sites_scheduled", {
          method: "POST",
          body: {
            p_project_id: normalizedProjectId,
            p_customer_user_id: Number(userId),
            p_query: safeQuery,
            p_stage: safeStage,
            p_limit: safeLimit,
            p_offset: safeOffset,
            p_installed_from: safeInstalledFrom,
            p_installed_to: safeInstalledTo,
            p_scheduled_date: scheduledDate,
          },
        });
        const [project, areasResult, sitePage] = await Promise.all([
          first("projects", {
            select: "id,project_code,name,description,status,installation_start_date,target_completion_date",
            id: `eq.${normalizedProjectId}`,
          }),
          all("project_areas", {
            select: "id,code,name,sort_order",
            project_id: `eq.${normalizedProjectId}`,
            status: "eq.active",
            order: "sort_order.asc,id.asc",
            limit: "200",
          }),
          pageRequest,
        ]);
        if (!project) return null;
        const pageData = Array.isArray(sitePage.body) ? sitePage.body[0] || {} : sitePage.body || {};
        const siteRows = Array.isArray(pageData.rows) ? pageData.rows : [];
        const sites = siteRows.map((row) => ({
          id: row.id,
          school_code: row.school_code,
          school_name: row.school_name,
          project_area_id: row.project_area_id,
          city: canonicalCity(row.city),
          education_office: String(row.education_office || "").trim(),
          execution: row.execution || null,
          evidence_count: Number(row.evidenceCount || 0),
        }));
        const stageNames = ["unassigned", "assigned", "delivered", "installed", "correction_required", "inspected", "closed"];
        const stageCounts = Object.fromEntries(stageNames.map((stageName) => [
          stageName,
          Math.max(0, Number(pageData.stageCounts?.[stageName]) || 0),
        ]));
        const summary = { total: stageNames.reduce((sum, stageName) => sum + stageCounts[stageName], 0), ...stageCounts, completionPercentage: 0 };
        summary.completionPercentage = summary.total ? Math.round((summary.closed / summary.total) * 100) : 0;
        return {
          project,
          access,
          areas: areasResult.results,
          sites,
          summary,
          page: { limit: safeLimit, offset: safeOffset, total: Math.max(0, Number(pageData.page?.total) || 0) },
          installedToday: Math.max(0, Number(pageData.installedToday) || 0),
        };
      },
      getCustomerActivity: async (userId, projectId, { limit = 20, offset = 0 } = {}) => {
        const normalizedProjectId = Number(projectId);
        const safeLimit = Math.max(1, Math.min(50, Math.floor(Number(limit) || 20)));
        const safeOffset = Math.max(0, Math.floor(Number(offset) || 0));
        const access = await first("project_customer_access", {
          select: "id,project_id,user_id,status,can_view_evidence",
          project_id: `eq.${normalizedProjectId}`,
          user_id: `eq.${Number(userId)}`,
          status: "eq.active",
        });
        if (!access) return null;
        const activityPage = await request("project_execution_events", {
          params: {
            select: "id,project_site_id,event_type,from_stage,to_stage,public_note,occurred_at,project_sites!inner(site_code,name,education_office,project_area_cities(city_code,operational_cities(code,name_ar,name_en)))",
            project_id: `eq.${normalizedProjectId}`,
            "project_sites.project_id": `eq.${normalizedProjectId}`,
            "project_sites.status": "eq.active",
            order: "occurred_at.desc,id.desc",
            limit: String(safeLimit),
            offset: String(safeOffset),
          },
          headers: { Prefer: "count=exact" },
        });
        const events = Array.isArray(activityPage.body) ? activityPage.body : [];
        const eventIds = events.map((event) => Number(event.id)).filter((id) => Number.isInteger(id) && id > 0);
        const evidenceResult = access.can_view_evidence && eventIds.length ? await all("project_execution_evidence", {
          select: "id,event_id,file_name,content_type,size_bytes,evidence_category,visibility,created_at",
          project_id: `eq.${normalizedProjectId}`,
          event_id: `in.(${eventIds.join(",")})`,
          visibility: "eq.client",
          order: "created_at.desc,id.desc",
          limit: String(Math.min(250, safeLimit * 5)),
        }) : { results: [] };
        const evidenceByEvent = new Map();
        for (const item of evidenceResult.results) {
          const eventId = Number(item.event_id);
          if (!evidenceByEvent.has(eventId)) evidenceByEvent.set(eventId, []);
          evidenceByEvent.get(eventId).push(item);
        }
        return {
          access,
          items: events.map((event) => ({ ...event, evidence: evidenceByEvent.get(Number(event.id)) || [] })),
          page: { limit: safeLimit, offset: safeOffset, total: parseSupabaseContentRangeTotal(activityPage.headers, events.length) },
        };
      },
      getCustomerSite: async (userId, projectId, siteId) => {
        const normalizedProjectId = Number(projectId);
        const normalizedSiteId = Number(siteId);
        const access = await first("project_customer_access", {
          select: "id,project_id,user_id,status,can_view_evidence",
          project_id: `eq.${normalizedProjectId}`,
          user_id: `eq.${Number(userId)}`,
          status: "eq.active",
        });
        if (!access) return null;
        const site = await first("project_sites", {
          select: "id,site_code,name,project_area_id,education_office,project_area_cities(city_code,operational_cities(code,name_ar,name_en)),project_site_executions(stage,scheduled_installation_date,assigned_at,delivered_at,installed_at,inspected_at,closed_at,updated_at),project_site_equipment_targets(equipment_type_id,baseline_unit_count,project_equipment_types(code,name_ar,name_en)),project_site_equipment_executions(equipment_type_id,baseline_unit_count,delivered_unit_count,installed_unit_count,accepted_unit_count,installed_at)",
          project_id: `eq.${normalizedProjectId}`,
          id: `eq.${normalizedSiteId}`,
          status: "eq.active",
        });
        if (!site) return null;
        const eventsResult = await all("project_execution_events", {
          select: "id,project_site_id,event_type,from_stage,to_stage,public_note,occurred_at",
          project_id: `eq.${normalizedProjectId}`,
          project_site_id: `eq.${normalizedSiteId}`,
          order: "occurred_at.desc,id.desc",
          limit: "500",
        });
        const events = eventsResult.results || [];
        const eventIds = events.map((event) => Number(event.id)).filter((id) => Number.isInteger(id) && id > 0);
        const evidenceResult = access.can_view_evidence && eventIds.length ? await all("project_execution_evidence", {
          select: "id,event_id,file_name,content_type,size_bytes,evidence_category,visibility,created_at",
          project_id: `eq.${normalizedProjectId}`,
          event_id: `in.(${eventIds.join(",")})`,
          visibility: "eq.client",
          order: "created_at.desc,id.desc",
          limit: "500",
        }) : { results: [] };
        return {
          site: {
            id: site.id,
            school_code: site.site_code,
            school_name: site.name,
            project_area_id: site.project_area_id,
            city: canonicalCity(site.project_area_cities),
            education_office: String(site.education_office || "").trim(),
            execution: Array.isArray(site.project_site_executions) ? site.project_site_executions[0] || null : site.project_site_executions || null,
            project_site_equipment_targets: site.project_site_equipment_targets || [],
            equipment: site.project_site_equipment_executions || [],
          },
          events,
          evidence: evidenceResult.results || [],
        };
      },
      getCustomerInstallationReport: async (userId, projectId, { installedFrom, installedTo } = {}) => {
        const normalizedProjectId = Number(projectId);
        const isoDate = /^\d{4}-\d{2}-\d{2}$/;
        const safeInstalledFrom = isoDate.test(String(installedFrom || "")) ? installedFrom : null;
        const safeInstalledTo = isoDate.test(String(installedTo || "")) ? installedTo : null;
        const access = await first("project_customer_access", {
          select: "id,project_id,user_id,status,can_view_evidence",
          project_id: `eq.${normalizedProjectId}`,
          user_id: `eq.${Number(userId)}`,
          status: "eq.active",
        });
        if (!access) return null;
        const [project, reportResult] = await Promise.all([
          first("projects", {
            select: "id,project_code,name",
            id: `eq.${normalizedProjectId}`,
          }),
          request("rpc/read_project_customer_installation_report", {
            method: "POST",
            body: {
              p_project_id: normalizedProjectId,
              p_customer_user_id: Number(userId),
              p_installed_from: safeInstalledFrom,
              p_installed_to: safeInstalledTo,
            },
          }),
        ]);
        if (!project) return null;
        const data = Array.isArray(reportResult.body) ? reportResult.body[0] || {} : reportResult.body || {};
        return {
          project,
          schools: Array.isArray(data.schools) ? data.schools : [],
        };
      },
      getCustomerEvidence: async (userId, projectId, evidenceId) => {
        const access = await first("project_customer_access", {
          select: "id",
          project_id: `eq.${Number(projectId)}`,
          user_id: `eq.${Number(userId)}`,
          status: "eq.active",
          can_view_evidence: "eq.true",
        });
        if (!access) return null;
        return first("project_execution_evidence", {
          select: "id,project_id,event_id,object_key,file_name,content_type,size_bytes,visibility",
          id: `eq.${Number(evidenceId)}`,
          project_id: `eq.${Number(projectId)}`,
          visibility: "eq.client",
        });
      },
    },
    projectPlanning: {
      getProfile: (projectId) =>
        first("project_planning_profiles", {
          select:
            "project_id,window_units_per_team_day,split_units_per_team_day,working_iso_weekdays,non_working_dates,mobilization_working_days,risk_buffer_percent,available_team_count,plan_start_date,required_completion_date,productivity_change_reason,version,updated_by_user_id,created_at,updated_at",
          project_id: `eq.${Number(projectId)}`,
        }),
      saveProfile: async ({ projectId, expectedVersion, row }) => {
        try {
          const { body } = await request("project_planning_profiles", {
            method: Number(expectedVersion) === 0 ? "POST" : "PATCH",
            params: Number(expectedVersion) === 0
              ? {}
              : {
                  project_id: `eq.${Number(projectId)}`,
                  version: `eq.${Number(expectedVersion)}`,
                },
            headers: { Prefer: "return=representation" },
            body: row,
          });
          return Array.isArray(body) ? body[0] || null : body;
        } catch (error) {
          if (String(error?.code || "") === "23505") return null;
          throw error;
        }
      },
      getContext: async (projectId) => {
        const normalizedProjectId = Number(projectId);
        const [project, latestImport, areas, sites] = await Promise.all([
          first("projects", {
            select:
              "id,project_code,name,description,status,source_revision,installation_start_date,target_completion_date,updated_at",
            id: `eq.${normalizedProjectId}`,
          }),
          first("project_site_imports", {
            select:
              "id,project_id,status,source_revision,unique_school_count,window_unit_count,split_unit_count,variance_reason,committed_at",
            project_id: `eq.${normalizedProjectId}`,
            status: "eq.committed",
            order: "source_revision.desc,committed_at.desc",
          }),
          all("project_areas", {
            select:
              "id,project_id,code,name,status,planned_start_date,target_completion_date,allocated_team_count,parallel_group_code,sort_order",
            project_id: `eq.${normalizedProjectId}`,
            order: "sort_order.asc,id.asc",
            limit: "200",
          }),
          fetchAll("project_sites", {
            select:
              "id,project_id,project_area_id,source_presence_status,source_revision,project_site_equipment_targets(equipment_type_code,planned_unit_count,source_import_id)",
            project_id: `eq.${normalizedProjectId}`,
            source_presence_status: "eq.present",
            order: "id.asc",
            limit: "5000",
          }),
        ]);
        return {
          project,
          latestImport,
          areas: areas.results,
          sites,
        };
      },
      createProposal: async (payload) => {
        const { body } = await request("rpc/create_project_plan_proposal", {
          method: "POST",
          body: payload,
        });
        return Array.isArray(body) ? body[0] || null : body;
      },
      approve: async (payload) => {
        const { body } = await request("rpc/approve_project_plan", {
          method: "POST",
          body: payload,
        });
        return Array.isArray(body) ? body[0] || null : body;
      },
      listVersions: async ({ projectId, limit, offset }) => {
        const { body, headers } = await request("project_plan_versions", {
          params: {
            select:
              "id,project_id,version_number,status,source_revision,source_import_id,profile_version,assumptions_json,plan_start_date,expected_completion_date,opportunity_completion_date,required_completion_date,risk_level,reason_codes,total_team_days,approval_reason,created_at,approved_at",
            project_id: `eq.${Number(projectId)}`,
            order: "version_number.desc,id.desc",
            limit: String(Math.max(1, Math.min(50, Number(limit) || 20))),
            offset: String(Math.max(0, Number(offset) || 0)),
          },
          headers: { Prefer: "count=exact" },
        });
        const results = Array.isArray(body) ? body : [];
        return {
          results,
          total: parseSupabaseContentRangeTotal(headers, results.length),
        };
      },
      listVersionItems: async (planVersionIds = []) => {
        const ids = [...new Set(planVersionIds.map(Number).filter((id) => Number.isInteger(id) && id > 0))];
        if (!ids.length) return { results: [] };
        return all("project_area_plan_items", {
          select:
            "id,project_id,plan_version_id,project_area_id,window_team_days,split_team_days,buffered_team_days,recommended_team_count,approved_team_count,parallel_wave,proposed_start_date,proposed_completion_date,approved_start_date,approved_completion_date,slack_working_days,risk_level,reason_codes",
          plan_version_id: `in.(${ids.join(",")})`,
          order: "plan_version_id.desc,parallel_wave.asc,project_area_id.asc",
          limit: "2000",
        });
      },
    },
    projectSchools: {
      getFormOptions: async (projectId) => {
        const [types, areas] = await Promise.all([
          request("project_equipment_types", {
            params: {
              select: "id,code,name_ar,name_en,unit_name,sort_order",
              project_id: `eq.${Number(projectId)}`,
              status: "eq.active",
              order: "sort_order.asc,id.asc",
            },
          }),
          request("project_areas", {
            params: {
              select: "id,code,name,status,sort_order,project_area_cities(id,city_code,status,operational_cities(name_ar,name_en))",
              project_id: `eq.${Number(projectId)}`,
              status: "in.(planned,active,on_hold)",
              order: "sort_order.asc,id.asc",
            },
          }),
        ]);
        return {
          equipmentTypes: Array.isArray(types.body) ? types.body : [],
          areas: Array.isArray(areas.body) ? areas.body : [],
        };
      },
      getSchool: async (projectId, siteId) => first("project_sites", {
        select: "id,project_id,project_area_id,project_area_city_id,site_code,site_code_provisional,version,name,status,education_office,address,latitude,longitude,contact_name,contact_phone,engineer_name,engineer_phone,supervisor_name,supervisor_phone,guard_name,guard_phone,notes,project_site_equipment_targets(equipment_type_id,baseline_unit_count,planned_unit_count),project_site_equipment_executions(equipment_type_id,delivered_unit_count,installed_unit_count,accepted_unit_count),project_site_executions(stage)",
        id: `eq.${Number(siteId)}`,
        project_id: `eq.${Number(projectId)}`,
        site_type: "eq.school",
      }),
      manage: async (payload) => {
        const { body } = await request("rpc/manage_project_school", { method: "POST", body: payload });
        return Array.isArray(body) ? body[0] || null : body;
      },
    },
    projectImports: {
      hasUploaderAccess: async ({ projectId, userId }) => Boolean(await first("project_uploader_access", {
        select: "id",
        project_id: `eq.${Number(projectId)}`,
        user_id: `eq.${Number(userId)}`,
        status: "eq.active",
        limit: "1",
      })),
      getContext: async (projectId) => {
        const [project, areas, projectCities, existingSites] = await Promise.all([
          first("projects", { select: "id,source_revision", id: `eq.${projectId}` }),
          all("project_areas", { select: "id,code,name", project_id: `eq.${projectId}`, limit: "200" }),
          all("project_area_cities", {
            select: "id,project_id,project_area_id,city_code,status,operational_cities(code,name_ar,name_en)",
            project_id: `eq.${projectId}`,
            status: "eq.active",
            order: "project_area_id.asc,sort_order.asc,id.asc",
            limit: "500",
          }),
          all("project_sites", {
            select: "id,project_id,project_area_id,project_area_city_id,site_code,source_fingerprint,source_presence_status",
            project_id: `eq.${projectId}`,
            limit: "5000",
          }),
        ]);
        return {
          project,
          areas: areas.results,
          projectCities: projectCities.results,
          existingSites: existingSites.results,
        };
      },
      createPreview: (payload) =>
        request("rpc/create_project_site_import_preview", {
          method: "POST",
          body: payload,
        }),
      commit: (payload) =>
        request("rpc/commit_project_site_import", {
          method: "POST",
          body: payload,
        }),
      listSites: async ({ projectId, limit, offset, areaId, presence, status, query, cityCode, educationOffice }) => {
        const safeQuery = String(query || "").replace(/[,*()]/g, " ").trim();
        const safeOffice = String(educationOffice || "").replace(/[,*()]/g, " ").trim();
        const hasCityFilter = Boolean(String(cityCode || "").trim());
        const citySelection = hasCityFilter
          ? "project_area_cities!inner(city_code,operational_cities(code,region_code,name_ar,name_en))"
          : "project_area_cities(city_code,operational_cities(code,region_code,name_ar,name_en))";
        const { body, headers } = await request("project_sites", {
          params: {
            select:
              `id,project_id,project_area_id,project_area_city_id,education_office,site_code,site_code_provisional,version,name,status,source_presence_status,source_revision,last_seen_import_id,${citySelection},project_site_equipment_targets(equipment_type_id,equipment_type_code,planned_unit_count,baseline_unit_count,source_import_id,source_presence_status)`,
            project_id: `eq.${Number(projectId)}`,
            ...(areaId ? { project_area_id: `eq.${Number(areaId)}` } : {}),
            ...(presence ? { source_presence_status: `eq.${presence}` } : {}),
            ...(status ? { status: `eq.${status}` } : {}),
            ...(hasCityFilter ? { "project_area_cities.city_code": `eq.${String(cityCode).trim().toLowerCase()}` } : {}),
            ...(safeOffice ? { education_office: `eq.${safeOffice}` } : {}),
            ...(safeQuery
              ? { or: `(site_code.ilike.*${safeQuery}*,name.ilike.*${safeQuery}*)` }
              : {}),
            order: "name.asc,id.asc",
            limit: String(limit),
            offset: String(offset),
          },
          headers: { Prefer: "count=exact" },
        });
        const results = Array.isArray(body) ? body : [];
        return {
          results,
          total: parseSupabaseContentRangeTotal(headers, results.length),
        };
      },
      listImports: async ({ projectId, limit, offset }) => {
        const { body, headers } = await request("project_site_imports", {
          params: {
            select:
              "id,project_id,file_name,status,source_revision,row_count,valid_row_count,error_count,warning_count,added_count,updated_count,unchanged_count,missing_count,unique_school_count,window_unit_count,split_unit_count,previewed_at,expires_at,committed_at",
            project_id: `eq.${Number(projectId)}`,
            order: "previewed_at.desc,id.desc",
            limit: String(limit),
            offset: String(offset),
          },
          headers: { Prefer: "count=exact" },
        });
        const results = Array.isArray(body) ? body : [];
        return {
          results,
          total: parseSupabaseContentRangeTotal(headers, results.length),
        };
      },
      listImportIssues: async ({ projectId, importId, limit, offset }) => {
        const { body, headers } = await request("project_site_import_issues", {
          params: {
            select:
              "id,import_id,row_number,severity,code,field_name,message,safe_value,project_site_imports!inner(project_id)",
            import_id: `eq.${importId}`,
            "project_site_imports.project_id": `eq.${Number(projectId)}`,
            order: "severity.asc,row_number.asc,id.asc",
            limit: String(limit),
            offset: String(offset),
          },
          headers: { Prefer: "count=exact" },
        });
        const results = Array.isArray(body) ? body : [];
        return {
          results,
          total: parseSupabaseContentRangeTotal(headers, results.length),
        };
      },
    },
    projectAccess: {
      listUploaderAccess: async (projectId) => {
        const [accessRows, primaryUploaders, workspaceUploaderRoles] = await Promise.all([
          all("project_uploader_access", {
            select: "id,project_id,user_id,status,version,granted_at,revoked_at,created_at,updated_at,users!project_uploader_access_user_id_fkey!inner(id,name,email,status,role)",
            project_id: `eq.${Number(projectId)}`,
            order: "status.asc,updated_at.desc,id.desc",
            limit: "1000",
          }),
          all("users", {
            select: "id,name,email,status,role",
            role: "eq.excel_uploader",
            status: "eq.active",
            order: "name.asc,id.asc",
            limit: "1000",
          }),
          all("user_workspace_roles", {
            select: "user_id",
            role: "eq.excel_uploader",
            order: "user_id.asc",
            limit: "1000",
          }),
        ]);
        const workspaceIds = [...new Set(workspaceUploaderRoles.results
          .map((row) => Number(row.user_id))
          .filter((id) => Number.isInteger(id) && id > 0))];
        const workspaceUploaders = workspaceIds.length ? await all("users", {
          select: "id,name,email,status,role",
          id: `in.(${workspaceIds.join(",")})`,
          status: "eq.active",
          order: "name.asc,id.asc",
          limit: "1000",
        }) : { results: [] };
        const uploadersById = new Map();
        for (const uploader of [...primaryUploaders.results, ...workspaceUploaders.results]) {
          uploadersById.set(String(uploader.id), uploader);
        }
        return { access: accessRows.results, uploaders: [...uploadersById.values()] };
      },
      setUploaderAccess: async (payload) => {
        const { body } = await request("rpc/set_project_uploader_access", { method: "POST", body: payload });
        return { body: Array.isArray(body) ? body[0] || null : body };
      },
      listProjectAudit: async ({ projectId, action, limit, offset }) => {
        const params = {
          select: "id,event_type,actor_user_id,actor_name,actor_email,actor_role,target_type,target_id,target_label,action,before_json,after_json,metadata_json,created_at",
          "metadata_json->>projectId": `eq.${Number(projectId)}`,
          order: "created_at.desc,id.desc",
          limit: String(Math.max(1, Math.min(100, Number(limit) || 50))),
          offset: String(Math.max(0, Number(offset) || 0)),
        };
        if (action) params.action = `eq.${String(action)}`;
        const { body, headers } = await request("audit_logs", {
          params,
          headers: { Prefer: "count=exact" },
        });
        const results = Array.isArray(body) ? body : [];
        return { results, total: parseSupabaseContentRangeTotal(headers, results.length) };
      },
    },
    orderArchives: {
      getById: (archiveId) => first("service_order_archives", {
        select: "*",
        id: `eq.${Number(archiveId || 0)}`,
      }),
      listReferenceRows: ({ references = [] } = {}) => {
        const normalized = normalizeReferenceValues(references);
        if (!normalized.length) return { results: [] };
        const values = normalized.map(formatPostgrestInValue).join(",");
        return all("service_order_archives", {
          select: ARCHIVE_REFERENCE_COLUMNS,
          or: `(request_number.in.(${values}),external_order_id.in.(${values}),external_work_order_id.in.(${values}))`,
          order: "id.desc",
          limit: "1000",
        });
      },
      restoreById: async (archiveId) => {
        const { body } = await request("rpc/restore_archived_service_order", {
          method: "POST",
          body: { p_archive_id: Number(archiveId || 0) },
        });
        return body || { outcome: "not_found" };
      },
    },
    customerEngagement: {
      materializeFollowUps: async ({ requestedByUserId = null, requestedByRole = "system", limit = 100 } = {}) => {
        const { body } = await request("rpc/materialize_customer_engagement_follow_ups", {
          method: "POST",
          body: {
            p_requested_by_user_id: requestedByUserId === null ? null : Number(requestedByUserId),
            p_requested_by_role: String(requestedByRole || ""),
            p_limit: Number(limit),
          },
        });
        return body;
      },
      getContact: async ({ actorUserId, actorRole, subject } = {}) => {
        const context = buildCustomerEngagementSubjectContext(subject);
        const { body } = await request("rpc/read_customer_engagement_contact", {
          method: "POST",
          body: {
            p_actor_user_id: Number(actorUserId),
            p_actor_role: String(actorRole || ""),
            ...context.rpcParams,
          },
        });
        return body;
      },
      getSummary: async ({ actorUserId, actorRole } = {}) => {
        const { body } = await request("rpc/read_customer_engagement_summary", {
          method: "POST",
          body: {
            p_actor_user_id: Number(actorUserId),
            p_actor_role: String(actorRole || ""),
          },
        });
        return body;
      },
      listFollowUps: async ({ actorUserId, actorRole, scope = "mine", due = "all", subjectType = "all", search = "", before = null, limit = 25 } = {}) => {
        const { body } = await request("rpc/list_customer_engagement_follow_ups", {
          method: "POST",
          body: {
            p_actor_user_id: Number(actorUserId),
            p_actor_role: String(actorRole || ""),
            p_scope: String(scope || "mine"),
            p_due: String(due || "all"),
            p_subject_type: String(subjectType || "all"),
            p_search: String(search || ""),
            p_before_due_at: before?.timestamp ? String(before.timestamp) : null,
            p_before_id: before?.id ? Number(before.id) : null,
            p_limit: Number(limit),
          },
        });
        return body;
      },
      listTimeline: async ({ actorUserId, actorRole, before = null, limit = 25 } = {}) => {
        const { body } = await request("rpc/list_customer_engagement_timeline", {
          method: "POST",
          body: {
            p_actor_user_id: Number(actorUserId),
            p_actor_role: String(actorRole || ""),
            p_before_occurred_at: before?.timestamp ? String(before.timestamp) : null,
            p_before_id: before?.id ? Number(before.id) : null,
            p_limit: Number(limit),
          },
        });
        return body;
      },
      listInteractions: async ({ subject, before = null, limit = 25 } = {}) => {
        const { queryParams } = buildCustomerEngagementSubjectContext(subject);
        const normalizedLimit = Number(limit);
        const pageSize = Number.isInteger(normalizedLimit) && normalizedLimit > 0 ? normalizedLimit : 25;
        const params = {
          ...queryParams,
          limit: String(pageSize + 1),
          order: "occurred_at.desc,id.desc",
        };
        const cursorFilter = buildCustomerEngagementCursorFilter(before);
        if (cursorFilter) {
          params.or = cursorFilter;
        }
        const { body } = await request("customer_interactions", { params });
        if (!Array.isArray(body)) throw customerEngagementProviderContractError();
        const rows = body;
        const results = rows.slice(0, pageSize);
        return {
          results,
          hasMore: rows.length > pageSize,
        };
      },
      recordInteraction: async (payload = {}) => {
        const { rpcParams } = buildCustomerEngagementSubjectContext(payload.subject);
        const nextFollowUp = payload.nextFollowUp || null;
        const { body } = await request("rpc/record_customer_interaction", {
          method: "POST",
          body: {
            ...rpcParams,
            p_channel: String(payload.channel || ""),
            p_direction: String(payload.direction || ""),
            p_outcome: String(payload.outcome || ""),
            p_contact_person_name: String(payload.contactPersonName || ""),
            p_contact_phone_last4: String(payload.contactPhoneLast4 || ""),
            p_internal_note: String(payload.internalNote || ""),
            p_public_note: String(payload.publicNote || ""),
            p_occurred_at: String(payload.occurredAt || ""),
            p_actor_user_id: Number(payload.actorUserId),
            p_actor_role: String(payload.actorRole || ""),
            p_idempotency_key: String(payload.idempotencyKey || ""),
            p_request_fingerprint: String(payload.requestFingerprint || ""),
            p_complete_follow_up_id:
              payload.completeFollowUpId === undefined || payload.completeFollowUpId === null
                ? null
                : Number(payload.completeFollowUpId),
            p_complete_follow_up_version:
              payload.completeFollowUpVersion === undefined || payload.completeFollowUpVersion === null
                ? null
                : Number(payload.completeFollowUpVersion),
            p_next_follow_up_due_at: nextFollowUp?.dueAt ? String(nextFollowUp.dueAt) : null,
            p_next_follow_up_reason:
              nextFollowUp?.reason === undefined || nextFollowUp?.reason === null
                ? null
                : String(nextFollowUp.reason),
            p_next_follow_up_priority:
              nextFollowUp?.priority === undefined || nextFollowUp?.priority === null
                ? null
                : String(nextFollowUp.priority),
            p_request_metadata: payload.requestMetadata,
          },
        });
        return body;
      },
      updateFollowUp: async (payload = {}) => {
        const { body } = await request("rpc/update_customer_follow_up", {
          method: "POST",
          body: {
            p_follow_up_id: Number(payload.followUpId),
            p_expected_version: Number(payload.expectedVersion),
            p_status: String(payload.status || ""),
            p_due_at: String(payload.dueAt || ""),
            p_reason: String(payload.reason || ""),
            p_priority: String(payload.priority || ""),
            p_assigned_user_id: Number(payload.assignedUserId),
            p_actor_user_id: Number(payload.actorUserId),
            p_actor_role: String(payload.actorRole || ""),
            p_request_metadata: payload.requestMetadata,
          },
        });
        return body;
      },
    },
    orderControl: {
      applyCommand: async ({
        orderId,
        action,
        expectedVersion,
        actorUserId,
        reason,
        confirmationReference,
        payload = {},
        actor = {},
        requestMetadata = {},
      } = {}) => {
        const { body } = await request("rpc/apply_system_owner_order_command", {
          method: "POST",
          body: {
            p_order_id: Number(orderId),
            p_action: String(action || ""),
            p_expected_version: Number(expectedVersion),
            p_actor_user_id: Number(actorUserId),
            p_reason: String(reason || ""),
            p_confirmation_reference: String(confirmationReference || ""),
            p_payload: payload,
            p_actor: actor,
            p_request_metadata: requestMetadata,
          },
        });
        return body;
      },
    },
    assignmentPolicies: {
      readAutomationIdentity: async () => {
        const { body } = await request("rpc/read_assignment_automation_identity", { method:"POST", body:{} });
        return body;
      },
      setAutomationIdentity: async ({actorUserId,expectedVersion,userId,enabled,expiresAt,reason}) => {
        const { body } = await request("rpc/set_assignment_automation_identity", {method:"POST",body:{
          p_actor_user_id:actorUserId,p_expected_version:expectedVersion,p_user_id:userId,
          p_enabled:enabled,p_expires_at:expiresAt,p_reason:reason,
        }});
        return body;
      },
      createAutomationPreview: async ({expectedIdentityVersion,expectedPolicyVersion,assignments}) => {
        const { body } = await request("rpc/create_assignment_automation_preview", {method:"POST",body:{
          p_expected_identity_version:expectedIdentityVersion,p_expected_policy_version:expectedPolicyVersion,p_assignments:assignments,
        }});
        return body;
      },
      commitAutomationPreview: async ({previewId,idempotencyKey}) => {
        const { body } = await request("rpc/commit_assignment_automation_preview", {method:"POST",body:{
          p_preview_id:previewId,p_idempotency_key:idempotencyKey,
        }});
        return body;
      },
      setWriteGuard: async ({ actorUserId, expectedVersion, enabled, reason }) => {
        const { body } = await request("rpc/set_assignment_write_guard", { method: "POST", body: {
          p_actor_user_id: actorUserId, p_expected_version: expectedVersion, p_enabled: enabled, p_reason: reason,
        } });
        return body;
      },
      readManagerFacts: async () => {
        const { body } = await request("rpc/read_assignment_manager_facts", { method: "POST", body: {} });
        return body;
      },
      listCandidates: async ({ dateFrom, dateTo, afterOrderId = 0, cityCode = "" }) => {
        const { body } = await request("rpc/list_assignment_policy_candidates", { method: "POST", body: {
          p_date_from: dateFrom, p_date_to: dateTo, p_after_order_id: afterOrderId, p_city_code: cityCode,
        } });
        if (!Array.isArray(body)) {
          const error = new Error("Assignment policy candidate snapshot is invalid");
          error.status = 503;
          throw error;
        }
        return { results: body };
      },
      createPreview: async ({ actorUserId, expectedPolicyVersion, assignments }) => {
        const { body } = await request("rpc/create_assignment_policy_preview", { method: "POST", body: {
          p_actor_user_id: actorUserId, p_expected_policy_version: expectedPolicyVersion, p_assignments: assignments,
        } });
        return body;
      },
      commitPreview: async ({ actorUserId, previewId, idempotencyKey }) => {
        const { body } = await request("rpc/commit_assignment_policy_preview", { method: "POST", body: {
          p_actor_user_id: actorUserId, p_preview_id: previewId, p_idempotency_key: idempotencyKey,
        } });
        return body;
      },
      claimAutomationRun: async ({ trigger, expectedIdentityVersion }) => {
        const { body } = await request(expectedIdentityVersion === undefined ? "rpc/claim_assignment_automation_run" : "rpc/claim_assignment_automation_wake", { method: "POST", body: { p_trigger: trigger, ...(expectedIdentityVersion === undefined ? {} : {p_expected_identity_version:expectedIdentityVersion}) } });
        return body;
      },
      prepareAutomationRunPage: async ({ runId, leaseToken, expectedPolicyVersion, candidateIds, assignments, decisions, hasMore }) => {
        const { body } = await request("rpc/prepare_assignment_automation_run_page", { method: "POST", body: { p_run_id: runId, p_lease_token: leaseToken, p_expected_policy_version: expectedPolicyVersion, p_candidate_ids: candidateIds, p_assignments: assignments, p_decisions: decisions, p_has_more: hasMore } });
        return body;
      },
      commitAutomationRunPage: async ({ runId, leaseToken, pageId }) => {
        const { body } = await request("rpc/commit_assignment_automation_run_page", { method: "POST", body: { p_run_id: runId, p_lease_token: leaseToken, p_page_id: pageId } });
        return body;
      },
      releaseAutomationRun: async ({ runId, leaseToken, reason }) => {
        const { body } = await request("rpc/release_assignment_automation_run", { method: "POST", body: { p_run_id: runId, p_lease_token: leaseToken, p_reason: reason } });
        return body;
      },
      readCapacitySnapshot: async ({ dateFrom, dateTo }) => {
        const { body } = await request("rpc/read_assignment_capacity_snapshot", {
          method: "POST", body: { p_date_from: dateFrom, p_date_to: dateTo },
        });
        return body;
      },
      listRecentAutomationDecisions: async ({ limit = 40 } = {}) => {
        const { results } = await all("assignment_automation_run_pages", {
          select: "created_at,decisions",
          order: "created_at.desc",
          limit: String(Math.max(1, Math.min(100, Number(limit) || 40))),
        });
        return results;
      },
      listAutomationRuns: async ({ limit = 20 } = {}) => {
        const { results: runs } = await all("assignment_automation_runs", {
          select: "id,trigger_kind,status,date_from,date_to,page_count,attempt_count,created_at,completed_at,last_error",
          order: "created_at.desc",
          limit: String(Math.max(1, Math.min(50, Number(limit) || 20))),
        });
        if (!runs.length) return { runs: [], pages: [] };
        const { results: pages } = await all("assignment_automation_run_pages", {
          select: "run_id,status,scanned:result->scannedCount,review:result->reviewCount,assignments:result->assignments",
          run_id: `in.(${runs.map((run) => formatPostgrestInValue(run.id)).join(",")})`,
        });
        return { runs, pages };
      },
      readSnapshot: async () => {
        const { body } = await request("rpc/read_assignment_policy_snapshot", { method: "POST", body: {} });
        return body;
      },
      saveAreaPolicy: async ({ expectedVersion, actorUserId, reason, policy, managers, managerLimits }) => {
        const { body } = await request("rpc/save_assignment_area_policy", {
          method: "POST",
          body: {
            p_expected_version: expectedVersion, p_actor_user_id: actorUserId, p_reason: reason,
            p_policy: policy, p_managers: managers, p_manager_limits: managerLimits,
          },
        });
        return body;
      },
    },
    settings: {
      getFooterSettingsRow: () =>
        first("footer_settings", {
          select: "id,about_text,useful_links_json,customer_service_links_json,social_links_json,copyright_text,updated_at",
          id: "eq.1",
        }),
      getHomeSettingsRow: () =>
        first("home_settings", {
          select:
            "hero_kicker,hero_title,hero_subtitle,primary_button_text,primary_button_url,secondary_button_text,secondary_button_url,stats_json,updated_at",
          id: "eq.1",
        }),
      getAssignmentSettingsRow: () =>
        first("assignment_settings", {
          select: "settings_json,updated_at",
          id: "eq.1",
        }),
      upsertAssignmentSettingsRow: async ({ settingsJson }) => {
        const { body } = await request("assignment_settings", {
          method: "POST",
          params: { on_conflict: "id" },
          headers: { Prefer: "resolution=merge-duplicates,return=representation" },
          body: {
            id: 1,
            settings_json: String(settingsJson || "{}"),
            updated_at: new Date().toISOString(),
          },
        });
        return Array.isArray(body) ? body[0] || null : body;
      },
      // Compare-and-set for the home/footer singletons (admin editors that send expectedUpdatedAt).
      updateContentSettingsRowIfCurrent: async ({ table, values, expectedUpdatedAt }) => {
        if (!["home_settings", "footer_settings"].includes(table)) throw new Error("Unsupported content settings table");
        const { body } = await request(table, {
          method: "PATCH",
          params: { id: "eq.1", updated_at: `eq.${String(expectedUpdatedAt || "")}` },
          headers: { Prefer: "return=representation" },
          body: { ...values, updated_at: new Date().toISOString() },
        });
        return Array.isArray(body) ? body[0] || null : body || null;
      },
      // First save of a home/footer singleton: inserts only when no row exists yet.
      insertContentSettingsRowIfAbsent: async ({ table, values }) => {
        if (!["home_settings", "footer_settings"].includes(table)) throw new Error("Unsupported content settings table");
        const { body } = await request(table, {
          method: "POST",
          params: { on_conflict: "id" },
          headers: { Prefer: "resolution=ignore-duplicates,return=representation" },
          body: { id: 1, ...values, updated_at: new Date().toISOString() },
        });
        return Array.isArray(body) ? body[0] || null : body || null;
      },
      // Compare-and-set on the singleton: writes only when updated_at still equals the value the editor loaded.
      updateAssignmentSettingsRowIfCurrent: async ({ settingsJson, expectedUpdatedAt }) => {
        const { body } = await request("assignment_settings", {
          method: "PATCH",
          params: { id: "eq.1", updated_at: `eq.${String(expectedUpdatedAt || "")}` },
          headers: { Prefer: "return=representation" },
          body: { settings_json: String(settingsJson || "{}"), updated_at: new Date().toISOString() },
        });
        return Array.isArray(body) ? body[0] || null : body || null;
      },
    },
    referenceCatalogs: {
      listActive: async () => {
        const readCatalog = async (table, select) => {
          const result = await all(table, {
            select,
            is_active: "eq.true",
            order: "sort_order.asc,code.asc",
            limit: "500",
          }, 500);
          return result.results;
        };
        const [cities, orderSources, intakeChannels, importMethods, deviceTypes] = await Promise.all([
          readCatalog("operational_cities", "code,region_code,name_ar,name_en,aliases"),
          readCatalog("order_sources", "code,name_ar,name_en"),
          readCatalog("order_intake_channels", "code,name_ar,name_en"),
          readCatalog("order_import_methods", "code,name_ar,name_en"),
          readCatalog("service_device_types", "code,name_ar,name_en,ac_type,aliases,sort_order,version"),
        ]);
        const mapItem = (row) => ({ code: row.code, nameAr: row.name_ar, nameEn: row.name_en });
        return {
          cities: cities.map((row) => ({ ...mapItem(row), regionCode: row.region_code || "", aliases: Array.isArray(row.aliases) ? row.aliases : [] })),
          orderSources: orderSources.map(mapItem),
          intakeChannels: intakeChannels.map(mapItem),
          importMethods: importMethods.map(mapItem),
          deviceTypes: deviceTypes.map((row) => ({
            ...mapItem(row), acType: row.ac_type, aliases: Array.isArray(row.aliases) ? row.aliases : [],
            sortOrder: Number(row.sort_order) || 0, version: Number(row.version) || 1, isActive: true,
          })),
        };
      },
      getDeviceCatalog: async () => {
        const [state, devices, audit] = await Promise.all([
          first("service_device_catalog_state", { select: "revision,updated_at,updated_by_user_id,updated_by_role", id: "eq.1" }),
          all("service_device_types", { select: "code,name_ar,name_en,ac_type,aliases,is_active,sort_order,version,updated_at", order: "sort_order.asc,code.asc", limit: "100" }, 100),
          all("reference_catalog_audit_events", { select: "id,record_code,action,actor_user_id,actor_role,occurred_at", catalog_name: "eq.service_device_types", order: "occurred_at.desc,id.desc", limit: "20" }, 20),
        ]);
        const mapDevice = (row) => ({ code: row.code, nameAr: row.name_ar, nameEn: row.name_en, acType: row.ac_type,
          aliases: Array.isArray(row.aliases) ? row.aliases : [], isActive: Boolean(row.is_active), sortOrder: Number(row.sort_order) || 0,
          version: Number(row.version) || 1, updatedAt: row.updated_at || null });
        return {
          revision: Number(state?.revision) || 1, updatedAt: state?.updated_at || null,
          updatedByUserId: state?.updated_by_user_id || null, updatedByRole: state?.updated_by_role || null,
          deviceTypes: devices.results.map(mapDevice),
          auditEvents: audit.results.map((row) => ({ id: row.id, code: row.record_code, action: row.action,
            actorUserId: row.actor_user_id || null, actorRole: row.actor_role || null, occurredAt: row.occurred_at })),
        };
      },
      replaceDeviceCatalog: async ({ expectedRevision, items, actor }) => {
        const { body } = await request("rpc/replace_service_device_catalog", {
          method: "POST",
          body: { p_expected_revision: expectedRevision, p_items: items,
            p_actor_user_id: String(actor?.id || actor?.sub || ""), p_actor_role: String(actor?.role || "admin") },
        });
        return body || null;
      },
    },
    complaints: {
      listCases: async ({ phone = "", managerTechnicianId = null, limit = 250 } = {}) => {
        const params = {
          select: "id,reference,project_id,project_site_id,legacy_service_order_id,linked_service_order_id,linked_order_reference,customer_name,customer_phone,city,address_text,category,channel,urgency,contact_preference,preferred_resolution,details,status,stage,follow_up_date,assigned_manager_technician_id,assigned_technician_id,resolution_summary,closed_at,version,created_at,updated_at,assigned_manager_technician:technicians!complaint_cases_assigned_manager_technician_id_fkey(name),assigned_technician:technicians!complaint_cases_assigned_technician_id_fkey(name)",
          order: "updated_at.desc,id.desc",
          limit: String(Math.max(1, Math.min(250, Number(limit) || 250))),
        };
        if (phone) params.customer_phone = `eq.${String(phone)}`;
        if (Number(managerTechnicianId) > 0) {
          params.assigned_manager_technician_id = `eq.${Number(managerTechnicianId)}`;
        }
        const result = await all("complaint_cases", params, 250);
        return {
          ...result,
          results: result.results.map((row) => ({
            ...row,
            assigned_manager_technician_name: row.assigned_manager_technician?.name || "",
            assigned_technician_name: row.assigned_technician?.name || "",
          })),
        };
      },
      createCase: async ({ caseData = {}, actor = {} } = {}) => {
        const { body } = await request("rpc/create_complaint_case", {
          method: "POST",
          body: {
            p_case: caseData,
            p_actor_user_id: Number(actor.id || actor.sub || 0) || null,
            p_actor_role: String(actor.role || "customer_service"),
          },
        });
        return body || null;
      },
      transitionCase: async ({ complaintId, expectedVersion, status, stage, note = "", actor = {} } = {}) => {
        const { body } = await request("rpc/transition_complaint_case", {
          method: "POST",
          body: {
            p_complaint_id: Number(complaintId || 0),
            p_expected_version: Number(expectedVersion || 0),
            p_status: String(status || ""),
            p_stage: String(stage || ""),
            p_note: String(note || ""),
            p_actor_user_id: Number(actor.id || actor.sub || 0) || null,
            p_actor_role: String(actor.role || "customer_service"),
          },
        });
        return body || null;
      },
      assignManager: async ({ complaintId, expectedVersion, managerTechnicianId, note = "", actor = {} } = {}) => {
        const { body } = await request("rpc/assign_complaint_case_manager", {
          method: "POST",
          body: {
            p_complaint_id: Number(complaintId || 0),
            p_expected_version: Number(expectedVersion || 0),
            p_manager_technician_id: Number(managerTechnicianId || 0),
            p_note: String(note || ""),
            p_actor_user_id: Number(actor.id || actor.sub || 0) || null,
            p_actor_role: String(actor.role || "operations_manager"),
          },
        });
        return body || null;
      },
    },
    operations: {
      listPendingAssignmentPushOutbox: async ({ limit = 500 } = {}) => {
        const { body } = await request("rpc/list_pending_assignment_push_outbox", {
          method: "POST",
          body: { p_limit: Math.max(1, Math.min(500, Math.floor(Number(limit) || 500))) },
        });
        if (!Array.isArray(body)) throw new Error("Invalid assignment outbox candidate response");
        return body;
      },
      recordAssignmentPushEnqueued: async ({ outboxIds = [] } = {}) => {
        const { body } = await request("rpc/record_assignment_push_enqueued", {
          method: "POST",
          body: { p_outbox_ids: outboxIds },
        });
        return body;
      },
      claimAssignmentPushOutbox: async ({ outboxId, leaseToken, leaseSeconds = 120 } = {}) => {
        const { body } = await request("rpc/claim_assignment_push_outbox", {
          method: "POST",
          body: { p_outbox_id: Number(outboxId), p_lease_token: leaseToken, p_lease_seconds: leaseSeconds },
        });
        return body;
      },
      finishAssignmentPushOutbox: async ({
        outboxId, leaseToken, outcome, deliverySummary = {}, error = "", retryDelaySeconds = 60,
      } = {}) => {
        const { body } = await request("rpc/finish_assignment_push_outbox", {
          method: "POST",
          body: {
            p_outbox_id: Number(outboxId), p_lease_token: leaseToken, p_outcome: outcome,
            p_delivery_summary: deliverySummary, p_error: String(error).slice(0, 500),
            p_retry_delay_seconds: retryDelaySeconds,
          },
        });
        return body;
      },
      getDashboardAnalytics: async ({
        dateFrom,
        dateTo,
        statuses = [],
        technicianId = null,
        unassigned = false,
        cityValues = [],
        slaRisk = false,
      } = {}) => {
        const normalizedTechnicianId = Number(technicianId);
        try {
          const { body } = await request("rpc/operations_dashboard_analytics", {
            method: "POST",
            body: {
              p_date_from: String(dateFrom || "").slice(0, 10),
              p_date_to: String(dateTo || "").slice(0, 10),
              p_statuses: uniqueStringValues(statuses),
              p_technician_id: Number.isInteger(normalizedTechnicianId) && normalizedTechnicianId > 0
                ? normalizedTechnicianId
                : null,
              p_unassigned: Boolean(unassigned),
              p_city_values: uniqueStringValues(cityValues),
              p_sla_risk: Boolean(slaRisk),
            },
          });
          return normalizeOperationsAnalytics(body);
        } catch (error) {
          const message = String(error?.message || error || "");
          if (error?.supabaseCode === "PGRST202" || /could not find the function|function .* does not exist|schema cache/i.test(message)) {
            const contractError = new Error(
              "Supabase operations analytics RPC is required. Apply migration 20260809040920_operations_dashboard_analytics.sql before serving analytics.",
              { cause: error }
            );
            contractError.code = "SUPABASE_OPERATIONS_ANALYTICS_RPC_MISSING";
            contractError.status = 503;
            throw contractError;
          }
          throw error;
        }
      },
      replaceOrdersForDate: async ({ date, retainedRequestNumbers = [] } = {}) => {
        const normalized = normalizeReferenceValues(retainedRequestNumbers);
        const { body } = await request("rpc/replace_service_orders_for_date", {
          method: "POST",
          body: {
            p_date: String(date || "").slice(0, 10),
            p_retained_request_numbers: normalized,
          },
        });
        return body || { retained_count: normalized.length, removed_count: 0 };
      },
      reconcileZamilExport: async (rows) => {
        const { body } = await request("rpc/reconcile_zamil_export", { method: "POST", body: { p_rows: rows } });
        return body;
      },
      listAssignmentCandidateRows: async ({ assignmentState = "unassigned", dateFrom, dateTo, limit = 500 } = {}) => {
        const { body } = await request("rpc/list_assignment_candidate_orders", {
          method: "POST",
          body: {
            p_assignment_state: String(assignmentState || "unassigned"),
            p_date_from: String(dateFrom || "").slice(0, 10),
            p_date_to: String(dateTo || dateFrom || "").slice(0, 10),
            p_limit: Math.max(1, Math.min(501, Number(limit) || 500)),
          },
        });
        return { results: Array.isArray(body) ? body : [] };
      },
      applyAutoAssignmentBatch: async ({ assignments = [], reviews = [], actor = {}, requestContext = {} } = {}) => {
        const { body } = await request("rpc/apply_auto_assignment_batch", {
          method: "POST",
          body: {
            p_assignments: assignments,
            p_reviews: reviews,
            p_actor: actor,
            p_request_context: requestContext,
          },
        });
        return body || { assignments: [], reviews: [], skipped: [] };
      },
      applyAutoUnassignmentBatch: async ({ unassignments = [], actor = {}, requestContext = {} } = {}) => {
        const { body } = await request("rpc/apply_auto_unassignment_batch", {
          method: "POST",
          body: {
            p_unassignments: unassignments,
            p_actor: actor,
            p_request_context: requestContext,
          },
        });
        return body || { unassignments: [], skipped: [] };
      },
      applyManualOrderAssignment: async ({
        orderId,
        expectedTechnicianId = null,
        technicianId = null,
        auditEntry = {},
        actor = {},
        requestContext = {},
        notifications = [],
      } = {}) => {
        const { body } = await request("rpc/apply_manual_order_assignment", {
          method: "POST",
          body: {
            p_order_id: Number(orderId || 0),
            p_expected_technician_id: expectedTechnicianId ? Number(expectedTechnicianId) : null,
            p_technician_id: technicianId ? Number(technicianId) : null,
            p_audit_entry: auditEntry,
            p_actor: actor,
            p_request_context: requestContext,
            p_notifications: notifications,
          },
        });
        const result = body || { outcome: "not_found" };
        if (result.outcome === "updated") {
          result.order = await getServiceOrderRowById(orderId);
        }
        return result;
      },
      readDailyManagerPerformanceInput: async ({ operationalDate = "", limit = 5000 } = {}) => {
        const { body } = await request("rpc/read_daily_manager_performance_input", {
          method: "POST",
          body: {
            p_operational_date: String(operationalDate || "").slice(0, 10),
            p_limit: Math.max(1, Math.min(5000, Number(limit) || 5000)),
          },
        });
        return body || { operationalDate, candidateCount: 0, ownershipMode: "current_hierarchy_reconstruction", orders: [] };
      },
      listEndOfDaySnapshotRows: async ({ operationalDate = "", limit = 20 } = {}) => {
        try {
          const { results } = await all("operations_day_snapshots", {
            select:
              "id,operational_date,title,summary_json,technician_rows_json,city_rows_json,status_rows_json,attention_orders_json,orders_json,created_by_user_id,created_by_role,created_by_email,created_at,report_version,report_fingerprint,idempotency_key,performance_json,management_actions_json,policy_json,request_id",
            operational_date: `eq.${String(operationalDate || "").slice(0, 10)}`,
            order: "id.desc",
            limit: String(Math.max(1, Math.min(50, Number(limit) || 20))),
          });
          return { results };
        } catch (error) {
          if (!isMissingRelationError(error)) throw error;
          return listEndOfDaySnapshotsFromFlags(operationalDate, limit);
        }
      },
      listPerformanceSnapshotsInRange: async ({ fromDate = "", toDate = "" } = {}) => {
        const { results } = await all("operations_day_snapshots", {
          select: "id,operational_date,report_version,policy_json,performance_json",
          and: `(operational_date.gte.${String(fromDate).slice(0, 10)},operational_date.lte.${String(toDate).slice(0, 10)})`,
          report_version: "gte.2",
          order: "operational_date.desc,id.desc",
          limit: "50",
        });
        return results;
      },
      // Weekly and monthly performance (gap 9): for every date in the range, the latest snapshot
      // (highest id) with its performance, and the first close with its creator's name. Never capped
      // below the number of dates: the narrow id read pages through every snapshot of the range,
      // then only one full row per date is read.
      listPerformancePeriodSnapshots: async ({ fromDate = "", toDate = "" } = {}) => {
        const from = String(fromDate).slice(0, 10);
        const to = String(toDate).slice(0, 10);
        const rows = await fetchAll("operations_day_snapshots", {
          select: "id,operational_date,created_at,created_by_user_id,created_by_role",
          and: `(operational_date.gte.${from},operational_date.lte.${to})`,
          order: "operational_date.asc,id.asc",
        });
        const latestByDate = new Map();
        const firstByDate = new Map();
        for (const row of rows) {
          const date = String(row.operational_date).slice(0, 10);
          if (!latestByDate.has(date) || Number(row.id) > Number(latestByDate.get(date).id)) latestByDate.set(date, row);
          const first = firstByDate.get(date);
          if (!first || Date.parse(row.created_at) < Date.parse(first.created_at)) firstByDate.set(date, row);
        }
        const latestIds = [...latestByDate.values()].map((row) => Number(row.id)).filter((id) => Number.isInteger(id) && id > 0);
        const firsts = [...firstByDate.values()];
        const userIds = [...new Set(firsts.map((row) => Number(row.created_by_user_id)).filter((id) => Number.isInteger(id) && id > 0))];
        const [snapshots, users] = await Promise.all([
          latestIds.length
            ? fetchAll("operations_day_snapshots", {
              select: "id,operational_date,report_version,policy_json,performance_json",
              id: `in.(${latestIds.join(",")})`,
              order: "operational_date.asc",
              limit: String(latestIds.length),
            }, latestIds.length)
            : [],
          userIds.length
            ? fetchAll("users", { select: "id,name", id: `in.(${userIds.join(",")})`, limit: String(userIds.length) }, userIds.length)
            : [],
        ]);
        const names = new Map(users.map((user) => [Number(user.id), String(user.name || "")]));
        return {
          snapshots,
          closes: firsts.map((row) => ({ ...row, created_by_name: names.get(Number(row.created_by_user_id)) || "" })),
        };
      },
      // Day-close punctuality (policy v3): the first snapshot of each date in the range and the
      // name of who created it. operations_day_snapshots.created_by_user_id has no foreign key,
      // so the name comes from one narrow users read.
      listDayClosesInRange: async ({ fromDate = "", toDate = "" } = {}) => {
        const { results } = await all("operations_day_snapshots", {
          select: "id,operational_date,created_at,created_by_user_id,created_by_role",
          and: `(operational_date.gte.${String(fromDate).slice(0, 10)},operational_date.lte.${String(toDate).slice(0, 10)})`,
          order: "operational_date.asc,created_at.asc,id.asc",
          limit: "500",
        });
        const firstByDate = new Map();
        for (const row of results || []) {
          const date = String(row.operational_date).slice(0, 10);
          if (!firstByDate.has(date)) firstByDate.set(date, row);
        }
        const firsts = [...firstByDate.values()];
        const userIds = [...new Set(firsts.map((row) => Number(row.created_by_user_id)).filter((id) => Number.isInteger(id) && id > 0))];
        const users = userIds.length
          ? await all("users", { select: "id,name", id: `in.(${userIds.join(",")})`, limit: String(userIds.length) })
          : { results: [] };
        const names = new Map((users.results || []).map((user) => [Number(user.id), String(user.name || "")]));
        return firsts.map((row) => ({ ...row, created_by_name: names.get(Number(row.created_by_user_id)) || "" }));
      },
      // Operations dashboard (2026-12-01 design, section 6): the orders of D (with D's emergencies and
      // completions) and every open order. Narrow columns, archived rows skipped. Two bounded branches
      // so the cap can never drop an order of D: D's rows come first, then open rows newest first.
      listDashboardOrderRows: async ({ operationalDate = "", limit = 5000 } = {}) => {
        const date = String(operationalDate || "").slice(0, 10);
        if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new Error("Dashboard date is required");
        const nextDay = new Date(`${date}T00:00:00Z`);
        nextDay.setUTCDate(nextDay.getUTCDate() + 1);
        const dayStart = `${date}T00:00:00+03:00`;
        const dayEnd = `${nextDay.toISOString().slice(0, 10)}T00:00:00+03:00`;
        const cap = Math.max(1, Math.min(5000, Math.floor(Number(limit) || 5000)));
        const [dayRows, openRows] = await Promise.all([
          fetchAll("service_orders", {
            select: DASHBOARD_ORDER_COLUMNS,
            archived_at: "is.null",
            or: `(scheduled_date.eq.${date},and(scheduled_date.is.null,preferred_date.eq.${date}),and(created_at.gte.${dayStart},created_at.lt.${dayEnd}),and(completed_at.gte.${dayStart},completed_at.lt.${dayEnd}))`,
            order: "id.asc",
            limit: String(cap + 1),
          }, 1000),
          fetchAll("service_orders", {
            select: DASHBOARD_ORDER_COLUMNS,
            archived_at: "is.null",
            status: "not.in.(completed,canceled,cancelled,returned,refunded)",
            order: "id.desc",
            limit: String(cap + 1),
          }, 1000),
        ]);
        const merged = new Map();
        for (const row of [...dayRows, ...openRows]) if (!merged.has(String(row.id))) merged.set(String(row.id), row);
        const rows = [...merged.values()];
        return { rows: rows.slice(0, cap), truncated: dayRows.length > cap || openRows.length > cap || rows.length > cap };
      },
      listRecentOrderMessageTimes: async ({ orderIds = [], since = "" } = {}) => {
        const ids = normalizeIds(orderIds).slice(0, 500);
        if (!ids.length || !Number.isFinite(Date.parse(String(since)))) return [];
        const { results } = await all("order_messages", {
          select: "order_id,created_at",
          order_id: `in.(${ids.join(",")})`,
          created_at: `gte.${new Date(Date.parse(String(since))).toISOString()}`,
          order: "created_at.desc",
          limit: "1000",
        });
        // A full page may hide older messages of other orders: the caller marks its read partial.
        return { messages: results, truncated: results.length >= 1000 };
      },
      listTechnicianTeamRows: async () => fetchAll("technicians", {
        select: "id,name,team_role,manager_technician_id",
        order: "id.asc",
        limit: "2000",
      }),
      readLastSuccessfulSync: async ({ sourceId = "zamil" } = {}) => first("sync_runs", {
        select: "id,started_at,finished_at,updated_at,status",
        source_id: `eq.${String(sourceId || "zamil").replace(/[^a-z0-9_-]/gi, "")}`,
        status: "eq.completed",
        order: "started_at.desc",
      }),
      // Orders whose effective task date falls in the trend window (narrow columns, no archived
      // rows), for the distinct late orders per city.
      listDashboardTrendOrderRows: async ({ fromDate = "", toDate = "", limit = 5000 } = {}) => {
        const from = String(fromDate).slice(0, 10);
        const to = String(toDate).slice(0, 10);
        if (![from, to].every((value) => /^\d{4}-\d{2}-\d{2}$/.test(value))) throw new Error("Trend window is required");
        const afterTo = new Date(`${to}T00:00:00Z`);
        afterTo.setUTCDate(afterTo.getUTCDate() + 1);
        const cap = Math.max(1, Math.min(5000, Math.floor(Number(limit) || 5000)));
        const rows = await fetchAll("service_orders", {
          select: "id,city,status,scheduled_date,preferred_date,created_at,completed_at",
          archived_at: "is.null",
          or: `(and(scheduled_date.gte.${from},scheduled_date.lte.${to}),and(scheduled_date.is.null,preferred_date.gte.${from},preferred_date.lte.${to}),and(scheduled_date.is.null,preferred_date.is.null,created_at.gte.${from}T00:00:00+03:00,created_at.lt.${afterTo.toISOString().slice(0, 10)}T00:00:00+03:00))`,
          order: "id.desc",
          limit: String(cap + 1),
        }, 1000);
        return { rows: rows.slice(0, cap), truncated: rows.length > cap };
      },
      listDashboardTrendSnapshots: async ({ fromDate = "", toDate = "" } = {}) => {
        const { results } = await all("operations_day_snapshots", {
          select: "id,operational_date,created_at,workload:performance_json->workload,summary_json",
          and: `(operational_date.gte.${String(fromDate).slice(0, 10)},operational_date.lte.${String(toDate).slice(0, 10)})`,
          order: "operational_date.desc,id.desc",
          limit: "200",
        });
        return results;
      },
      listEndOfDayActionItems: async ({ onOrBefore = "" } = {}) => {
        const date = String(onOrBefore).slice(0, 10);
        // closed_at is timestamptz; the day is a Riyadh (UTC+3, no DST) operational day.
        const nextDay = new Date(`${date}T00:00:00Z`);
        nextDay.setUTCDate(nextDay.getUTCDate() + 1);
        const dayStart = `${date}T00:00:00+03:00`;
        const dayEnd = `${nextDay.toISOString().slice(0, 10)}T00:00:00+03:00`;
        const { results } = await all("end_of_day_action_items", {
          // manager: the one FK to technicians, so a manager absent from the day's report still has a name.
          select: "id,snapshot_id,operational_date,manager_technician_id,explanation,corrective_action,responsible_person,follow_up_date,status,created_at,closed_at,closing_note,manager:technicians(name)",
          // An older day must not show actions created at a later close (operational_date.lte).
          or: `(and(status.eq.open,operational_date.lte.${date},or(follow_up_date.lte.${date},follow_up_date.is.null)),and(status.eq.done,closed_at.gte.${dayStart},closed_at.lt.${dayEnd}))`,
          order: "follow_up_date.asc.nullslast,id.asc",
          limit: "250",
        });
        return results;
      },
      getEndOfDayActionItem: async ({ id } = {}) => first("end_of_day_action_items", {
        select: "id,snapshot_id,operational_date,manager_technician_id,explanation,corrective_action,responsible_person,follow_up_date,status,created_at,closed_at,closing_note,manager:technicians(name)",
        id: `eq.${Number(id)}`,
      }),
      closeEndOfDayActionItem: async ({ id, note = "", userId = null } = {}) => {
        const { body } = await request("end_of_day_action_items", {
          method: "PATCH",
          params: { id: `eq.${Number(id)}`, status: "eq.open" },
          headers: { Prefer: "return=representation" },
          body: {
            status: "done",
            closed_at: new Date().toISOString(),
            closed_by_user_id: Number(userId) || null,
            closing_note: String(note || "").slice(0, 1000),
          },
        });
        return Array.isArray(body) && body.length ? body[0] : null;
      },
      createEndOfDaySnapshotRow: async (snapshot = {}) => {
        const row = {
          operational_date: snapshot.operationalDate,
          title: snapshot.title,
          summary_json: safeJsonParse(snapshot.summaryJson || "{}"),
          technician_rows_json: safeJsonParse(snapshot.technicianRowsJson || "[]"),
          city_rows_json: safeJsonParse(snapshot.cityRowsJson || "[]"),
          status_rows_json: safeJsonParse(snapshot.statusRowsJson || "[]"),
          attention_orders_json: safeJsonParse(snapshot.attentionOrdersJson || "[]"),
          orders_json: safeJsonParse(snapshot.ordersJson || "[]"),
          created_by_user_id: Number(snapshot.createdByUserId || 0) || null,
          created_by_role: snapshot.createdByRole,
          created_by_email: snapshot.createdByEmail,
        };
        try {
          const { body } = await request("operations_day_snapshots", {
            method: "POST",
            headers: { Prefer: "return=representation" },
            body: row,
          });
          return Array.isArray(body) ? body[0] : body;
        } catch (error) {
          if (!isMissingRelationError(error)) throw error;
          return createEndOfDaySnapshotInFlags(row);
        }
      },
      createEndOfDayPerformanceSnapshot: async (snapshot = {}) => {
        const { body } = await request("rpc/create_end_of_day_performance_snapshot", {
          method: "POST",
          body: {
            p_operational_date: snapshot.operationalDate,
            p_title: snapshot.title,
            p_report_fingerprint: snapshot.reportFingerprint,
            p_idempotency_key: snapshot.idempotencyKey,
            p_summary_json: safeJsonParse(snapshot.summaryJson || "{}"),
            p_technician_rows_json: safeJsonParse(snapshot.technicianRowsJson || "[]"),
            p_city_rows_json: safeJsonParse(snapshot.cityRowsJson || "[]"),
            p_status_rows_json: safeJsonParse(snapshot.statusRowsJson || "[]"),
            p_attention_orders_json: safeJsonParse(snapshot.attentionOrdersJson || "[]"),
            p_orders_json: safeJsonParse(snapshot.ordersJson || "[]"),
            p_performance_json: snapshot.performance || {},
            p_management_actions_json: snapshot.managementActions || [],
            p_policy_json: snapshot.policy || {},
            p_created_by_user_id: Number(snapshot.createdByUserId || 0) || null,
            p_created_by_role: snapshot.createdByRole || "",
            p_created_by_email: snapshot.createdByEmail || "",
            p_request_id: snapshot.requestId || "",
          },
        });
        return body || null;
      },
      listDashboardServiceOrderRows,
      getOperationsSummaryRow,
      listServiceOrderRowsForApi,
      updateOrderStatus: updateOpsioOrderStatus,
      getOrderStatusContext: getOpsioOrderStatusContext,
      completeInternalOrder: async ({ orderId, actorUserId, actorTechnicianId, requestId } = {}) => {
        const { body } = await request("rpc/complete_internal_service_order", {
          method: "POST",
          body: {
            p_order_id: Number(orderId || 0),
            p_actor_user_id: Number(actorUserId || 0),
            p_actor_technician_id: Number(actorTechnicianId || 0),
            p_request_id: String(requestId || "").slice(0, 100),
          },
        });
        const result = body || { outcome: "not_found" };
        if (result.outcome === "completed") {
          result.order = await getServiceOrderRowById(orderId);
        }
        return result;
      },
      createOrder: createCompatibleServiceOrder,
      assignOrder: assignOpsioOrder,
      getTechnicianRowForUser: fetchTechnicianForUser,
      listTeamTechnicianRows: async (managerTechnicianId) => {
        const managerId = Number(managerTechnicianId || 0);
        if (!Number.isInteger(managerId) || managerId <= 0) {
          return { results: [] };
        }
        try {
          const { results } = await all("technicians", {
            select: TECHNICIAN_COLUMNS,
            manager_technician_id: `eq.${String(managerId)}`,
            team_role: "eq.member",
            order: "name.asc",
            limit: "100",
          });
          return { results: results.map((row) => normalizeTechnicianRow(row)) };
        } catch (error) {
          if (!isMissingColumnError(error)) throw error;
          return { results: [] };
        }
      },
      getTechnicianManagerTeamSummary: async (managerUserId) => {
        const userId = Number(managerUserId || 0);
        if (!Number.isInteger(userId) || userId <= 0) return { results: [] };
        const { body } = await request("rpc/get_technician_manager_team_summary", {
          method: "POST",
          body: { p_manager_user_id: userId },
        });
        return { results: Array.isArray(body) ? body : [] };
      },
      getTechnicianWorkspaceSummary: async ({ userId, operationalDate } = {}) => {
        const normalizedUserId = Number(userId || 0);
        if (!Number.isInteger(normalizedUserId) || normalizedUserId <= 0) return {};
        const { body } = await request("rpc/get_technician_workspace_summary", {
          method: "POST",
          body: {
            p_user_id: normalizedUserId,
            p_operational_date: String(operationalDate || "").slice(0, 10),
          },
        });
        return body || {};
      },
      setTechnicianWarehouseReceipt: async ({ orderId, managerUserId, received } = {}) => {
        const { body } = await request("rpc/set_service_order_warehouse_receipt", {
          method: "POST",
          body: {
            p_order_id: Number(orderId || 0),
            p_manager_user_id: Number(managerUserId || 0),
            p_received: Boolean(received),
          },
        });
        return body || null;
      },
      listTechnicianRows: async () => {
        const [technicians, users] = await Promise.all([
          fetchCompatibleTechnicians(),
          fetchAll("users", { select: "id,email", order: "created_at.asc" }),
        ]);
        const usersById = new Map(users.map((user) => [String(user.id), user]));
        return {
          results: technicians.map((row) => ({
            ...row,
            notes: row.notes || "",
            excel_technician_code: row.excel_technician_code || "",
            email: usersById.get(String(row.user_id))?.email || null,
          })),
        };
      },
      listTechnicianImportedExceptionCandidateRows: async () => {
        try {
          const { results } = await all("service_orders", {
            select: SERVICE_ORDER_COLUMNS,
            technician_id: "is.null",
            or:
              "(status.in.(canceled,return_request),return_phase.in.(open,resolved,canceled),zamil_status.ilike.*return request*,zamil_status.ilike.*return requested*,zamil_status.ilike.*return in progress*,zamil_status.ilike.*partially completed*,zamil_status.ilike.*partial*,notes.ilike.*excel status: return request*,notes.ilike.*excel status: partially completed*)",
            order: "id.desc",
            limit: "250",
          });
          return { results };
        } catch (error) {
          if (!isMissingRelationError(error) && !isMissingColumnError(error)) throw error;
          return { results: [] };
        }
      },
      listTechnicianImportedExceptionRows: async ({ matchTokens = [], filters = {}, limit = 100 } = {}) => {
        const tokens = uniqueStringValues((Array.isArray(matchTokens) ? matchTokens : []).flatMap((match) =>
          match && typeof match === "object" ? [match.excelCode, match.techId, match.techCode] : [match]
        )).map((value) => value.toUpperCase()).filter((value) => /^[\p{L}\p{N}._/-]{1,80}$/u.test(value)).slice(0, 100);
        if (!tokens.length) return { results: [], hasMore: false };
        const pageSize = Math.max(1, Math.min(1000, Number(limit) || 100));
        const params = {
          select: SERVICE_ORDER_COLUMNS,
          technician_id: "is.null",
          order: "id.desc",
          limit: String(pageSize),
        };
        const safeFilters = { ...(filters || {}) };
        delete safeFilters.technicianIds;
        delete safeFilters.technicianId;
        applySupabaseServiceOrderFilters(params, safeFilters);
        appendPostgrestBooleanExpression(params,
          `or(${tokens.flatMap((token) => [
            `notes.ilike.${formatPostgrestFilterValue(`*Tech ID: ${token}*`)}`,
            `notes.ilike.${formatPostgrestFilterValue(`*Tech Code: ${token}*`)}`,
          ]).join(",")})`
        );
        appendPostgrestBooleanExpression(params,
          "or(status.in.(canceled,return_request),return_phase.in.(open,resolved,canceled),zamil_status.ilike.*return request*,zamil_status.ilike.*return requested*,zamil_status.ilike.*return in progress*,zamil_status.ilike.*partially completed*,zamil_status.ilike.*partial*,notes.ilike.*excel status: return request*,notes.ilike.*excel status: partially completed*)"
        );
        const { results } = await all("service_orders", params, pageSize);
        return { results: results.slice(0, pageSize), hasMore: false };
      },
      listServiceTimeStandardRows: () =>
        optionalAll("service_time_standards", {
          select: "standard_key,label,ar_label,duration_minutes,sort_order",
          order: "sort_order.asc,standard_key.asc",
        }),
      listInternalAreaClusterRows: () =>
        optionalAll("internal_area_clusters", {
          select: "city,district,area_key,label,ar_label,sort_order",
          order: "sort_order.asc,label.asc,city.asc,district.asc",
        }),
      listServiceOrderPhotoRows: (orderIds = []) => {
        const ids = normalizeIds(orderIds);
        if (!ids.length) {
          return { results: [] };
        }
        return optionalAll("service_order_photos", {
          select: "id,order_id,image_name,image_url,uploaded_by_user_id,created_at",
          order_id: `in.(${ids.join(",")})`,
          order: "id.desc",
        });
      },
      getServiceOrderPhotoRow: async (photoId) => {
        const id = Number(photoId || 0);
        if (!Number.isInteger(id) || id <= 0) {
          return null;
        }
        try {
          const photo = await first("service_order_photos", {
            select: "id,order_id,image_name,image_url,uploaded_by_user_id,created_at",
            id: `eq.${String(id)}`,
          });
          if (!photo) {
            return null;
          }
          const order = await first("service_orders", {
            select: "id,technician_id",
            id: `eq.${String(photo.order_id)}`,
          });
          const technician = order?.technician_id
            ? await first("technicians", {
                select: "id,user_id",
                id: `eq.${String(order.technician_id)}`,
              })
            : null;
          return {
            ...photo,
            technician_user_id: technician?.user_id || null,
          };
        } catch (error) {
          if (!isMissingRelationError(error) && !isMissingColumnError(error)) throw error;
          return null;
        }
      },
    },
    audit: {
      writeLog: async (row = {}) => {
        await request("audit_logs", {
          method: "POST",
          headers: { Prefer: "return=minimal" },
          body: row,
        });
        return { changed: true };
      },
      getSummary: async ({ riyadhToday, recentSince } = {}) => {
        const todayStart = new Date(`${String(riyadhToday).slice(0, 10)}T00:00:00+03:00`);
        const todayEnd = new Date(todayStart);
        todayEnd.setUTCDate(todayEnd.getUTCDate() + 1);
        const commonAuditColumns =
          "id,event_type,actor_user_id,actor_name,actor_email,actor_role,target_type,target_id,target_label,action,before_json,after_json,metadata_json,ip_address,user_agent,created_at";
        const [registered, todayLogins, recentActors, lastLogin, recentActivity] = await Promise.all([
          request("users", {
            params: { select: "id", limit: "1" },
            headers: { Prefer: "count=exact" },
          }),
          request("audit_logs", {
            params: {
              select: "id",
              event_type: "eq.login",
              created_at: `gte.${todayStart.toISOString()}`,
              and: `(created_at.lt.${todayEnd.toISOString()})`,
              limit: "1",
            },
            headers: { Prefer: "count=exact" },
          }),
          fetchAll("audit_logs", {
            select: "actor_user_id,actor_email,actor_name",
            created_at: `gte.${String(recentSince || "")}`,
            order: "id.asc",
          }),
          first("audit_logs", {
            select: commonAuditColumns,
            event_type: "eq.login",
            order: "created_at.desc,id.desc",
          }),
          all("audit_logs", {
            select: commonAuditColumns,
            order: "created_at.desc,id.desc",
            limit: "8",
          }),
        ]);
        const actorKeys = new Set(
          recentActors
            .map((row) => row.actor_user_id ?? row.actor_email ?? row.actor_name ?? "")
            .map((value) => String(value || "").trim())
            .filter(Boolean)
        );
        return {
          registeredUsers: parseSupabaseContentRangeTotal(registered.headers, registered.body?.length || 0),
          todayLogins: parseSupabaseContentRangeTotal(todayLogins.headers, todayLogins.body?.length || 0),
          recentActivityActors: actorKeys.size,
          lastLogin,
          recentActivity: recentActivity.results || [],
        };
      },
      listLogs: async ({ pageSize = 30, offset = 0, eventType = "", targetType = "", q = "" } = {}) => {
        const params = {
          select: "*",
          order: "created_at.desc,id.desc",
          limit: String(pageSize),
          offset: String(offset),
        };
        if (eventType) params.event_type = `eq.${eventType}`;
        if (targetType) params.target_type = `eq.${targetType}`;
        const search = String(q || "").trim().replace(/[,*()]/g, " ").replace(/\s+/g, " ").slice(0, 100);
        if (search) {
          const pattern = `*${search.replace(/\\/g, "\\\\").replace(/"/g, '\\"')}*`;
          params.or = `(${[
            "actor_name",
            "actor_email",
            "target_id",
            "target_label",
            "action",
            "event_type",
          ].map((column) => `${column}.ilike.${pattern}`).join(",")})`;
        }
        const { body, headers } = await request("audit_logs", {
          params,
          headers: { Prefer: "count=exact" },
        });
        const results = Array.isArray(body) ? body : [];
        return {
          results,
          total: parseSupabaseContentRangeTotal(headers, results.length),
        };
      },
      getActorUser: (userId) =>
        first("users", {
          select: "id,name,email,role",
          id: `eq.${Number(userId || 0)}`,
        }),
    },
    notifications: {
      getOrderPushReference: ({ orderId }) => first("service_orders", {
        select: "external_order_id,request_number",
        id: `eq.${Number(orderId)}`,
      }),
      createRow: async ({ userId, title, body, kind, relatedOrderId, targetRole } = {}) => {
        const { body: created } = await request("rpc/create_operational_notification", {
          method: "POST",
          body: {
            p_user_id: Number(userId || 0),
            p_title: title,
            p_body: body,
            p_kind: kind,
            p_related_order_id: relatedOrderId ? Number(relatedOrderId) : null,
            p_target_role: String(targetRole || "").trim(),
          },
        });
        return { lastRowId: created?.notificationId || null, outboxId: created?.outboxId || null };
      },
      listActiveUsersByRoles: async ({ roles = [] } = {}) => {
        const normalizedRoles = Array.from(new Set(roles.map((role) => String(role || "").trim()).filter(Boolean)));
        if (!normalizedRoles.length) return { results: [] };
        const roleRows = await fetchAll("user_workspace_roles", {
          select: "user_id,role",
          role: `in.(${normalizedRoles.map(formatPostgrestInValue).join(",")})`,
        });
        const userIds = normalizeIds(roleRows.map((row) => row.user_id));
        const activeUsers = userIds.length
          ? await fetchAll("users", {
              select: "id,role,status",
              id: `in.(${userIds.join(",")})`,
              status: "eq.active",
            })
          : [];
        const activeIds = new Set(activeUsers.map((row) => String(row.id)));
        const results = roleRows
          .filter((row) => activeIds.has(String(row.user_id)))
          .map((row) => ({ id: Number(row.user_id), target_role: row.role }));
        if (results.length) return { results };
        const fallbackUsers = await fetchAll("users", {
          select: "id,role",
          status: "eq.active",
          role: `in.(${normalizedRoles.map(formatPostgrestInValue).join(",")})`,
        });
        return { results: fallbackUsers.map((row) => ({ id: Number(row.id), target_role: row.role })) };
      },
      getOperationsRemainingSummary: async ({ targetDate } = {}) => {
        const rows = await fetchAll("service_orders", {
          select: "ac_count,status,scheduled_date,preferred_date,created_at",
          status: "not.in.(completed,canceled)",
          or: buildSupabaseTaskDateOrFilter([targetDate]),
        });
        return summarizeTaskRows(rows, targetDate);
      },
      getTechnicianTaskSummary: async ({ technicianId, today, tomorrow } = {}) => {
        const rows = await fetchAll("service_orders", {
          select: "ac_count,status,scheduled_date,preferred_date,created_at",
          technician_id: `eq.${Number(technicianId || 0)}`,
          status: "not.in.(completed,canceled)",
          or: buildSupabaseTaskDateOrFilter([today, tomorrow]),
        });
        const todaySummary = summarizeTaskRows(rows, today);
        const tomorrowSummary = summarizeTaskRows(rows, tomorrow);
        return {
          today,
          tomorrow,
          todayOrders: todaySummary.remainingOrders,
          todayDevices: todaySummary.remainingDevices,
          tomorrowOrders: tomorrowSummary.remainingOrders,
          tomorrowDevices: tomorrowSummary.remainingDevices,
        };
      },
      upsertPushSubscription: ({ endpoint, p256dh, auth, userId } = {}) =>
        request("push_subscriptions", {
          method: "POST",
          params: { on_conflict: "endpoint" },
          headers: { Prefer: "resolution=merge-duplicates,return=minimal" },
          body: { endpoint, p256dh, auth, user_id: userId ? Number(userId) : null },
        }),
      listPushSubscriptions: async ({ userId = null } = {}) => {
        const params = { select: "id,endpoint,p256dh,auth,user_id", order: "id.asc" };
        if (userId) params.user_id = `eq.${Number(userId)}`;
        const rows = await fetchAll("push_subscriptions", params);
        if (!userId || !rows.length) return { results: rows };
        const user = await first("users", {
          select: "id,role",
          id: `eq.${Number(userId)}`,
        });
        return { results: rows.map((row) => ({ ...row, role: user?.role || "" })) };
      },
      deletePushSubscription: ({ id } = {}) =>
        request("push_subscriptions", {
          method: "DELETE",
          params: { id: `eq.${Number(id || 0)}` },
          headers: { Prefer: "return=minimal" },
        }),
      listRowsForUser: async ({ userId, role, sinceId = 0 } = {}) => {
        const scope = {
          select: "id,title,body,kind,related_order_id,is_read,created_at,target_role",
          user_id: `eq.${Number(userId || 0)}`,
          or: `(target_role.eq.${formatPostgrestFilterValue(role)},target_role.eq."")`,
          order: "id.desc",
          limit: "40",
          ...(Number(sinceId) > 0 ? { id: `gt.${Number(sinceId)}` } : {}),
        };
        const [recent, urgent] = await Promise.all([
          all("notifications", scope),
          role === "operations_manager" ? all("notifications", {
            ...scope, kind: "eq.new_order_today", is_read: "eq.false",
          }) : Promise.resolve({ results: [] }),
        ]);
        const byId = new Map();
        for (const row of [...urgent.results, ...recent.results]) {
          byId.set(String(row.id), row);
        }
        return {
          results: filterNotificationRows([...byId.values()], role, sinceId),
        };
      },
      getUnreadCountForUser: async ({ userId, role } = {}) => {
        const { results } = await all("notifications", {
          select: "id,is_read,target_role",
          user_id: `eq.${Number(userId || 0)}`,
          is_read: "eq.false",
          limit: "1000",
        });
        return { unread_count: filterNotificationRows(results, role, 0).length };
      },
      markReadForUser: async ({ notificationId, userId, role } = {}) => {
        const { results } = await all("notifications", {
          select: "id,target_role",
          id: `eq.${Number(notificationId || 0)}`,
          user_id: `eq.${Number(userId || 0)}`,
          limit: "1",
        });
        const allowed = filterNotificationRows(results, role, 0);
        if (!allowed.length) return { changed: false };
        await request("notifications", {
          method: "PATCH",
          params: {
            id: `eq.${Number(notificationId || 0)}`,
            user_id: `eq.${Number(userId || 0)}`,
          },
          headers: { Prefer: "return=minimal" },
          body: { is_read: true },
        });
        return { changed: true };
      },
      markAllReadForUser: async ({ userId, role } = {}) => {
        const { results } = await all("notifications", {
          select: "id,target_role",
          user_id: `eq.${Number(userId || 0)}`,
          is_read: "eq.false",
          limit: "1000",
        });
        const ids = filterNotificationRows(results, role, 0).map((row) => Number(row.id)).filter(Number.isInteger);
        if (!ids.length) return { changed: false };
        await request("notifications", {
          method: "PATCH",
          params: {
            id: `in.(${ids.join(",")})`,
            user_id: `eq.${Number(userId || 0)}`,
          },
          headers: { Prefer: "return=minimal" },
          body: { is_read: true },
        });
        return { changed: true };
      },
      upsertFcmDeviceToken: ({ token, userId, role, installationId } = {}) =>
        request("fcm_device_tokens", {
          method: "POST",
          params: { on_conflict: "token" },
          headers: { Prefer: "resolution=merge-duplicates,return=minimal" },
          body: {
            token,
            user_id: Number(userId || 0),
            workspace_role: role,
            installation_id: installationId,
            platform: "android",
            enabled: true,
            updated_at: new Date().toISOString(),
          },
        }),
      listFcmDeviceTokensForUser: async ({ userId, role } = {}) => {
        const { results } = await all("fcm_device_tokens", {
          select: "token,workspace_role",
          user_id: `eq.${Number(userId || 0)}`,
          enabled: "eq.true",
          limit: "20",
        });
        return {
          results: (results || []).filter((row) => !role || !row.workspace_role || row.workspace_role === role),
        };
      },
      disableFcmDeviceToken: ({ token } = {}) =>
        request("fcm_device_tokens", {
          method: "PATCH",
          params: { token: `eq.${token}` },
          headers: { Prefer: "return=minimal" },
          body: { enabled: false, updated_at: new Date().toISOString() },
        }),
    },
  };
}

export function createSupabaseSqlCompatBinding(env = {}) {
  let adapter = null;
  const getAdapter = () => {
    adapter ||= createSupabaseDatabaseAdapter(env);
    return adapter;
  };

  class Statement {
    constructor(sql, values = []) { this.sql = sql; this.values = values; }
    bind(...values) { return new Statement(this.sql, values); }
    async execute() {
      const query = translateSql(bindSql(this.sql, this.values));
      const { body } = await getAdapter().requestRpc("execute_compat", { query });
      const result = body || { results: [], meta: { changes: 0 } };
      const rows = Array.isArray(result.results) ? result.results : [];
      const firstId = rows.find((row) => row && row.id !== undefined)?.id;
      return {
        ...result,
        meta: {
          ...(result.meta || {}),
          last_row_id: result.meta?.last_row_id || firstId || 0,
        },
      };
    }
    async first(column) {
      const result = await this.execute();
      const row = result.results?.[0] ?? null;
      return column && row ? row[column] : row;
    }
    async all() { return this.execute(); }
    async run() { return this.execute(); }
    async raw() {
      const result = await this.execute();
      return (result.results || []).map((row) => Object.values(row));
    }
  }

  return {
    prepare(sql) { return new Statement(sql); },
    async batch(statements) { return Promise.all(statements.map((statement) => statement.execute())); },
    async exec(sql) { return new Statement(sql).execute(); },
  };
}

function bindSql(sql, values) {
  let index = 0;
  const bound = String(sql).replace(/\?(?:\d+)?/g, () => {
    if (index >= values.length) throw new Error("Missing SQL binding");
    return sqlLiteral(values[index++]);
  });
  if (index !== values.length) throw new Error("Unused SQL binding");
  return bound;
}

function sqlLiteral(value) {
  if (value === null || value === undefined) return "null";
  if (typeof value === "boolean") return value ? "true" : "false";
  if (typeof value === "number") {
    if (!Number.isFinite(value)) throw new Error("Invalid numeric SQL binding");
    return String(value);
  }
  return `'${String(value).replaceAll("'", "''")}'`;
}

export function translateSql(sql) {
  let result = String(sql)
    .replace(/\bdatetime\s*\(\s*'now'\s*,\s*'([+-])(\d+)\s+(minute|minutes|hour|hours|day|days)'\s*\)/gi, (_match, sign, amount, unit) => {
      const operator = sign === "-" ? "-" : "+";
      return `(current_timestamp ${operator} interval '${Number(amount)} ${String(unit).toLowerCase()}')`;
    })
    .replace(/\bdatetime\s*\(\s*([a-zA-Z_][\w.]*)\s*,\s*'([+-])(\d+)\s+(minute|minutes|hour|hours|day|days)'\s*\)/gi, (_match, column, sign, amount, unit) => {
      const operator = sign === "-" ? "-" : "+";
      return `((${column})::timestamptz ${operator} interval '${Number(amount)} ${String(unit).toLowerCase()}')`;
    })
    .replace(/\bdatetime\s*\(\s*'now'\s*\)/gi, "current_timestamp")
    .replace(/\bdatetime\s*\(\s*([a-zA-Z_][\w.]*)\s*\)/gi, "(($1)::timestamptz)")
    .replace(/\bdate\s*\(\s*'now'\s*\)/gi, "current_date")
    .replace(/\s+collate\s+nocase\b/gi, "")
    .replace(/\binsert\s+or\s+ignore\s+into\b/i, "insert into");
  result = addReturningIdToInsert(result);
  if (/^\s*insert\s+or\s+ignore\s+/i.test(sql) && !/\bon\s+conflict\b/i.test(result)) {
    result = `${result.trim().replace(/;$/, "")} on conflict do nothing`;
  }
  return result;
}

function addReturningIdToInsert(sql) {
  const text = String(sql || "").trim();
  if (!/^\s*insert\s+into\b/i.test(text) || /\breturning\b/i.test(text)) {
    return sql;
  }
  const match = text.match(/^\s*insert\s+into\s+["']?([a-zA-Z_][\w]*)["']?/i);
  const table = String(match?.[1] || "").toLowerCase();
  const tablesWithGeneratedId = new Set([
    "users",
    "products",
    "bookings",
    "reviews",
    "technicians",
    "internal_area_clusters",
    "service_orders",
    "service_order_photos",
    "notifications",
    "push_subscriptions",
    "whatsapp_messages",
  ]);
  if (!tablesWithGeneratedId.has(table)) {
    return sql;
  }
  return `${text.replace(/;$/, "")} returning id`;
}

function safeJsonParse(text) {
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}

function customerEngagementProviderContractError() {
  const error = new Error("Customer engagement provider contract is invalid");
  error.code = "CUSTOMER_ENGAGEMENT_PROVIDER_CONTRACT_INVALID";
  return error;
}

function isMissingRelationError(error) {
  return /relation .* does not exist|could not find the table|schema cache/i.test(String(error?.message || error || ""));
}

function isMissingColumnError(error) {
  return /column .* does not exist|could not find the .* column|schema cache/i.test(String(error?.message || error || ""));
}

function shouldRetrySupabaseKey(message, status) {
  const text = String(message || "").toLowerCase();
  return (
    [401, 403, 404].includes(Number(status)) ||
    text.includes("schema cache") ||
    text.includes("could not find the function") ||
    text.includes("permission denied") ||
    text.includes("invalid api key")
  );
}

function mapOpsioOrderToServiceOrder(row = {}) {
  const relation = Array.isArray(row.order_status) ? row.order_status[0] : row.order_status;
  const metadata = row.metadata && typeof row.metadata === "object" ? row.metadata : {};
  const appointment = String(row.appointment_at || "");
  const externalStatus = String(row.external_status || "").trim().toLowerCase();
  const relationStatus = String(relation?.code || "").trim().toLowerCase();
  const status = isSuspendedOpsioMetadata(metadata)
    ? "suspended"
    : normalizeOpsioStatus(relationStatus || externalStatus);
  return {
    id: row.id,
    customer_name: row.customer_name || "",
    request_number: row.order_number || metadata.so_id || "",
    phone: row.customer_phone || "",
    secondary_phone: String(metadata.secondary_phone || ""),
    whatsapp_phone: String(metadata.whatsapp_phone || row.customer_phone || ""),
    district: String(metadata.district || ""),
    city: row.city || "",
    address: String(metadata.address || ""),
    address_text: String(metadata.address_text || metadata.address || ""),
    landmark: String(metadata.landmark || ""),
    map_link: String(metadata.map_link || ""),
    ac_type: row.device_type || "",
    service_category: row.service_type || "",
    standard_duration_minutes: Number(metadata.standard_duration_minutes || 0),
    work_started_at: metadata.work_started_at || null,
    completion_note: String(metadata.completion_note || ""),
    delay_reason: String(metadata.delay_reason || ""),
    delay_note: String(metadata.delay_note || ""),
    work_type: row.service_type || "",
    ac_count: Number(row.device_count || 0),
    status,
    priority: Number(row.priority || 0),
    delivery_type: String(metadata.delivery_type || "none"),
    preferred_date: String(metadata.preferred_date || ""),
    preferred_time: String(metadata.preferred_time || ""),
    scheduled_date: appointment ? appointment.slice(0, 10) : "",
    scheduled_time: appointment.includes("T") ? appointment.slice(11, 16) : "",
    coordination_note: String(metadata.coordination_note || ""),
    source: row.source || "opsio",
    closure_policy: String(metadata.closure_policy || "provider_otp"),
    provider_id: String(metadata.provider_id || ""),
    import_source: String(metadata.import_source || row.source || "opsio"),
    external_order_id: String(metadata.external_order_id || metadata.so_id || row.order_number || ""),
    external_work_order_id: String(metadata.external_work_order_id || metadata.wo_id || ""),
    notes: row.notes || "",
    customer_action: String(metadata.customer_action || ""),
    reschedule_reason: String(metadata.reschedule_reason || ""),
    cancellation_reason: String(metadata.cancellation_reason || ""),
    canceled_at: metadata.canceled_at || null,
    completed_at: metadata.completed_at || null,
    approval_status: String(metadata.approval_status || ""),
    proof_status: String(metadata.proof_status || ""),
    approved_at: metadata.approved_at || null,
    approved_by: metadata.approved_by || null,
    client_signature: String(metadata.client_signature || ""),
    zamil_closure_status: String(metadata.zamil_closure_status || ""),
    zamil_close_requested_at: metadata.zamil_close_requested_at || null,
    zamil_otp_code: String(metadata.zamil_otp_code || ""),
    zamil_otp_submitted_at: metadata.zamil_otp_submitted_at || null,
    zamil_closed_at: metadata.zamil_closed_at || null,
    suspension_reason: String(metadata.suspension_reason || ""),
    suspension_note: String(metadata.suspension_note || ""),
    suspended_at: metadata.suspended_at || null,
    exception_status: String(metadata.exception_status || ""),
    audit_log_json: Array.isArray(metadata.audit_log) ? metadata.audit_log : [],
    copper_meters: Number(metadata.copper_meters || 0),
    base_included: Boolean(metadata.base_included),
    extras_total: Number(metadata.extras_total || 0),
    service_items_json: Array.isArray(metadata.service_items) ? metadata.service_items : [],
    created_at: row.created_at,
    updated_at: row.updated_at,
    technician_id: row.current_technician_id || null,
    zamil_status: String(metadata.zamil_status || ""),
    return_phase: String(metadata.return_phase || "none"),
    return_started_at: String(metadata.return_started_at || ""),
    return_deadline: String(metadata.return_deadline || ""),
    return_source: String(metadata.return_source || ""),
    warehouse_received_at: metadata.warehouse_received_at || null,
    warehouse_received_by_user_id: metadata.warehouse_received_by_user_id || null,
  };
}

function normalizeOpsioStatus(value) {
  const status = String(value || "pending").toLowerCase();
  if (status.includes("check shipment") || status.includes("shipment check") || status.includes("warehouse")) return "pending";
  if (["new", "pending"].includes(status)) return "pending";
  if (["completed", "done", "closed"].includes(status)) return "completed";
  if (["cancelled", "canceled"].includes(status)) return "canceled";
  if (["assigned", "scheduled", "confirmed"].includes(status)) return "scheduled";
  if (["in_progress", "on_the_way", "in_transit"].includes(status)) return "in_transit";
  if (["return", "return_request"].includes(status)) return "return_request";
  return "pending";
}

function isSuspendedOpsioMetadata(metadata) {
  if (!metadata || typeof metadata !== "object") return false;
  const exceptionStatus = String(metadata.exception_status || "").trim().toLowerCase();
  return Boolean(metadata.suspended_at) && ["open", "rescheduled"].includes(exceptionStatus);
}

function normalizeServiceOrderStatus(value) {
  const normalized = String(value || "pending").trim().toLowerCase();
  if (isZamilAwaitingOtpStatus(normalized)) return "in_transit";
  if (normalized.includes("check shipment") || normalized.includes("shipment check") || normalized.includes("warehouse")) {
    return "pending";
  }
  if (["canceled", "cancelled"].includes(normalized) || normalized.includes("cancel") || normalized.includes("ملغي")) {
    return "canceled";
  }
  if (
    normalized.includes("return") ||
    normalized.includes("refund") ||
    normalized.includes("إرجاع") ||
    normalized.includes("ارجاع") ||
    normalized.includes("مرتجع") ||
    normalized.includes("استرجاع")
  ) {
    return "return_request";
  }
  if (isZamilUncompletedStatus(normalized)) return "pending";
  if (
    ["completed", "done", "closed", "installed", "delivered"].includes(normalized) ||
    normalized.includes("completed") ||
    normalized.includes("closed") ||
    normalized.includes("installed") ||
    normalized.includes("delivered") ||
    normalized.includes("مكتمل") ||
    normalized.includes("مغلق") ||
    normalized.includes("منجز")
  ) {
    return "completed";
  }
  if (["in_transit", "in transit", "in_progress", "in progress", "out for delivery", "picked up"].includes(normalized)) {
    return "in_transit";
  }
  if (["scheduled", "assigned", "ready to pickup", "pick up requested", "rescheduled", "shipped"].includes(normalized)) {
    return "scheduled";
  }
  return "pending";
}

function normalizeSaudiPhoneNumber(value) {
  const digits = String(value || "")
    .replace(/[٠-٩]/g, (digit) => String("٠١٢٣٤٥٦٧٨٩".indexOf(digit)))
    .replace(/[۰-۹]/g, (digit) => String("۰۱۲۳۴۵۶۷۸۹".indexOf(digit)))
    .replace(/\D/g, "")
    .replace(/^00/, "");
  if (!digits) return "";
  if (digits.startsWith("966")) return `0${digits.slice(3).replace(/^0/, "")}`;
  if (digits.startsWith("5") && digits.length === 9) return `0${digits}`;
  if (digits.startsWith("0")) return digits;
  return digits.length === 9 ? `0${digits}` : digits;
}

function toOpsioStatus(value) {
  const status = String(value || "").trim().toLowerCase();
  if (status === "completed") return "completed";
  if (status === "canceled") return "cancelled";
  if (status === "scheduled") return "assigned";
  if (status === "in_transit") return "in_progress";
  if (status === "return_request") return "return";
  return "new";
}

function normalizeIds(values = []) {
  return Array.from(
    new Set((values || []).map((id) => Number(id)).filter((id) => Number.isInteger(id) && id > 0))
  );
}

function buildSupabaseTaskDateOrFilter(values = []) {
  const conditions = [];
  for (const value of values) {
    const date = String(value || "").slice(0, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) continue;
    const nextDate = new Date(`${date}T00:00:00.000Z`);
    nextDate.setUTCDate(nextDate.getUTCDate() + 1);
    conditions.push(
      `scheduled_date.eq.${date}`,
      `and(scheduled_date.is.null,preferred_date.eq.${date})`,
      `and(scheduled_date.is.null,preferred_date.is.null,created_at.gte.${date}T00:00:00.000Z,created_at.lt.${nextDate.toISOString()})`
    );
  }
  return `(${conditions.join(",")})`;
}

function summarizeTaskRows(rows = [], targetDate = "") {
  const date = String(targetDate || "").slice(0, 10);
  const matching = rows.filter((row) => {
    const taskDate = String(row.scheduled_date || row.preferred_date || row.created_at || "").slice(0, 10);
    return taskDate === date && !["completed", "canceled"].includes(String(row.status || ""));
  });
  return {
    date,
    remainingOrders: matching.length,
    remainingDevices: matching.reduce((sum, row) => sum + Number(row.ac_count || 0), 0),
  };
}

function filterNotificationRows(rows = [], role = "", sinceId = 0) {
  const roleText = String(role || "");
  const minId = Number(sinceId || 0);
  return (rows || []).filter((row) => {
    const targetRole = String(row.target_role || "");
    return Number(row.id || 0) > minId && (!targetRole || targetRole === roleText);
  });
}

function filterServiceOrders(rows = [], filters = {}) {
  return (rows || []).filter((row) => {
    if (filters.archive === 'only' ? !row.archived_at : Boolean(row.archived_at)) return false;
    if (filters.status) {
      const statuses = String(filters.status)
        .split(",")
        .map((item) => item.trim())
        .filter(Boolean);
      if (statuses.length && !statuses.includes(String(row.status || ""))) {
        return false;
      }
    }
    const cityValues = Array.isArray(filters.cityValues) && filters.cityValues.length
      ? uniqueStringValues(filters.cityValues.flatMap((city) => getSupabaseCityFilterValues(city)))
      : filters.city ? getSupabaseCityFilterValues(filters.city) : [];
    const rowCityKey = normalizeSupabaseCityKey(row.city_code || row.city);
    if (cityValues.length && !cityValues.some((city) =>
      normalizeSupabaseCityKey(city) === rowCityKey
      || normalizeSupabaseCityText(row.city) === normalizeSupabaseCityText(city)
    )) {
      return false;
    }
    if (filters.source && String(row.source || "").toLowerCase() !== String(filters.source).toLowerCase()) {
      return false;
    }
    const technicianIds = Array.isArray(filters.technicianIds) ? normalizeIds(filters.technicianIds) : [];
    if (technicianIds.length) {
      if (!technicianIds.includes(Number(row.technician_id || 0))) return false;
    } else if (filters.technicianId) {
      if (filters.technicianId === "unassigned") {
        if (Number(row.technician_id || 0) > 0) return false;
      } else if (Number(row.technician_id || 0) !== Number(filters.technicianId)) return false;
    }
    const acTypes = Array.isArray(filters.acTypes)
      ? uniqueStringValues(filters.acTypes).map((value) => value.toLowerCase())
      : [];
    if (acTypes.length && !acTypes.includes(String(row.ac_type || "").trim().toLowerCase())) return false;
    if (filters.warehouseReceipt === "received" && !row.warehouse_received_at) return false;
    if (filters.warehouseReceipt === "not_received" && row.warehouse_received_at) return false;
    const taskDate = getServiceOrderTaskDate(row);
    if (filters.dateFrom && taskDate < String(filters.dateFrom).slice(0, 10)) {
      return false;
    }
    if (filters.dateTo && taskDate > String(filters.dateTo).slice(0, 10)) {
      return false;
    }
    if (filters.search) {
      const needle = String(filters.search).toLowerCase();
      const haystack = [
        row.request_number,
        row.external_order_id,
        row.external_work_order_id,
        row.customer_name,
        row.phone,
        row.secondary_phone,
        row.whatsapp_phone,
      ]
        .map((value) => String(value || "").toLowerCase())
        .filter(Boolean);
      if (!haystack.some((value) => value.startsWith(needle))) {
        return false;
      }
    }
    if (filters.slaRisk) {
      const status = String(row.status || "").toLowerCase();
      const notes = String(row.notes || "").toLowerCase();
      if (!["delayed", "suspended"].includes(status) && !/completed exceed sla:\s*yes/.test(notes)) return false;
    }
    return true;
  });
}

const SUPABASE_CITY_OPTIONS = [
  { key: "riyadh", ar: "الرياض", en: "Riyadh", aliases: ["r", "riy", "riyadh", "الرياض"] },
  { key: "al_kharj", ar: "الخرج", en: "Al Kharj", aliases: ["kharj", "al kharj", "al_kharj", "الخرج"] },
  { key: "jeddah", ar: "جدة", en: "Jeddah", aliases: ["j", "jd", "jed", "jeddah", "جدة", "جده"] },
  { key: "makkah", ar: "مكة", en: "Makkah", aliases: ["m", "makkah", "mecca", "مكة"] },
  { key: "madinah", ar: "المدينة المنورة", en: "Madinah", aliases: ["md", "madinah", "medina", "المدينة", "المدينة المنورة"] },
  { key: "taif", ar: "الطائف", en: "Taif", aliases: ["taif", "الطائف"] },
  { key: "yanbu", ar: "ينبع", en: "Yanbu", aliases: ["yan", "yanbu", "ينبع"] },
  { key: "rabigh", ar: "رابغ", en: "Rabigh", aliases: ["rabigh", "رابغ"] },
  { key: "al_ula", ar: "العلا", en: "Al Ula", aliases: ["ula", "al ula", "al_ula", "العلا"] },
  { key: "dammam", ar: "الدمام", en: "Dammam", aliases: ["d", "dammam", "الدمام"] },
  { key: "khobar", ar: "الخبر", en: "Khobar", aliases: ["kh", "khf", "khobar", "الخبر"] },
  { key: "dhahran", ar: "الظهران", en: "Dhahran", aliases: ["dh", "dhahran", "الظهران"] },
  { key: "hofuf", ar: "الأحساء", en: "Al Ahsa", aliases: ["h", "a", "ahsa", "al ahsa", "al-ahsa", "alahsa", "hassa", "al hassa", "al-hassa", "alhassa", "hofuf", "al hofuf", "al-hofuf", "الاحساء", "الأحساء", "الهفوف"] },
  { key: "qatif", ar: "القطيف", en: "Qatif", aliases: ["q", "qatif", "القطيف"] },
  { key: "jubail", ar: "الجبيل", en: "Jubail", aliases: ["jubail", "الجبيل"] },
  { key: "hafr_al_batin", ar: "حفر الباطن", en: "Hafar Al Batin", aliases: ["hafr", "hafr al batin", "hafr_al_batin", "حفر الباطن"] },
  { key: "khafji", ar: "الخفجي", en: "Khafji", aliases: ["khafji", "الخفجي"] },
  { key: "bqaiq", ar: "بقيق", en: "Bqaiq", aliases: ["b", "bqaiq", "buqayq", "buqyq", "بقيق"] },
  { key: "ras_tanura", ar: "رأس تنورة", en: "Ras Tanura", aliases: ["rs", "ras", "ras_tanura", "ras tanura", "ras tanurah", "rastanura", "راس تنورة", "رأس تنورة", "رأس تنوره"] },
  { key: "abha", ar: "أبها", en: "Abha", aliases: ["abha", "أبها"] },
  { key: "khamis_mushait", ar: "خميس مشيط", en: "Khamis Mushait", aliases: ["km", "khamis", "khamis mushait", "khamis_mushait", "خميس مشيط"] },
  { key: "najran", ar: "نجران", en: "Najran", aliases: ["najran", "نجران"] },
  { key: "jazan", ar: "جازان", en: "Jazan", aliases: ["g", "jazan", "جازان"] },
  { key: "abu_arish", ar: "أبو عريش", en: "Abu Arish", aliases: ["abu_arish", "abu arish", "abuarish", "أبو عريش"] },
  { key: "sabya", ar: "صبيا", en: "Sabya", aliases: ["sabya", "صبيا"] },
  { key: "bisha", ar: "بيشة", en: "Bisha", aliases: ["bisha", "بيشة"] },
  { key: "al_baha", ar: "الباحة", en: "Al Baha", aliases: ["baha", "al baha", "al_baha", "الباحة"] },
  { key: "buraidah", ar: "بريدة", en: "Buraidah", aliases: ["bur", "br", "buraidah", "buraida", "buraydah", "بريدة"] },
  { key: "unaizah", ar: "عنيزة", en: "Unaizah", aliases: ["unaizah", "unaiza", "عنيزة"] },
  { key: "qassim", ar: "القصيم", en: "Qassim", aliases: ["qas", "qassim", "القصيم"] },
  { key: "hail", ar: "حائل", en: "Hail", aliases: ["hail", "حائل"] },
  { key: "tabuk", ar: "تبوك", en: "Tabuk", aliases: ["tabuk", "تبوك"] },
  { key: "sakaka", ar: "سكاكا", en: "Sakaka", aliases: ["sakaka", "سكاكا"] },
  { key: "arar", ar: "عرعر", en: "Arar", aliases: ["arar", "عرعر"] },
  { key: "qurayyat", ar: "القريات", en: "Qurayyat", aliases: ["qurayyat", "القريات"] },
];

const SUPABASE_CITY_LOOKUP = new Map(
  SUPABASE_CITY_OPTIONS.flatMap((item) =>
    [item.key, item.ar, item.en, ...(item.aliases || [])]
      .flatMap((alias) => [String(alias || "").trim().toLowerCase(), normalizeSupabaseCityText(alias)])
      .filter(Boolean)
      .map((alias) => [alias, item.key])
  )
);

function normalizeSupabaseCityText(value) {
  return normalizeTechnicianCoverageAlias(String(value || "").trim().toLowerCase().replace(/[_-]+/g, " ").replace(/\s+/g, " "));
}

function normalizeSupabaseCityKey(value) {
  const normalized = normalizeSupabaseCityText(value);
  return SUPABASE_CITY_LOOKUP.get(normalized) || SUPABASE_CITY_LOOKUP.get(String(value || "").trim().toLowerCase()) || normalized;
}

function getSupabaseCityFilterValues(value) {
  const cityKey = normalizeSupabaseCityKey(value);
  const option = SUPABASE_CITY_OPTIONS.find((item) => item.key === cityKey);
  const values = option ? [option.ar, option.en, option.key, ...(option.aliases || [])] : [String(value || "").trim()];
  return Array.from(new Set(values.map((item) => String(item || "").trim()).filter(Boolean)));
}

function formatPostgrestInValue(value) {
  return `"${String(value || "").replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`;
}

function formatPostgrestFilterValue(value) {
  return formatPostgrestInValue(value);
}

function uniqueStringValues(values = []) {
  return Array.from(new Set((Array.isArray(values) ? values : [])
    .map((value) => String(value || "").trim())
    .filter(Boolean)));
}

function normalizeOperationsAnalytics(value) {
  const analytics = value && typeof value === "object" && !Array.isArray(value) ? value : {};
  const totals = analytics.totals && typeof analytics.totals === "object" && !Array.isArray(analytics.totals)
    ? analytics.totals
    : {};
  const count = (number) => Math.max(0, Number(number) || 0);
  return {
    totals: {
      orders: count(totals.orders), devices: count(totals.devices), completed: count(totals.completed),
      canceled: count(totals.canceled), unassigned: count(totals.unassigned), slaRisk: count(totals.slaRisk),
    },
    byStatus: Array.isArray(analytics.byStatus) ? analytics.byStatus : [],
    byDate: Array.isArray(analytics.byDate) ? analytics.byDate : [],
    byTechnician: Array.isArray(analytics.byTechnician) ? analytics.byTechnician : [],
    byArea: Array.isArray(analytics.byArea) ? analytics.byArea : [],
    updatedAt: analytics.updatedAt || null,
  };
}

function getServiceOrderSortValue(row, sortBy) {
  if (sortBy === "id") return Number(row.id || 0);
  if (sortBy === "createdAt") return String(row.created_at || "");
  if (sortBy === "updatedAt") return String(row.updated_at || "");
  if (sortBy === "status") return String(row.status || "");
  if (sortBy === "city") return String(row.city || "");
  if (sortBy === "customerName") return String(row.customer_name || "");
  return normalizeEffectiveTaskDateSortValue(
    row.scheduled_date || row.preferred_date || row.created_at,
    row.scheduled_date ? "scheduled_date" : row.preferred_date ? "preferred_date" : "created_at"
  );
}

function normalizeEffectiveTaskDateSortValue(value, column) {
  const text = String(value || "").trim();
  if (!text) return "";
  if (column !== "created_at") return `${text.slice(0, 10)}T00:00:00.000Z`;
  const timestamp = new Date(text);
  return Number.isNaN(timestamp.getTime()) ? text : timestamp.toISOString();
}

function withEffectiveTaskDateCursorValue(row, column) {
  return { ...row, operations_cursor_value: normalizeEffectiveTaskDateSortValue(row?.[column], column) };
}

function withServiceOrderCursorValue(row, sort = {}) {
  if ((sort.by || "scheduledDate") !== "scheduledDate") return row;
  const column = row.scheduled_date ? "scheduled_date" : row.preferred_date ? "preferred_date" : "created_at";
  return withEffectiveTaskDateCursorValue(row, column);
}

function sortRowsByCursorValue(rows = [], direction = "desc") {
  const multiplier = direction === "asc" ? 1 : -1;
  return [...rows].sort((left, right) => {
    const leftValue = String(left.operations_cursor_value || "");
    const rightValue = String(right.operations_cursor_value || "");
    if (leftValue < rightValue) return -1 * multiplier;
    if (leftValue > rightValue) return multiplier;
    return (Number(left.id || 0) - Number(right.id || 0)) * multiplier;
  });
}

function applyServiceOrderCursor(rows = [], cursor, sort = {}) {
  if (!cursor) return rows;
  const direction = sort.direction === "asc" ? 1 : -1;
  const sortBy = sort.by || "scheduledDate";
  const cursorValue = sortBy === "id" ? Number(cursor.value) : String(cursor.value || "");
  return rows.filter((row) => {
    const rowValue = getServiceOrderSortValue(row, sortBy);
    if (rowValue < cursorValue) return direction < 0;
    if (rowValue > cursorValue) return direction > 0;
    const idDifference = Number(row.id || 0) - Number(cursor.id || 0);
    return direction > 0 ? idDifference > 0 : idDifference < 0;
  });
}

function normalizeReferenceValues(values = []) {
  return Array.from(new Set(
    (Array.isArray(values) ? values : [values])
      .map((value) => String(value || "").trim())
      .filter(Boolean)
  )).slice(0, 500);
}

function sortServiceOrders(rows = [], sort = {}) {
  const direction = sort.direction === "asc" ? 1 : -1;
  const sortBy = sort.by || "scheduledDate";
  return [...rows].sort((left, right) => {
    const leftValue = getServiceOrderSortValue(left, sortBy);
    const rightValue = getServiceOrderSortValue(right, sortBy);
    if (leftValue < rightValue) return -1 * direction;
    if (leftValue > rightValue) return 1 * direction;
    return (Number(left.id || 0) - Number(right.id || 0)) * direction;
  });
}

function getServiceOrderTaskDate(row = {}) {
  if (String(row.closure_policy || "").trim() === "internal_direct") {
    const localDate = normalizeServiceOrderDateValue(row.scheduled_date) || normalizeServiceOrderDateValue(row.preferred_date);
    if (localDate) return localDate;
  }
  return (
    normalizeServiceOrderDateValue(extractServiceOrderNoteValue(row, "Installation date")) ||
    normalizeServiceOrderDateValue(row.scheduled_date) ||
    normalizeServiceOrderDateValue(row.preferred_date) ||
    normalizeServiceOrderDateValue(extractServiceOrderNoteValue(row, "Delivery date")) ||
    normalizeServiceOrderDateValue(extractServiceOrderNoteValue(row, "Pickup date")) ||
    normalizeServiceOrderDateValue(row.created_at) ||
    ""
  );
}

function extractServiceOrderNoteValue(row = {}, label = "") {
  const text = String(row.notes || "").trim();
  if (!text) return "";
  const escapedLabel = String(label || "").replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const match = text.match(new RegExp(`(?:^|\\n)${escapedLabel}\\s*:\\s*(.+?)(?:\\n|$)`, "i"));
  return String(match?.[1] || "").trim();
}

function normalizeServiceOrderDateValue(value = "") {
  const text = String(value || "").trim();
  if (!text) return "";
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
