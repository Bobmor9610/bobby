// Work projects (design 2026-12-31): the shape gate in front of the work_* database functions.
//
// Pure normalizers, no I/O. The database functions accept loose types and do not convert
// Arabic-Indic digits, so unknown keys and wrong types are refused here, and digits in phones,
// quantities, coordinates and site codes become 0-9. Every refusal is WORK_INPUT_INVALID.

export class WorkProjectsError extends Error {
  constructor(code, status = 400, detail = "") {
    super(code);
    this.code = code;
    this.status = status;
    this.detail = detail;
  }
}

export const WORK_LIMITS = Object.freeze({
  sitesPerCall: 500,
  reason: 500,
  name: 200,
  notes: 2000,
  jsonBytes: 1_048_576,
});

// Column limits of 20261231120000_work_projects_foundation.sql.
const AREA_NAME = 120;
const SITE_CODE = 40;
const WORK_WINDOW = 120;
const ROLE_LABEL = 60;
const CONTACT_NAME = 120;
const PHONE_DISPLAY = 40;
const MAX_QTY = 999_999;
// The database has no limit on these; they only keep one request reasonable.
const ADDRESS = 500;
const AREAS_PER_CALL = 200;
const CONTACTS_PER_SITE = 20;

const SITE_TYPES = Object.freeze(["school", "building", "other"]);
const PRECISIONS = Object.freeze(["exact", "approximate", "unknown"]);
const SOURCES = Object.freeze(["manual", "excel", "local_export"]);
const SITE_KEYS = Object.freeze(["areaId", "siteType", "siteCode", "name", "address", "latitude", "longitude",
  "locationPrecision", "workWindow", "notes", "contacts", "lines"]);
// The keys update_work_site accepts; quantities change through set_work_site_line.
const CHANGE_KEYS = Object.freeze(SITE_KEYS.filter((key) => key !== "lines"));

const REQUEST_ID = /^[A-Za-z0-9_-]{8,100}$/;
const EQUIPMENT_CODE = /^[a-z][a-z0-9_]{1,31}$/;
// The values of 20270101121000_work_projects_readiness_commands.sql. ac_delivered and
// no_blocking_issue are derived, never written.
export const READINESS_KEYS = Object.freeze(["access_confirmed", "install_date_agreed", "ac_delivered", "qty_available",
  "location_understood", "removal_permitted", "materials_available", "no_blocking_issue"]);
export const MANUAL_READINESS_KEYS = Object.freeze(
  READINESS_KEYS.filter((key) => key !== "ac_delivered" && key !== "no_blocking_issue"));
export const READINESS_STATES = Object.freeze(["not_checked", "ok", "missing", "n_a"]);
export const DELIVERY_STATUSES = Object.freeze(["scheduled", "in_transit", "delivered", "partial", "problem", "cancelled"]);
export const PLAN_STATUSES = Object.freeze(["draft", "approved", "withdrawn"]);
export const PLAN_WARNINGS = Object.freeze(["over_capacity", "not_ready", "blocked", "over_remaining"]);
const PLAN_CHANGE_KEYS = Object.freeze(["teamId", "workDate", "qty"]);
// The database's limits (work_plan_check_item, read_work_plan) and the route's own limits on approval.
const MAX_PLAN_QTY = 10_000;
const PLAN_DAYS = 7;
const MAX_PLAN_DAYS = 14;
const MAX_APPROVE_IDS = 500;
const MAX_APPROVE_DAYS = 31;
const MAX_CAPACITY = 100;
const MAX_DELIVERY_QTY = 10_000;
// An instant with its offset: the database session is UTC, so a bare local time would shift.
const INSTANT = /^(\d{4}-\d{2}-\d{2})T([01]\d|2[0-3]):[0-5]\d(:[0-5]\d(\.\d{1,6})?)?(Z|[+-](0\d|1[0-4]):[0-5]\d)$/;
// The same check as work_site_contacts.phone_e164.
const PHONE_E164 = /^\+966(5\d{8}|1\d{8})$|^\+(?!966)[1-9]\d{7,14}$/;
// Row versions are Postgres integers.
const MAX_VERSION = 2_147_483_647;

