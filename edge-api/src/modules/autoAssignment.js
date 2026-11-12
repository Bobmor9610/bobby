import { normalizeAreaText, resolveInternalAreaCluster } from "../services/dashboardService.js";
import { DEFAULT_ASSIGNMENT_PRIORITY_ORDER } from "../services/settingsService.js";

export function buildAutoAssignmentLocationKey(city = "", district = "", areaKey = "") {
  return [normalizeAreaText(city), normalizeAreaText(district), normalizeAreaText(areaKey)].join("::");
}

export function buildAutoAssignmentClusterKey(city = "", internalAreaKey = "") {
  return [normalizeAreaText(city), normalizeAreaText(internalAreaKey)].join("::");
}

export function createEmptyAutoAssignmentContext(technicians = [], areaClusters = []) {
  return {
    technicians,
    areaClusters,
    assignmentSettings: null,
    totalByTechnician: new Map(),
    cityByTechnician: new Map(),
    devicesByTechnicianDateCoverage: new Map(),
    districtByTechnician: new Map(),
    clusterByTechnician: new Map(),
    districtInClusterByTechnician: new Map(),
    technicianPrimaryDistrictByCluster: new Map(),
  };
}

function getAutoAssignmentTaskDate(row = {}) {
  return String(
    row.taskDate ||
      row.task_date ||
      row.scheduledDate ||
      row.scheduled_date ||
      row.preferredDate ||
      row.preferred_date ||
      row.createdAt ||
      row.created_at ||
      ""
  ).slice(0, 10);
}

function getAutoAssignmentDeviceCount(row = {}) {
  return Math.max(
    1,
    Number.parseInt(row.deviceCount ?? row.device_count ?? row.acCount ?? row.ac_count ?? 1, 10) || 1
  );
}

export function applyTechnicianOrderLoadToContext(context, row = {}, areaClusters = [], deps = {}) {
  const normalizeTechnicianCoverageKey = deps.normalizeTechnicianCoverageKey || ((value) => String(value || "").trim().toLowerCase());
  const technicianId = Number(row.technicianId || row.technician_id || 0);
  if (!context || !technicianId) {
    return;
  }

  const city = String(row.city || "").trim();
  const district = String(row.district || "").trim();
  const cityKey = normalizeTechnicianCoverageKey(city);
  const area = resolveInternalAreaCluster({ city, district }, areaClusters);
  const locationKey = buildAutoAssignmentLocationKey(city, district, area.internalAreaKey);
  const clusterKey = buildAutoAssignmentClusterKey(city, area.internalAreaKey);
  const districtInClusterKey = `${technicianId}::${clusterKey}::${normalizeAreaText(district)}`;
  const taskDate = getAutoAssignmentTaskDate(row);
  const technician = (context.technicians || []).find((item) =>
    Number(item?.numericId || item?.id || 0) === technicianId
  );
  const capacity = technician ? resolveTechnicianCoverageCapacity(technician, city, deps) : null;

  context.totalByTechnician.set(technicianId, (context.totalByTechnician.get(technicianId) || 0) + 1);
  if (cityKey) {
    context.cityByTechnician.set(
      `${technicianId}::${cityKey}`,
      (context.cityByTechnician.get(`${technicianId}::${cityKey}`) || 0) + 1
    );
  }
  if (taskDate && capacity?.coverageKey) {
    const devicesKey = `${technicianId}::${taskDate}::${capacity.coverageKey}`;
    context.devicesByTechnicianDateCoverage.set(
      devicesKey,
      (context.devicesByTechnicianDateCoverage.get(devicesKey) || 0) + getAutoAssignmentDeviceCount(row)
    );
  }
  context.districtByTechnician.set(
    `${technicianId}::${locationKey}`,
    (context.districtByTechnician.get(`${technicianId}::${locationKey}`) || 0) + 1
  );
  context.clusterByTechnician.set(
    `${technicianId}::${clusterKey}`,
    (context.clusterByTechnician.get(`${technicianId}::${clusterKey}`) || 0) + 1
  );

  const districtLoad = (context.districtInClusterByTechnician.get(districtInClusterKey) || 0) + 1;
  context.districtInClusterByTechnician.set(districtInClusterKey, districtLoad);

  const primaryKey = `${technicianId}::${clusterKey}`;
  const currentPrimary = context.technicianPrimaryDistrictByCluster.get(primaryKey);
  if (!currentPrimary || districtLoad > currentPrimary.load) {
    context.technicianPrimaryDistrictByCluster.set(primaryKey, {
      district,
      load: districtLoad,
    });
  }
}

