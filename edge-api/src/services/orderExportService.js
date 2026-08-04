const EXPORT_FORMATS = new Set(["pdf", "excel"]);
const TAB_KEY_PATTERN = /^[a-z0-9-]{1,40}$/;

function normalizeOrderId(value) {
  const normalized = String(value || "").trim().replace(/^ORD-/i, "");
  const numeric = Number(normalized);
  return Number.isInteger(numeric) && numeric > 0 ? numeric : 0;
}

function mapExportSummary(row = {}) {
  return {
    exportCount: Math.max(0, Number(row.export_count || 0)),
    lastExportedAt: String(row.last_exported_at || ""),
    lastExportedByName: String(row.last_exported_by_name || ""),
    lastExportedByRole: String(row.last_exported_by_role || ""),
    lastExportFormat: String(row.last_export_format || ""),
    lastExportTabKey: String(row.last_export_tab_key || ""),
    lastExportTabPosition: Math.max(0, Number(row.last_export_tab_position || 0)),
  };
}

export function createOrderExportService(deps = {}) {
  const { getDatabase, json, readJson, requireRoles } = deps;

  async function recordServiceOrderExport(request, id, env) {
    const actor = await requireRoles(request, env, ["technician"]);
    if (!actor) {
      return json({ message: "Technician access required" }, 403, request, env);
    }

    const orderId = normalizeOrderId(id);
    if (!orderId) {
      return json({ message: "Invalid order id" }, 400, request, env);
    }

    const body = await readJson(request);
    const format = String(body?.format || "pdf").trim().toLowerCase();
    const tabKey = String(body?.tabKey || "overview").trim().toLowerCase();
    const tabPosition = Number(body?.tabPosition || 0);
    if (
      !EXPORT_FORMATS.has(format)
      || !TAB_KEY_PATTERN.test(tabKey)
      || !Number.isInteger(tabPosition)
      || tabPosition < 1
      || tabPosition > 10000
    ) {
      return json({ message: "Invalid export context" }, 400, request, env);
    }

    const database = getDatabase(env);
    if (
      database?.provider === "d1"
      || typeof database?.operations?.getTechnicianRowForUser !== "function"
      || typeof database?.operations?.getOrderStatusContext !== "function"
      || typeof database?.operations?.recordServiceOrderExport !== "function"
    ) {
      return json({ message: "Order export tracking is unavailable" }, 503, request, env);
    }

    const actorUserId = Number(actor.sub || actor.id || 0);
    if (!Number.isInteger(actorUserId) || actorUserId <= 0) {
      return json({ message: "Technician identity is invalid" }, 403, request, env);
    }
    const technician = await database.operations.getTechnicianRowForUser(actor.sub || actor.id);
    if (!technician || String(technician.user_id || "") !== String(actor.sub || actor.id || "")) {
      return json({ message: "Technician profile not found" }, 404, request, env);
    }

    const isRegionalManager =
      String(technician.team_role || "member") === "manager"
      && !technician.manager_technician_id;
    const [orderContext, teamResult] = await Promise.all([
      database.operations.getOrderStatusContext(orderId),
      isRegionalManager && typeof database.operations.listTeamTechnicianRows === "function"
        ? database.operations.listTeamTechnicianRows(technician.id)
        : Promise.resolve({ results: [] }),
    ]);
    if (!orderContext) {
      return json({ message: "Order not found" }, 404, request, env);
    }

    const teamIds = (teamResult?.results || []).map((item) => String(item.id || "")).filter(Boolean);
    const allowedTechnicianIds = new Set([String(technician.id || ""), ...teamIds]);
    if (!allowedTechnicianIds.has(String(orderContext.currentTechnicianId || ""))) {
      return json({ message: "This order is not assigned to your team" }, 403, request, env);
    }

    const result = await database.operations.recordServiceOrderExport({
      orderId,
      actorUserId,
      actorName: String(actor.name || actor.email || "Technician").trim().slice(0, 160),
      actorRole: isRegionalManager ? "regional_manager" : "technician",
      format,
      tabKey,
      tabPosition,
    });

    return json({ exportSummary: mapExportSummary(result) }, 201, request, env);
  }

  return { recordServiceOrderExport };
}
