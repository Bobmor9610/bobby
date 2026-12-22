// Additional works accounting phase 1: adapter method -> service-role RPC and its named arguments.
// Argument names are camelCase here and p_snake_case in SQL; the contract test compares both.
const K = ["idempotencyKey", "fingerprint", "actorUserId", "workerRequestId"];
const spec = (fn, params) => Object.freeze({ fn, params: Object.freeze(params) });

export const AW_V2_RPC = Object.freeze({
  quoteContext: spec("aw_read_quote_context", ["serviceOrderId", "actorUserId"]),
  submit: spec("aw_submit_request", ["serviceOrderId", "buyerKind", "lines", "parentRequestId", ...K]),
  confirmCustomerPrice: spec("aw_confirm_customer_price", ["requestId", "expectedVersion", ...K]),
  decidePricing: spec("aw_decide_pricing", ["requestId", "expectedVersion", "lines", "note", ...K]),
  assignBuyer: spec("aw_assign_buyer", ["requestId", "expectedVersion", "customerAccountId", "branchId", ...K]),
  recordCompanyApproval: spec("aw_record_company_approval", ["requestId", "expectedVersion", "representativeName", "approvedGross", "reference", "evidenceFileId", ...K]),
  requestCancellation: spec("aw_request_cancellation", ["requestId", "expectedVersion", "reason", ...K]),
  declineCancellation: spec("aw_decline_cancellation", ["requestId", "expectedVersion", "reason", ...K]),
  cancel: spec("aw_cancel_request", ["requestId", "expectedVersion", "reason", ...K]),
  collect: spec("fin_record_contractor_collection", ["requestId", "expectedVersion", "amount", "receivedAt", ...K]),
  verifyDirectTransfer: spec("fin_verify_direct_transfer", ["requestId", "expectedVersion", "bankTransactionId", "receivedAt", ...K]),
  reportExecution: spec("aw_report_execution", ["requestId", "expectedVersion", "lines", ...K]),
  reviewExecution: spec("aw_review_execution", ["requestId", "expectedVersion", "action", "supplyDate", "invoiceDueDate", "note", ...K]),
  recordExternalInvoice: spec("aw_record_external_invoice", ["requestId", "kind", "number", "issueDate", "grossAmount", "originalInvoiceId", "refundId", "correctionId", "deliveredTo", ...K]),
  recordQuantityCorrection: spec("aw_record_quantity_correction", ["requestId", "expectedVersion", "lines", "reason", ...K]),
  close: spec("aw_close_request", ["requestId", "expectedVersion", ...K]),
  recordRefundProof: spec("fin_record_refund_proof", ["refundId", "expectedVersion", "proofFileId", ...K]),
  list: spec("aw_read_requests", ["actorUserId", "actorRole", "queue", "cursorId", "limit"]),
  counts: spec("aw_read_queue_counts", []),
  get: spec("aw_read_request", ["requestId", "actorUserId", "actorRole"]),
  orderSummary: spec("aw_read_order_summary", ["serviceOrderId"]),
  contractorStatement: spec("fin_read_contractor_statement", ["contractorTechnicianId", "actorUserId", "actorRole"]),
});

