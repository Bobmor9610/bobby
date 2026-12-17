// edge-api/src/services/copperRoutes.js
// Zamil copper claims, copper A (docs/superpowers/specs/2026-12-17-zamil-copper-claims-design.md). Area "copper": the
// installation switches plus INSTALLATION_COPPER_ENABLED (never in wrangler.toml). Technician: record (multipart receipt),
// list and cancel their own claims. Accounting reads: accountant and admin; accounting writes: accountant only.
// The Worker checks the body shape and every value; SQL re-checks the actor, the order and every money rule.
import { AW_V2_ROLES, AwV2Error, commandFingerprint, expectedVersion, invalid, moneyText, onlyKeys, positiveId, text,
  workerRequestId } from "./awV2Common.js";
import { cursorFrom, limitFrom, orderId } from "./awV2Normalizers.js";
import { putFinanceFile, readFinanceFile } from "./awV2TechnicianRoutes.js";

const READ = [...AW_V2_ROLES.accountingRead];
const ACC = [...AW_V2_ROLES.accountant];
const TECH = [...AW_V2_ROLES.technician];
// Values copied from the SQL commands and inst_read_copper_claims (the SQL is the real limit).
const STATUSES = Object.freeze(["recorded", "submitted", "zamil_approved", "zamil_partial", "zamil_rejected", "final", "cancelled", "open"]);
const DECISIONS = Object.freeze(["approved", "partial", "rejected"]);
const CHOICES = Object.freeze(["receipt", "approved", "company", "technician"]);
const METERS = /^(0|[1-9]\d{0,2})\.\d{2}$/;
const FILE_EXTENSIONS = Object.freeze({ "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp", "application/pdf": "pdf" });
const P = "INST_PAYLOAD_INVALID";
const Q = "AW_QUERY_INVALID";

const id = (params) => positiveId(params.id, "AW_PAYLOAD_INVALID");
const oneOf = (value, allowed) => (allowed.includes(value) ? value : invalid(P));
const reason = (value) => { const r = text(value, 500, { required: true }); if (r.length < 3) invalid(P); return r; };
const optionalReason = (value) => (value === undefined || value === null || value === "" ? "" : reason(value));
// SQL: the pattern, then 0 < metres <= 500.
const meters = (value) => (typeof value === "string" && METERS.test(value) && Number(value) > 0 && Number(value) <= 500 ? value : invalid(P));
const queryId = (url, name) => { const value = url.searchParams.get(name); return value ? positiveId(value, Q) : null; };
// Order ids may carry the ORD- display prefix; other ids may not.
const queryOrderId = (url) => { const value = url.searchParams.get("orderId"); return value ? positiveId(value.replace(/^ORD-/i, ""), Q) : null; };
const queryBool = (url, name) => {
  const value = url.searchParams.get(name);
  if (value === null || value === "") return null;
  return value === "true" ? true : value === "false" ? false : invalid(Q);
};

export function copperClaimFilter(url) {
  const filter = {};
  const set = (key, value) => { if (value !== null && value !== undefined) filter[key] = value; };
  const status = url.searchParams.get("status");
  if (status) { if (!STATUSES.includes(status)) invalid(Q); filter.status = status; }
  set("contractorTechnicianId", queryId(url, "contractorId"));
  set("serviceOrderId", queryOrderId(url));
  set("billable", queryBool(url, "billable"));
  set("billed", queryBool(url, "billed"));
  return filter;
}

