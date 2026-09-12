const MAX_INT = 2_147_483_647;
const AREA_STATUSES = new Set(["draft", "planned", "active", "on_hold", "completed", "canceled", "inactive"]);
const TYPE_STATUSES = new Set(["active", "inactive"]);
const PRESENCE_STATUSES = new Set(["present", "missing_from_latest"]);

export class ProjectConfigurationContractError extends Error {
  constructor(message) {
    super(message);
    this.name = "ProjectConfigurationContractError";
    this.code = "PROJECT_CONFIGURATION_PAYLOAD_INVALID";
  }
}

export function parseConfigurationCatalog(body) {
  assertObject(body, "configuration catalog");
  const expectedCatalogVersion = strictInteger(body.expectedCatalogVersion, "expectedCatalogVersion", 1);
  const areas = catalogCollection(body.areas, "areas", 200).map(parseCatalogArea);
  const equipmentTypes = catalogCollection(body.equipmentTypes, "equipmentTypes", 200).map(parseCatalogEquipmentType);

  unique(areas.filter((item) => item.projectAreaId !== null), (item) => item.projectAreaId, "duplicate area id");
  unique(areas, (item) => item.code.toLowerCase(), "duplicate area code");
  unique(areas, (item) => item.name.toLowerCase(), "duplicate area name");
  unique(equipmentTypes.filter((item) => item.equipmentTypeId !== null), (item) => item.equipmentTypeId, "duplicate equipment type id");
  unique(equipmentTypes, (item) => item.code.toLowerCase(), "duplicate equipment type code");

  return { expectedCatalogVersion, areas, equipmentTypes };
}

export function parseConfigurationDraft(body) {
  assertObject(body, "configuration draft");
  const expectedVersion = strictInteger(body.expectedVersion, "expectedVersion", 0);
  const sourceRevision = integer(body.sourceRevision, "sourceRevision", 0);
  const areas = collection(body.areas, "areas", 200).map(parseArea);
  const equipmentTypes = collection(body.equipmentTypes, "equipmentTypes", 200).map(parseEquipmentType);
  const targets = collection(body.targets, "targets", 2000).map(parseTarget);
  const siteTargets = collection(body.siteTargets, "siteTargets", 20000).map(parseSiteTarget);

  unique(areas, (item) => item.projectAreaId, "duplicate area id");
  unique(areas, (item) => item.code.toLowerCase(), "duplicate area code");
  unique(equipmentTypes, (item) => item.equipmentTypeId, "duplicate equipment type id");
  unique(equipmentTypes, (item) => item.code.toLowerCase(), "duplicate equipment type code");
  unique(targets, (item) => `${item.projectAreaId}:${item.equipmentTypeId}`, "duplicate configuration target");
  unique(siteTargets, (item) => `${item.siteId}:${item.equipmentTypeId}`, "duplicate site target");

  const areaIds = new Set(areas.map((item) => item.projectAreaId));
  const typeIds = new Set(equipmentTypes.map((item) => item.equipmentTypeId));
  for (const target of targets) {
    if (!areaIds.has(target.projectAreaId) || !typeIds.has(target.equipmentTypeId)) {
      invalid("configuration target references an unknown area or equipment type");
    }
  }
  for (const target of siteTargets) {
    if (!typeIds.has(target.equipmentTypeId) || (target.projectAreaId && !areaIds.has(target.projectAreaId))) {
      invalid("site target references an unknown area or equipment type");
    }
  }

  return {
    expectedVersion,
    sourceRevision,
    reason: text(body.reason, 1000),
    areas,
    equipmentTypes,
    targets,
    siteTargets,
  };
}

/**
 * Rebuild the source-owned portions of a configuration draft.
 *
 * `sites` is an authoritative, bounded snapshot supplied by the database
 * adapter. Values from the browser are used only for the operational knobs
 * that are intentionally editable; site baselines and aggregate quantities
 * are never read from the submitted draft.
 */
