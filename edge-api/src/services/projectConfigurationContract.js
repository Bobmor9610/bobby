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

export function parseConfigurationDraft(body) {
  assertObject(body, "configuration draft");
  const expectedVersion = integer(body.expectedVersion, "expectedVersion", 0);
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

function unique(rows, keyOf, message) {
  const seen = new Set();
  for (const row of rows) {
    const key = keyOf(row);
    if (seen.has(key)) invalid(message);
    seen.add(key);
  }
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

function requiredText(value, cap, name) {
  const normalized = text(value, cap);
  if (!normalized) invalid(`${name} is required`);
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