export function createCopperRoutes({ runtime, createStorage }) {
  const { command, read, handle, access, json } = runtime;
  const area = "copper";
  const c = (method, name, normalize, extra = {}) => command({ area, roles: ACC, store: "copper", method, command: name, normalize, ...extra });
  const r = (call) => read({ area, roles: READ, call });
  const actor = (a) => ({ actorUserId: a.userId });
  const cancelClaim = (b, p) => (onlyKeys(b, ["expectedVersion", "reason"], P),
    { claimId: id(p), expectedVersion: expectedVersion(b.expectedVersion), reason: reason(b.reason) });

  return {
    // POST /api/technician/orders/:orderId/copper-claims (multipart: file, meters, receiptAmount, note). Every field and the
    // file are validated, then SQL's read-only preflight checks the order (exists, Zamil, the technician's, contractor and account),
    // all before the R2 write and the finance_files row, so a refused order stores nothing. recordClaim re-checks everything.
    techRecord: handle(async (request, params, env) => {
      const a = await access(request, env, { area, roles: TECH, write: true });
      const serviceOrderId = orderId(params);
      const parsed = await readFinanceFile(request);
      const field = (name) => parsed.form.get(name) ?? undefined;
      const input = { serviceOrderId, meters: meters(field("meters")), receiptAmount: moneyText(field("receiptAmount")), note: text(field("note"), 500) };
      await a.copper.recordPreflight({ serviceOrderId, ...actor(a) });
      const { fileId } = await putFinanceFile({ parsed, request, a, purpose: "copper_receipt", createStorage, env });
      const args = { ...input, receiptFileId: fileId };
      const fingerprint = await commandFingerprint("inst_record_copper_claim", args);
      const result = await a.copper.recordClaim({ ...args, idempotencyKey: parsed.key, fingerprint, actorUserId: a.userId,
        workerRequestId: workerRequestId(request) });
      return json(result, result?.replayed === false ? 201 : 200, request, env);
    }),
    techList: read({ area, roles: TECH, call: (a, _p, url) => a.copper.readTechnicianClaims({ ...actor(a), serviceOrderId: queryOrderId(url) }) }),
    techCancel: command({ area, roles: TECH, store: "copper", method: "cancelClaim", command: "inst_cancel_copper_claim", normalize: cancelClaim }),

    claims: r((a, _p, url) => a.copper.readClaims({ ...actor(a), filter: copperClaimFilter(url), afterId: cursorFrom(url), limit: limitFrom(url) })),
    claim: r((a, p) => a.copper.readClaim({ claimId: id(p), ...actor(a) })),
    // The claim is read first (role and existence in SQL); only a copper_receipt file is served, as bytes with safe headers.
    receipt: handle(async (request, params, env) => {
      const a = await access(request, env, { area, roles: READ });
      const claimId = id(params);
      const claim = await a.copper.readClaim({ claimId, ...actor(a) });
      const file = await a.finance.getFile(Number(claim?.receiptFileId));
      const extension = FILE_EXTENSIONS[String(file?.content_type || "").toLowerCase()];
      if (!file?.object_key || file.purpose !== "copper_receipt" || !extension) throw new AwV2Error("FIN_FILE_NOT_FOUND", 404);
      let stored;
      try { stored = await createStorage(env).getFileResponse(file.object_key); } catch { throw new AwV2Error("FIN_FILE_NOT_FOUND", 404); }
      if (!stored?.body || !stored.ok) throw new AwV2Error("FIN_FILE_NOT_FOUND", 404);
      return new Response(stored.body, { status: 200, headers: {
        "Content-Type": String(file.content_type).toLowerCase(), "Content-Disposition": `inline; filename="copper-receipt-${claimId}.${extension}"`,
        "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff", "Content-Security-Policy": "default-src 'none'; sandbox",
      } });
    }),
    cancel: c("cancelClaim", "inst_cancel_copper_claim", cancelClaim),
    submit: c("submitClaim", "inst_submit_copper_claim", (b, p) => (onlyKeys(b, ["expectedVersion", "zamilRequestNumber"], P),
      { claimId: id(p), expectedVersion: expectedVersion(b.expectedVersion), zamilRequestNumber: text(b.zamilRequestNumber, 60, { required: true }) })),
    decision: c("recordDecision", "inst_record_copper_decision", (b, p) => {
      onlyKeys(b, ["expectedVersion", "decision", "approvedAmount", "note"], P);
      const decision = oneOf(b.decision, DECISIONS);
      // Rejected: no amount at all (SQL records 0). Approved and partial: the amount Zamil approved.
      const approvedAmount = decision === "rejected" ? (b.approvedAmount === undefined ? null : invalid(P)) : moneyText(b.approvedAmount);
      return { claimId: id(p), expectedVersion: expectedVersion(b.expectedVersion), decision, approvedAmount, note: text(b.note, 500) };
    }),
    finalize: c("finalizeClaim", "inst_finalize_copper_claim", (b, p) => (onlyKeys(b, ["expectedVersion", "choice", "reason"], P),
      { claimId: id(p), expectedVersion: expectedVersion(b.expectedVersion), choice: oneOf(b.choice, CHOICES), reason: optionalReason(b.reason) })),

    invoices: r((a, _p, url) => a.copper.readInvoices({ ...actor(a), afterId: cursorFrom(url), limit: limitFrom(url) })),
    invoice: r((a, p) => a.copper.readInvoice({ invoiceId: id(p), ...actor(a) })),
    invoiceCreate: c("createInvoice", "inst_create_copper_invoice", (b) => {
      onlyKeys(b, ["claimIds", "expectedNet"], P);
      if (!Array.isArray(b.claimIds) || b.claimIds.length < 1 || b.claimIds.length > 200
        || b.claimIds.some((x) => typeof x !== "number")) invalid(P);
      const claimIds = b.claimIds.map((x) => positiveId(x, P));
      if (new Set(claimIds).size !== claimIds.length) invalid(P);
      return { claimIds, expectedNet: moneyText(b.expectedNet) };
    }, { creates: true }),
    invoiceNumber: c("recordInvoiceNumber", "inst_record_copper_invoice_number", (b, p) => (onlyKeys(b, ["expectedVersion", "invoiceNumber"], P),
      { invoiceId: id(p), expectedVersion: expectedVersion(b.expectedVersion), invoiceNumber: text(b.invoiceNumber, 60, { required: true }) })),
    invoiceCancel: c("cancelInvoice", "inst_cancel_copper_invoice", (b, p) => (onlyKeys(b, ["expectedVersion", "reason"], P),
      { invoiceId: id(p), expectedVersion: expectedVersion(b.expectedVersion), reason: reason(b.reason) })),
  };
}