export function deriveConfigurationFromRegistry(draft, validationContext = {}) {
  assertObject(draft, "configuration draft");
  const currentAreas = (validationContext.areas || [])
    .filter((row) => ["planned", "active", "on_hold"].includes(String(row.status || "")))
    .map((row) => Number(row.id ?? row.projectAreaId))
    .filter((id) => Number.isSafeInteger(id) && id > 0);
  const activeTypes = (validationContext.equipmentTypes || [])
    .filter((row) => String(row.status || "") === "active")
    .map((row) => Number(row.id ?? row.equipmentTypeId))
    .filter((id) => Number.isSafeInteger(id) && id > 0);
  const sourceTypes = new Map((validationContext.equipmentTypes || []).map((row) => [
    Number(row.id ?? row.equipmentTypeId),
    row,
  ]));
  const draftAreas = new Map((draft.areas || []).map((row) => [row.projectAreaId, row]));
  const draftTypes = new Map((draft.equipmentTypes || []).map((row) => [row.equipmentTypeId, row]));
  const browserTargets = new Map((draft.targets || []).map((row) => [
    `${row.projectAreaId}:${row.equipmentTypeId}`,
    row,
  ]));
  const sites = (validationContext.sites || []).filter((site) => (
    String(site.status || "") === "active"
    && String(site.site_type ?? site.siteType ?? "").trim().toLowerCase() === "school"
    && String(site.source_presence_status ?? site.sourcePresenceStatus ?? "") === "present"
    && committedImportStatus(site) === "committed"
    && Number.isSafeInteger(Number(site.id ?? site.siteId))
    && Number(site.id ?? site.siteId) > 0
  ));
  const siteTargets = [];
  const totals = new Map();
  const uniqueSchools = new Set(sites.map((site) => Number(site.id ?? site.siteId)));

  for (const site of sites) {
    const siteId = Number(site.id ?? site.siteId);
    const projectAreaId = Number(site.project_area_id ?? site.projectAreaId);
    if (!Number.isSafeInteger(projectAreaId) || projectAreaId <= 0) continue;
    const sourceRevision = Number(site.source_revision ?? site.sourceRevision ?? validationContext.project?.source_revision ?? draft.sourceRevision);
    const sourceImportId = site.last_seen_import_id ?? site.lastSeenImportId ?? null;
    const sourceRows = equipmentRows(site);
    const byType = new Map();
    for (const source of sourceRows) {
      const sourcePresence = String(source.source_presence_status ?? source.sourcePresenceStatus ?? "present").trim().toLowerCase();
      if (sourcePresence !== "present") continue;
      const typeId = Number(source.equipment_type_id ?? source.equipmentTypeId);
      const typeCode = String(source.equipment_type_code ?? source.equipmentTypeCode ?? "").trim().toLowerCase();
      if (Number.isSafeInteger(typeId) && typeId > 0) byType.set(`id:${typeId}`, source);
      if (typeCode) byType.set(`code:${typeCode}`, source);
    }
    for (const equipmentTypeId of activeTypes) {
      const draftType = draftTypes.get(equipmentTypeId);
      const code = String(draftType?.code || "").trim().toLowerCase();
      const source = byType.get(`id:${equipmentTypeId}`) || (code ? byType.get(`code:${code}`) : null);
      const baselineUnits = source ? sourceUnits(source) : 0;
      const row = {
        projectAreaId,
        siteId,
        equipmentTypeId,
        baselineUnits,
        sourceRevision: Number.isSafeInteger(sourceRevision) && sourceRevision >= 0 ? sourceRevision : 0,
        sourceImportId: source?.source_import_id ?? source?.sourceImportId ?? sourceImportId ?? null,
        sourcePresenceStatus: "present",
      };
      siteTargets.push(row);
      const key = `${projectAreaId}:${equipmentTypeId}`;
      const total = totals.get(key) || { units: 0, schools: new Set() };
      total.units += baselineUnits;
      if (baselineUnits > 0) total.schools.add(siteId);
      totals.set(key, total);
    }
  }

  const targets = [];
  for (const projectAreaId of currentAreas) {
    const area = draftAreas.get(projectAreaId);
    if (!area || area.status === "inactive") continue;
    for (const equipmentTypeId of activeTypes) {
      const browser = browserTargets.get(`${projectAreaId}:${equipmentTypeId}`) || {};
      const total = totals.get(`${projectAreaId}:${equipmentTypeId}`) || { units: 0, schools: new Set() };
      targets.push({
        projectAreaId,
        equipmentTypeId,
        targetUnits: total.units,
        targetSchools: total.schools.size,
        unitsPerTeamDay: Number(browser.unitsPerTeamDay ?? 0),
        riskBufferPercent: Number(browser.riskBufferPercent ?? 0),
        scheduleConstraints: browser.scheduleConstraints || {},
      });
    }
  }

  let windowSchoolCount = 0;
  let windowDeviceCount = 0;
  let splitSchoolCount = 0;
  let splitDeviceCount = 0;
  for (const target of targets) {
    if (target.equipmentTypeId === typeIdByCode(sourceTypes, draftTypes, "window")) {
      windowSchoolCount += target.targetSchools;
      windowDeviceCount += target.targetUnits;
    }
    if (target.equipmentTypeId === typeIdByCode(sourceTypes, draftTypes, "split")) {
      splitSchoolCount += target.targetSchools;
      splitDeviceCount += target.targetUnits;
    }
  }

  return {
    ...draft,
    targets,
    siteTargets,
    registrySummary: {
      uniqueSchoolCount: uniqueSchools.size,
      totalDeviceCount: windowDeviceCount + splitDeviceCount,
      windowSchoolCount,
      windowDeviceCount,
      splitSchoolCount,
      splitDeviceCount,
    },
  };
}