const invalid = (detail) => { throw new WorkProjectsError("WORK_INPUT_INVALID", 400, detail); };
const isObject = (value) => value !== null && typeof value === "object" && !Array.isArray(value);
const isBlank = (value) => value === undefined || value === null || (typeof value === "string" && !value.trim());

function onlyKeys(value, allowed, detail) {
  if (!isObject(value) || Object.keys(value).some((key) => !allowed.includes(key))) invalid(detail);
}

// Arabic-Indic (U+0660) and Persian (U+06F0) digits to 0-9.
const asciiDigits = (value) => value.replace(/[\u0660-\u0669\u06F0-\u06F9]/g, (digit) => String(digit.charCodeAt(0) & 0xF));
// Invisible direction marks that come with copied Arabic text.
const stripMarks = (value) => value.replace(/[\u061C\u200B-\u200F\u202A-\u202E\u2066-\u2069\uFEFF]/g, "");

// Control characters are removed. Only multiline fields keep line breaks and tabs.
function cleanText(value, multiline) {
  const lines = value.replace(/\r\n?/g, "\n")
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, "");
  return (multiline ? lines : lines.replace(/[\n\t]/g, " ")).trim();
}

// Optional text: null when absent or blank. Lengths count characters, as the database does.
function optionalText(value, max, field, { multiline = false } = {}) {
  if (value === undefined || value === null) return null;
  if (typeof value !== "string") invalid(`${field} must be text`);
  const text = cleanText(value, multiline);
  if ([...text].length > max) invalid(`${field} is longer than ${max} characters`);
  return text || null;
}

function requiredText(value, max, field, options) {
  return optionalText(value, max, field, options) ?? invalid(`${field} is required`);
}

function oneOf(value, allowed, field) {
  if (!allowed.includes(value)) invalid(`${field} is not allowed`);
  return value;
}

function positiveInteger(value, field) {
  if (!Number.isSafeInteger(value) || value <= 0) invalid(`${field} must be a positive whole number`);
  return value;
}

function version(value, field) {
  if (!Number.isSafeInteger(value) || value <= 0 || value > MAX_VERSION) invalid(`${field} must be a version`);
  return value;
}

function quantity(value, field, min = 0, max = MAX_QTY) {
  let number = value;
  if (typeof value === "string") {
    const text = asciiDigits(stripMarks(value)).trim();
    number = /^\d+$/.test(text) ? Number(text) : NaN;
  }
  if (!Number.isInteger(number) || number < min || number > max) invalid(`${field} must be a whole number from ${min} to ${max}`);
  return number;
}

function coordinate(value, limit, field) {
  if (isBlank(value)) return null;
  let number = value;
  if (typeof value === "string") {
    const text = asciiDigits(stripMarks(value)).replace("\u066B", ".").trim();
    number = /^-?\d+(\.\d+)?$/.test(text) ? Number(text) : NaN;
  }
  if (!Number.isFinite(number) || Math.abs(number) > limit) invalid(`${field} is not a coordinate`);
  return number;
}

function coordinates(latitude, longitude, field) {
  const pair = {
    latitude: coordinate(latitude, 90, `${field}latitude`),
    longitude: coordinate(longitude, 180, `${field}longitude`),
  };
  if ((pair.latitude === null) !== (pair.longitude === null)) invalid(`${field}latitude and longitude go together`);
  return pair;
}

function siteCode(value, field) {
  const text = optionalText(value, Infinity, field);
  if (text === null) return null;
  const code = asciiDigits(stripMarks(text)).trim();
  if ([...code].length > SITE_CODE) invalid(`${field} is longer than ${SITE_CODE} characters`);
  return code || null;
}

