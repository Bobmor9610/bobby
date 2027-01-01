// edge-api/src/services/installationRoutes.js
// Installation accounting routes (phase 6, docs/superpowers/specs/2026-12-16-installation-accounting-phase6-design.md).
// Behind the AW, finance and installation switches (area "installation"). Reads: accountant and admin; writes and the
// rule preview: accountant. The Worker checks the body shape and every value; SQL re-checks the actor and every money rule.
import { AW_V2_ROLES, AwV2Error, commandFingerprint, expectedVersion, idempotencyKey, invalid, isObject, isoDate, moneyText, onlyKeys,
  optionalId, positiveId, readBoundedBytes, readBoundedJson, text, workerRequestId } from "./awV2Common.js";
import { cursorFrom, limitFrom } from "./awV2Normalizers.js";
import { ALRAJHI_DEFAULT_PROFILE, MAX_STATEMENT_BYTES, prepareBankStatementImport } from "./bankStatementCsv.js";

const READ = [...AW_V2_ROLES.accountingRead];
const ACC = [...AW_V2_ROLES.accountant];
const SIDES = Object.freeze(["claim", "pay"]);
const WORK_TYPES = Object.freeze(["Installation", "Delivery"]);
const BASES = Object.freeze(["per_unit", "per_order"]);
const OPEN = Object.freeze(["blocked", "suggested"]);
const REASONS = Object.freeze(["ENTITY_UNMAPPED", "CONTRACTOR_UNKNOWN", "QUANTITY_INVALID", "PRICE_MISSING", "PRICE_CONFLICT", "AWAITING_EXECUTION_REVIEW"]);
const CYCLES = Object.freeze(["weekly", "semimonthly", "monthly"]);
const RULE_ACTIONS = Object.freeze(["retire", "auto_approve_on", "auto_approve_off"]);
// Values copied from the SQL commands (the SQL is the real limit).
const CHANNELS = Object.freeze(["email", "whatsapp", "portal", "other"]);
const LINE_ADJUSTMENTS = Object.freeze(["dispute", "dispute_cleared", "write_off"]);
const SETTING_KEYS = Object.freeze(["alertReservedDays", "alertBankGapDays", "alertExceptionDays", "alertClaimOverdueDays"]);
const SOURCE_KEY = /^[a-z0-9_]{2,40}$/;
const P = "INST_PAYLOAD_INVALID";
const Q = "AW_QUERY_INVALID";

const id = (params) => positiveId(params.id, "AW_PAYLOAD_INVALID");
const oneOf = (value, allowed) => (allowed.includes(value) ? value : invalid(P));
const reason = (value) => { const r = text(value, 500, { required: true }); if (r.length < 3) invalid(P); return r; };
const count = (value) => (Number.isSafeInteger(value) && value >= 1 ? value : invalid(P));
// A settlement that holds only copper reimbursements (additions) has no pay lines: 0 is allowed there only.
const countOrZero = (value) => (Number.isSafeInteger(value) && value >= 0 ? value : invalid(P));
const queryOne = (url, name, allowed) => {
  const value = url.searchParams.get(name);
  if (value === null || value === "") return null;
  return allowed.includes(value) ? value : invalid(Q);
};
const queryId = (url, name) => { const value = url.searchParams.get(name); return value ? positiveId(value, Q) : null; };
const queryDate = (url, name) => { const value = url.searchParams.get(name); if (!value) return null; try { return isoDate(value); } catch { return invalid(Q); } };
// Up to 500 rows for the accrual list (bulk approval); the shared limitFrom allows 100.
const accrualLimit = (url) => {
  const value = Number(url.searchParams.get("limit") || 100);
  if (!Number.isSafeInteger(value) || value < 1 || value > 500) invalid(Q);
  return value;
};