function committedImportStatus(site) {
  const importId = site.last_seen_import_id ?? site.lastSeenImportId;
  if (importId == null || String(importId).trim() === "") return "";
  const hasRelationField = Object.prototype.hasOwnProperty.call(site, "project_site_imports")
    || Object.prototype.hasOwnProperty.call(site, "projectSiteImports");
  const relation = site.project_site_imports ?? site.projectSiteImports;
  const importRow = Array.isArray(relation) ? relation[0] : relation;
  if (hasRelationField) return String(importRow?.status ?? "").trim().toLowerCase();
  return String(
    site.last_seen_import_status
      ?? site.lastSeenImportStatus
      ?? importRow?.status
      ?? "",
  ).trim().toLowerCase();
}

function equipmentRows(site) {
  return site.project_site_equipment_targets
    || site.projectSiteEquipmentTargets
    || site.equipment_targets
    || site.equipmentTargets
    || [];
}

function sourceUnits(row) {
  const value = Number(row.baseline_unit_count ?? row.baselineUnits ?? row.planned_unit_count ?? row.plannedUnitCount ?? 0);
  return Number.isSafeInteger(value) && value >= 0 ? value : 0;
}

function typeIdByCode(sourceTypes, draftTypes, code) {
  const source = [...sourceTypes.values()].find((type) => String(type.code || "").trim().toLowerCase() === code);
  if (source) return Number(source.id ?? source.equipmentTypeId);
  return [...draftTypes.values()].find((type) => String(type.code || "").trim().toLowerCase() === code)?.equipmentTypeId ?? null;
}