// Saudi mobiles and landlines in local or international form (also a landline without its 0,
// as Excel stores a number), or another country's number with its + (or 00) prefix. `display` keeps the text as typed; null when there is no number.
export function normalizePhone(text) {
  if (isBlank(text)) return null;
  if (typeof text !== "string") invalid("phone must be text");
  const display = cleanText(text, false);
  if ([...display].length > PHONE_DISPLAY) invalid(`phone is longer than ${PHONE_DISPLAY} characters`);
  const digits = asciiDigits(stripMarks(display)).replace(/[\s-]/g, "").replace(/^00/, "+");
  if (!digits) return null;
  let e164 = digits;
  if (/^0(5\d{8}|1\d{8})$/.test(digits)) e164 = `+966${digits.slice(1)}`;
  else if (/^(5|1)\d{8}$/.test(digits)) e164 = `+966${digits}`;
  else if (/^966(5\d{8}|1\d{8})$/.test(digits)) e164 = `+${digits}`;
  if (!PHONE_E164.test(e164)) invalid("phone is not a valid number");
  return { e164, display };
}

// The typed text (phoneDisplay) wins over phoneE164, so an edited number is never ignored.
function contact(value, field) {
  onlyKeys(value, ["roleLabel", "name", "phoneE164", "phoneDisplay"], `${field} has unknown fields`);
  const typed = normalizePhone(value.phoneDisplay);
  const phone = typed || normalizePhone(value.phoneE164);
  return {
    roleLabel: requiredText(value.roleLabel, ROLE_LABEL, `${field}.roleLabel`),
    name: optionalText(value.name, CONTACT_NAME, `${field}.name`),
    phoneE164: phone?.e164 ?? null,
    phoneDisplay: typed?.display ?? null,
  };
}

function contactList(value, field) {
  if (!Array.isArray(value) || value.length > CONTACTS_PER_SITE) invalid(`${field} must be a list of up to ${CONTACTS_PER_SITE}`);
  return value.map((item, index) => contact(item, `${field}[${index}]`));
}

// One reader per field, shared by new sites and edits.
const SITE_FIELDS = Object.freeze({
  areaId: (value, field) => positiveInteger(value, field),
  siteType: (value, field) => oneOf(value, SITE_TYPES, field),
  siteCode,
  name: (value, field) => requiredText(value, WORK_LIMITS.name, field),
  address: (value, field) => optionalText(value, ADDRESS, field),
  locationPrecision: (value, field) => oneOf(value, PRECISIONS, field),
  workWindow: (value, field) => optionalText(value, WORK_WINDOW, field),
  notes: (value, field) => optionalText(value, WORK_LIMITS.notes, field, { multiline: true }),
  contacts: contactList,
});

export function normalizeSiteInput(raw, { equipmentCodes }) {
  onlyKeys(raw, SITE_KEYS, "site has unknown fields");
  const read = (key, value = raw[key]) => SITE_FIELDS[key](value, key);
  const { latitude, longitude } = coordinates(raw.latitude, raw.longitude, "");

  if (!Array.isArray(raw.lines) || raw.lines.length > equipmentCodes.length) invalid("lines must list each equipment type once");
  const seen = new Set();
  const lines = raw.lines.map((line, index) => {
    onlyKeys(line, ["equipmentTypeCode", "plannedQty"], `lines[${index}] has unknown fields`);
    const code = oneOf(line.equipmentTypeCode, equipmentCodes, `lines[${index}].equipmentTypeCode`);
    if (seen.has(code)) invalid(`lines[${index}].equipmentTypeCode is repeated`);
    seen.add(code);
    return { equipmentTypeCode: code, plannedQty: quantity(line.plannedQty, `lines[${index}].plannedQty`) };
  });
  if (!lines.some((line) => line.plannedQty > 0)) invalid("lines need at least one quantity above zero");

  return {
    areaId: read("areaId"),
    siteType: read("siteType"),
    siteCode: read("siteCode"),
    name: read("name"),
    address: read("address"),
    latitude,
    longitude,
    locationPrecision: read("locationPrecision", raw.locationPrecision ?? "unknown"),
    workWindow: read("workWindow"),
    notes: read("notes"),
    contacts: read("contacts", raw.contacts ?? []),
    lines,
  };
}