export function priceRulePayload(rule) {
  onlyKeys(rule, ["side", "workType", "customerAccountId", "contractorTechnicianId", "cityCode", "basis", "amount", "effectiveFrom",
    "sourceReference", "autoApprove"], P);
  if (rule.autoApprove !== undefined && typeof rule.autoApprove !== "boolean") invalid(P);
  const sourceReference = text(rule.sourceReference, 200, { required: true });
  if (sourceReference.length < 2) invalid(P);
  return { side: oneOf(rule.side, SIDES), workType: oneOf(rule.workType, WORK_TYPES), customerAccountId: optionalId(rule.customerAccountId, P),
    contractorTechnicianId: optionalId(rule.contractorTechnicianId, P), cityCode: text(rule.cityCode, 40) || null, basis: oneOf(rule.basis, BASES),
    amount: moneyText(rule.amount), effectiveFrom: isoDate(rule.effectiveFrom), sourceReference, autoApprove: rule.autoApprove === true };
}

export function accrualFilter(url) {
  const filter = {};
  const set = (key, value) => { if (value !== null && value !== undefined) filter[key] = value; };
  set("side", queryOne(url, "side", SIDES));
  set("status", queryOne(url, "status", OPEN));
  set("reason", queryOne(url, "reason", REASONS));
  set("workType", queryOne(url, "workType", WORK_TYPES));
  const sourceKey = url.searchParams.get("sourceKey");
  if (sourceKey) { if (!SOURCE_KEY.test(sourceKey)) invalid(Q); filter.sourceKey = sourceKey; }
  // "cityCode=" (present, empty) asks for accruals without a city.
  if (url.searchParams.has("cityCode")) {
    const city = url.searchParams.get("cityCode");
    if (city.length > 40) invalid(Q);
    filter.cityCode = city === "" ? null : city;
  }
  set("contractorTechnicianId", queryId(url, "contractorId"));
  return filter;
}