export function validateConfigurationDraftReadiness(draft, context = {}) {
  const issues = [];
  const addIssue = (code, path, message, details = {}) => {
    if (issues.length < 500) issues.push({ code, path, message, ...details });
  };
  if (context.areasOverflow) {
    addIssue("area_context_exceeds_limit", "areas", "The authoritative operable-area context exceeds the 200 area limit", { limit: 200, actualCount: Number(context.areaCount || 0) });
  }
  if (context.equipmentTypesOverflow) {
    addIssue("equipment_type_context_exceeds_limit", "equipmentTypes", "The authoritative active-equipment context exceeds the 200 equipment type limit", { limit: 200, actualCount: Number(context.equipmentTypeCount || 0) });
  }
  const currentSourceRevision = Number(context.project?.source_revision ?? context.project?.sourceRevision);
  if (draft.sourceRevision !== currentSourceRevision) {
    addIssue("source_revision_stale", "sourceRevision", "Draft source revision does not match the current project source revision", {
      expectedSourceRevision: currentSourceRevision,
      actualSourceRevision: draft.sourceRevision,
    });
  }

  const currentAreas = (context.areas || []).filter((row) => ["planned", "active", "on_hold"].includes(String(row.status || "")));
  const currentTypes = (context.equipmentTypes || []).filter((row) => String(row.status || "") === "active");
  const currentSites = (context.sites || []).filter((row) => (
    String(row.status || "") === "active"
    && String(row.site_type ?? row.siteType ?? "").trim().toLowerCase() === "school"
    && String(row.source_presence_status ?? row.sourcePresenceStatus ?? "") === "present"
    && committedImportStatus(row) === "committed"
  ));
  const draftAreas = new Map(draft.areas.map((row) => [row.projectAreaId, row]));
  const draftTypes = new Map(draft.equipmentTypes.map((row) => [row.equipmentTypeId, row]));
  const targetGroups = groupBy(draft.targets, (row) => `${row.projectAreaId}:${row.equipmentTypeId}`);
  const siteTargetGroups = groupBy(draft.siteTargets, (row) => `${row.siteId}:${row.equipmentTypeId}`);

  for (const area of currentAreas) {
    const areaId = Number(area.id);
    if (!draftAreas.has(areaId) || draftAreas.get(areaId).status === "inactive") {
      addIssue("area_missing", "areas", "An operable project area is missing from the configuration draft", { projectAreaId: areaId });
    }
  }
  for (const equipment of currentTypes) {
    const equipmentTypeId = Number(equipment.id);
    if (!draftTypes.has(equipmentTypeId) || draftTypes.get(equipmentTypeId).status !== "active") {
      addIssue("equipment_type_missing", "equipmentTypes", "An active equipment type is missing from the configuration draft", { equipmentTypeId });
    }
  }

  const includedAreaIds = draft.areas.filter((row) => row.status !== "inactive").map((row) => row.projectAreaId);
  const activeTypeIds = currentTypes.map((row) => Number(row.id));
  if (includedAreaIds.length * activeTypeIds.length > 2000) {
    addIssue("area_equipment_matrix_exceeds_limit", "targets", "The required area and equipment matrix exceeds the 2000 target limit");
  } else {
    for (const projectAreaId of includedAreaIds) {
      for (const equipmentTypeId of activeTypeIds) {
        if ((targetGroups.get(`${projectAreaId}:${equipmentTypeId}`) || []).length !== 1) {
          addIssue("area_equipment_target_missing", "targets", "Each included area requires exactly one target for every active equipment type", { projectAreaId, equipmentTypeId });
        }
      }
    }
  }

  const siteIdsWithTargets = new Set(draft.siteTargets.filter((row) => row.sourcePresenceStatus === "present").map((row) => row.siteId));
  for (const site of currentSites) {
    const siteId = Number(site.id);
    if (!siteIdsWithTargets.has(siteId)) {
      addIssue("site_missing", "siteTargets", "An active present project site is missing from the configuration draft", { siteId });
    }
  }

  const requiredSiteTargetCount = currentSites.length * activeTypeIds.length;
  if (context.sitesOverflow || requiredSiteTargetCount > 20000) {
    addIssue("site_equipment_matrix_exceeds_limit", "siteTargets", "The required site and equipment matrix exceeds the 20000 site target limit");
  } else {
    for (const site of currentSites) {
      const siteId = Number(site.id);
      const projectAreaId = Number(site.project_area_id ?? site.projectAreaId);
      for (const equipmentTypeId of activeTypeIds) {
        const rows = siteTargetGroups.get(`${siteId}:${equipmentTypeId}`) || [];
        const matching = rows.filter((row) => row.sourcePresenceStatus === "present" && row.projectAreaId === projectAreaId);
        if (matching.length !== 1) {
          addIssue("site_equipment_target_missing", "siteTargets", "Each active present site requires exactly one baseline for every active equipment type", { siteId, projectAreaId, equipmentTypeId });
        }
      }
    }
  }

  for (const row of draft.siteTargets) {
    if (row.sourcePresenceStatus === "present" && row.sourceRevision !== currentSourceRevision) {
      addIssue("site_source_revision_stale", "siteTargets", "A site baseline source revision does not match the current project source revision", { siteId: row.siteId, equipmentTypeId: row.equipmentTypeId });
    }
  }

  const currentSiteById = new Map(currentSites.map((row) => [Number(row.id), row]));
  const baselineTotals = new Map();
  for (const row of draft.siteTargets) {
    const site = currentSiteById.get(row.siteId);
    if (!site || row.sourcePresenceStatus !== "present") continue;
    const projectAreaId = Number(site.project_area_id ?? site.projectAreaId);
    if (row.projectAreaId === undefined) {
      addIssue("site_project_area_required", "siteTargets", "An active present site target requires projectAreaId", { siteId: row.siteId, equipmentTypeId: row.equipmentTypeId });
    } else if (row.projectAreaId !== projectAreaId) {
      addIssue("site_project_area_mismatch", "siteTargets", "A site target projectAreaId must match the authoritative project site area", { siteId: row.siteId, equipmentTypeId: row.equipmentTypeId, expectedProjectAreaId: projectAreaId, actualProjectAreaId: row.projectAreaId });
    }
    const sourceImportId = normalizeUuid(row.sourceImportId);
    const expectedSourceImportId = normalizeUuid(site.last_seen_import_id ?? site.lastSeenImportId);
    if (!sourceImportId) {
      addIssue("site_source_import_required", "siteTargets", "An active present site target requires sourceImportId", { siteId: row.siteId, equipmentTypeId: row.equipmentTypeId });
    } else if (!expectedSourceImportId || sourceImportId !== expectedSourceImportId) {
      addIssue("site_source_import_mismatch", "siteTargets", "A site target sourceImportId must match the authoritative current site import", { siteId: row.siteId, equipmentTypeId: row.equipmentTypeId });
    }
    const key = `${projectAreaId}:${row.equipmentTypeId}`;
    const total = baselineTotals.get(key) || { units: 0, schools: 0 };
    total.units += row.baselineUnits;
    if (row.baselineUnits > 0) total.schools += 1;
    baselineTotals.set(key, total);
  }
  for (const projectAreaId of includedAreaIds) {
    for (const equipmentTypeId of activeTypeIds) {
      const aggregate = (targetGroups.get(`${projectAreaId}:${equipmentTypeId}`) || [])[0];
      if (!aggregate) continue;
      const total = baselineTotals.get(`${projectAreaId}:${equipmentTypeId}`) || { units: 0, schools: 0 };
      const baselineUnits = total.units;
      const baselineSchools = total.schools;
      if (aggregate.targetUnits !== baselineUnits) {
        addIssue("aggregate_units_mismatch", "targets", "Area and equipment target units must equal the included site baselines", { projectAreaId, equipmentTypeId, expectedUnits: baselineUnits, actualUnits: aggregate.targetUnits });
      }
      if (aggregate.targetSchools !== baselineSchools) {
        addIssue("aggregate_schools_mismatch", "targets", "Area and equipment target schools must equal sites with a positive baseline", { projectAreaId, equipmentTypeId, expectedSchools: baselineSchools, actualSchools: aggregate.targetSchools });
      }
    }
  }
  return issues;
}

