const CHANNELS = new Set(["call", "whatsapp", "sms", "email", "onsite", "other"]);
const DIRECTIONS = new Set(["outbound", "inbound"]);
const OUTCOMES = new Set([
  "answered",
  "no_answer",
  "busy",
  "wrong_number",
  "confirmed",
  "reschedule_requested",
  "information_provided",
  "escalated",
  "other",
]);
const FOLLOW_UP_PRIORITIES = new Set(["normal", "urgent"]);
const FOLLOW_UP_STATUSES = new Set(["open", "completed", "canceled"]);
const SUBJECT_KINDS = new Set(["order", "complaint", "project-site"]);
const POSTGRES_ISO_INSTANT = /^(\d{4})-(\d{2})-(\d{2})T(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.(\d{1,6}))?(?:Z|[+-](?:0\d|1[0-5]):[0-5]\d)$/;

export function normalizeEngagementSubject(kind, id, projectId) {
  const normalizedKind = normalizedEnum(kind, SUBJECT_KINDS, "kind");
  const normalizedId = positiveInteger(id, "id");
  if (normalizedKind !== "project-site") return { kind: normalizedKind, id: normalizedId };
  return { kind: normalizedKind, id: normalizedId, projectId: positiveInteger(projectId, "projectId") };
}

export function normalizeInteractionCommand(body) {
  const input = objectInput(body, "Interaction command");
  const completeFollowUpId = optionalPositiveInteger(input.completeFollowUpId, "completeFollowUpId");
  const completeFollowUpVersion = optionalNonNegativeInteger(input.completeFollowUpVersion, "completeFollowUpVersion");
  if ((completeFollowUpId === null) !== (completeFollowUpVersion === null)) {
    throw invalid(completeFollowUpId === null ? "completeFollowUpId is required" : "completeFollowUpVersion is required");
  }

  return {
    outcome: normalizedEnum(input.outcome, OUTCOMES, "outcome"),
    channel: normalizedEnum(input.channel, CHANNELS, "channel"),
    direction: normalizedEnum(input.direction, DIRECTIONS, "direction"),
    contactPersonName: boundedText(input.contactPersonName, 200, "contactPersonName"),
    contactPhoneLast4: phoneLast4(input.contactPhone),
    internalNote: boundedText(input.internalNote, 4000, "internalNote"),
    publicNote: boundedText(input.publicNote, 2000, "publicNote"),
    occurredAt: normalizeClientInstant(input.occurredAt, "occurredAt"),
    idempotencyKey: boundedRequiredText(input.idempotencyKey, 16, 160, "idempotencyKey"),
    completeFollowUpId,
    completeFollowUpVersion,
    nextFollowUp: normalizeNextFollowUp(input.nextFollowUp),
  };
}

export function normalizeFollowUpCommand(body) {
  const input = objectInput(body, "Follow-up command");
  return {
    expectedVersion: nonNegativeInteger(input.expectedVersion, "expectedVersion"),
    status: normalizedEnum(input.status, FOLLOW_UP_STATUSES, "status"),
    dueAt: normalizeClientInstant(input.dueAt, "dueAt"),
    reason: boundedRequiredText(input.reason, 1, 2000, "reason"),
    priority: normalizedEnum(input.priority, FOLLOW_UP_PRIORITIES, "priority"),
    assignedUserId: positiveInteger(input.assignedUserId, "assignedUserId"),
  };
}

export function encodeInteractionCursor(row) {
  return toBase64Url(JSON.stringify(normalizeCursorRow(row)));
}

export function decodeInteractionCursor(value) {
  if (typeof value !== "string" || !/^[A-Za-z0-9_-]+$/.test(value)) throw invalid("cursor is invalid");
  let decoded;
  try {
    decoded = fromBase64Url(value);
  } catch {
    throw invalid("cursor is invalid");
  }

  let parsed;
  try {
    parsed = JSON.parse(decoded);
  } catch {
    throw invalid("cursor is invalid");
  }

  return normalizeCursorRow(parsed);
}

export function buildInteractionFingerprintInput(command) {
  return JSON.stringify({
    subject: command.subject,
    channel: command.channel,
    direction: command.direction,
    outcome: command.outcome,
    contactPersonName: command.contactPersonName,
    contactPhoneLast4: command.contactPhoneLast4,
    internalNote: command.internalNote,
    publicNote: command.publicNote,
    occurredAt: command.occurredAt,
    completeFollowUpId: command.completeFollowUpId,
    completeFollowUpVersion: command.completeFollowUpVersion,
    nextFollowUp: command.nextFollowUp,
  });
}

