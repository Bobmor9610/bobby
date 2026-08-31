const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

function isValidDate(value) {
  if (!DATE_PATTERN.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00.000Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}

function nonNegativeInteger(value) {
  return Math.max(0, Number(value || 0) || 0);
}

function normalizeSummary(value = {}, operationalDate = "") {
  return {
    operationalDate: String(value.operationalDate || operationalDate).slice(0, 10),
    isRegionalLead: value.isRegionalLead === true,
    activeOrders: nonNegativeInteger(value.activeOrders),
    todayOrders: nonNegativeInteger(value.todayOrders),
    todayDevices: nonNegativeInteger(value.todayDevices),
    tomorrowOrders: nonNegativeInteger(value.tomorrowOrders),
    weekOrders: nonNegativeInteger(value.weekOrders),
    followUpOrders: nonNegativeInteger(value.followUpOrders),
    openReturns: nonNegativeInteger(value.openReturns),
    completedOrders: nonNegativeInteger(value.completedOrders),
    warehouseNotReceived: nonNegativeInteger(value.warehouseNotReceived),
    pendingDistribution: nonNegativeInteger(value.pendingDistribution),
  };
}

export function createTechnicianWorkspaceSummaryService({ json, requireRoles, getDatabase }) {
  async function getTechnicianWorkspaceSummary(request, env) {
    const user = await requireRoles(request, env, ["technician"]);
    if (!user) return json({ message: "Field access required" }, 403, request, env);

    const operationalDate = String(new URL(request.url).searchParams.get("operationalDate") || "").trim();
    if (!isValidDate(operationalDate)) {
      return json({ message: "Valid operationalDate is required" }, 400, request, env);
    }

    const database = getDatabase(env);
    try {
      const summary = await database.operations.getTechnicianWorkspaceSummary({
        userId: Number(user.sub || user.id),
        operationalDate,
      });
      return json({ summary: normalizeSummary(summary, operationalDate) }, 200, request, env);
    } catch (error) {
      const message = String(error?.message || error || "");
      if (/profile not found/i.test(message)) {
        return json({ message: "Profile not found" }, 404, request, env);
      }
      throw error;
    }
  }

  return { getTechnicianWorkspaceSummary };
}