export const FINANCE_RPC = Object.freeze({
  saveSupplierProfile: spec("fin_save_supplier_profile", ["payload", ...K]),
  readSupplierProfile: spec("fin_read_supplier_profile", []),
  saveSettings: spec("fin_save_settings", ["expectedVersion", "payoutOwnerThreshold", "lateCollectionMinutes", ...K]),
  readSettings: spec("fin_read_settings", []),
  saveCustomerAccount: spec("fin_save_customer_account", ["accountId", "expectedVersion", "payload", ...K]),
  saveCustomerBranch: spec("fin_save_customer_branch", ["accountId", "branchId", "name", "address", "status", ...K]),
  listCustomerAccounts: spec("fin_read_customer_accounts", ["query", "cursorId", "limit"]),
  customerStatement: spec("fin_read_customer_statement", ["accountId", "branchId"]),
  openInvoices: spec("fin_read_open_invoices", ["accountId"]),
  // Billing identity (20261219100000).
  readIdentity: spec("cust_read_identity", ["accountId", "actorUserId"]),
  approveIdentity: spec("cust_approve_identity", ["accountId", "expectedVersion", "payload", "daftraBefore", ...K]),
  retryIdentityWrite: spec("daftra_outbox_retry", ["outboxId", "expectedVersion", "newBefore", ...K]),
  attachFile: spec("fin_attach_file", ["purpose", "objectKey", "fileName", "contentType", "sizeBytes", "sha256", "actorUserId", "workerRequestId"]),
  recordBankTransaction: spec("fin_record_bank_transaction", ["direction", "valueDate", "amount", "bankReference", "counterparty", "purpose", "customerAccountId", "contractorTechnicianId", "evidenceFileId", ...K]),
  listBankTransactions: spec("fin_read_bank_transactions", ["purpose", "openOnly", "cursorId", "limit"]),
  remittanceCandidates: spec("fin_read_remittance_candidates", ["bankTransactionId"]),
  matchRemittance: spec("fin_match_contractor_remittance", ["bankTransactionId", "requestId", ...K]),
  allocate: spec("fin_allocate", ["sources", "invoices", ...K]),
  listRefunds: spec("fin_read_refunds", ["status", "cursorId", "limit"]),
  verifyContractorRefund: spec("fin_verify_contractor_refund", ["refundId", "expectedVersion", ...K]),
  executeCompanyRefund: spec("fin_execute_company_refund", ["refundId", "expectedVersion", "bankTransactionId", ...K]),
  approveCreditRefund: spec("fin_approve_credit_refund", ["sourceKind", "sourceId", "amount", "reason", ...K]),
  listPayables: spec("fin_read_payables", ["contractorTechnicianId", "status", "cursorId", "limit"]),
  listBatches: spec("fin_read_payout_batches", ["status", "cursorId", "limit"]),
  createBatch: spec("fin_create_payout_batch", ["contractorTechnicianId", "payableIds", "offsets", ...K]),
  confirmBatch: spec("fin_confirm_payout_transfer", ["batchId", "expectedVersion", "bankTransactionId", ...K]),
  cancelBatch: spec("fin_cancel_payout_batch", ["batchId", "expectedVersion", "reason", ...K]),
  listReceivables: spec("fin_read_receivables_page", ["contractorTechnicianId", "openOnly", "cursorId", "limit"]),
  recordInstallationOffset: spec("fin_record_installation_offset", ["receivableId", "amount", "externalReference", "evidenceFileId", ...K]),
  reconciliation: spec("fin_read_reconciliation", []),
  invariants: spec("fin_read_invariants", []),
  claimAlerts: spec("fin_claim_accountant_alerts", ["limit"]),
  knownFileKeys: spec("fin_read_known_file_keys", ["keys"]),
});