export function registerAutoAssignedOrderLoad(context, normalized = {}, technicianId, deps = {}) {
  applyTechnicianOrderLoadToContext(
    context,
    {
      technicianId,
      city: normalized.city,
      district: normalized.district,
      taskDate: getAutoAssignmentTaskDate(normalized),
      deviceCount: getAutoAssignmentDeviceCount(normalized),
    },
    context?.areaClusters || [],
    deps
  );
}

const COVERAGE_SOURCE_BY_MATCH = {
  exact_district: "coverage_exact",
  nearby_cluster: "coverage_nearby",
  city_coverage: "coverage_city",
};

function isTopLevelTeamManager(technician = {}) {
  return String(technician.teamRole || technician.team_role || "manager") === "manager"
    && !technician.managerTechnicianId
    && !technician.manager_technician_id;
}

function resolveTechnicianCoverageCapacity(technician = {}, city = "", deps = {}) {
  const doesTechnicianCoverCity = deps.doesTechnicianCoverCity;
  const coverageKeys = Array.isArray(technician.coverageKeys)
    ? technician.coverageKeys
    : [technician.zone].filter(Boolean);
  const coverageKey = coverageKeys.find((key) =>
    typeof doesTechnicianCoverCity === "function" ? doesTechnicianCoverCity(key, city) : false
  ) || coverageKeys[0] || "";
  const coverageAvailability = technician.coverageAvailability && typeof technician.coverageAvailability === "object"
    ? technician.coverageAvailability
    : {};
  const entry = coverageAvailability[coverageKey] || {};
  const hasDailyCapacity = entry.dailyAcCapacity !== undefined || entry.capacity !== undefined;
  const isAreaAvailable = entry.isAvailable !== undefined
    ? Boolean(entry.isAvailable)
    : true;
  const dailyAcCapacity = Math.max(0, Number.parseInt(entry.dailyAcCapacity ?? entry.capacity ?? 0, 10) || 0);

  return {
    coverageKey,
    isAreaAvailable,
    dailyAcCapacity,
    hasDailyCapacity,
  };
}

function compareAutoAssignmentCandidatesByPriority(left, right, priorityOrder = [], smartCoverageEnabled = true) {
  const priorities = Array.isArray(priorityOrder) && priorityOrder.length
    ? priorityOrder
    : DEFAULT_ASSIGNMENT_PRIORITY_ORDER;

  for (const priority of priorities) {
    let result = 0;
    if (priority === "area_availability") {
      result = left.areaAvailabilityRank - right.areaAvailabilityRank;
    } else if (priority === "smart_coverage") {
      result =
        left.matchTier - right.matchTier ||
        (smartCoverageEnabled ? right.districtLoad - left.districtLoad : 0) ||
        (smartCoverageEnabled ? right.clusterLoad - left.clusterLoad : 0);
    } else if (priority === "remaining_capacity") {
      result = left.capacityRank - right.capacityRank || right.remainingCapacitySort - left.remainingCapacitySort;
    } else if (priority === "lowest_load") {
      result = left.cityLoad - right.cityLoad || left.totalLoad - right.totalLoad;
    } else if (priority === "technician_availability") {
      result = left.technicianAvailabilityRank - right.technicianAvailabilityRank;
    }
    if (result !== 0) {
      return result;
    }
  }

  return (
    String(left.technician.name || "").localeCompare(String(right.technician.name || "")) ||
    Number(left.technician.numericId || left.technician.id || 0) -
      Number(right.technician.numericId || right.technician.id || 0)
  );
}

