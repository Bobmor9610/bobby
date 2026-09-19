const ACTIONS = new Set([
  "confirm_delivery",
  "record_installation",
  "require_correction",
  "resubmit_correction",
  "approve_inspection",
  "close_site",
  "admin_override",
]);
const TARGET_STAGES = new Set([
  "assigned",
  "delivered",
  "installed",
  "correction_required",
  "inspected",
  "closed",
]);
const CONTENT_TYPES = new Set([
  "image/jpeg",
  "image/png",
  "image/webp",
  "application/pdf",
]);
const MAX_FILE_BYTES = 10 * 1024 * 1024;
const MAX_REQUEST_BYTES = 80 * 1024 * 1024;
const MAX_FILES = 20;
export const EVIDENCE_CATEGORIES = new Set([
  "serial_number",
  "installation",
  "old_unit",
  "issues_extra_work",
]);
const MAX_QUANTITY_LINES = 200;
export const IDEMPOTENCY_KEY = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

const EVIDENCE_KIND_BY_ACTION = Object.freeze({
  confirm_delivery: "delivery_photo",
  record_installation: "installation_photo",
  require_correction: "correction_report",
  resubmit_correction: "correction_photo",
  approve_inspection: "inspection_report",
  close_site: "closure_document",
  admin_override: "override_evidence",
});

export class ProjectExecutionContractError extends Error {
  constructor(message, status, code) {
    super(message);
    this.name = "ProjectExecutionContractError";
    this.status = status;
    this.code = code;
  }
}

export function validateProjectExecutionRequestHeaders(headers = new Headers()) {
  const declaredBytes = Number(headers.get("content-length") || 0);
  if (Number.isFinite(declaredBytes) && declaredBytes > MAX_REQUEST_BYTES) {
    fail("Execution evidence request is too large", 413, "PROJECT_EXECUTION_REQUEST_TOO_LARGE");
  }
}

export function parseProjectExecutionAction(formData, headers = new Headers()) {
  validateProjectExecutionRequestHeaders(headers);
  if (!formData || typeof formData.get !== "function" || typeof formData.getAll !== "function") {
    fail("multipart/form-data action request required", 422, "PROJECT_EXECUTION_MULTIPART_REQUIRED");
  }
  const siteId = positiveInteger(formData.get("siteId"), "siteId");
  const expectedVersion = positiveInteger(formData.get("expectedVersion"), "expectedVersion");
  const action = String(formData.get("action") || "").trim().toLowerCase();
  if (!ACTIONS.has(action)) {
    fail("Project execution action is invalid", 422, "PROJECT_ACTION_INVALID");
  }
  if (formData.has("nextStage")) {
    fail("Client-selected execution stages are not accepted", 422, "PROJECT_ACTION_STAGE_FORBIDDEN");
  }

  const quantities = parseQuantities(formData.get("quantities"));
  const publicNote = boundedText(formData.get("publicNote"), 2000, "publicNote");
  const internalNote = boundedText(formData.get("internalNote"), 4000, "internalNote");
  const reason = boundedText(formData.get("reason"), 2000, "reason");
  const visibility = String(formData.get("visibility") || "internal").trim().toLowerCase();
  if (!new Set(["internal", "client"]).has(visibility)) {
    fail("Evidence visibility must be internal or client", 422, "PROJECT_EXECUTION_VISIBILITY_INVALID");
  }

  const idempotencyKey = String(
    headers.get("idempotency-key") || formData.get("idempotencyKey") || "",
  ).trim();
  if (!IDEMPOTENCY_KEY.test(idempotencyKey)) {
    fail("A UUID Idempotency-Key is required", 422, "PROJECT_IDEMPOTENCY_KEY_REQUIRED");
  }

  const files = formData.getAll("evidence")
    .filter((item) => item && typeof item.arrayBuffer === "function");
  validateFiles(files);

  let evidenceCategory = null;
  if (files.length) {
    evidenceCategory = String(formData.get("evidenceCategory") || "").trim();
    if (!EVIDENCE_CATEGORIES.has(evidenceCategory)) {
      fail("Evidence category must be serial_number, installation, old_unit, or issues_extra_work", 422, "PROJECT_EXECUTION_EVIDENCE_CATEGORY_INVALID");
    }
  }

  const result = {
    siteId,
    expectedVersion,
    action,
    quantities,
    publicNote,
    internalNote,
    reason,
    evidenceKind: EVIDENCE_KIND_BY_ACTION[action],
    evidenceCategory,
    visibility,
    idempotencyKey,
    files,
  };

  if (action === "admin_override") {
    const targetStage = String(formData.get("targetStage") || "").trim().toLowerCase();
    if (!TARGET_STAGES.has(targetStage)) {
      fail("A valid targetStage is required for admin override", 422, "PROJECT_ACTION_STAGE_INVALID");
    }
    if (reason.length < 20) {
      fail("Admin override requires a detailed reason", 422, "PROJECT_OVERRIDE_REASON_REQUIRED");
    }
    result.targetStage = targetStage;
    result.allowIncompleteClosure = String(formData.get("allowIncompleteClosure") || "false").trim().toLowerCase() === "true";
  }

  return result;
}