export function parseConfigurationCommand(body) {
  assertObject(body, "configuration command");
  const value = {};
  for (const key of ["configurationVersionId", "changeRequestId", "baseConfigurationVersionId", "proposedConfigurationVersionId"]) {
    if (body[key] !== undefined && body[key] !== null && body[key] !== "") value[key] = integer(body[key], key, 1, Number.MAX_SAFE_INTEGER);
  }
  for (const key of ["expectedVersion", "expectedConfigurationVersion"]) {
    if (body[key] !== undefined && body[key] !== null && body[key] !== "") value[key] = integer(body[key], key, 0);
  }
  for (const [key, cap] of [["requestType", 80], ["reason", 1000], ["expectedImpact", 2000], ["decision", 80], ["decisionReason", 2000]]) {
    if (body[key] !== undefined) {
      const normalized = text(body[key], cap);
      value[key] = ["requestType", "decision"].includes(key) ? normalized.toLowerCase() : normalized;
    }
  }
  for (const key of ["before", "after"]) {
    if (body[key] !== undefined) {
      assertObject(body[key], key);
      value[key] = body[key];
    }
  }
  return value;
}

function parseArea(row, index) {
  assertObject(row, `areas[${index}]`);
  const startDate = date(row.startDate, `areas[${index}].startDate`, true);
  const targetDate = date(row.targetDate ?? row.targetCompletionDate, `areas[${index}].targetDate`, true);
  if (startDate && targetDate && targetDate < startDate) invalid(`areas[${index}] targetDate precedes startDate`);
  const status = text(row.status || "active", 80).toLowerCase();
  if (!AREA_STATUSES.has(status)) invalid(`areas[${index}].status is invalid`);
  return {
    projectAreaId: integer(row.projectAreaId, `areas[${index}].projectAreaId`, 1, Number.MAX_SAFE_INTEGER),
    code: requiredText(row.code, 80, `areas[${index}].code`),
    name: requiredText(row.name, 160, `areas[${index}].name`),
    status,
    startDate,
    targetDate,
    teamCount: integer(row.teamCount, `areas[${index}].teamCount`, 0),
    dailyCapacity: integer(row.dailyCapacity, `areas[${index}].dailyCapacity`, 0),
    parallelGroupCode: text(row.parallelGroupCode, 40),
    sortOrder: integer(row.sortOrder, `areas[${index}].sortOrder`, 0),
    ...(row.changeStatus !== undefined ? { changeStatus: text(row.changeStatus, 80).toLowerCase() } : {}),
  };
}