export function resolveSmartTechnicianForImportedOrder(normalized = {}, context = null, deps = {}) {
  const normalizeTechnicianCoverageKey = deps.normalizeTechnicianCoverageKey;
  const doesTechnicianCoverCity = deps.doesTechnicianCoverCity;
  const isRegionalLeadTechnician = deps.isRegionalLeadTechnician;

  if (
    !context?.technicians?.length ||
    typeof normalizeTechnicianCoverageKey !== "function" ||
    typeof doesTechnicianCoverCity !== "function" ||
    typeof isRegionalLeadTechnician !== "function"
  ) {
    return { technician: null, match: null, source: "" };
  }

  const cityKey = normalizeTechnicianCoverageKey(normalized.city);
  if (!cityKey) {
    return { technician: null, match: null, source: "" };
  }

  const area = resolveInternalAreaCluster(
    { city: normalized.city, district: normalized.district },
    context.areaClusters || []
  );
  const assignmentSettings = context.assignmentSettings || deps.assignmentSettings || {};
  const smartCoverageEnabled = assignmentSettings.smartCoverageEnabled !== false;
  const respectAreaAvailability = assignmentSettings.respectAreaAvailability !== false;
  const respectTeamAvailability = assignmentSettings.respectTeamAvailability !== false;
  const respectDailyCapacity = assignmentSettings.respectDailyCapacity !== false;
  const allowOverCapacityFallback = assignmentSettings.allowOverCapacityFallback === true;
  const taskDate = getAutoAssignmentTaskDate(normalized);
  const orderDeviceCount = getAutoAssignmentDeviceCount(normalized);
  const locationKey = buildAutoAssignmentLocationKey(normalized.city, normalized.district, area.internalAreaKey);
  const clusterKey = buildAutoAssignmentClusterKey(normalized.city, area.internalAreaKey);

  const candidates = context.technicians.filter((technician) =>
    doesTechnicianCoverCity(technician.coverageKeys || technician.zone || "", normalized.city)
  );

  if (!candidates.length) {
    return { technician: null, match: null, source: "" };
  }

  const managerCandidates = candidates.filter((technician) => isTopLevelTeamManager(technician));
  const regionalCandidates = managerCandidates.filter((technician) => isRegionalLeadTechnician(technician));
  const assignmentPool = regionalCandidates.length ? regionalCandidates : managerCandidates;

  if (!assignmentPool.length) {
    return { technician: null, match: null, source: "" };
  }

  const scored = assignmentPool
    .map((technician) => {
      const technicianId = Number(technician.numericId || technician.id || 0);
      const exactDistrictLoad = Number(context.districtByTechnician.get(`${technicianId}::${locationKey}`) || 0);
      const clusterLoad = Number(context.clusterByTechnician.get(`${technicianId}::${clusterKey}`) || 0);
      const cityLoad = Number(context.cityByTechnician.get(`${technicianId}::${cityKey}`) || 0);
      const totalLoad = Number(context.totalByTechnician.get(technicianId) || 0);
      const capacity = resolveTechnicianCoverageCapacity(technician, normalized.city, deps);
      const dateDeviceLoad = taskDate && capacity.coverageKey
        ? Number(context.devicesByTechnicianDateCoverage.get(`${technicianId}::${taskDate}::${capacity.coverageKey}`) || 0)
        : 0;
      const hasCapacityLimit = respectDailyCapacity && capacity.hasDailyCapacity;
      const projectedDevices = dateDeviceLoad + orderDeviceCount;
      const overCapacity = hasCapacityLimit && taskDate && projectedDevices > capacity.dailyAcCapacity;
      const remainingCapacity = hasCapacityLimit ? capacity.dailyAcCapacity - dateDeviceLoad : Number.POSITIVE_INFINITY;
      const remainingCapacitySort = Number.isFinite(remainingCapacity) ? remainingCapacity : 999999;

      let matchType = "city_coverage";
      let matchTier = 2;
      let technicianDistrict = "";

      if (smartCoverageEnabled && exactDistrictLoad > 0) {
        matchType = "exact_district";
        matchTier = 0;
        technicianDistrict = String(normalized.district || "").trim();
      } else if (smartCoverageEnabled && clusterLoad > 0) {
        matchType = "nearby_cluster";
        matchTier = 1;
        technicianDistrict =
          String(context.technicianPrimaryDistrictByCluster.get(`${technicianId}::${clusterKey}`)?.district || "").trim();
      }

      return {
        technician,
        match: {
          type: matchType,
          orderCity: String(normalized.city || "").trim(),
          orderDistrict: String(normalized.district || "").trim(),
          technicianDistrict,
          clusterLabel: area.internalAreaArLabel || area.internalAreaLabel,
          clusterKey: area.internalAreaKey,
        },
        areaAvailabilityRank: respectAreaAvailability && !capacity.isAreaAvailable ? 1 : 0,
        technicianAvailabilityRank: String(technician.status || "").trim() === "available" ? 0 : 1,
        capacityRank: overCapacity ? 1 : 0,
        remainingCapacity,
        remainingCapacitySort,
        matchTier,
        districtLoad: exactDistrictLoad,
        clusterLoad,
        cityLoad,
        totalLoad,
      };
    })
    .filter((candidate) =>
      (!respectAreaAvailability || candidate.areaAvailabilityRank === 0) &&
      (!respectTeamAvailability || candidate.technicianAvailabilityRank === 0) &&
      (candidate.capacityRank === 0 || allowOverCapacityFallback)
    )
    .sort(
      (left, right) =>
        compareAutoAssignmentCandidatesByPriority(
          left,
          right,
          assignmentSettings.priorityOrder,
          smartCoverageEnabled
        )
    );

  const winner = scored[0];
  if (!winner?.technician) {
    return { technician: null, match: null, source: "" };
  }

  return {
    technician: winner.technician,
    match: winner.match,
    source: COVERAGE_SOURCE_BY_MATCH[winner.match.type] || "coverage_city",
  };
}

export function isCoverageAssignmentSource(source = "") {
  const normalized = String(source || "").trim();
  return (
    normalized === "coverage" ||
    normalized === "coverage_exact" ||
    normalized === "coverage_nearby" ||
    normalized === "coverage_city"
  );
}

