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
  "return_phase",
  "return_started_at",
  "return_deadline",
  "return_source",
  "export_count",
  "last_exported_at",
  "last_exported_by_user_id",
  "last_exported_by_name",
  "last_exported_by_role",
  "last_export_format",
  "last_export_tab_key",
  "last_export_tab_position",
  "created_at",
  "updated_at",
  "technician_id",
].join(",");

const TECHNICIAN_COLUMNS =
  "id,user_id,name,phone,zone,coverage_json,status,notes,excel_technician_code,manager_technician_id,team_role";

function emptyOperationsAnalytics() {
  return {
    totals: { orders: 0, devices: 0, completed: 0, canceled: 0, unassigned: 0, slaRisk: 0 },
    byStatus: [],
    byDate: [],
    byTechnician: [],
    byArea: [],
    updatedAt: null,
  };
}

function normalizeOperationsAnalytics(value) {
  const row = Array.isArray(value) ? value[0] : value;
  if (!row || typeof row !== "object" || Array.isArray(row)) {
    return emptyOperationsAnalytics();
  }
  const totals = row.totals && typeof row.totals === "object" ? row.totals : {};
  const count = (input) => Math.max(0, Number(input) || 0);
  const rows = (input, limit = Number.POSITIVE_INFINITY) =>
    (Array.isArray(input) ? input : []).filter((item) => item && typeof item === "object").slice(0, limit);
  return {
    totals: {
      orders: count(totals.orders),
      devices: count(totals.devices),
      completed: count(totals.completed),
      canceled: count(totals.canceled),
      unassigned: count(totals.unassigned),
      slaRisk: count(totals.slaRisk),
    },
    byStatus: rows(row.byStatus),
    byDate: rows(row.byDate),
    byTechnician: rows(row.byTechnician, 20),
    byArea: rows(row.byArea, 20),
    updatedAt: row.updatedAt ? String(row.updatedAt) : null,
  };
}