export function normalizeAddSitesBody(body, options) {
  onlyKeys(body, ["sites", "source", "clientRequestId"], "unknown fields");
  if (!Array.isArray(body.sites) || body.sites.length < 1 || body.sites.length > WORK_LIMITS.sitesPerCall) {
    invalid(`sites must hold 1 to ${WORK_LIMITS.sitesPerCall} items`);
  }
  const sites = body.sites.map((site, index) => {
    try {
      return normalizeSiteInput(site, options);
    } catch (error) {
      if (error instanceof WorkProjectsError) error.detail = `sites[${index}]: ${error.detail}`;
      throw error;
    }
  });
  return { sites, source: oneOf(body.source, SOURCES, "source") };
}

export function normalizeAreaNames(value) {
  if (!Array.isArray(value) || value.length < 1 || value.length > AREAS_PER_CALL) {
    invalid(`areas must hold 1 to ${AREAS_PER_CALL} names`);
  }
  const names = value.map((name, index) => requiredText(name, AREA_NAME, `areas[${index}]`));
  if (new Set(names).size !== names.length) invalid("an area name is repeated");
  return names;
}

function optionalDate(value, field) {
  if (isBlank(value)) return null;
  const time = typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value) ? Date.parse(`${value}T00:00:00Z`) : NaN;
  // Date.parse rolls 30 February over to March; the round trip refuses it.
  if (Number.isNaN(time) || new Date(time).toISOString().slice(0, 10) !== value) invalid(`${field} must be a date (YYYY-MM-DD)`);
  return value;
}

export function normalizeCreateProject(body) {
  onlyKeys(body, ["name", "customerAccountId", "startDate", "targetDate", "areas", "clientRequestId"], "unknown fields");
  const startDate = optionalDate(body.startDate, "startDate");
  const targetDate = optionalDate(body.targetDate, "targetDate");
  if (startDate && targetDate && targetDate < startDate) invalid("targetDate is before startDate");
  return {
    name: requiredText(body.name, WORK_LIMITS.name, "name"),
    customerAccountId: body.customerAccountId === undefined || body.customerAccountId === null
      ? null : positiveInteger(body.customerAccountId, "customerAccountId"),
    startDate,
    targetDate,
    areas: normalizeAreaNames(body.areas),
  };
}

export function normalizeSiteChanges(body) {
  onlyKeys(body, ["expectedVersion", "changes", "clientRequestId"], "unknown fields");
  const expectedVersion = version(body.expectedVersion, "expectedVersion");
  const raw = body.changes;
  onlyKeys(raw, CHANGE_KEYS, "changes has unknown fields");
  if (Object.keys(raw).length === 0) invalid("changes is empty");

  const changes = {};
  for (const [key, value] of Object.entries(raw)) {
    if (key === "latitude" || key === "longitude") continue;
    changes[key] = SITE_FIELDS[key](value, key);
  }
  // A blank code means "give me one" for a new site, but a site cannot lose its code.
  if ("siteCode" in raw && changes.siteCode === null) invalid("siteCode is required");
  if ("latitude" in raw || "longitude" in raw) {
    if (!("latitude" in raw) || !("longitude" in raw)) invalid("latitude and longitude change together");
    Object.assign(changes, coordinates(raw.latitude, raw.longitude, ""));
  }
  return { expectedVersion, changes };
}

export function normalizeReasonBody(body) {
  onlyKeys(body, ["reason", "clientRequestId"], "unknown fields");
  return { reason: requiredText(body.reason, WORK_LIMITS.reason, "reason", { multiline: true }) };
}

