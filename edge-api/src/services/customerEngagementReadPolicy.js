const DEFAULT_LIMIT = 25;
const MAX_LIMIT = 100;
const MAX_CURSOR_LENGTH = 512;
const SCOPES = new Set(["mine", "workspace"]);
const DUE_FILTERS = new Set(["all", "overdue", "today", "tomorrow", "upcoming"]);
const SUBJECT_TYPES = new Set(["all", "zamil", "school", "complaint"]);
const MAX_SEARCH_LENGTH = 120;

export function readEngagementListQuery(url, { timeline = false } = {}) {
  const limit = readLimit(url.searchParams.get("limit"));
  const cursor = readCursor(url.searchParams.get("cursor"), timeline ? "timeline" : "follow-up");
  if (timeline) return { limit, cursor };

  const scope = String(url.searchParams.get("scope") || "mine").trim().toLowerCase();
  const due = String(url.searchParams.get("due") || "all").trim().toLowerCase();
  const subjectType = String(url.searchParams.get("subjectType") || "all").trim().toLowerCase();
  const search = String(url.searchParams.get("search") || "").trim();
  if (!SCOPES.has(scope) || !DUE_FILTERS.has(due) || !SUBJECT_TYPES.has(subjectType) || search.length > MAX_SEARCH_LENGTH) throw invalid();
  return { limit, cursor, scope, due, subjectType, search };
}

export function encodeEngagementCursor(kind, row) {
  const timestamp = kind === "timeline" ? row?.occurredAt : row?.dueAt;
  const id = Number(row?.id);
  if (!validInstant(timestamp) || !Number.isSafeInteger(id) || id <= 0) throw invalid();
  const raw = JSON.stringify({ kind, timestamp, id });
  return toBase64Url(raw);
}

function readLimit(value) {
  const text = String(value || "").trim();
  if (!text) return DEFAULT_LIMIT;
  if (!/^[1-9]\d*$/.test(text)) throw invalid();
  return Math.min(MAX_LIMIT, Number(text));
}

function readCursor(value, kind) {
  const text = String(value || "").trim();
  if (!text) return null;
  if (text.length > MAX_CURSOR_LENGTH) throw invalid();
  let parsed;
  try {
    parsed = JSON.parse(fromBase64Url(text));
  } catch {
    throw invalid();
  }
  if (!parsed || parsed.kind !== kind || !validInstant(parsed.timestamp)) throw invalid();
  const id = Number(parsed.id);
  if (!Number.isSafeInteger(id) || id <= 0) throw invalid();
  // Keep database precision: converting through Date drops PostgreSQL microseconds.
  return { timestamp: parsed.timestamp, id };
}

function validInstant(value) {
  return typeof value === "string" && value.trim() !== "" && Number.isFinite(Date.parse(value));
}

function toBase64Url(value) {
  return btoa(value).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

function fromBase64Url(value) {
  const base64 = value.replace(/-/g, "+").replace(/_/g, "/");
  return atob(base64.padEnd(Math.ceil(base64.length / 4) * 4, "="));
}

function invalid() {
  const error = new Error("Customer engagement query is invalid");
  error.code = "CUSTOMER_ENGAGEMENT_READ_INVALID";
  return error;
}
