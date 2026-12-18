// edge-api/src/services/financeRoutes.js
// Accountant finance routes (customers, bank lines, allocations, refunds, payouts, receivables, evidence files).
// The Worker checks flags, exact role, body shape and enum values; SQL re-checks the actor and every money rule.
import { AW_V2_ROLES, AwV2Error, expectedVersion, invalid, isObject, isoDate, moneyText, onlyKeys, optionalId, positiveId, text } from "./awV2Common.js";
import { cursorFrom, limitFrom } from "./awV2Normalizers.js";
import { REPORTS, buildFinanceWorkbook } from "./awFinanceReports.js";
import { storeFinanceFile } from "./awV2TechnicianRoutes.js";

const BANK_PURPOSES = Object.freeze(["customer_receipt", "contractor_remittance", "contractor_payout", "customer_refund", "unknown"]);
const REFUND_STATUSES = Object.freeze(["approved", "executed_pending_verification", "executed"]);
const PAYABLE_STATUSES = Object.freeze(["awaiting_funds", "ready", "in_batch", "paid", "canceled"]);
const BATCH_STATUSES = Object.freeze(["draft", "transferred", "canceled"]);
const UPLOAD_PURPOSES = Object.freeze(["company_approval", "bank_proof", "offset_proof", "identity_evidence"]);
const SOURCE_KINDS = Object.freeze(["bank_transaction", "credit_note"]);
const FILE_EXTENSIONS = Object.freeze({ "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp", "application/pdf": "pdf" });
const ACCOUNT_KEYS = Object.freeze(["kind", "legalName", "legalNameEn", "vatStatus", "vatNumber", "crNumber", "taxGroupVatNumber", "address", "phone",
  "invoiceChannel", "invoiceRecipient", "paymentTermsDays", "status"]);

// Mirrors fin_record_bank_transaction: upper-case, alphanumerics only; the table check is 2-120 on that form.
function bankReferenceText(value) {
  const raw = text(value, 200, { required: true });
  const normalized = raw.toUpperCase().replace(/[^\p{L}\p{N}]/gu, "");
  if (normalized.length < 2 || normalized.length > 120) invalid("FIN_PAYLOAD_INVALID");
  return raw;
}
const PROFILE_KEYS = Object.freeze(["legalNameAr", "legalNameEn", "brandNameAr", "vatNumber", "crNumber", "addressLine", "city", "postalCode", "phone", "email"]);
// Maximum lengths copied from finance_supplier_profiles / fin_save_supplier_profile (SQL is the real limit).
const PROFILE_MAX = Object.freeze({ legalNameAr: 300, legalNameEn: 300, brandNameAr: 120, addressLine: 300, city: 120, phone: 40, email: 200 });

const READ = [...AW_V2_ROLES.accountingRead];
const ACC = [...AW_V2_ROLES.accountant];
const id = (params) => positiveId(params.id, "AW_PAYLOAD_INVALID");
const list = (value, max) => { if (!Array.isArray(value) || value.length < 1 || value.length > max) invalid("FIN_PAYLOAD_INVALID"); return value; };
const queryEnum = (url, name, allowed) => {
  const value = url.searchParams.get(name);
  if (value === null || value === "") return null;
  if (!allowed.includes(value)) invalid("AW_QUERY_INVALID");
  return value;
};
const queryId = (url, name) => { const value = url.searchParams.get(name); return value ? positiveId(value, "AW_QUERY_INVALID") : null; };
const openOnly = (url) => url.searchParams.get("open") === "1";

export function accountPayload(payload) {
  onlyKeys(payload, ACCOUNT_KEYS, "FIN_PAYLOAD_INVALID");
  if (payload.address !== undefined && !isObject(payload.address)) invalid("FIN_PAYLOAD_INVALID");
  const days = payload.paymentTermsDays;
  if (days !== undefined && days !== null && (!Number.isSafeInteger(days) || days < 0 || days > 365)) invalid("FIN_PAYLOAD_INVALID");
  return payload;
}

export function supplierProfilePayload(b) {
  onlyKeys(b, PROFILE_KEYS, "FIN_PAYLOAD_INVALID");
  if (!/^3\d{13}3$/.test(String(b.vatNumber || "")) || !/^\d{10}$/.test(String(b.crNumber || ""))) invalid("FIN_PAYLOAD_INVALID");
  const payload = {};
  for (const key of PROFILE_KEYS) payload[key] = key === "vatNumber" || key === "crNumber" ? b[key] : text(b[key], PROFILE_MAX[key] ?? 5);
  for (const key of ["legalNameAr", "legalNameEn", "addressLine", "city"]) if (!payload[key]) invalid("FIN_PAYLOAD_INVALID");
  if (payload.city.length < 2 || !/^(\d{5})?$/.test(payload.postalCode)) invalid("FIN_PAYLOAD_INVALID");
  return { payload };
}