export function normalizeLineBody(body) {
  onlyKeys(body, ["expectedVersion", "equipmentTypeCode", "plannedQty", "reason", "clientRequestId"], "unknown fields");
  const expectedVersion = version(body.expectedVersion, "expectedVersion");
  if (typeof body.equipmentTypeCode !== "string" || !EQUIPMENT_CODE.test(body.equipmentTypeCode)) {
    invalid("equipmentTypeCode is not allowed");
  }
  return {
    expectedVersion,
    equipmentTypeCode: body.equipmentTypeCode,
    plannedQty: quantity(body.plannedQty, "plannedQty"),
    reason: requiredText(body.reason, WORK_LIMITS.reason, "reason", { multiline: true }),
  };
}

export function normalizeReadinessBody(body) {
  onlyKeys(body, ["siteIds", "conditions", "note", "clientRequestId"], "unknown fields");
  const { siteIds, conditions } = body;
  if (!Array.isArray(siteIds) || siteIds.length < 1 || siteIds.length > WORK_LIMITS.sitesPerCall) {
    invalid(`siteIds must hold 1 to ${WORK_LIMITS.sitesPerCall} items`);
  }
  siteIds.forEach((id, index) => positiveInteger(id, `siteIds[${index}]`));
  if (new Set(siteIds).size !== siteIds.length) invalid("a site id is repeated");
  onlyKeys(conditions, MANUAL_READINESS_KEYS, "conditions has unknown or derived keys");
  if (Object.keys(conditions).length === 0) invalid("conditions is empty");
  for (const [key, state] of Object.entries(conditions)) oneOf(state, READINESS_STATES, `conditions.${key}`);
  return { siteIds, conditions, note: optionalText(body.note, WORK_LIMITS.reason, "note", { multiline: true }) };
}

// A reason sets the override, an explicit null clears it.
export function normalizeOverrideBody(body) {
  onlyKeys(body, ["reason", "clientRequestId"], "unknown fields");
  if (body.reason === null) return { reason: null };
  return { reason: requiredText(body.reason, WORK_LIMITS.reason, "reason", { multiline: true }) };
}

// {code: 1-100}, null when absent. With `clearable`, a null value removes a team's override.
function capacityMap(value, { clearable = false } = {}) {
  if (value === undefined || value === null) return null;
  if (!isObject(value) || Object.keys(value).length === 0) invalid("capacities must map equipment types to numbers");
  return Object.fromEntries(Object.entries(value).map(([code, capacity]) => {
    if (!EQUIPMENT_CODE.test(code)) invalid("capacities has an unknown equipment type");
    if (capacity === null && clearable) return [code, null];
    return [code, quantity(capacity, `capacities.${code}`, 1, MAX_CAPACITY)];
  }));
}

export function normalizeSettingsBody(body) {
  onlyKeys(body, ["expectedVersion", "readinessMandatory", "capacities", "clientRequestId"], "unknown fields");
  const expectedVersion = version(body.expectedVersion, "expectedVersion");
  const readinessMandatory = body.readinessMandatory ?? null;
  if (readinessMandatory !== null) {
    if (!Array.isArray(readinessMandatory)) invalid("readinessMandatory must be a list");
    readinessMandatory.forEach((key) => oneOf(key, READINESS_KEYS, "readinessMandatory"));
    if (new Set(readinessMandatory).size !== readinessMandatory.length) invalid("readinessMandatory repeats a condition");
  }
  const capacities = capacityMap(body.capacities);
  if (readinessMandatory === null && capacities === null) invalid("nothing to change");
  return { expectedVersion, readinessMandatory, capacities };
}

// A new team names its manager; an existing one (`update`) changes its capacities only.
export function normalizeTeamBody(body, { update = false } = {}) {
  onlyKeys(body, [update ? "expectedVersion" : "managerTechnicianId", "capacities", "clientRequestId"], "unknown fields");
  if (!update) {
    return {
      managerTechnicianId: positiveInteger(body.managerTechnicianId, "managerTechnicianId"),
      capacities: capacityMap(body.capacities),
    };
  }
  const expectedVersion = version(body.expectedVersion, "expectedVersion");
  const capacities = capacityMap(body.capacities, { clearable: true }) ?? invalid("capacities is required");
  return { expectedVersion, capacities };
}

