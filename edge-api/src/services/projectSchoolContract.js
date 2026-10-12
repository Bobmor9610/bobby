export const SCHOOL_MANAGER_ROLES = Object.freeze(["admin", "operations_manager"]);
export const SCHOOL_ADMIN_ROLES = Object.freeze(["admin"]);
export const MAX_SCHOOL_COMMAND_BYTES = 32 * 1024;

const IDEMPOTENCY_KEY = /^[A-Za-z0-9][A-Za-z0-9._:-]{7,199}$/;
const PHONE = /^[0-9+() -]{0,40}$/;
const DETAIL_FIELDS = Object.freeze([
  "name", "siteCode", "projectAreaCityId", "educationOffice", "address", "latitude", "longitude",
  "contactName", "contactPhone", "engineerName", "engineerPhone", "supervisorName", "supervisorPhone",
  "guardName", "guardPhone", "notes",
]);

export class ProjectSchoolContractError extends Error {
  constructor(code, status = 400) {
    super(code);
    this.name = "ProjectSchoolContractError";
    this.code = code;
    this.status = status;
  }
}

function fail(code, status = 400) {
  throw new ProjectSchoolContractError(code, status);
}

function isObject(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function onlyFields(body, allowed) {
  if (!isObject(body)) fail("PROJECT_SCHOOL_PAYLOAD_INVALID");
  if (Object.keys(body).some((key) => !allowed.includes(key))) fail("PROJECT_SCHOOL_FIELD_NOT_ALLOWED");
}

function text(value, { max, min = 0, code }) {
  const raw = value === undefined || value === null ? "" : value;
  if (typeof raw !== "string") fail(code);
  const trimmed = raw.trim();
  if (trimmed.length < min || trimmed.length > max) fail(code);
  return trimmed;
}

function positiveId(value, code) {
  if (!Number.isSafeInteger(value) || value <= 0) fail(code);
  return value;
}

function coordinate(value, limit) {
  if (value === undefined || value === null || value === "") return null;
  if (typeof value !== "number" || !Number.isFinite(value) || Math.abs(value) > limit) fail("PROJECT_SCHOOL_LOCATION_INVALID");
  return value;
}

function phone(value) {
  const trimmed = text(value, { max: 40, code: "PROJECT_SCHOOL_PHONE_INVALID" });
  if (!PHONE.test(trimmed)) fail("PROJECT_SCHOOL_PHONE_INVALID");
  return trimmed;
}

function person(value) {
  return text(value, { max: 200, code: "PROJECT_SCHOOL_CONTACT_INVALID" });
}

function details(body) {
  const latitude = coordinate(body.latitude, 90);
  const longitude = coordinate(body.longitude, 180);
  if ((latitude === null) !== (longitude === null)) fail("PROJECT_SCHOOL_LOCATION_INVALID");
  return {
    name: text(body.name, { min: 1, max: 300, code: "PROJECT_SCHOOL_NAME_REQUIRED" }),
    siteCode: text(body.siteCode, { max: 80, code: "PROJECT_SCHOOL_CODE_INVALID" }),
    projectAreaCityId: body.projectAreaCityId === undefined || body.projectAreaCityId === null
      ? null
      : positiveId(body.projectAreaCityId, "PROJECT_SCHOOL_CITY_INVALID"),
    educationOffice: text(body.educationOffice, { max: 200, code: "PROJECT_SCHOOL_OFFICE_INVALID" }),
    address: text(body.address, { max: 500, code: "PROJECT_SCHOOL_ADDRESS_INVALID" }),
    latitude,
    longitude,
    contactName: person(body.contactName),
    contactPhone: phone(body.contactPhone),
    engineerName: person(body.engineerName),
    engineerPhone: phone(body.engineerPhone),
    supervisorName: person(body.supervisorName),
    supervisorPhone: phone(body.supervisorPhone),
    guardName: person(body.guardName),
    guardPhone: phone(body.guardPhone),
    notes: text(body.notes, { max: 2000, code: "PROJECT_SCHOOL_NOTES_INVALID" }),
  };
}

function quantities(value) {
  if (!Array.isArray(value) || value.length < 1 || value.length > 50) fail("PROJECT_SCHOOL_QUANTITIES_INVALID");
  const seen = new Set();
  return value.map((item) => {
    if (!isObject(item) || Object.keys(item).some((key) => !["equipmentTypeId", "units"].includes(key))) fail("PROJECT_SCHOOL_QUANTITIES_INVALID");
    if (!Number.isSafeInteger(item.equipmentTypeId) || item.equipmentTypeId <= 0) fail("PROJECT_SCHOOL_QUANTITIES_INVALID");
    if (!Number.isSafeInteger(item.units) || item.units < 0 || item.units > 100000) fail("PROJECT_SCHOOL_QUANTITIES_INVALID");
    if (seen.has(item.equipmentTypeId)) fail("PROJECT_SCHOOL_QUANTITIES_INVALID");
    seen.add(item.equipmentTypeId);
    return { equipmentTypeId: item.equipmentTypeId, units: item.units };
  });
}

function reason(value) {
  return text(value, { min: 10, max: 1000, code: "PROJECT_SCHOOL_REASON_REQUIRED" });
}

function expectedVersion(value) {
  if (!Number.isSafeInteger(value) || value <= 0) fail("PROJECT_SCHOOL_VERSION_REQUIRED");
  return value;
}

export function parseCreateSchool(body) {
  onlyFields(body, [...DETAIL_FIELDS, "projectAreaId", "quantities", "reason"]);
  return {
    expectedVersion: null,
    command: {
      type: "create",
      ...details(body),
      projectAreaId: positiveId(body.projectAreaId, "PROJECT_SCHOOL_AREA_INVALID"),
      quantities: quantities(body.quantities),
      reason: reason(body.reason),
    },
  };
}

export function parseUpdateSchool(body) {
  onlyFields(body, ["expectedVersion", ...DETAIL_FIELDS]);
  return { expectedVersion: expectedVersion(body.expectedVersion), command: { type: "update_details", ...details(body) } };
}

export function parseSetQuantities(body) {
  onlyFields(body, ["expectedVersion", "quantities", "reason"]);
  return {
    expectedVersion: expectedVersion(body.expectedVersion),
    command: { type: "set_quantities", quantities: quantities(body.quantities), reason: reason(body.reason) },
  };
}

export function parseDeactivateSchool(body) {
  onlyFields(body, ["expectedVersion", "reason"]);
  return { expectedVersion: expectedVersion(body.expectedVersion), command: { type: "deactivate", reason: reason(body.reason) } };
}

export function parseReactivateSchool(body) {
  onlyFields(body, ["expectedVersion", "quantities", "reason"]);
  return {
    expectedVersion: expectedVersion(body.expectedVersion),
    command: { type: "reactivate", quantities: quantities(body.quantities), reason: reason(body.reason) },
  };
}

export function parseSiteId(value) {
  const text = String(value ?? "");
  if (!/^[1-9]\d{0,15}$/.test(text)) fail("PROJECT_SCHOOL_ID_INVALID");
  return Number(text);
}

export function readIdempotencyKey(headers) {
  const key = String(headers?.get?.("idempotency-key") || "").trim();
  if (!IDEMPOTENCY_KEY.test(key)) fail("PROJECT_IDEMPOTENCY_KEY_REQUIRED");
  return key;
}

export async function readSchoolCommandBody(request) {
  if (!/^application\/json(?:\s*;|$)/i.test(request.headers.get("content-type") || "")) {
    fail("PROJECT_SCHOOL_CONTENT_TYPE_REQUIRED", 415);
  }
  if (Number(request.headers.get("content-length") || 0) > MAX_SCHOOL_COMMAND_BYTES) {
    fail("PROJECT_SCHOOL_PAYLOAD_TOO_LARGE", 413);
  }
  const bytes = new Uint8Array(await request.arrayBuffer());
  if (bytes.byteLength > MAX_SCHOOL_COMMAND_BYTES) fail("PROJECT_SCHOOL_PAYLOAD_TOO_LARGE", 413);
  try {
    return JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
  } catch {
    return fail("PROJECT_SCHOOL_PAYLOAD_INVALID");
  }
}

function one(value) {
  return Array.isArray(value) ? value[0] || null : value || null;
}

function count(value) {
  const number = Number(value || 0);
  return Number.isFinite(number) && number > 0 ? Math.trunc(number) : 0;
}

export function mapSchoolDetail(row = {}) {
  const executions = Array.isArray(row.project_site_equipment_executions) ? row.project_site_equipment_executions : [];
  const executedMinimum = (equipmentTypeId) => executions
    .filter((item) => Number(item.equipment_type_id) === equipmentTypeId)
    .reduce((minimum, item) => Math.max(
      minimum, count(item.delivered_unit_count), count(item.installed_unit_count), count(item.accepted_unit_count),
    ), 0);
  const quantities = (Array.isArray(row.project_site_equipment_targets) ? row.project_site_equipment_targets : [])
    .map((target) => {
      const equipmentTypeId = Number(target.equipment_type_id);
      return {
        equipmentTypeId,
        units: count(target.baseline_unit_count ?? target.planned_unit_count),
        executedMinimum: executedMinimum(equipmentTypeId),
      };
    })
    .sort((left, right) => left.equipmentTypeId - right.equipmentTypeId);
  const stage = String(one(row.project_site_executions)?.stage || "");
  const numberOrNull = (value) => (value === null || value === undefined || value === "" ? null : Number(value));
  return {
    id: Number(row.id || 0),
    projectId: Number(row.project_id || 0),
    projectAreaId: Number(row.project_area_id || 0),
    projectAreaCityId: numberOrNull(row.project_area_city_id),
    siteCode: String(row.site_code || ""),
    siteCodeProvisional: row.site_code_provisional === true,
    version: Number(row.version || 1),
    name: String(row.name || ""),
    status: String(row.status || ""),
    educationOffice: String(row.education_office || ""),
    address: String(row.address || ""),
    latitude: numberOrNull(row.latitude),
    longitude: numberOrNull(row.longitude),
    contactName: String(row.contact_name || ""),
    contactPhone: String(row.contact_phone || ""),
    engineerName: String(row.engineer_name || ""),
    engineerPhone: String(row.engineer_phone || ""),
    supervisorName: String(row.supervisor_name || ""),
    supervisorPhone: String(row.supervisor_phone || ""),
    guardName: String(row.guard_name || ""),
    guardPhone: String(row.guard_phone || ""),
    notes: String(row.notes || ""),
    stage,
    quantities,
    hasExecution: quantities.some((item) => item.executedMinimum > 0) || (stage !== "" && stage !== "unassigned"),
  };
}

export function mapFormOptions({ equipmentTypes = [], areas = [] } = {}) {
  return {
    equipmentTypes: equipmentTypes.map((type) => ({
      id: Number(type.id),
      code: String(type.code || ""),
      nameAr: String(type.name_ar || ""),
      nameEn: String(type.name_en || ""),
      unitName: String(type.unit_name || ""),
    })),
    areas: areas.map((area) => ({
      id: Number(area.id),
      code: String(area.code || ""),
      name: String(area.name || ""),
      cities: (Array.isArray(area.project_area_cities) ? area.project_area_cities : [])
        .filter((city) => String(city.status || "active") === "active")
        .map((city) => {
          const canonical = one(city.operational_cities) || {};
          return {
            id: Number(city.id),
            cityCode: String(city.city_code || ""),
            nameAr: String(canonical.name_ar || ""),
            nameEn: String(canonical.name_en || ""),
          };
        }),
    })),
  };
}

export function mapCommandResult(result = {}) {
  const idOrNull = (value) => (value === null || value === undefined ? null : Number(value));
  return {
    siteId: Number(result.siteId || 0),
    siteCode: String(result.siteCode || ""),
    siteCodeProvisional: result.siteCodeProvisional === true,
    status: String(result.status || ""),
    version: Number(result.version || 1),
    configurationVersionId: idOrNull(result.configurationVersionId),
    changeRequestId: idOrNull(result.changeRequestId),
  };
}

export function schoolErrorResponse(error, request, env, json) {
  if (error instanceof ProjectSchoolContractError) {
    return json({ message: error.code, code: error.code }, error.status, request, env);
  }
  const message = String(error?.message || "");
  const code = message.match(/\bPROJECT_[A-Z0-9_]+\b/)?.[0] || "";
  const databaseCode = String(error?.code || "");
  const respond = (status, fallback) => json({ message: code || fallback, code: code || fallback }, status, request, env);
  if (databaseCode === "42501" || /ACCESS_DENIED/.test(code)) return respond(403, "PROJECT_SCHOOL_ACCESS_DENIED");
  if (databaseCode === "P0002" || /NOT_FOUND/.test(code)) return respond(404, "PROJECT_SCHOOL_NOT_FOUND");
  if (["40001", "23505", "23514"].includes(databaseCode)
      || /CONFLICT|DUPLICATE|REUSED|HAS_EXECUTION|ASSIGNED|BELOW_EXECUTED|ALREADY_|DRIFT/.test(code)) {
    return respond(409, "PROJECT_SCHOOL_CONFLICT");
  }
  if (databaseCode.startsWith("22") || /INVALID|REQUIRED/.test(code)) return respond(400, "PROJECT_SCHOOL_PAYLOAD_INVALID");
  throw error;
}