export function toDatabaseQuantities(quantities) {
  return quantities.map((item) => ({
    equipmentTypeId: item.equipmentTypeId,
    ...(item.deliveredUnits !== undefined ? { deliveredUnitCount: item.deliveredUnits } : {}),
    ...(item.installedUnits !== undefined ? { installedUnitCount: item.installedUnits } : {}),
    ...(item.acceptedUnits !== undefined ? { acceptedUnitCount: item.acceptedUnits } : {}),
  }));
}

export function databaseEvidenceKind(action) {
  if (action === "approve_inspection") return "inspection_report";
  if (action === "close_site") return "closure_document";
  return "stage_proof";
}

export function actionRequiresEvidence(action, reason = "") {
  if (["record_installation", "resubmit_correction", "approve_inspection"].includes(action)) return true;
  if (action === "close_site") return String(reason || "").trim().length < 10;
  return false;
}

function parseQuantities(rawValue) {
  let quantities;
  try {
    quantities = JSON.parse(String(rawValue || "[]"));
  } catch {
    fail("quantities must be valid JSON", 422, "PROJECT_ACTION_QUANTITIES_INVALID");
  }
  if (!Array.isArray(quantities) || quantities.length > MAX_QUANTITY_LINES) {
    fail("quantities must be a bounded array", 422, "PROJECT_ACTION_QUANTITIES_INVALID");
  }
  const seen = new Set();
  return quantities.map((item) => {
    if (!item || typeof item !== "object" || Array.isArray(item)) {
      fail("Each quantity line must be an object", 422, "PROJECT_ACTION_QUANTITIES_INVALID");
    }
    const equipmentTypeId = positiveInteger(item.equipmentTypeId, "equipmentTypeId");
    if (seen.has(equipmentTypeId)) {
      fail("Equipment quantity lines must be unique", 422, "PROJECT_ACTION_QUANTITIES_INVALID");
    }
    seen.add(equipmentTypeId);
    const normalized = { equipmentTypeId };
    let countFields = 0;
    for (const field of ["deliveredUnits", "installedUnits", "acceptedUnits"]) {
      if (item[field] === undefined) continue;
      const count = Number(item[field]);
      if (!Number.isInteger(count) || count < 0) {
        fail(`${field} must be a non-negative integer`, 422, "PROJECT_ACTION_QUANTITIES_INVALID");
      }
      normalized[field] = count;
      countFields += 1;
    }
    if (!countFields) {
      fail("Each quantity line requires at least one count", 422, "PROJECT_ACTION_QUANTITIES_INVALID");
    }
    return normalized;
  });
}

function validateFiles(files) {
  if (files.length > MAX_FILES) {
    fail(`At most ${MAX_FILES} evidence files are allowed`, 413, "PROJECT_EXECUTION_EVIDENCE_TOO_LARGE");
  }
  let totalBytes = 0;
  for (const file of files) {
    const size = Number(file.size || 0);
    const type = String(file.type || "").trim().toLowerCase();
    if (!CONTENT_TYPES.has(type)) {
      fail("Evidence must be JPEG, PNG, WebP, or PDF", 415, "PROJECT_EXECUTION_EVIDENCE_TYPE_UNSUPPORTED");
    }
    if (!Number.isInteger(size) || size < 1 || size > MAX_FILE_BYTES) {
      fail("Each evidence file must be between 1 byte and 10 MiB", 413, "PROJECT_EXECUTION_EVIDENCE_TOO_LARGE");
    }
    totalBytes += size;
  }
  if (totalBytes > MAX_REQUEST_BYTES) {
    fail("Execution evidence request is too large", 413, "PROJECT_EXECUTION_REQUEST_TOO_LARGE");
  }
}

function positiveInteger(value, field) {
  const number = Number(value);
  if (!Number.isInteger(number) || number <= 0) {
    fail(`${field} must be a positive integer`, 422, "PROJECT_EXECUTION_ACTION_INVALID");
  }
  return number;
}

function boundedText(value, max, field) {
  const text = String(value || "").trim();
  if (text.length > max) {
    fail(`${field} must not exceed ${max} characters`, 422, "PROJECT_EXECUTION_ACTION_INVALID");
  }
  return text;
}

function fail(message, status, code) {
  throw new ProjectExecutionContractError(message, status, code);
}