function parseEquipmentType(row, index) {
  assertObject(row, `equipmentTypes[${index}]`);
  const status = text(row.status || "active", 80).toLowerCase();
  if (!TYPE_STATUSES.has(status)) invalid(`equipmentTypes[${index}].status is invalid`);
  return {
    equipmentTypeId: integer(row.equipmentTypeId, `equipmentTypes[${index}].equipmentTypeId`, 1, Number.MAX_SAFE_INTEGER),
    code: requiredText(row.code, 80, `equipmentTypes[${index}].code`),
    nameAr: requiredText(row.nameAr, 160, `equipmentTypes[${index}].nameAr`),
    nameEn: requiredText(row.nameEn, 160, `equipmentTypes[${index}].nameEn`),
    unitName: requiredText(row.unitName, 40, `equipmentTypes[${index}].unitName`),
    status,
    sortOrder: integer(row.sortOrder, `equipmentTypes[${index}].sortOrder`, 0),
  };
}

function parseCatalogArea(row, index) {
  assertObject(row, `areas[${index}]`);
  const startDate = strictDate(row.startDate, `areas[${index}].startDate`, true);
  const targetDate = strictDate(row.targetDate ?? row.targetCompletionDate, `areas[${index}].targetDate`, true);
  if (startDate && targetDate && targetDate < startDate) invalid(`areas[${index}] targetDate precedes startDate`);
  const status = strictRequiredText(row.status, 20, `areas[${index}].status`).toLowerCase();
  if (!["draft", "planned", "active", "on_hold", "completed", "canceled"].includes(status)) invalid(`areas[${index}].status is invalid`);
  return {
    projectAreaId: optionalStrictId(row.projectAreaId, `areas[${index}].projectAreaId`),
    code: strictRequiredText(row.code, 80, `areas[${index}].code`),
    name: strictRequiredText(row.name, 160, `areas[${index}].name`),
    status,
    startDate,
    targetDate,
    teamCount: strictInteger(row.teamCount, `areas[${index}].teamCount`, 0),
    parallelGroupCode: strictText(row.parallelGroupCode, 40, `areas[${index}].parallelGroupCode`),
    sortOrder: strictInteger(row.sortOrder, `areas[${index}].sortOrder`, 0),
  };
}

