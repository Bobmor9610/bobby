function normalizeCoverage(value) {
  if (Array.isArray(value)) return value.map((item) => String(item || "").trim()).filter(Boolean).slice(0, 20);
  try {
    const parsed = JSON.parse(String(value || "[]"));
    return Array.isArray(parsed) ? parsed.map((item) => String(item || "").trim()).filter(Boolean).slice(0, 20) : [];
  } catch {
    return [];
  }
}

function normalizeMember(row = {}) {
  return {
    technicianId: Number(row.technician_id || 0) || null,
    userId: Number(row.user_id || 0) || null,
    name: String(row.technician_name || "").trim().slice(0, 160),
    status: String(row.technician_status || "").trim().slice(0, 40),
    teamRole: String(row.team_role || "").trim().slice(0, 20),
    email: String(row.email || "").trim().slice(0, 254),
    phone: String(row.phone || "").trim().slice(0, 40),
    notes: String(row.notes || "").trim().slice(0, 1000),
    coverageKeys: normalizeCoverage(row.coverage_json),
    activeOrderCount: Math.max(0, Number(row.active_order_count || 0) || 0),
    followUpOrderCount: Math.max(0, Number(row.follow_up_order_count || 0) || 0),
    projectSiteCount: Math.max(0, Number(row.project_site_count || 0) || 0),
  };
}

export function createTechnicianTeamSummaryService({ json, requireRoles, getDatabase }) {
  async function getTechnicianTeamSummary(request, env) {
    const user = await requireRoles(request, env, ["technician"]);
    if (!user) return json({ message: "Field access required" }, 403, request, env);
    const db = getDatabase(env);
    const userId = user.sub || user.id;
    const technician = await db.operations.getTechnicianRowForUser(userId);
    const isManager = technician && technician.team_role === "manager" && !technician.manager_technician_id;
    if (!isManager) return json({ message: "Manager access required" }, 403, request, env);
    const result = await db.operations.getTechnicianManagerTeamSummary(userId);
    const members = (result?.results || result || []).slice(0, 100).map(normalizeMember);
    return json({ members }, 200, request, env);
  }

  return { getTechnicianTeamSummary };
}