// Deactivating needs a reason; reactivating does not.
export function normalizeTeamActiveBody(body) {
  onlyKeys(body, ["expectedVersion", "active", "reason", "clientRequestId"], "unknown fields");
  const expectedVersion = version(body.expectedVersion, "expectedVersion");
  if (typeof body.active !== "boolean") invalid("active must be true or false");
  const reason = optionalText(body.reason, WORK_LIMITS.reason, "reason", { multiline: true });
  if (!body.active && reason === null) invalid("reason is required");
  return { expectedVersion, active: body.active, reason };
}

function optionalInstant(value, field) {
  if (isBlank(value)) return null;
  const match = typeof value === "string" ? INSTANT.exec(value) : null;
  if (!match) invalid(`${field} must be an ISO time with Z or an offset`);
  optionalDate(match[1], field);
  return value;
}

const textField = (max, options) => (value, field) => optionalText(value, max, field, options);

// One reader per delivery field. What each status requires is the database's rule.
const DELIVERY_FIELDS = Object.freeze({
  qty: (value, field) => quantity(value, field, 1, MAX_DELIVERY_QTY),
  receivedQty: (value, field) => (isBlank(value) ? null : quantity(value, field, 1, MAX_DELIVERY_QTY)),
  status: (value, field) => oneOf(value, DELIVERY_STATUSES, field),
  plannedDate: optionalDate,
  deliveredAt: optionalInstant,
  vehicle: textField(60),
  driver: textField(120),
  referenceNumber: textField(60),
  receivingPerson: textField(120),
  note: textField(1000, { multiline: true }),
  reason: textField(WORK_LIMITS.reason, { multiline: true }),
});

// A new delivery, or with `partial` the changes to one. Only the keys sent are returned, so an
// absent key stays unchanged and null clears it. Without equipmentCodes the database checks the type.
export function normalizeDeliveryInput(raw, { equipmentCodes, partial }) {
  const keys = Object.keys(DELIVERY_FIELDS);
  onlyKeys(raw, partial ? keys : [...keys, "equipmentTypeCode"], "delivery has unknown fields");
  if (partial && Object.keys(raw).length === 0) invalid("changes is empty");
  if (!partial && !("equipmentTypeCode" in raw && "qty" in raw)) invalid("equipmentTypeCode and qty are required");
  if (!partial && raw.status === "cancelled") invalid("a delivery cannot start as cancelled");

  return Object.fromEntries(Object.entries(raw).map(([key, value]) => {
    if (key !== "equipmentTypeCode") return [key, DELIVERY_FIELDS[key](value, key)];
    const known = typeof value === "string" && (equipmentCodes ? equipmentCodes.includes(value) : EQUIPMENT_CODE.test(value));
    if (!known) invalid("equipmentTypeCode is not allowed");
    return [key, value];
  }));
}

export function normalizeDeliveryUpdateBody(body) {
  onlyKeys(body, ["expectedVersion", "changes", "clientRequestId"], "unknown fields");
  return {
    expectedVersion: version(body.expectedVersion, "expectedVersion"),
    changes: normalizeDeliveryInput(body.changes, { partial: true }),
  };
}

// Work plan (20270103121000_work_plan_commands.sql). Dates against the project's today, states and
// quantities left are the database's rules.
const requiredDate = (value, field) => optionalDate(value, field) ?? invalid(`${field} is required`);

const PLAN_FIELDS = Object.freeze({
  siteId: positiveInteger,
  teamId: positiveInteger,
  equipmentTypeCode: (value, field) => (typeof value === "string" && EQUIPMENT_CODE.test(value)
    ? value : invalid(`${field} is not allowed`)),
  workDate: requiredDate,
  qty: (value, field) => quantity(value, field, 1, MAX_PLAN_QTY),
});