function parseCatalogEquipmentType(row, index) {
  assertObject(row, `equipmentTypes[${index}]`);
  if (row.metadata !== undefined || row.metadataJson !== undefined) invalid(`equipmentTypes[${index}].metadata is not mutable through this command`);
  const status = strictRequiredText(row.status, 20, `equipmentTypes[${index}].status`).toLowerCase();
  if (!TYPE_STATUSES.has(status)) invalid(`equipmentTypes[${index}].status is invalid`);
  return {
    equipmentTypeId: optionalStrictId(row.equipmentTypeId, `equipmentTypes[${index}].equipmentTypeId`),
    code: strictRequiredText(row.code, 80, `equipmentTypes[${index}].code`),
    nameAr: strictRequiredText(row.nameAr, 160, `equipmentTypes[${index}].nameAr`),
    nameEn: strictRequiredText(row.nameEn, 160, `equipmentTypes[${index}].nameEn`),
    unitName: strictRequiredText(row.unitName, 40, `equipmentTypes[${index}].unitName`),
    status,
    sortOrder: strictInteger(row.sortOrder, `equipmentTypes[${index}].sortOrder`, 0),
  };
}

function parseTarget(row, index) {
  assertObject(row, `targets[${index}]`);
  const scheduleConstraints = row.scheduleConstraints ?? {};
  assertObject(scheduleConstraints, `targets[${index}].scheduleConstraints`);
  return {
    projectAreaId: integer(row.projectAreaId, `targets[${index}].projectAreaId`, 1, Number.MAX_SAFE_INTEGER),
    equipmentTypeId: integer(row.equipmentTypeId, `targets[${index}].equipmentTypeId`, 1, Number.MAX_SAFE_INTEGER),
    targetUnits: integer(row.targetUnits, `targets[${index}].targetUnits`, 0),
    targetSchools: integer(row.targetSchools, `targets[${index}].targetSchools`, 0),
    unitsPerTeamDay: number(row.unitsPerTeamDay, `targets[${index}].unitsPerTeamDay`, 0),
    riskBufferPercent: number(row.riskBufferPercent, `targets[${index}].riskBufferPercent`, 0, 100),
    ...(row.scheduleConstraints !== undefined ? { scheduleConstraints } : {}),
  };
}

function parseSiteTarget(row, index) {
  assertObject(row, `siteTargets[${index}]`);
  const presence = text(row.sourcePresenceStatus || "present", 80).toLowerCase();
  if (!PRESENCE_STATUSES.has(presence)) invalid(`siteTargets[${index}].sourcePresenceStatus is invalid`);
  return {
    ...(row.projectAreaId !== undefined ? { projectAreaId: integer(row.projectAreaId, `siteTargets[${index}].projectAreaId`, 1, Number.MAX_SAFE_INTEGER) } : {}),
    siteId: integer(row.siteId, `siteTargets[${index}].siteId`, 1, Number.MAX_SAFE_INTEGER),
    equipmentTypeId: integer(row.equipmentTypeId, `siteTargets[${index}].equipmentTypeId`, 1, Number.MAX_SAFE_INTEGER),
    baselineUnits: integer(row.baselineUnits, `siteTargets[${index}].baselineUnits`, 0),
    sourceRevision: integer(row.sourceRevision, `siteTargets[${index}].sourceRevision`, 0),
    ...(row.sourceImportId !== undefined ? { sourceImportId: text(row.sourceImportId, 100) || null } : {}),
    sourcePresenceStatus: presence,
  };
}