// Installation accounting phase 2 (supabase/migrations/20261212160000_installation_pricing_accruals.sql).
// captureAccruals is the system sweep (no actor); the others are accountant commands for the later routes.
export const INSTALLATION_RPC = Object.freeze({
  captureAccruals: spec("inst_capture_accruals", ["limit"]),
  saveEntitySource: spec("inst_save_entity_source", ["sourceKey", "customerAccountId", "actorUserId"]),
  createPriceRule: spec("inst_create_price_rule", ["rule", "idempotencyKey", "fingerprint", "actorUserId", "workerRequestId"]),
  updatePriceRule: spec("inst_update_price_rule", ["ruleId", "expectedVersion", "action", "actorUserId"]),
  approveAccruals: spec("inst_approve_accruals", ["items", "actorUserId"]),
  setManualPrice: spec("inst_set_manual_price", ["accrualId", "expectedVersion", "basis", "amount", "reason", "actorUserId"]),
  exceptionGroups: spec("inst_read_exception_groups", ["actorUserId"]),
  prepareClaimDrafts: spec("inst_prepare_claim_drafts", []),
  setClaimCycle: spec("inst_set_claim_cycle", ["customerAccountId", "cycle", "actorUserId"]),
  issueClaimStatement: spec("inst_issue_claim_statement", ["statementId", "expectedVersion", "expectedLineCount", "expectedGross",
    "idempotencyKey", "fingerprint", "actorUserId", "workerRequestId"]),
  issueClaimCorrection: spec("inst_issue_claim_correction", ["statementId", "expectedLineCount", "expectedGross", "idempotencyKey",
    "fingerprint", "actorUserId", "workerRequestId"]),
  recordClaimInvoice: spec("inst_record_claim_invoice", ["statementId", "expectedVersion", "invoiceNumber", "actorUserId"]),
  recordClaimDelivery: spec("inst_record_claim_delivery", ["statementId", "channel", "recipient", "outcome", "note", "actorUserId"]),
  readClaimStatement: spec("inst_read_claim_statement", ["statementId", "actorUserId", "afterAccrualId", "limit"]),
  readClaimOverview: spec("inst_read_claim_overview", ["actorUserId"]),
  // Phase 4 (20261216120000_installation_collections.sql): bank statement import and proof of collection.
  saveBankProfile: spec("inst_save_bank_profile", ["name", "bank", "mapping", "actorUserId"]),
  importBankStatement: spec("inst_import_bank_statement", ["import", ...K]),
  assignBankTransaction: spec("inst_assign_bank_transaction", ["bankTransactionId", "customerAccountId", "actorUserId"]),
  allocateCollection: spec("inst_allocate_collection", ["bankTransactionId", "statementId", "lineIds", "amount", ...K]),
  recordLineAdjustment: spec("inst_record_line_adjustment", ["claimLineId", "kind", "amount", "reason", "actorUserId"]),
  suggestCollectionMatches: spec("inst_suggest_collection_matches", ["bankTransactionId", "actorUserId"]),
  autoMatchCollections: spec("inst_auto_match_collections", ["limit"]),
  readStatementCollection: spec("inst_read_statement_collection", ["statementId", "actorUserId"]),
  readOpenReceipts: spec("inst_read_open_receipts", ["actorUserId", "afterId", "limit"]),
  readBankImports: spec("inst_read_bank_imports", ["actorUserId", "limit"]),
  // Phase 5 (20261216140000_installation_contractor_settlements.sql): contractor settlements and deductions.
  prepareSettlementDrafts: spec("inst_prepare_settlement_drafts", []),
  setSettlementCycle: spec("inst_set_settlement_cycle", ["contractorTechnicianId", "cycle", "actorUserId"]),
  reserveSettlement: spec("inst_reserve_settlement", ["settlementId", "expectedVersion", "expectedLineCount", "expectedNet", ...K]),
  confirmSettlementTransfer: spec("inst_confirm_settlement_transfer", ["settlementId", "expectedVersion", "bankTransactionId", ...K]),
  cancelSettlement: spec("inst_cancel_settlement", ["settlementId", "expectedVersion", "reason", "actorUserId"]),
  recordDeduction: spec("inst_record_deduction", ["contractorTechnicianId", "serviceOrderId", "amount", "reason", "reference", ...K]),
  decideDeduction: spec("inst_decide_deduction", ["deductionId", "expectedVersion", "decision", "note", "actorUserId"]),
  adjustDeduction: spec("inst_adjust_deduction", ["deductionId", "amount", "reason", ...K]),
  releasePay: spec("inst_release_pay", ["accrualId", "reason", "actorUserId"]),
  readSettlement: spec("inst_read_settlement", ["settlementId", "actorUserId"]),
  readContractorPay: spec("inst_read_contractor_pay", ["contractorTechnicianId", "actorUserId", "afterId", "limit"]),
  readSettlementOverview: spec("inst_read_settlement_overview", ["actorUserId"]),
  // Phase 6 (20261216160000_installation_accountant_reads.sql): settings, screen reads and the price rule preview.
  readSettings: spec("inst_read_settings", ["actorUserId"]),
  saveSettings: spec("inst_save_settings", ["expectedVersion", "settings", "actorUserId"]),
  listPriceRules: spec("inst_list_price_rules", ["actorUserId", "side", "status", "afterId", "limit"]),
  listAccruals: spec("inst_list_accruals", ["actorUserId", "filter", "afterId", "limit"]),
  readLookups: spec("inst_read_lookups", ["actorUserId"]),
  readExceptionBox: spec("inst_read_exception_box", ["actorUserId"]),
  readSummary: spec("inst_read_summary", ["actorUserId", "from", "to"]),
  previewPriceRule: spec("inst_preview_price_rule", ["rule", "actorUserId"]),
});