const planDayCount = (value) => (value === undefined || value === null
  ? PLAN_DAYS : quantity(value, "days", 1, MAX_PLAN_DAYS));

export function normalizePlanItemBody(body) {
  onlyKeys(body, [...Object.keys(PLAN_FIELDS), "clientRequestId"], "unknown fields");
  return { item: Object.fromEntries(Object.entries(PLAN_FIELDS).map(([key, read]) => [key, read(body[key], key)])) };
}

// An edit of a draft, or with `move` of an approved item, which needs a reason.
export function normalizePlanChanges(body, { move = false } = {}) {
  onlyKeys(body, ["expectedVersion", "changes", "clientRequestId", ...(move ? ["reason"] : [])], "unknown fields");
  const expectedVersion = version(body.expectedVersion, "expectedVersion");
  onlyKeys(body.changes, PLAN_CHANGE_KEYS, "changes has unknown fields");
  if (Object.keys(body.changes).length === 0) invalid("changes is empty");
  const changes = Object.fromEntries(Object.entries(body.changes)
    .map(([key, value]) => [key, PLAN_FIELDS[key](value, key)]));
  if (!move) return { expectedVersion, changes };
  return { expectedVersion, changes, reason: requiredText(body.reason, WORK_LIMITS.reason, "reason", { multiline: true }) };
}

// The reason is optional here: a draft is discarded without one, and the database asks for it otherwise.
export function normalizePlanWithdrawBody(body) {
  onlyKeys(body, ["expectedVersion", "reason", "clientRequestId"], "unknown fields");
  return {
    expectedVersion: version(body.expectedVersion, "expectedVersion"),
    reason: optionalText(body.reason, WORK_LIMITS.reason, "reason", { multiline: true }),
  };
}

export function normalizePlanSuggestBody(body) {
  onlyKeys(body, ["fromDate", "days", "includeFriday", "clientRequestId"], "unknown fields");
  const includeFriday = body.includeFriday ?? false;
  if (typeof includeFriday !== "boolean") invalid("includeFriday must be true or false");
  return { fromDate: requiredDate(body.fromDate, "fromDate"), days: planDayCount(body.days), includeFriday };
}

// Either the chosen items, or every draft of a bounded range of dates.
export function normalizePlanApproveBody(body) {
  onlyKeys(body, ["itemIds", "from", "to", "clientRequestId"], "unknown fields");
  const itemIds = body.itemIds ?? null;
  const from = optionalDate(body.from, "from");
  const to = optionalDate(body.to, "to");
  if (itemIds !== null) {
    if (from || to) invalid("send itemIds or a range, not both");
    if (!Array.isArray(itemIds) || itemIds.length < 1 || itemIds.length > MAX_APPROVE_IDS) {
      invalid(`itemIds must hold 1 to ${MAX_APPROVE_IDS} items`);
    }
    itemIds.forEach((id, index) => positiveInteger(id, `itemIds[${index}]`));
    if (new Set(itemIds).size !== itemIds.length) invalid("an item id is repeated");
    return { itemIds, from, to };
  }
  if (!from || !to) invalid("send itemIds, or both from and to");
  const days = (Date.parse(to) - Date.parse(from)) / 86_400_000 + 1;
  if (days < 1 || days > MAX_APPROVE_DAYS) invalid(`the range must be 1 to ${MAX_APPROVE_DAYS} days`);
  return { itemIds, from, to };
}

// The board query. A missing from stays null: the database takes the project's today.
export function normalizePlanQuery(query) {
  const from = query.get("from");
  return { from: from === null ? null : requiredDate(from, "from"), days: planDayCount(query.get("days")) };
}

// The id the client repeats on a retry, so a command runs once (work_command_receipts).
export function requestIdFrom(_request, body) {
  const id = body?.clientRequestId;
  if (typeof id !== "string" || !REQUEST_ID.test(id)) invalid("clientRequestId is required (8 to 100 letters, digits, - or _)");
  return id;
}