function collection(value, name, cap) {
  if (!Array.isArray(value) || value.length < 1) invalid(`${name} must be a nonempty array`);
  if (value.length > cap) invalid(`${name} cannot exceed ${cap} items`);
  return value;
}

function catalogCollection(value, name, cap) {
  if (!Array.isArray(value)) invalid(`${name} must be an array`);
  if (value.length > cap) invalid(`${name} cannot exceed ${cap} items`);
  return value;
}

function unique(rows, keyOf, message) {
  const seen = new Set();
  for (const row of rows) {
    const key = keyOf(row);
    if (seen.has(key)) invalid(message);
    seen.add(key);
  }
}

function groupBy(rows, keyOf) {
  const groups = new Map();
  for (const row of rows) {
    const key = keyOf(row);
    groups.set(key, [...(groups.get(key) || []), row]);
  }
  return groups;
}

function normalizeUuid(value) {
  const normalized = String(value || "").trim().toLowerCase().replace(/[{}-]/g, "");
  return /^[0-9a-f]{32}$/.test(normalized) ? normalized : "";
}

function strictInteger(value, name, min, max = MAX_INT) {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < min || value > max) {
    invalid(`${name} must be an integer between ${min} and ${max}`);
  }
  return value;
}

function optionalStrictId(value, name) {
  if (value === undefined || value === null) return null;
  return strictInteger(value, name, 1, Number.MAX_SAFE_INTEGER);
}

function integer(value, name, min, max = MAX_INT) {
  const parsed = Number(value);
  if (!Number.isSafeInteger(parsed) || parsed < min || parsed > max) invalid(`${name} must be an integer between ${min} and ${max}`);
  return parsed;
}

function number(value, name, min, max = Number.MAX_SAFE_INTEGER) {
  const parsed = Number(value);
  if (!Number.isFinite(parsed) || parsed < min || parsed > max) invalid(`${name} must be between ${min} and ${max}`);
  return parsed;
}

function date(value, name, nullable) {
  const normalized = text(value, 10);
  if (!normalized && nullable) return "";
  if (!/^\d{4}-\d{2}-\d{2}$/.test(normalized) || Number.isNaN(Date.parse(`${normalized}T00:00:00Z`))) invalid(`${name} must be an ISO date`);
  return normalized;
}

function strictDate(value, name, nullable) {
  if (value === undefined || value === null || value === "") {
    if (nullable) return "";
    invalid(`${name} must be an ISO date`);
  }
  if (typeof value !== "string" || value !== value.trim() || !/^\d{4}-\d{2}-\d{2}$/.test(value)) invalid(`${name} must be an ISO date`);
  const [year, month, day] = value.split("-").map(Number);
  const parsed = new Date(Date.UTC(year, month - 1, day));
  if (parsed.getUTCFullYear() !== year || parsed.getUTCMonth() !== month - 1 || parsed.getUTCDate() !== day) invalid(`${name} must be an ISO date`);
  return value;
}

function requiredText(value, cap, name) {
  const normalized = text(value, cap);
  if (!normalized) invalid(`${name} is required`);
  return normalized;
}

function strictRequiredText(value, cap, name) {
  const normalized = strictText(value, cap, name);
  if (!normalized) invalid(`${name} is required`);
  return normalized;
}

function strictText(value, cap, name) {
  if (value === undefined || value === null) return "";
  if (typeof value !== "string") invalid(`${name} must be text`);
  const normalized = value.trim();
  if (normalized.length > cap) invalid(`${name} cannot exceed ${cap} characters`);
  return normalized;
}

function text(value, cap) {
  return String(value ?? "").trim().slice(0, cap);
}

function assertObject(value, name) {
  if (!value || typeof value !== "object" || Array.isArray(value)) invalid(`${name} must be an object`);
}

function invalid(message) {
  throw new ProjectConfigurationContractError(message);
}
