// edge-api/src/services/awV2AccountingRoutes.js
import { AW_V2_ROLES, invalid } from "./awV2Common.js";
import { cursorFrom, limitFrom, normalizeBuyer, normalizeCompanyApproval, normalizeCorrection, normalizeDirectTransfer, normalizeExecutionReview,
  normalizeExternalInvoice, normalizePricingDecision, normalizeReason, normalizeVersionOnly, requestId } from "./awV2Normalizers.js";
import { createRequestCommand } from "./awV2RequestCommand.js";

export const ACCOUNTING_QUEUES = Object.freeze(["pricing", "buyer", "company_approval", "execution_review", "cancellations", "refunds",
  "awaiting_external_invoice", "ready_to_close", "late_collections", "all"]);

export function createAwV2AccountingRoutes({ runtime }) {
  const { read } = runtime;
  const requestCommand = createRequestCommand(runtime);
  const READ = [...AW_V2_ROLES.accountingRead]; const ACC = [...AW_V2_ROLES.accountant];
  // Request-scoped commands: a version or state conflict also returns `current`, read with the actor's real role.
  const c = (method, name, normalize, roles = ACC) => requestCommand({ area: "aw", roles, method, command: name, normalize });
  return {
    // Actor-less SQL reads (counts) rely on these explicit Worker role checks.
    list: read({ area: "aw", roles: READ, call: (a, _p, url) => {
      const queue = url.searchParams.get("queue") || "all";
      if (!ACCOUNTING_QUEUES.includes(queue)) invalid("AW_QUERY_INVALID");
      return a.awV2.list({ actorUserId: a.userId, actorRole: a.role, queue, cursorId: cursorFrom(url), limit: limitFrom(url) });
    } }),
    counts: read({ area: "aw", roles: READ, call: (a) => a.awV2.counts({}) }),
    get: read({ area: "aw", roles: READ, call: (a, p) => a.awV2.get({ requestId: requestId(p), actorUserId: a.userId, actorRole: a.role }) }),
    pricing: c("decidePricing", "aw_decide_pricing", normalizePricingDecision),
    buyer: c("assignBuyer", "aw_assign_buyer", normalizeBuyer),
    companyApproval: c("recordCompanyApproval", "aw_record_company_approval", normalizeCompanyApproval),
    executionReview: c("reviewExecution", "aw_review_execution", normalizeExecutionReview),
    cancel: c("cancel", "aw_cancel_request", normalizeReason, [...AW_V2_ROLES.fullCancel]),
    cancellationDecline: c("declineCancellation", "aw_decline_cancellation", normalizeReason),
    correction: c("recordQuantityCorrection", "aw_record_quantity_correction", normalizeCorrection),
    externalInvoice: c("recordExternalInvoice", "aw_record_external_invoice", normalizeExternalInvoice),
    close: c("close", "aw_close_request", normalizeVersionOnly),
    directTransfer: c("verifyDirectTransfer", "fin_verify_direct_transfer", normalizeDirectTransfer),
  };
}