export function isImportedAutomaticAssignmentMetadata(entry = {}) {
  const source = String(entry?.source || "").trim();
  return entry?.autoAssigned === true || source === "excel_code" || isCoverageAssignmentSource(source);
}

export function shouldHoldAutomaticAssignmentForReview(settings = {}, assignmentTarget = {}) {
  if (!assignmentTarget?.technician?.id || !isCoverageAssignmentSource(assignmentTarget.source)) {
    return false;
  }

  if (settings.smartCoverageEnabled === false) {
    return false;
  }

  const matchType = String(assignmentTarget.assignmentMatch?.type || "").trim();
  const strictness = String(settings.strictness || "balanced").trim();
  if (strictness === "conservative") {
    return matchType !== "exact_district";
  }
  if (strictness === "aggressive") {
    return false;
  }
  return settings.reviewUncertainMatches !== false && matchType === "city_coverage";
}

export function classifyAutomaticAssignmentDecision(settings = {}, assignmentTarget = {}) {
  if (shouldHoldAutomaticAssignmentForReview(settings, assignmentTarget)) {
    return {
      outcome: "review_uncertain_coverage",
      action: "review",
      reviewReason: "uncertain_coverage",
      counter: "uncertainCoverageReviewCount",
    };
  }

  if (!assignmentTarget?.technician?.id) {
    const hasExcelCode = Boolean(String(assignmentTarget?.excelTechnicianCode || "").trim());
    return hasExcelCode
      ? {
          outcome: "review_unmatched_excel_code",
          action: "review",
          reviewReason: "unmatched_excel_code",
          counter: "unmatchedExcelCodeReviewCount",
        }
      : {
          outcome: "unassigned_no_match",
          action: "unassigned",
          reviewReason: "",
          counter: "unassignedCount",
        };
  }

  return {
    outcome: "assignable",
    action: "assign",
    reviewReason: "",
    counter: assignmentTarget.source === "excel_code" ? "excelCodeAssignedCount" : "coverageAssignedCount",
  };
}

export function buildImportedAssignmentReason(normalized = {}, technician = null, source = "", match = null) {
  const technicianName = String(technician?.name || "").trim() || "الفني المحدد";
  const city = String(normalized?.city || match?.orderCity || "").trim() || "المدينة";
  const district = String(normalized?.district || match?.orderDistrict || "").trim();
  const normalizedSource = String(source || "").trim();
  const matchType = String(match?.type || "").trim();

  if (normalizedSource === "excel_code") {
    const techCode =
      String(normalized?.techId || normalized?.excelTechnicianCode || normalized?.tech_id || "").trim() || "-";
    return `تم تعيين ${technicianName} مباشرة من كود الإكسل ${techCode}.`;
  }

  if (normalizedSource === "coverage_exact" || matchType === "exact_district") {
    return district
      ? `تم تعيين ${technicianName} تلقائيًا لأنه يعمل حاليًا في نفس الحي ${district} بمدينة ${city}.`
      : `تم تعيين ${technicianName} تلقائيًا لأنه يعمل حاليًا في نفس موقع الطلب بمدينة ${city}.`;
  }

  if (normalizedSource === "coverage_nearby" || matchType === "nearby_cluster") {
    const technicianDistrict = String(match?.technicianDistrict || "").trim() || "—";
    const orderDistrict = district || "—";
    const clusterLabel = String(match?.clusterLabel || "").trim() || "المنطقة الداخلية";
    return `تم تعيين ${technicianName} تلقائيًا لأن حي عمله ${technicianDistrict} قريب من حي الطلب ${orderDistrict} (${clusterLabel}) بمدينة ${city}.`;
  }

  if (normalizedSource === "coverage_city" || normalizedSource === "coverage" || matchType === "city_coverage") {
    return `تم تعيين ${technicianName} تلقائيًا لأنه يغطي مدينة ${city} مع أقل حمل تشغيلي حاليًا.`;
  }

  return "";
}

export function buildImportedAssignmentAuditEntry(normalized = {}, technician = null, source = "", match = null) {
  const reason = buildImportedAssignmentReason(normalized, technician, source, match);
  if (!technician?.id || !reason) {
    return null;
  }

  return {
    type: "assignment",
    actor: "system",
    source,
    autoAssigned: source === "excel_code" || isCoverageAssignmentSource(source),
    technicianId: Number(technician.id || 0) || null,
    technicianName: String(technician.name || "").trim(),
    createdAt: new Date().toISOString(),
    message: reason,
    matchType: String(match?.type || "").trim() || null,
    technicianDistrict: String(match?.technicianDistrict || "").trim() || null,
    orderDistrict: String(match?.orderDistrict || normalized?.district || "").trim() || null,
    clusterLabel: String(match?.clusterLabel || "").trim() || null,
  };
}
