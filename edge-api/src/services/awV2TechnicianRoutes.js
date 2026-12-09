// edge-api/src/services/awV2TechnicianRoutes.js
import { AW_V2_ROLES, AwV2Error, FINANCE_UPLOAD_ENVELOPE_BYTES, MAX_PROOF_BYTES, commandFingerprint, databaseErrorCode, expectedVersion, idempotencyKey, invalid, positiveId, readBoundedBytes, workerRequestId } from "./awV2Common.js";
import { cursorFrom, limitFrom, normalizeCollection, normalizeExecutionReport, normalizeReason, normalizeSubmit, normalizeVersionOnly, orderId, requestId } from "./awV2Normalizers.js";
import { createRequestCommand } from "./awV2RequestCommand.js";
import { receiptResponse } from "./awV2Receipt.js";
import { photoBytesMatchMimeType, sha256Hex } from "./additionalWorksService.js";

const PROOF_TYPES = Object.freeze({ "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp", "application/pdf": "pdf" });
export const proofBytesMatch = (bytes, type) => type === "application/pdf"
  ? bytes.length > 4 && bytes[0] === 0x25 && bytes[1] === 0x50 && bytes[2] === 0x44 && bytes[3] === 0x46
  : photoBytesMatchMimeType(bytes, type);

// Shared by technician refund proofs and accountant evidence uploads.
// Step 1: parse and validate everything (key, form, file size/type/bytes, sha256). No storage or database call.
export async function readFinanceFile(request) {
  const key = idempotencyKey(request);
  if (!/^multipart\/form-data/i.test(request.headers.get("content-type") || "")) throw new AwV2Error("FIN_MULTIPART_REQUIRED", 415);
  const raw = await readBoundedBytes(request, FINANCE_UPLOAD_ENVELOPE_BYTES, "FIN_FILE_TOO_LARGE");
  let form;
  try { form = await new Response(raw, { headers: { "content-type": request.headers.get("content-type") } }).formData(); } catch { invalid("FIN_FILE_INVALID"); }
  const files = form.getAll("file").filter((f) => f && typeof f.arrayBuffer === "function");
  if (files.length !== 1) invalid("FIN_FILE_INVALID");
  const type = String(files[0].type || "").toLowerCase(); const bytes = new Uint8Array(await files[0].arrayBuffer());
  if (!PROOF_TYPES[type] || !bytes.byteLength || bytes.byteLength > MAX_PROOF_BYTES || !proofBytesMatch(bytes, type)) invalid("FIN_FILE_INVALID");
  const sha256 = await sha256Hex(bytes);
  return { form, key, bytes, type, sha256, name: String(files[0].name || `proof.${PROOF_TYPES[type]}`).slice(0, 200) };
}

// Step 2: store the private object and register it. The key is deterministic per (actor, idempotency key, sha),
// so an object is never deleted on a later refusal (a concurrent retry may reference it); orphans are reconciled separately.
export async function putFinanceFile({ parsed, request, a, purpose, createStorage, env }) {
  const objectKey = `finance/${purpose}/${a.userId}/${parsed.key}/${parsed.sha256}.${PROOF_TYPES[parsed.type]}`;
  const storage = createStorage(env);
  if (!(typeof storage.fileExists === "function" && await storage.fileExists(objectKey))) await storage.uploadFile(parsed.bytes, objectKey, parsed.type);
  const attached = await a.finance.attachFile({ purpose, objectKey, fileName: parsed.name, contentType: parsed.type,
    sizeBytes: parsed.bytes.byteLength, sha256: parsed.sha256, actorUserId: a.userId, workerRequestId: workerRequestId(request) });
  return { fileId: Number(attached.id), form: parsed.form, key: parsed.key };
}

export async function storeFinanceFile({ request, a, purpose, createStorage, env }) {
  return putFinanceFile({ parsed: await readFinanceFile(request), request, a, purpose, createStorage, env });
}

// One code for "no such refund" and "not yours", so a technician cannot probe refund ids.
const hideRefund = (error) => (error instanceof AwV2Error || !["AW_REQUEST_NOT_FOUND", "FIN_REFUND_NOT_FOUND"].includes(databaseErrorCode(error))
  ? error : new AwV2Error("FIN_REFUND_NOT_FOUND", 404));