export function createInstallationRoutes({ runtime }) {
  const { command, read, handle, access, json } = runtime;
  const area = "installation";
  const c = (method, name, normalize, extra = {}) => command({ area, roles: ACC, store: "installation", method, command: name, normalize, ...extra });
  const r = (call) => read({ area, roles: READ, call });
  const actor = (a) => ({ actorUserId: a.userId });

  // Bank statement: the raw file bytes (the parser handles the encoding). The preview writes nothing.
  const statement = (write) => handle(async (request, _params, env) => {
    const a = await access(request, env, { area, roles: ACC, write });
    const url = new URL(request.url);
    const profileId = queryId(url, "profileId");
    const fileName = (url.searchParams.get("fileName") || "statement.csv").slice(0, 200);
    const key = write ? idempotencyKey(request) : null;
    let profile = ALRAJHI_DEFAULT_PROFILE;
    if (profileId) {
      const found = (await a.installation.readLookups(actor(a)))?.bankProfiles?.find((p) => p.id === profileId);
      if (!found) throw new AwV2Error("INST_PROFILE_NOT_FOUND", 404);
      profile = found.mapping;
    }
    const bytes = await readBoundedBytes(request, MAX_STATEMENT_BYTES, "INST_STATEMENT_TOO_LARGE");
    if (!bytes.length) invalid(P);
    const prepared = await prepareBankStatementImport({ bytes, fileName, profile, profileId });
    if (!write) return json({ ok: prepared.ok, errors: prepared.errors, warnings: prepared.warnings, preview: prepared.preview }, 200, request, env);
    if (!prepared.ok) return json({ code: "INST_STATEMENT_INVALID", message: "INST_STATEMENT_INVALID", errors: prepared.errors }, 400, request, env);
    const fingerprint = await commandFingerprint("inst_import_bank_statement", { fileSha256: prepared.payload.fileSha256, profileId });
    const result = await a.installation.importBankStatement({ import: prepared.payload, idempotencyKey: key, fingerprint,
      actorUserId: a.userId, workerRequestId: workerRequestId(request) });
    return json({ ...result, preview: prepared.preview }, 200, request, env);
  });

  return {
    lookups: r((a) => a.installation.readLookups(actor(a))),
    summary: r((a, _p, url) => a.installation.readSummary({ ...actor(a), from: queryDate(url, "from"), to: queryDate(url, "to") })),
    exceptions: r((a) => a.installation.readExceptionBox(actor(a))),
    exceptionGroups: r((a) => a.installation.exceptionGroups(actor(a))),
    accruals: r((a, _p, url) => a.installation.listAccruals({ ...actor(a), filter: accrualFilter(url), afterId: cursorFrom(url), limit: accrualLimit(url) })),
    accrualsApprove: c("approveAccruals", "inst_approve_accruals", (b) => {
      onlyKeys(b, ["items"], P);
      if (!Array.isArray(b.items) || b.items.length < 1 || b.items.length > 500) invalid(P);
      return { items: b.items.map((item) => (onlyKeys(item, ["id", "version"], P), { id: positiveId(item.id, P), version: expectedVersion(item.version) })) };
    }),
    accrualManualPrice: c("setManualPrice", "inst_set_manual_price", (b, p) => (onlyKeys(b, ["expectedVersion", "basis", "amount", "reason"], P),
      { accrualId: id(p), expectedVersion: expectedVersion(b.expectedVersion), basis: oneOf(b.basis, BASES), amount: moneyText(b.amount), reason: reason(b.reason) })),
    accrualReleasePay: c("releasePay", "inst_release_pay", (b, p) => (onlyKeys(b, ["reason"], P), { accrualId: id(p), reason: reason(b.reason) })),

    priceRules: r((a, _p, url) => a.installation.listPriceRules({ ...actor(a), side: queryOne(url, "side", SIDES),
      status: queryOne(url, "status", ["active", "retired"]), afterId: cursorFrom(url), limit: limitFrom(url) })),
    priceRulePreview: handle(async (request, _params, env) => {
      const a = await access(request, env, { area, roles: ACC });
      const body = await readBoundedJson(request);
      onlyKeys(body, ["rule"], P);
      return json(await a.installation.previewPriceRule({ rule: priceRulePayload(body.rule), ...actor(a) }), 200, request, env);
    }),
    // After a new rule, price the open accruals now when automatic capture is on; this route never turns it on.
    priceRuleCreate: c("createPriceRule", "inst_create_price_rule", (b) => (onlyKeys(b, ["rule"], P), { rule: priceRulePayload(b.rule) }), {
      creates: true,
      after: (result, { env, ctx, a }) => {
        if (env?.INSTALLATION_ACCRUALS_ENABLED !== "true") return { ...result, repriceAt: "next_sweep" };
        const work = Promise.resolve().then(() => a.installation.captureAccruals({ limit: 500 }))
          .catch((error) => console.warn("Installation reprice after rule failed", { code: String(error?.code || "") }));
        if (ctx?.waitUntil) ctx.waitUntil(work);
        return { ...result, repriceAt: "now" };
      },
    }),
    priceRuleAction: c("updatePriceRule", "inst_update_price_rule", (b, p) => (onlyKeys(b, ["expectedVersion", "action"], P),
      { ruleId: id(p), expectedVersion: expectedVersion(b.expectedVersion), action: oneOf(b.action, RULE_ACTIONS) })),
    entitySourceSave: c("saveEntitySource", "inst_save_entity_source", (b) => {
      onlyKeys(b, ["sourceKey", "customerAccountId"], P);
      if (typeof b.sourceKey !== "string" || !SOURCE_KEY.test(b.sourceKey)) invalid(P);
      return { sourceKey: b.sourceKey, customerAccountId: positiveId(b.customerAccountId, P) };
    }),
    settings: r((a) => a.installation.readSettings(actor(a))),
    settingsSave: c("saveSettings", "inst_save_settings", (b) => {
      onlyKeys(b, ["expectedVersion", "settings"], P);
      onlyKeys(b.settings, SETTING_KEYS, P);
      const keys = Object.keys(b.settings);
      if (!keys.length || keys.some((k) => !Number.isSafeInteger(b.settings[k]) || b.settings[k] < 1 || b.settings[k] > 60)) invalid(P);
      return { expectedVersion: expectedVersion(b.expectedVersion), settings: Object.fromEntries(keys.map((k) => [k, b.settings[k]])) };
    }),

    claims: r((a) => a.installation.readClaimOverview(actor(a))),
    claim: r((a, p, url) => a.installation.readClaimStatement({ statementId: id(p), ...actor(a), afterAccrualId: cursorFrom(url), limit: limitFrom(url) })),
    claimCollection: r((a, p) => a.installation.readStatementCollection({ statementId: id(p), ...actor(a) })),
    claimCycle: c("setClaimCycle", "inst_set_claim_cycle", (b, p) => (onlyKeys(b, ["cycle"], P), { customerAccountId: id(p), cycle: oneOf(b.cycle, CYCLES) })),
    claimIssue: c("issueClaimStatement", "inst_issue_claim_statement", (b, p) => (onlyKeys(b, ["expectedVersion", "expectedLineCount", "expectedGross"], P),
      { statementId: id(p), expectedVersion: expectedVersion(b.expectedVersion), expectedLineCount: count(b.expectedLineCount), expectedGross: moneyText(b.expectedGross) })),
    claimCorrection: c("issueClaimCorrection", "inst_issue_claim_correction", (b, p) => (onlyKeys(b, ["expectedLineCount", "expectedGross"], P),
      { statementId: id(p), expectedLineCount: count(b.expectedLineCount), expectedGross: moneyText(b.expectedGross) }), { creates: true }),
    claimInvoice: c("recordClaimInvoice", "inst_record_claim_invoice", (b, p) => (onlyKeys(b, ["expectedVersion", "invoiceNumber"], P),
      { statementId: id(p), expectedVersion: expectedVersion(b.expectedVersion), invoiceNumber: text(b.invoiceNumber, 60, { required: true }) })),
    claimDelivery: c("recordClaimDelivery", "inst_record_claim_delivery", (b, p) => (onlyKeys(b, ["channel", "recipient", "outcome", "note"], P),
      { statementId: id(p), channel: oneOf(b.channel, CHANNELS), recipient: text(b.recipient, 300, { required: true }),
        outcome: oneOf(b.outcome, ["sent", "failed"]), note: text(b.note, 500) })),
    claimLineAdjustment: c("recordLineAdjustment", "inst_record_line_adjustment", (b, p) => {
      onlyKeys(b, ["kind", "amount", "reason"], P);
      const kind = oneOf(b.kind, LINE_ADJUSTMENTS);
      // Clearing a dispute takes no amount (the whole open dispute is cleared).
      const amount = kind === "dispute_cleared" ? (b.amount === undefined ? null : invalid(P)) : moneyText(b.amount);
      return { claimLineId: id(p), kind, amount, reason: reason(b.reason) };
    }),

    bankImports: r((a, _p, url) => a.installation.readBankImports({ ...actor(a), limit: limitFrom(url) })),
    bankImportPreview: statement(false),
    bankImport: statement(true),
    bankProfileSave: c("saveBankProfile", "inst_save_bank_profile", (b) => {
      onlyKeys(b, ["name", "bank", "mapping"], P);
      const name = text(b.name, 80, { required: true });
      if (name.length < 2 || !isObject(b.mapping) || JSON.stringify(b.mapping).length > 8000) invalid(P);
      return { name, bank: oneOf(b.bank, ["alrajhi", "other"]), mapping: b.mapping };
    }),
    bankReceipts: r((a, _p, url) => a.installation.readOpenReceipts({ ...actor(a), afterId: cursorFrom(url), limit: limitFrom(url) })),
    bankReceiptSuggestions: r((a, p) => a.installation.suggestCollectionMatches({ bankTransactionId: id(p), ...actor(a) })),
    bankAssign: c("assignBankTransaction", "inst_assign_bank_transaction", (b, p) => (onlyKeys(b, ["customerAccountId"], P),
      { bankTransactionId: id(p), customerAccountId: positiveId(b.customerAccountId, P) })),
    bankAllocate: c("allocateCollection", "inst_allocate_collection", (b, p) => {
      onlyKeys(b, ["statementId", "lineIds", "amount"], P);
      if (!Array.isArray(b.lineIds) || b.lineIds.length < 1 || b.lineIds.length > 500) invalid(P);
      return { bankTransactionId: id(p), statementId: positiveId(b.statementId, P), lineIds: b.lineIds.map((x) => positiveId(x, P)), amount: moneyText(b.amount) };
    }),

    settlements: r((a) => a.installation.readSettlementOverview(actor(a))),
    settlement: r((a, p) => a.installation.readSettlement({ settlementId: id(p), ...actor(a) })),
    contractorPay: r((a, p, url) => a.installation.readContractorPay({ contractorTechnicianId: id(p), ...actor(a), afterId: cursorFrom(url), limit: limitFrom(url) })),
    settlementCycle: c("setSettlementCycle", "inst_set_settlement_cycle", (b, p) => (onlyKeys(b, ["cycle"], P),
      { contractorTechnicianId: id(p), cycle: oneOf(b.cycle, CYCLES) })),
    settlementReserve: c("reserveSettlement", "inst_reserve_settlement", (b, p) => (onlyKeys(b, ["expectedVersion", "expectedLineCount", "expectedNet"], P),
      { settlementId: id(p), expectedVersion: expectedVersion(b.expectedVersion), expectedLineCount: countOrZero(b.expectedLineCount), expectedNet: moneyText(b.expectedNet) })),
    // Accountant, or the system owner acting as admin (the same roles and owner check as financeRoutes batchTransfer). SQL stays the final check.
    settlementConfirm: c("confirmSettlementTransfer", "inst_confirm_settlement_transfer", (b, p) => (onlyKeys(b, ["expectedVersion", "bankTransactionId"], P),
      { settlementId: id(p), expectedVersion: expectedVersion(b.expectedVersion), bankTransactionId: positiveId(b.bankTransactionId, P) }),
      { roles: [...AW_V2_ROLES.payoutConfirm], adminMustBeOwner: true }),
    settlementCancel: c("cancelSettlement", "inst_cancel_settlement", (b, p) => (onlyKeys(b, ["expectedVersion", "reason"], P),
      { settlementId: id(p), expectedVersion: expectedVersion(b.expectedVersion), reason: reason(b.reason) })),
    deductionCreate: c("recordDeduction", "inst_record_deduction", (b) => (onlyKeys(b, ["contractorTechnicianId", "serviceOrderId", "amount", "reason", "reference"], P),
      { contractorTechnicianId: positiveId(b.contractorTechnicianId, P), serviceOrderId: optionalId(b.serviceOrderId, P), amount: moneyText(b.amount),
        reason: reason(b.reason), reference: text(b.reference, 200) }), { creates: true }),
    deductionDecision: c("decideDeduction", "inst_decide_deduction", (b, p) => {
      onlyKeys(b, ["expectedVersion", "decision", "note"], P);
      const decision = oneOf(b.decision, ["approve", "dismiss"]);
      const note = text(b.note, 500);
      if (decision === "dismiss" && note.length < 3) invalid(P);
      return { deductionId: id(p), expectedVersion: expectedVersion(b.expectedVersion), decision, note };
    }),
    deductionAdjust: c("adjustDeduction", "inst_adjust_deduction", (b, p) => (onlyKeys(b, ["amount", "reason"], P),
      { deductionId: id(p), amount: moneyText(b.amount), reason: reason(b.reason) })),
  };
}