function normalizeNextFollowUp(value) {
  if (value === undefined || value === null) return null;
  const input = objectInput(value, "nextFollowUp");
  return {
    dueAt: normalizeClientInstant(input.dueAt, "dueAt"),
    reason: boundedRequiredText(input.reason, 1, 2000, "reason"),
    priority: normalizedEnum(input.priority, FOLLOW_UP_PRIORITIES, "priority"),
  };
}

function normalizeCursorRow(row) {
  const input = objectInput(row, "cursor");
  return {
    occurredAt: validateDatabaseInstant(input.occurredAt, "occurredAt"),
    id: positiveInteger(input.id, "id"),
  };
}

function normalizedEnum(value, allowed, name) {
  const normalized = String(value ?? "").trim().toLowerCase();
  if (!allowed.has(normalized)) throw invalid(`${name} is invalid`);
  return normalized;
}

function boundedText(value, maximum, name) {
  const raw = String(value ?? "");
  if (raw.length > maximum) throw invalid(`${name} is too long`);
  return raw.trim();
}

function boundedRequiredText(value, minimum, maximum, name) {
  const normalized = boundedText(value, maximum, name);
  if (normalized.length < minimum) throw invalid(`${name} is required`);
  return normalized;
}

function phoneLast4(value) {
  if (value === undefined || value === null || String(value).trim() === "") return "";
  const digits = String(value).replace(/\D/g, "");
  if (digits.length < 4) throw invalid("contactPhone is invalid");
  return digits.slice(-4);
}

function normalizeClientInstant(value, name) {
  const { match, date } = parseInstant(value, name);
  const fraction = match[4] || "";
  let normalizedFraction = fraction ? fraction.padEnd(3, "0") : "000";
  while (normalizedFraction.length > 3 && normalizedFraction.endsWith("0")) {
    normalizedFraction = normalizedFraction.slice(0, -1);
  }
  return `${date.toISOString().slice(0, 19)}.${normalizedFraction}Z`;
}

export function validateDatabaseInstant(value, name = "instant") {
  return parseInstant(value, name, true).input;
}

function parseInstant(value, name, requireExactString = false) {
  const raw = typeof value === "string" ? value : String(value ?? "");
  const input = raw.trim();
  if (requireExactString && (typeof value !== "string" || input !== raw)) throw invalid(`${name} is invalid`);
  const match = input.match(POSTGRES_ISO_INSTANT);
  if (!match || !validCalendarDate(match[1], match[2], match[3])) throw invalid(`${name} is invalid`);
  const date = new Date(input);
  if (Number.isNaN(date.getTime())) throw invalid(`${name} is invalid`);
  return { input, match, date };
}

function validCalendarDate(year, month, day) {
  const date = new Date(0);
  date.setUTCFullYear(Number(year), Number(month) - 1, Number(day));
  date.setUTCHours(0, 0, 0, 0);
  return date.getUTCFullYear() === Number(year)
    && date.getUTCMonth() === Number(month) - 1
    && date.getUTCDate() === Number(day);
}

function positiveInteger(value, name) {
  const number = integer(value);
  if (number === null || number <= 0) throw invalid(`${name} is invalid`);
  return number;
}

function optionalPositiveInteger(value, name) {
  if (value === undefined || value === null) return null;
  return positiveInteger(value, name);
}

function nonNegativeInteger(value, name) {
  const number = integer(value);
  if (number === null || number < 0) throw invalid(`${name} is invalid`);
  return number;
}

function optionalNonNegativeInteger(value, name) {
  if (value === undefined || value === null) return null;
  return nonNegativeInteger(value, name);
}

function integer(value) {
  if (typeof value === "number") return Number.isSafeInteger(value) ? value : null;
  const input = String(value ?? "").trim();
  if (!/^(?:0|[1-9]\d{0,15})$/.test(input)) return null;
  const number = Number(input);
  return Number.isSafeInteger(number) ? number : null;
}

function objectInput(value, name) {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw invalid(`${name} is invalid`);
  return value;
}

function toBase64Url(value) {
  return btoa(value).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

function fromBase64Url(value) {
  const base64 = value.replace(/-/g, "+").replace(/_/g, "/");
  return atob(base64.padEnd(Math.ceil(base64.length / 4) * 4, "="));
}

function invalid(message) {
  return new Error(message);
}