export function createAwV2TechnicianRoutes({ runtime, createStorage }) {
  const { command, read, handle, access } = runtime;
  const requestCommand = createRequestCommand(runtime);
  const T = [...AW_V2_ROLES.technician];
  const c = (method, name, normalize, creates = false) => command({ area: "aw", roles: T, store: "awV2", method, command: name, normalize, creates });
  const r = (method, name, normalize) => requestCommand({ area: "aw", roles: T, method, command: name, normalize });
  return {
    quoteContext: read({ area: "aw", roles: T, call: (a, p) => a.awV2.quoteContext({ serviceOrderId: orderId(p), actorUserId: a.userId }) }),
    submit: c("submit", "aw_submit_request", normalizeSubmit, true),
    list: read({ area: "aw", roles: T, call: (a, _p, url) => a.awV2.list({ actorUserId: a.userId, actorRole: "technician", queue: "mine", cursorId: cursorFrom(url), limit: limitFrom(url) }) }),
    get: read({ area: "aw", roles: T, call: (a, p) => a.awV2.get({ requestId: requestId(p), actorUserId: a.userId, actorRole: "technician" }) }),
    // GET .../receipt: «إيصال استلام» PDF. The request is read with the technician's own scope (SQL), so another
    // technician's request is a 404. Never a tax invoice.
    receipt: handle(async (request, params, env) => {
      const a = await access(request, env, { area: "aw", roles: T });
      const detail = await a.awV2.get({ requestId: requestId(params), actorUserId: a.userId, actorRole: "technician" });
      return receiptResponse(a, detail);
    }),
    confirm: r("confirmCustomerPrice", "aw_confirm_customer_price", normalizeVersionOnly),
    collect: r("collect", "fin_record_contractor_collection", normalizeCollection),
    reportExecution: r("reportExecution", "aw_report_execution", normalizeExecutionReport),
    requestCancellation: r("requestCancellation", "aw_request_cancellation", normalizeReason),
    custody: read({ area: "aw", roles: T, call: (a) => a.awV2.contractorStatement({ contractorTechnicianId: null, actorUserId: a.userId, actorRole: "technician" }) }),
    // POST /api/technician/aw-refunds/:id/proof (multipart). Fields: file, expectedVersion, requestId (the request the
    // refund belongs to; contract added in review, see API.md). Needs AW writes and finance writes. Everything is
    // validated, and the refund is checked against the technician's own request, before any R2 write or finance_files row.
    refundProof: handle(async (request, params, env) => {
      const a = await access(request, env, { area: "aw", roles: T, write: true });
      if (env?.FINANCE_WRITES_ENABLED !== "true") throw new AwV2Error("FINANCE_WRITES_DISABLED", 503);
      const refundId = positiveId(params.id, "FIN_REFUND_NOT_FOUND");
      const parsed = await readFinanceFile(request);
      const field = (name) => { const v = parsed.form.get(name); return typeof v === "string" && /^[1-9]\d{0,15}$/.test(v) ? Number(v) : invalid(); };
      const version = expectedVersion(field("expectedVersion"));
      const owningRequestId = field("requestId");
      try {
        const current = await a.awV2.get({ requestId: owningRequestId, actorUserId: a.userId, actorRole: "technician" });
        if (!(current?.refunds || []).some((refund) => Number(refund?.id) === refundId)) throw new AwV2Error("FIN_REFUND_NOT_FOUND", 404);
        const { fileId } = await putFinanceFile({ parsed, request, a, purpose: "refund_proof", createStorage, env });
        const fingerprint = await commandFingerprint("fin_record_refund_proof", { refundId, expectedVersion: version, proofFileId: fileId });
        const result = await a.awV2.recordRefundProof({ refundId, expectedVersion: version, proofFileId: fileId, idempotencyKey: parsed.key, fingerprint,
          actorUserId: a.userId, workerRequestId: workerRequestId(request) });
        return runtime.json(result, 200, request, env);
      } catch (error) { throw hideRefund(error); }
    }),
  };
}