// Zamil copper claims, copper A (supabase/migrations/20261218100000_installation_copper_claims.sql). The two cancels
// take no idempotency key in SQL, so none is sent.
export const COPPER_RPC = Object.freeze({
  // Read-only: the actor, order and party checks of recordClaim, run before the receipt is stored (ruling C11).
  recordPreflight: spec("inst_copper_record_preflight", ["serviceOrderId", "actorUserId"]),
  recordClaim: spec("inst_record_copper_claim", ["serviceOrderId", "meters", "receiptAmount", "receiptFileId", "note", ...K]),
  cancelClaim: spec("inst_cancel_copper_claim", ["claimId", "expectedVersion", "reason", "actorUserId"]),
  submitClaim: spec("inst_submit_copper_claim", ["claimId", "expectedVersion", "zamilRequestNumber", ...K]),
  recordDecision: spec("inst_record_copper_decision", ["claimId", "expectedVersion", "decision", "approvedAmount", "note", ...K]),
  finalizeClaim: spec("inst_finalize_copper_claim", ["claimId", "expectedVersion", "choice", "reason", ...K]),
  readClaims: spec("inst_read_copper_claims", ["actorUserId", "filter", "afterId", "limit"]),
  readClaim: spec("inst_read_copper_claim", ["claimId", "actorUserId"]),
  readTechnicianClaims: spec("inst_read_technician_copper_claims", ["actorUserId", "serviceOrderId"]),
  createInvoice: spec("inst_create_copper_invoice", ["claimIds", "expectedNet", ...K]),
  recordInvoiceNumber: spec("inst_record_copper_invoice_number", ["invoiceId", "expectedVersion", "invoiceNumber", ...K]),
  cancelInvoice: spec("inst_cancel_copper_invoice", ["invoiceId", "expectedVersion", "reason", "actorUserId"]),
  readInvoices: spec("inst_read_copper_invoices", ["actorUserId", "afterId", "limit"]),
  readInvoice: spec("inst_read_copper_invoice", ["invoiceId", "actorUserId"]),
});

// Daftra client sync D1 (supabase/migrations/20261217100000_daftra_client_sync.sql). startPull, ingestClients,
// finishPull and applyMatching are the system pull (no actor unless an accountant asked for the pull).
export const DAFTRA_RPC = Object.freeze({
  startPull: spec("daftra_start_pull", ["triggeredByUserId"]),
  ingestClients: spec("daftra_ingest_clients", ["runId", "rows"]),
  finishPull: spec("daftra_finish_pull", ["runId", "complete", "errorCode"]),
  applyMatching: spec("daftra_apply_matching", []),
  readStatus: spec("daftra_read_status", ["actorUserId"]),
  readQueue: spec("daftra_read_queue", ["actorUserId", "list", "afterId", "limit"]),
  decideLink: spec("daftra_decide_link", ["linkId", "expectedVersion", "decision", "reason", "actorUserId"]),
  createAccount: spec("daftra_create_account", ["daftraClientId", "payload", ...K]),
  // Billing identity outbox (20261219100000): the system runner, no actor. record carries the claim's version as a token.
  // claimOutbox hands out jobs of the listed accounts only; accountIds null means every account (20261223100000).
  claimOutbox: spec("daftra_outbox_claim_accounts", ["accountIds"]),
  recordOutbox: spec("daftra_outbox_record", ["outboxId", "expectedVersion", "outcome", "errorCode", "errorDetail", "daftraAfter"]),
  // Daily read-only identity check (20261223100000): the system job, no actor.
  identityCheckTargets: spec("daftra_identity_check_targets", ["limit"]),
  identityCheckRecord: spec("daftra_identity_check_record", ["customerAccountId", "identityVersionId", "daftraClientId", "result", "fields"]),
});

const snake = (name) => name.replace(/[A-Z]/g, (letter) => `_${letter.toLowerCase()}`);

export function buildRpcBody({ params }, args = {}) {
  return Object.fromEntries(params.map((name) => [`p_${snake(name)}`,
    args[name] === undefined ? (name === "workerRequestId" ? "" : null) : args[name]]));
}