export function createSupabaseDatabaseAdapter(env = {}) {
  const baseUrl = String(env.SUPABASE_URL || "").trim().replace(/\/+$/, "");
  const apiKeys = [
    env.SUPABASE_SERVICE_ROLE_KEY,
    env.SUPABASE_SECRET_KEY,
    env.SUPABASE_ANON_KEY,
  ]
    .map((value) => String(value || "").trim())
    .filter(Boolean)
    .filter((value, index, values) => values.indexOf(value) === index);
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
          apikey: apiKey,
          Authorization: `Bearer ${apiKey}`,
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
      lastError.supabaseCode = String(body?.code || "");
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

  async function fetchTechniciansById() {
    const technicians = await fetchCompatibleTechnicians();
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
    };
    const source = String(input.sourceChannel || input.source || "manual").trim() || "manual";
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
    const source = String(input.sourceChannel || input.source || "manual").trim() || "manual";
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
      const currentTechnicianId = Number(currentServiceOrder.technician_id || 0) || null;
      const nextTechnicianId = Number(technicianId || 0) || null;
      const currentStatus = String(currentServiceOrder.status || "").trim().toLowerCase();
      if (["completed", "canceled", "cancelled", "returned", "refunded"].includes(currentStatus)) {
        const error = new Error("Closed orders cannot be reassigned");
        error.status = 409;
        error.code = "ORDER_ASSIGNMENT_TERMINAL";
        throw error;
      }
      if (currentTechnicianId === nextTechnicianId) {
        return { ...currentServiceOrder, assignmentChange: { changed: false, previousTechnicianId: currentTechnicianId } };
      }
      if (technicianId) {
        const technician = await first("technicians", { select: "id", id: `eq.${String(technicianId)}` });
        if (!technician) throw new Error("Technician not found");
      }
      const auditLog = Array.isArray(currentServiceOrder.audit_log_json)
        ? currentServiceOrder.audit_log_json
        : safeJsonParse(currentServiceOrder.audit_log_json || "[]");
      const { body: updatedRows } = await request("service_orders", {
        method: "PATCH",
        params: {
          id: `eq.${String(orderId)}`,
          technician_id: currentTechnicianId === null ? "is.null" : `eq.${String(currentTechnicianId)}`,
        },
        headers: { Prefer: "return=representation" },
        body: {
          technician_id: nextTechnicianId,
          audit_log_json: [
            ...(Array.isArray(auditLog) ? auditLog : []),
            {
              type: "assignment",
              actor: actor.role || "operations_manager",
              source: "manual",
              previousTechnicianId: currentTechnicianId,
              technicianId: nextTechnicianId,
              createdAt: new Date().toISOString(),
            },
          ],
          updated_at: new Date().toISOString(),
        },
      });
      if (!Array.isArray(updatedRows) || updatedRows.length === 0) {
        const error = new Error("Assignment changed by another user; refresh and try again");
        error.status = 409;
        error.code = "ORDER_ASSIGNMENT_CONFLICT";
        throw error;
      }
      return {
        ...updatedRows[0],
        assignmentChange: { changed: true, previousTechnicianId: currentTechnicianId },
      };
    } catch (error) {
      if (!isMissingRelationError(error) && !isMissingColumnError(error)) throw error;
    }

    const current = await first("orders", {
      select: "id,metadata,current_technician_id,external_status",
      id: `eq.${String(orderId)}`,
    });
    if (!current) return null;
    if (technicianId) {
      const technician = await first("technicians", { select: "id", id: `eq.${String(technicianId)}` });
      if (!technician) throw new Error("Technician not found");
    }
    const oldMetadata = current.metadata && typeof current.metadata === "object" ? current.metadata : {};
    const auditLog = Array.isArray(oldMetadata.audit_log) ? oldMetadata.audit_log : [];
    const currentTechnicianId = Number(current.current_technician_id || 0) || null;
    const nextTechnicianId = Number(technicianId || 0) || null;
    if (["completed", "canceled", "cancelled", "returned", "refunded"].includes(normalizeOpsioStatus(current.external_status))) {
      const error = new Error("Closed orders cannot be reassigned");
      error.status = 409;
      error.code = "ORDER_ASSIGNMENT_TERMINAL";
      throw error;
    }
    if (currentTechnicianId === nextTechnicianId) {
      return {
        ...mapOpsioOrderToServiceOrder(current),
        assignmentChange: { changed: false, previousTechnicianId: currentTechnicianId },
      };
    }
    const { body: updatedRows } = await request("orders", {
      method: "PATCH",
      params: {
        id: `eq.${String(orderId)}`,
        current_technician_id: currentTechnicianId === null ? "is.null" : `eq.${String(currentTechnicianId)}`,
      },
      headers: { Prefer: "return=representation" },
      body: {
        current_technician_id: nextTechnicianId,
        metadata: {
          ...oldMetadata,
          audit_log: [
            ...auditLog,
            {
              type: "assignment",
              actor: actor.role || "operations_manager",
              source: "manual",
              previousTechnicianId: currentTechnicianId,
              technicianId: nextTechnicianId,
              createdAt: new Date().toISOString(),
            },
          ],
        },
        updated_at: new Date().toISOString(),
      },
    });
    if (!Array.isArray(updatedRows) || updatedRows.length === 0) {
      const error = new Error("Assignment changed by another user; refresh and try again");
      error.status = 409;
      error.code = "ORDER_ASSIGNMENT_CONFLICT";
      throw error;
    }
    const updated = await first("orders", {
      select: "id,order_number,customer_name,customer_phone,city,appointment_at,device_count,device_type,service_type,status_id,current_technician_id,priority,notes,metadata,external_status,source,created_at,updated_at,order_status(code,name_ar)",
      id: `eq.${String(orderId)}`,
    });
    return updated ? {
      ...mapOpsioOrderToServiceOrder(updated),
      assignmentChange: { changed: true, previousTechnicianId: currentTechnicianId },
    } : null;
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
      filters,
      sort,
      cursor,
      pagination,
      includeTotal,
      user,
      useEffectiveTaskDatePagination,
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
    const total = rows.length;
    rows = applyServiceOrderCursor(rows, cursor, sort);
    const offset = cursor ? 0 : Math.max(0, Number(pagination.offset || 0));
    const pageSize = Math.max(1, Number(pagination.pageSize || 50));
    const pageWindow = rows.slice(offset, offset + (includeTotal && !cursor ? pageSize : pageSize + 1));
    const pageRows = includeTotal && !cursor ? pageWindow : pageWindow.slice(0, pageSize);
    const techniciansById = await fetchTechniciansById();

    return {
      results: pageRows.map((row) => mergeTechnician(withServiceOrderCursorValue(row, sort), techniciansById)),
      total: includeTotal ? total : null,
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
          filters,
          sort: { ...sort, by: "scheduledDate" },
          cursor,
          pagination,
          includeTotal,
          user,
        });
      }

      const pageSize = Math.max(1, Number(pagination.pageSize || 50));
      const rowsLimit = includeTotal && !cursor ? pageSize : pageSize + 1;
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
      const techniciansById = await fetchTechniciansById();
      const total = includeTotal
        ? cursor
          ? cursorTotal
          : parseSupabaseContentRangeTotal(headers, rows.length)
        : null;

      return {
        results: rawRows.map((row) => mergeTechnician(row, techniciansById)),
        total: includeTotal ? total : null,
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
    const baseParams = {
      select: SERVICE_ORDER_COLUMNS,
      limit: String(rowsLimit),
      offset: "0",
    };
    applySupabaseServiceOrderFilters(baseParams, filters);
    await applySupabaseServiceOrderUserFilter(baseParams, user);

    const branches = [
      { column: "scheduled_date", filters: { scheduled_date: "not.is.null" } },
      { column: "preferred_date", filters: { scheduled_date: "is.null", preferred_date: "not.is.null" } },
      { column: "created_at", filters: { scheduled_date: "is.null", preferred_date: "is.null" } },
    ];
    const totalPromise = includeTotal ? readFilteredServiceOrderTotal(filters, user) : Promise.resolve(null);
    const [branchResponses, total] = await Promise.all([
      Promise.all(
        branches.map(async (branch) => {
          const params = {
            ...baseParams,
            ...branch.filters,
            order: `${branch.column}.${direction},id.${direction}`,
          };
          applySupabaseEffectiveTaskDateCursor(params, cursor, branch.column, direction);
          const { body } = await request("service_orders", { params });
          return (Array.isArray(body) ? body : []).map((row) =>
            withEffectiveTaskDateCursorValue(row, branch.column)
          );
        })
      ),
      totalPromise,
    ]);

    const candidatesById = new Map();
    for (const row of branchResponses.flat()) {
      candidatesById.set(String(row.id), row);
    }
    const candidates = sortRowsByCursorValue([...candidatesById.values()], direction);
    const rawRows = candidates.slice(0, pageSize);
    const techniciansById = await fetchTechniciansById();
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
      const cityValues = Array.isArray(filters.cityValues) && filters.cityValues.length
        ? uniqueStringValues(filters.cityValues)
        : getSupabaseCityFilterValues(filters.city);
      if (cityValues.length) {
        // Imported city names are not consistently cased (for example
        // Buraydah/buraydah and Medina/medina). PostgREST `eq`/`in` is
        // case-sensitive, so match the bounded alias set with exact `ilike`
        // expressions instead of silently dropping valid orders.
        booleanExpressions.push(`or(${cityValues
          .map((city) => `city.ilike.${formatPostgrestFilterValue(city)}`)
          .join(",")})`);
      }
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
        if (Number.isInteger(technicianId) && technicianId > 0) {
          params.technician_id = `eq.${String(technicianId)}`;
        }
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
    if (filters.slaRisk) {
      booleanExpressions.push("or(status.in.(delayed,suspended),notes.ilike.*completed exceed sla:*yes*)");
    }
    for (const expression of booleanExpressions) {
      appendPostgrestBooleanExpression(params, expression);
    }
    applySupabaseTechnicianWorkQueueFilter(params, filters);
  }

  function applySupabaseTechnicianWorkQueueFilter(params, filters = {}) {
    const workQueue = ["follow-up", "returns"].includes(filters.workQueue) ? filters.workQueue : "";
    if (!workQueue) return;

    const returnConditions = [
      "status.eq.return_request",
      "status.eq.return",
      "return_phase.eq.open",
      "and(zamil_status.ilike.*return*,zamil_status.not.ilike.*return completed*)",
      "and(notes.ilike.*Excel status: return*,notes.not.ilike.*Excel status: return completed*)",
    ];
    const conditions = workQueue === "returns"
      ? returnConditions
      : [
          ...returnConditions,
          "status.in.(suspended,rescheduled,in_transit)",
          "zamil_closure_status.in.(requested,otp_submitted)",
          ...buildSupabaseOverdueTaskConditions(filters.operationalDate),
        ];
    appendPostgrestBooleanExpression(params, `or(${conditions.join(",")})`);
  }

  function buildSupabaseOverdueTaskConditions(value = "") {
    const operationalDate = String(value || "").slice(0, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(operationalDate)) return [];
    return [
      `scheduled_date.lt.${operationalDate}`,
      `and(scheduled_date.is.null,preferred_date.lt.${operationalDate})`,
      `and(scheduled_date.is.null,preferred_date.is.null,created_at.lt.${operationalDate}T00:00:00.000Z)`,
    ];
  }

  function buildSupabaseServiceOrderDateExpression(filters = {}) {
    const dateFrom = filters.dateFrom ? String(filters.dateFrom).slice(0, 10) : "";
    const dateTo = filters.dateTo ? String(filters.dateTo).slice(0, 10) : "";
    if (!dateFrom && !dateTo) {
      return "";
    }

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
    const technicianIds = Array.isArray(user.technicianIds)
      ? normalizeIds(user.technicianIds)
      : [];
    if (technicianIds.length) {
      params.technician_id = `in.(${technicianIds.join(",")})`;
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
      id: "id",
      createdAt: "created_at",
      updatedAt: "updated_at",
      scheduledDate: "scheduled_date",
      status: "status",
      city: "city",
      customerName: "customer_name",
    };
    const column = columns[sort.by] || columns.scheduledDate;
    const operator = sort.direction === "asc" ? "gt" : "lt";
    if (column === "id") {
      params.id = `${operator}.${Number(cursor.id)}`;
      return;
    }

    const value = formatPostgrestFilterValue(cursor.value);
    const cursorExpression = `or(${column}.${operator}.${value},and(${column}.eq.${value},id.${operator}.${Number(cursor.id)}))`;
    appendPostgrestBooleanExpression(params, cursorExpression);
  }

  function applySupabaseEffectiveTaskDateCursor(params, cursor, column, direction) {
    if (!cursor) return;
    const operator = direction === "asc" ? "gt" : "lt";
    const normalized = normalizeEffectiveTaskDateSortValue(cursor.value, "created_at");
    if (column === "created_at") {
      appendPostgrestCursorExpression(
        params,
        `or(${column}.${operator}.${formatPostgrestFilterValue(normalized)},and(${column}.eq.${formatPostgrestFilterValue(normalized)},id.${operator}.${Number(cursor.id)}))`
      );
      return;
    }

    const date = normalized.slice(0, 10);
    const dayStart = `${date}T00:00:00.000Z`;
    if (normalized === dayStart) {
      appendPostgrestCursorExpression(
        params,
        `or(${column}.${operator}.${formatPostgrestFilterValue(date)},and(${column}.eq.${formatPostgrestFilterValue(date)},id.${operator}.${Number(cursor.id)}))`
      );
      return;
    }
    const comparison = direction === "asc" ? "gt" : "lte";
    appendPostgrestCursorExpression(params, `${column}.${comparison}.${formatPostgrestFilterValue(date)}`);
  }

  function appendPostgrestCursorExpression(params, expression) {
    appendPostgrestBooleanExpression(params, expression);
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
    const techniciansById = await fetchTechniciansById();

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

  async function requestAssignmentTransactionRpc(name, body) {
    try {
      const result = await request(`rpc/${name}`, { method: "POST", body });
      return result.body;
    } catch (error) {
      const message = String(error?.message || error || "");
      if (
        error?.supabaseCode === "PGRST202"
        || /could not find the function|function .* does not exist|schema cache/i.test(message)
      ) {
        const contractError = new Error(`Required assignment transaction RPC is unavailable: ${name}`, {
          cause: error,
        });
        contractError.code = "ASSIGNMENT_TRANSACTION_RPC_REQUIRED";
        throw contractError;
      }
      throw error;
    }
  }

  return {
    provider: "supabase",
    requestRpc: (name, body) => request(`rpc/${name}`, { method: "POST", body }),
    settings: {
      getFooterSettingsRow: () =>
        first("footer_settings", {
          select: "id,about_text,useful_links_json,customer_service_links_json,social_links_json,copyright_text",
          id: "eq.1",
        }),
      getHomeSettingsRow: () =>
        first("home_settings", {
          select:
            "hero_kicker,hero_title,hero_subtitle,primary_button_text,primary_button_url,secondary_button_text,secondary_button_url,stats_json",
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
    },
    operations: {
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
        const uniqueStrings = (values) => [...new Set(
          (Array.isArray(values) ? values : [])
            .map((value) => String(value || "").trim())
            .filter(Boolean)
        )];
        try {
          const { body } = await request("rpc/operations_dashboard_analytics", {
            method: "POST",
            body: {
              p_date_from: String(dateFrom || "").slice(0, 10),
              p_date_to: String(dateTo || "").slice(0, 10),
              p_statuses: uniqueStrings(statuses),
              p_technician_id: Number.isInteger(normalizedTechnicianId) && normalizedTechnicianId > 0
                ? normalizedTechnicianId
                : null,
              p_unassigned: Boolean(unassigned),
              p_city_values: uniqueStrings(cityValues),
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
      applyAutoAssignmentBatch: async ({ assignments = [], reviews = [], actor = {}, requestContext = {} } = {}) => {
        const body = await requestAssignmentTransactionRpc("apply_auto_assignment_batch", {
          p_assignments: assignments,
          p_reviews: reviews,
          p_actor: actor,
          p_request_context: requestContext,
        });
        return body || { assignments: [], reviews: [], skipped: [] };
      },
      applyAutoUnassignmentBatch: async ({ unassignments = [], actor = {}, requestContext = {} } = {}) => {
        const body = await requestAssignmentTransactionRpc("apply_auto_unassignment_batch", {
          p_unassignments: unassignments,
          p_actor: actor,
          p_request_context: requestContext,
        });
        return body || { unassignments: [], skipped: [] };
      },
      listPendingAssignmentPushOutbox: async ({ limit = 500 } = {}) => {
        const body = await requestAssignmentTransactionRpc("list_pending_assignment_push_outbox", {
          p_limit: limit,
        });
        return Array.isArray(body) ? body : [];
      },
      recordAssignmentPushEnqueued: async ({ outboxIds = [] } = {}) => {
        const body = await requestAssignmentTransactionRpc("record_assignment_push_enqueued", {
          p_outbox_ids: outboxIds,
        });
        return body || { recordedCount: 0 };
      },
      claimAssignmentPushOutbox: async ({ outboxId, leaseToken, leaseSeconds } = {}) =>
        requestAssignmentTransactionRpc("claim_assignment_push_outbox", {
          p_outbox_id: outboxId,
          p_lease_token: leaseToken,
          p_lease_seconds: leaseSeconds,
        }),
      finishAssignmentPushOutbox: async ({
        outboxId,
        leaseToken,
        outcome,
        deliverySummary = {},
        error = "",
        retryDelaySeconds,
      } = {}) => requestAssignmentTransactionRpc("finish_assignment_push_outbox", {
        p_outbox_id: outboxId,
        p_lease_token: leaseToken,
        p_outcome: outcome,
        p_delivery_summary: deliverySummary,
        p_error: error,
        p_retry_delay_seconds: retryDelaySeconds,
      }),
      recordServiceOrderExport: async ({
        orderId,
        actorUserId,
        actorName,
        actorRole,
        format,
        tabKey,
        tabPosition,
      }) => {
        const { body } = await request("rpc/record_service_order_export", {
          method: "POST",
          body: {
            p_order_id: Number(orderId),
            p_actor_user_id: Number(actorUserId),
            p_actor_name: actorName,
            p_actor_role: actorRole,
            p_format: format,
            p_tab_key: tabKey,
            p_tab_position: Number(tabPosition),
          },
        });
        return Array.isArray(body) ? body[0] || null : body;
      },
      listEndOfDaySnapshotRows: async ({ operationalDate = "", limit = 20 } = {}) => {
        try {
          const { results } = await all("operations_day_snapshots", {
            select:
              "id,operational_date,title,summary_json,technician_rows_json,city_rows_json,status_rows_json,attention_orders_json,orders_json,created_by_user_id,created_by_role,created_by_email,created_at",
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
      listDashboardServiceOrderRows,
      getOperationsSummaryRow,
      listServiceOrderRowsForApi,
      updateOrderStatus: updateOpsioOrderStatus,
      getOrderStatusContext: getOpsioOrderStatusContext,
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
      listTechnicianImportedExceptionCandidateRows: async (requestedCodes = []) => {
        const technicianCodes = Array.from(new Set(
          (requestedCodes || [])
            .map((value) => String(value || "").trim().toUpperCase())
            .filter((value) => /^[A-Z0-9-]{1,32}$/.test(value))
        ));
        if (!technicianCodes.length) return { results: [] };
        const exceptionConditions = [
          "status.in.(canceled,return_request)",
          "return_phase.in.(open,resolved,canceled)",
          "zamil_status.ilike.*return request*",
          "zamil_status.ilike.*return requested*",
          "zamil_status.ilike.*return in progress*",
          "zamil_status.ilike.*partially completed*",
          "zamil_status.ilike.*partial*",
          "notes.ilike.*excel status: return request*",
          "notes.ilike.*excel status: partially completed*",
        ];
        try {
          const codeBatches = [];
          for (let index = 0; index < technicianCodes.length; index += 50) {
            codeBatches.push(technicianCodes.slice(index, index + 50));
          }
          const pages = await Promise.all(codeBatches.map(async (codes) => {
            const technicianConditions = codes.flatMap((code) => [
              `notes.ilike.*Tech ID: ${code}*`,
              `notes.ilike.*Tech Code: ${code}*`,
            ]);
            const { body, headers } = await request("service_orders", {
              params: {
                select: SERVICE_ORDER_COLUMNS,
                technician_id: "is.null",
                and: `(or(${exceptionConditions.join(",")}),or(${technicianConditions.join(",")}))`,
                order: "id.desc",
                limit: "1000",
              },
              headers: { Prefer: "count=exact" },
            });
            const results = Array.isArray(body) ? body : [];
            const total = parseSupabaseContentRangeTotal(headers, results.length);
            if (total > 1000) {
              throw new Error("Imported technician exception scope exceeds the 1000-row safety limit");
            }
            return results;
          }));
          const rowsById = new Map();
          for (const row of pages.flat()) {
            const id = String(row?.id || "").trim();
            if (id && !rowsById.has(id)) rowsById.set(id, row);
          }
          if (rowsById.size > 1000) {
            throw new Error("Imported technician exception scope exceeds the 1000-row safety limit");
          }
          return { results: Array.from(rowsById.values()).sort((left, right) => Number(right.id || 0) - Number(left.id || 0)) };
        } catch (error) {
          if (!isMissingRelationError(error) && !isMissingColumnError(error)) throw error;
          return { results: [] };
        }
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
    notifications: {
      listRowsForUser: async ({ userId, role, sinceId = 0 } = {}) => {
        const { results } = await all("notifications", {
          select: "id,title,body,kind,related_order_id,is_read,created_at,target_role",
          user_id: `eq.${Number(userId || 0)}`,
          order: "id.desc",
          limit: "100",
        });
        return {
          results: filterNotificationRows(results, role, sinceId).slice(0, 40),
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
    export_count: Number(metadata.export_count || 0),
    last_exported_at: metadata.last_exported_at || null,
    last_exported_by_user_id: metadata.last_exported_by_user_id || null,
    last_exported_by_name: String(metadata.last_exported_by_name || ""),
    last_exported_by_role: String(metadata.last_exported_by_role || ""),
    last_export_format: String(metadata.last_export_format || ""),
    last_export_tab_key: String(metadata.last_export_tab_key || ""),
    last_export_tab_position: Number(metadata.last_export_tab_position || 0) || null,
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

function uniqueStringValues(values = []) {
  return Array.from(new Set(
    (Array.isArray(values) ? values : [])
      .map((value) => String(value || "").trim())
      .filter(Boolean)
  ));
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
      ? filters.cityValues
      : filters.city
        ? [filters.city]
        : [];
    if (cityValues.length) {
      const acceptedCityKeys = new Set(cityValues.map(normalizeSupabaseCityKey));
      if (!acceptedCityKeys.has(normalizeSupabaseCityKey(row.city))) return false;
    }
    if (filters.source && String(row.source || "").toLowerCase() !== String(filters.source).toLowerCase()) {
      return false;
    }
    if (filters.technicianId) {
      if (filters.technicianId === "unassigned") {
        if (row.technician_id !== null && row.technician_id !== undefined && row.technician_id !== "") return false;
      } else if (Number(row.technician_id || 0) !== Number(filters.technicianId)) {
        return false;
      }
    }
    const taskDate = getServiceOrderTaskDate(row);
    if (filters.dateFrom && taskDate < String(filters.dateFrom).slice(0, 10)) {
      return false;
    }
    if (filters.dateTo && taskDate > String(filters.dateTo).slice(0, 10)) {
      return false;
    }
    const workQueue = ["follow-up", "returns"].includes(filters.workQueue) ? filters.workQueue : "";
    if (workQueue) {
      const status = String(row.status || "").trim().toLowerCase();
      const returnPhase = String(row.return_phase || "").trim().toLowerCase();
      const externalStatus = `${row.zamil_status || ""} ${row.notes || ""}`.toLowerCase();
      const openReturn = !["canceled", "cancelled", "completed", "returned", "refunded"].includes(status) && (
        ["return", "return_request"].includes(status) || returnPhase === "open" ||
        (externalStatus.includes("return") && !externalStatus.includes("return completed"))
      );
      if (workQueue === "returns" && !openReturn) return false;
      if (workQueue === "follow-up") {
        const closureStatus = String(row.zamil_closure_status || "").trim().toLowerCase();
        const operationalDate = String(filters.operationalDate || "").slice(0, 10);
        const isFollowUp = openReturn ||
          ["suspended", "rescheduled", "in_transit"].includes(status) ||
          ["requested", "otp_submitted"].includes(closureStatus) ||
          Boolean(operationalDate && taskDate && taskDate < operationalDate);
        if (!isFollowUp) return false;
      }
    }
    if (filters.search) {
      const needle = String(filters.search).toLowerCase();
      const values = [
        row.request_number,
        row.external_order_id,
        row.external_work_order_id,
        row.phone,
        row.secondary_phone,
        row.whatsapp_phone,
        row.customer_name,
      ]
        .map((value) => String(value || "").toLowerCase());
      if (!values.some((value) => value.startsWith(needle))) {
        return false;
      }
    }
    if (filters.slaRisk) {
      const status = String(row.status || "").toLowerCase();
      const notes = String(row.notes || "");
      if (!["delayed", "suspended"].includes(status) && !/completed exceed sla:[\s\S]*yes/i.test(notes)) return false;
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
  { key: "ras_tanura", ar: "رأس تنورة", en: "Ras Tanura", aliases: ["rs", "ras", "ras_tanura", "rastanura", "رأس تنورة"] },
  { key: "abha", ar: "أبها", en: "Abha", aliases: ["abha", "أبها"] },
  { key: "khamis_mushait", ar: "خميس مشيط", en: "Khamis Mushait", aliases: ["km", "khamis", "khamis mushait", "khamis_mushait", "خميس مشيط"] },
  { key: "najran", ar: "نجران", en: "Najran", aliases: ["najran", "نجران"] },
  { key: "jazan", ar: "جازان", en: "Jazan", aliases: ["g", "jazan", "جازان"] },
  { key: "abu_arish", ar: "أبو عريش", en: "Abu Arish", aliases: ["abu_arish", "abu arish", "abuarish", "أبو عريش"] },
  { key: "sabya", ar: "صبيا", en: "Sabya", aliases: ["sabya", "صبيا"] },
  { key: "bisha", ar: "بيشة", en: "Bisha", aliases: ["bisha", "بيشة"] },
  { key: "al_baha", ar: "الباحة", en: "Al Baha", aliases: ["baha", "al baha", "al_baha", "الباحة"] },
  { key: "buraidah", ar: "بريدة", en: "Buraydah", aliases: ["bur", "br", "buraidah", "buraida", "buraydah", "بريدة"] },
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
  return String(value || "").trim().toLowerCase().replace(/[_-]+/g, " ").replace(/\s+/g, " ");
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
  if (column !== "created_at") {
    return `${text.slice(0, 10)}T00:00:00.000Z`;
  }
  const timestamp = new Date(text);
  return Number.isNaN(timestamp.getTime()) ? text : timestamp.toISOString();
}

function withEffectiveTaskDateCursorValue(row, column) {
  return {
    ...row,
    operations_cursor_value: normalizeEffectiveTaskDateSortValue(row?.[column], column),
  };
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
