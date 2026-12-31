/* global TransformStream -- Workers runtime global (also in Node 18+). */
// Request body ceilings, applied after the security gateway and rate limiting and before any handler
// reads the body. The declared Content-Length is checked first; the body stream is then counted so a
// missing, malformed or misleading header cannot let a handler buffer more than the route allows.
// Bytes pass through unchanged (webhook signatures are computed over the same bytes).
// Route-specific bounded readers (16 KiB engagement JSON, 64 KiB additional works, 5 MiB drafts, ...)
// still apply inside the handlers; these ceilings only stop unbounded reads.

const MiB = 1024 * 1024;

export const DEFAULT_REQUEST_BODY_LIMIT_BYTES = 1 * MiB;

// Routes whose documented contract needs more than the default. Values follow the handlers' own limits.
export const ROUTE_REQUEST_BODY_LIMITS = Object.freeze({
  importJobCreate: 32 * MiB, // inline orders, up to 10,000 rows (importPolicy)
  ordersStatusBatchUpdate: 16 * MiB, // installed desktop sync batches (no item cap in the contract)
  ordersSyncFromAndroid: 16 * MiB,
  providerSyncOrders: 16 * MiB,
  ordersZamilExportReconcile: 16 * MiB, // up to 30,000 export rows
  projectConfigurationDraftSave: 6 * MiB, // handler reader: 5 MiB
  projectConfigurationValidate: 6 * MiB,
  excelPreviewUpload: 26 * MiB, // 25 MiB workbook
  projectSiteImportPreview: 6 * MiB, // 5 MiB workbook + form overhead
  workSiteImportPreview: 6 * MiB, // same ceiling
  projectExecutionAction: 80 * MiB, // existing execution request ceiling
  projectExecutionTransition: 80 * MiB,
  projectExecutionEvidenceAdd: 80 * MiB,
  customerSchoolSubmit: 26 * MiB, // five 5 MiB photos
  orderPhotoUpload: 9 * MiB, // one 8 MiB photo
  technicianOrderPhotoUpload: 9 * MiB,
  technicianInstallationPhotosUpload: 65 * MiB, // eight 8 MiB photos
  technicianAdditionalWorkFileUpload: 6 * MiB, // 5 MiB photo + form overhead
  awTechnicianRefundProof: 11 * MiB, // 10 MiB proof + multipart overhead (awV2Common MAX_PROOF_BYTES + 64 KiB)
  financeFileUpload: 11 * MiB, // same ceiling as the refund proof
  copperTechRecord: 11 * MiB, // copper receipt: same ceiling as the refund proof
  financeInstBankImportPreview: 6 * MiB, // 5 MiB bank statement (bankStatementCsv MAX_STATEMENT_BYTES)
  financeInstBankImport: 6 * MiB,
});

const LIMIT_STATE = Symbol.for("rentit.requestBodyLimit");
// Invalid in JSON (NUL outside a string) and unterminated in multipart (no closing delimiter follows).
const OVER_LIMIT_TERMINATOR = new Uint8Array([0x00, 0x0d, 0x0a, 0x00]);

export class RequestBodyLimitError extends Error {
  constructor(status, code, limitBytes) {
    super(code === "REQUEST_BODY_TOO_LARGE" ? "Request body is too large" : "Invalid Content-Length header");
    this.name = "RequestBodyLimitError";
    this.status = status;
    this.code = code;
    this.limitBytes = limitBytes;
  }
}

export function resolveRequestBodyLimit(routeId) {
  return ROUTE_REQUEST_BODY_LIMITS[routeId] || DEFAULT_REQUEST_BODY_LIMIT_BYTES;
}

export function applyRequestBodyLimit(request, routeId) {
  if (!request?.body || request.method === "GET" || request.method === "HEAD") return { request };
  const limitBytes = resolveRequestBodyLimit(routeId);
  const declared = request.headers.get("content-length");
  if (declared !== null) {
    const trimmed = declared.trim();
    if (!/^\d{1,15}$/.test(trimmed)) return { error: new RequestBodyLimitError(400, "INVALID_CONTENT_LENGTH", limitBytes) };
    if (Number(trimmed) > limitBytes) return { error: new RequestBodyLimitError(413, "REQUEST_BODY_TOO_LARGE", limitBytes) };
  }
  const state = { limitBytes, receivedBytes: 0, exceeded: false };
  // Past the limit, chunks are discarded (nothing more is buffered) and a terminator that no JSON or
  // multipart parser accepts is appended, so the truncated body can never parse. The stream is never
  // errored: erroring it cancels the client upload and the 413 would not arrive. The pipeline answers
  // 413 whenever `exceeded` is set, whatever the handler returned.
  const counter = new TransformStream({
    transform(chunk, controller) {
      if (state.exceeded) return;
      const remaining = limitBytes - state.receivedBytes;
      state.receivedBytes += chunk.byteLength;
      if (chunk.byteLength > remaining) {
        state.exceeded = true;
        if (remaining > 0) controller.enqueue(chunk.subarray(0, remaining));
        controller.enqueue(OVER_LIMIT_TERMINATOR);
        return;
      }
      controller.enqueue(chunk);
    },
  });
  const limited = new Request(request, { body: request.body.pipeThrough(counter), duplex: "half" });
  Object.defineProperty(limited, LIMIT_STATE, { value: state });
  return { request: limited, state };
}

export function readRequestBodyLimitState(request) {
  return request?.[LIMIT_STATE] || null;
}

export function isRequestBodyLimitExceeded(request, error) {
  return error instanceof RequestBodyLimitError || error?.name === "RequestBodyLimitError"
    || Boolean(request?.[LIMIT_STATE]?.exceeded);
}

export function requestBodyLimitError(request, error) {
  if (error instanceof RequestBodyLimitError) return error;
  return new RequestBodyLimitError(413, "REQUEST_BODY_TOO_LARGE", request?.[LIMIT_STATE]?.limitBytes || null);
}