const EXPORT_ROW_LIMIT = 5000;
const EXPORT_PAGE_LIMIT = 100;
const XLSX_TYPE = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";

export function createFinanceRoutes({ runtime, createStorage }) {
  const { command, read, handle, access, json } = runtime;
  const c = (method, name, normalize, extra = {}) => command({ area: "finance", roles: ACC, store: "finance", method, command: name, normalize, ...extra });
  const r = (call) => read({ area: "finance", roles: READ, call });
  // Reports: role first, then the report name and ids; the queue export is paged and refuses (never truncates) above 5000 rows.
  const report = (xlsx) => handle(async (request, params, env) => {
    const a = await access(request, env, { area: "finance", roles: READ });
    const name = String(params.report || "");
    if (!REPORTS.includes(name)) invalid("AW_QUERY_INVALID");
    const url = new URL(request.url);
    let data;
    if (name === "reconciliation") data = await a.finance.reconciliation({});
    else if (name === "invariants") data = await a.finance.invariants({});
    else if (name === "customer-statement") data = await a.finance.customerStatement({ accountId: queryId(url, "accountId") ?? invalid("AW_QUERY_INVALID"), branchId: queryId(url, "branchId") });
    else if (name === "contractor-statement") {
      data = await a.awV2.contractorStatement({ contractorTechnicianId: queryId(url, "contractorId") ?? invalid("AW_QUERY_INVALID"), actorUserId: a.userId, actorRole: a.role });
    } else {
      const items = []; let cursorId = null;
      for (let pages = 0; pages <= EXPORT_ROW_LIMIT / EXPORT_PAGE_LIMIT + 1; pages += 1) {
        const page = await a.awV2.list({ actorUserId: a.userId, actorRole: a.role, queue: "awaiting_external_invoice", cursorId, limit: EXPORT_PAGE_LIMIT });
        items.push(...(page?.items || []));
        if (items.length > EXPORT_ROW_LIMIT) throw new AwV2Error("AW_EXPORT_LIMIT", 413);
        if (!page?.nextCursor || page.nextCursor === cursorId) break;
        cursorId = page.nextCursor;
      }
      data = { items };
    }
    if (!xlsx) return json(data, 200, request, env);
    return new Response(buildFinanceWorkbook(name, data, { exportedAt: new Date().toISOString() }), { status: 200, headers: {
      "Content-Type": XLSX_TYPE, "Content-Disposition": `attachment; filename="${name}.xlsx"`,
      "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff" } });
  });
  return {
    reportJson: report(false),
    reportXlsx: report(true),
    customersList: r((a, _p, url) => a.finance.listCustomerAccounts({ query: (url.searchParams.get("q") || "").slice(0, 120), cursorId: cursorFrom(url), limit: limitFrom(url) })),
    customerCreate: c("saveCustomerAccount", "fin_save_customer_account",
      (b) => (onlyKeys(b, ["payload"]), { accountId: null, expectedVersion: null, payload: accountPayload(b.payload) }), { creates: true }),
    customerUpdate: c("saveCustomerAccount", "fin_save_customer_account", (b, p) => (onlyKeys(b, ["expectedVersion", "payload"]),
      { accountId: id(p), expectedVersion: expectedVersion(b.expectedVersion), payload: accountPayload(b.payload) })),
    customerBranchSave: c("saveCustomerBranch", "fin_save_customer_branch", (b, p) => (onlyKeys(b, ["branchId", "name", "address", "status"]),
      { accountId: id(p), branchId: optionalId(b.branchId), name: text(b.name, 200, { required: true }),
        // Omitted address stays null so an update keeps the stored one (SQL coalesce).
        address: b.address === undefined ? null : (isObject(b.address) ? b.address : invalid("FIN_PAYLOAD_INVALID")),
        status: b.status === undefined ? null : (["active", "inactive"].includes(b.status) ? b.status : invalid("FIN_PAYLOAD_INVALID")) })),
    customerStatement: r((a, p, url) => a.finance.customerStatement({ accountId: id(p), branchId: queryId(url, "branchId") })),
    openInvoices: r((a, p) => a.finance.openInvoices({ accountId: id(p) })),
    bankList: r((a, _p, url) => a.finance.listBankTransactions({ purpose: queryEnum(url, "purpose", BANK_PURPOSES), openOnly: openOnly(url),
      cursorId: cursorFrom(url), limit: limitFrom(url) })),
    bankCreate: c("recordBankTransaction", "fin_record_bank_transaction", (b) => {
      onlyKeys(b, ["direction", "valueDate", "amount", "bankReference", "counterparty", "purpose", "customerAccountId", "contractorTechnicianId", "evidenceFileId"], "FIN_PAYLOAD_INVALID");
      if (!["in", "out"].includes(b.direction) || !BANK_PURPOSES.includes(b.purpose)) invalid("FIN_PAYLOAD_INVALID");
      return { direction: b.direction, valueDate: isoDate(b.valueDate), amount: moneyText(b.amount), bankReference: bankReferenceText(b.bankReference),
        counterparty: text(b.counterparty, 300), purpose: b.purpose, customerAccountId: optionalId(b.customerAccountId),
        contractorTechnicianId: optionalId(b.contractorTechnicianId), evidenceFileId: optionalId(b.evidenceFileId) };
    }, { creates: true }),
    remittanceCandidates: r((a, p) => a.finance.remittanceCandidates({ bankTransactionId: id(p) })),
    remittanceMatch: c("matchRemittance", "fin_match_contractor_remittance", (b) => (onlyKeys(b, ["bankTransactionId", "requestId"]),
      { bankTransactionId: positiveId(b.bankTransactionId), requestId: positiveId(b.requestId) })),
    allocate: c("allocate", "fin_allocate", (b) => {
      onlyKeys(b, ["sources", "invoices"], "FIN_PAYLOAD_INVALID");
      const sources = list(b.sources, 10).map((s) => {
        onlyKeys(s, ["kind", "id", "amount"], "FIN_PAYLOAD_INVALID");
        if (!SOURCE_KINDS.includes(s.kind)) invalid("FIN_PAYLOAD_INVALID");
        return { kind: s.kind, id: positiveId(s.id), amount: moneyText(s.amount) };
      });
      const invoices = list(b.invoices, 20).map((i) => (onlyKeys(i, ["externalInvoiceId", "amount"], "FIN_PAYLOAD_INVALID"),
        { externalInvoiceId: positiveId(i.externalInvoiceId), amount: moneyText(i.amount) }));
      return { sources, invoices };
    }),
    refundsList: r((a, _p, url) => a.finance.listRefunds({ status: queryEnum(url, "status", REFUND_STATUSES), cursorId: cursorFrom(url), limit: limitFrom(url) })),
    refundVerify: c("verifyContractorRefund", "fin_verify_contractor_refund", (b, p) => (onlyKeys(b, ["expectedVersion"]),
      { refundId: id(p), expectedVersion: expectedVersion(b.expectedVersion) })),
    refundExecute: c("executeCompanyRefund", "fin_execute_company_refund", (b, p) => (onlyKeys(b, ["expectedVersion", "bankTransactionId"]),
      { refundId: id(p), expectedVersion: expectedVersion(b.expectedVersion), bankTransactionId: positiveId(b.bankTransactionId) })),
    creditRefund: c("approveCreditRefund", "fin_approve_credit_refund", (b) => {
      onlyKeys(b, ["sourceKind", "sourceId", "amount", "reason"]);
      if (!SOURCE_KINDS.includes(b.sourceKind)) invalid("FIN_PAYLOAD_INVALID");
      return { sourceKind: b.sourceKind, sourceId: positiveId(b.sourceId), amount: moneyText(b.amount), reason: text(b.reason, 1000, { required: true }) };
    }, { creates: true }),
    payablesList: r((a, _p, url) => a.finance.listPayables({ contractorTechnicianId: queryId(url, "contractorId"),
      status: queryEnum(url, "status", PAYABLE_STATUSES), cursorId: cursorFrom(url), limit: limitFrom(url) })),
    batchesList: r((a, _p, url) => a.finance.listBatches({ status: queryEnum(url, "status", BATCH_STATUSES), cursorId: cursorFrom(url), limit: limitFrom(url) })),
    batchCreate: c("createBatch", "fin_create_payout_batch", (b) => {
      onlyKeys(b, ["contractorTechnicianId", "payableIds", "offsets"]);
      const payableIds = list(b.payableIds, 100).map((x) => positiveId(x));
      if (new Set(payableIds).size !== payableIds.length) invalid("FIN_PAYLOAD_INVALID");
      const offsets = (b.offsets === undefined ? [] : (Array.isArray(b.offsets) && b.offsets.length <= 20 ? b.offsets : invalid("FIN_PAYLOAD_INVALID")))
        .map((o) => (onlyKeys(o, ["receivableId", "amount"], "FIN_PAYLOAD_INVALID"), { receivableId: positiveId(o.receivableId), amount: moneyText(o.amount) }));
      return { contractorTechnicianId: positiveId(b.contractorTechnicianId), payableIds, offsets };
    }, { creates: true }),
    // Accountant, or the system owner acting as admin. SQL (Rule 7) enforces the owner/second-confirmation rules.
    batchTransfer: command({ area: "finance", roles: [...AW_V2_ROLES.payoutConfirm], store: "finance", method: "confirmBatch", command: "fin_confirm_payout_transfer",
      adminMustBeOwner: true, normalize: (b, p) => (onlyKeys(b, ["expectedVersion", "bankTransactionId"]),
        { batchId: id(p), expectedVersion: expectedVersion(b.expectedVersion), bankTransactionId: positiveId(b.bankTransactionId) }) }),
    batchCancel: c("cancelBatch", "fin_cancel_payout_batch", (b, p) => (onlyKeys(b, ["expectedVersion", "reason"]),
      { batchId: id(p), expectedVersion: expectedVersion(b.expectedVersion), reason: text(b.reason, 1000, { required: true }) })),
    receivablesList: r((a, _p, url) => a.finance.listReceivables({ contractorTechnicianId: queryId(url, "contractorId"), openOnly: openOnly(url), cursorId: cursorFrom(url), limit: limitFrom(url) })),
    receivableOffset: c("recordInstallationOffset", "fin_record_installation_offset", (b, p) => (onlyKeys(b, ["amount", "externalReference", "evidenceFileId"]),
      { receivableId: id(p), amount: moneyText(b.amount), externalReference: text(b.externalReference, 200, { required: true }), evidenceFileId: optionalId(b.evidenceFileId) })),
    // Reads (profile, settings) are open to accountant and admin; only the saves are restricted to the system owner
    // (the Worker checks the grant before any SQL; SQL re-checks it).
    supplierProfileGet: r((a) => a.finance.readSupplierProfile({})),
    supplierProfileSave: command({ area: "finance", roles: ["admin"], store: "finance", method: "saveSupplierProfile", command: "fin_save_supplier_profile",
      ownerOnly: true, normalize: supplierProfilePayload }),
    settingsGet: r((a) => a.finance.readSettings({})),
    settingsSave: command({ area: "finance", roles: ["admin"], store: "finance", method: "saveSettings", command: "fin_save_settings", ownerOnly: true,
      normalize: (b) => {
        onlyKeys(b, ["expectedVersion", "payoutOwnerThreshold", "lateCollectionMinutes"], "FIN_PAYLOAD_INVALID");
        if (!Number.isSafeInteger(b.lateCollectionMinutes) || b.lateCollectionMinutes < 1 || b.lateCollectionMinutes > 1440) invalid("FIN_PAYLOAD_INVALID");
        return { expectedVersion: expectedVersion(b.expectedVersion), payoutOwnerThreshold: moneyText(b.payoutOwnerThreshold), lateCollectionMinutes: b.lateCollectionMinutes };
      } }),
    contractorStatement: r((a, p) => a.awV2.contractorStatement({ contractorTechnicianId: id(p), actorUserId: a.userId, actorRole: a.role })),
    // POST /api/accounting/finance-files?purpose=... (multipart `file`). Everything is validated before any storage write.
    fileUpload: handle(async (request, _params, env) => {
      const a = await access(request, env, { area: "finance", roles: ACC, write: true });
      const purpose = new URL(request.url).searchParams.get("purpose");
      if (!UPLOAD_PURPOSES.includes(purpose)) invalid("FIN_FILE_INVALID");
      const { fileId } = await storeFinanceFile({ request, a, purpose, createStorage, env });
      return json({ id: fileId }, 201, request, env);
    }),
    // Role is checked first (access). The unscoped row is never returned: only the bytes, with safe headers.
    fileView: handle(async (request, params, env) => {
      const a = await access(request, env, { area: "finance", roles: READ });
      const file = await a.finance.getFile(id(params));
      const extension = FILE_EXTENSIONS[String(file?.content_type || "").toLowerCase()];
      if (!file?.object_key || !extension) throw new AwV2Error("FIN_FILE_NOT_FOUND", 404);
      let stored;
      try { stored = await createStorage(env).getFileResponse(file.object_key); } catch { throw new AwV2Error("FIN_FILE_NOT_FOUND", 404); }
      if (!stored?.body || !stored.ok) throw new AwV2Error("FIN_FILE_NOT_FOUND", 404);
      return new Response(stored.body, { status: 200, headers: {
        "Content-Type": String(file.content_type).toLowerCase(), "Content-Disposition": `inline; filename="evidence-${Number(file.id)}.${extension}"`,
        "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff", "Content-Security-Policy": "default-src 'none'; sandbox",
      } });
    }),
  };
}
