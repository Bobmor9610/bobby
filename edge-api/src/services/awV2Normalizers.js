// edge-api/src/services/awV2Normalizers.js
import { expectedVersion, invalid, isObject, isoDate, isoInstant, moneyText, onlyKeys, optionalId, positiveId, quantityText, text } from "./awV2Common.js";

const requestId = (params) => positiveId(params.id, "AW_REQUEST_NOT_FOUND");
const orderId = (params) => positiveId(String(params.orderId || "").replace(/^ORD-/i, ""), "AW_ORDER_NOT_FOUND");
const lineArray = (lines, max = 20) => { if (!Array.isArray(lines) || lines.length < 1 || lines.length > max) invalid("AW_LINES_INVALID"); return lines; };

export function normalizeSubmit(body, params) {
  onlyKeys(body, ["buyerKind", "lines", "parentRequestId"]);
  if (!["individual", "company"].includes(body.buyerKind)) invalid();
  const lines = lineArray(body.lines).map((line) => {
    if (!isObject(line)) invalid("AW_LINE_INVALID");
    if (line.catalogItemId !== undefined) {
      onlyKeys(line, ["catalogItemId", "quantity", "discountRequested", "discountReason"], "AW_LINE_INVALID");
      const out = { catalogItemId: positiveId(line.catalogItemId, "AW_LINE_INVALID"), quantity: quantityText(line.quantity) };
      if (line.discountRequested !== undefined && line.discountRequested !== "0.00") {
        out.discountRequested = moneyText(line.discountRequested);
        out.discountReason = text(line.discountReason, 500, { required: true });
      }
      return out;
    }
    onlyKeys(line, ["labelAr", "labelEn", "unitAr", "unitEn", "quantity"], "AW_LINE_INVALID");
    return { labelAr: text(line.labelAr, 300, { required: true }), labelEn: text(line.labelEn, 300),
      unitAr: text(line.unitAr, 60, { required: true }), unitEn: text(line.unitEn, 60), quantity: quantityText(line.quantity) };
  });
  return { serviceOrderId: orderId(params), buyerKind: body.buyerKind, lines, parentRequestId: optionalId(body.parentRequestId) };
}
export const normalizeVersionOnly = (body, params) => (onlyKeys(body, ["expectedVersion"]), { requestId: requestId(params), expectedVersion: expectedVersion(body.expectedVersion) });
export const normalizeReason = (body, params) => (onlyKeys(body, ["expectedVersion", "reason"]),
  { requestId: requestId(params), expectedVersion: expectedVersion(body.expectedVersion), reason: text(body.reason, 1000, { required: true }) });
export const normalizeCollection = (body, params) => (onlyKeys(body, ["expectedVersion", "amount", "receivedAt"]),
  { requestId: requestId(params), expectedVersion: expectedVersion(body.expectedVersion), amount: moneyText(body.amount), receivedAt: isoInstant(body.receivedAt) });
export function normalizeExecutionReport(body, params) {
  onlyKeys(body, ["expectedVersion", "lines"]);
  const lines = lineArray(body.lines).map((line) => {
    onlyKeys(line, ["lineId", "executedQuantity", "shortfallReason"], "AW_LINE_INVALID");
    const out = { lineId: positiveId(line.lineId, "AW_LINE_INVALID"), executedQuantity: quantityText(line.executedQuantity) };
    const reason = text(line.shortfallReason, 500); if (reason) out.shortfallReason = reason;
    return out;
  });
  return { requestId: requestId(params), expectedVersion: expectedVersion(body.expectedVersion), lines };
}
export function normalizePricingDecision(body, params) {
  onlyKeys(body, ["expectedVersion", "lines", "note"]);
  const lines = lineArray(body.lines).map((line) => {
    onlyKeys(line, ["lineId", "discount", "customUnitPrice"], "AW_LINE_INVALID");
    if ((line.discount === undefined) === (line.customUnitPrice === undefined)) invalid("AW_LINE_INVALID");
    if (line.discount !== undefined && !["approve", "reject"].includes(line.discount)) invalid("AW_LINE_INVALID");
    return line.discount !== undefined ? { lineId: positiveId(line.lineId, "AW_LINE_INVALID"), discount: line.discount }
      : { lineId: positiveId(line.lineId, "AW_LINE_INVALID"), customUnitPrice: moneyText(line.customUnitPrice) };
  });
  return { requestId: requestId(params), expectedVersion: expectedVersion(body.expectedVersion), lines, note: text(body.note, 1000) };
}
export const normalizeBuyer = (body, params) => (onlyKeys(body, ["expectedVersion", "customerAccountId", "branchId"]),
  { requestId: requestId(params), expectedVersion: expectedVersion(body.expectedVersion), customerAccountId: positiveId(body.customerAccountId), branchId: optionalId(body.branchId) });
export const normalizeCompanyApproval = (body, params) => (onlyKeys(body, ["expectedVersion", "representativeName", "approvedGross", "reference", "evidenceFileId"]),
  { requestId: requestId(params), expectedVersion: expectedVersion(body.expectedVersion), representativeName: text(body.representativeName, 200, { required: true }),
    approvedGross: moneyText(body.approvedGross), reference: text(body.reference, 200, { required: true }), evidenceFileId: optionalId(body.evidenceFileId) });
export function normalizeExecutionReview(body, params) {
  onlyKeys(body, ["expectedVersion", "action", "supplyDate", "invoiceDueDate", "note"]);
  if (!["approve", "return"].includes(body.action)) invalid("AW_ACTION_INVALID");
  return { requestId: requestId(params), expectedVersion: expectedVersion(body.expectedVersion), action: body.action,
    supplyDate: body.action === "approve" ? isoDate(body.supplyDate) : null, invoiceDueDate: isoDate(body.invoiceDueDate, { required: false }), note: text(body.note, 1000) };
}
export const normalizeCorrection = (body, params) => (onlyKeys(body, ["expectedVersion", "lines", "reason"]),
  { requestId: requestId(params), expectedVersion: expectedVersion(body.expectedVersion), reason: text(body.reason, 1000, { required: true }),
    lines: lineArray(body.lines).map((line) => (onlyKeys(line, ["lineId", "quantity"], "AW_LINE_INVALID"), { lineId: positiveId(line.lineId, "AW_LINE_INVALID"), quantity: quantityText(line.quantity) })) });
export function normalizeExternalInvoice(body, params) {
  onlyKeys(body, ["kind", "number", "issueDate", "grossAmount", "originalInvoiceId", "refundId", "correctionId", "deliveredTo"]);
  if (!["invoice", "credit_note"].includes(body.kind)) invalid();
  return { requestId: requestId(params), kind: body.kind, number: text(body.number, 60, { required: true }), issueDate: isoDate(body.issueDate),
    grossAmount: moneyText(body.grossAmount), originalInvoiceId: optionalId(body.originalInvoiceId), refundId: optionalId(body.refundId),
    correctionId: optionalId(body.correctionId), deliveredTo: text(body.deliveredTo, 300) };
}
export const normalizeDirectTransfer = (body, params) => (onlyKeys(body, ["expectedVersion", "bankTransactionId", "receivedAt"]),
  { requestId: requestId(params), expectedVersion: expectedVersion(body.expectedVersion), bankTransactionId: positiveId(body.bankTransactionId), receivedAt: isoInstant(body.receivedAt) });
export const cursorFrom = (url) => { const c = url.searchParams.get("cursor"); return c ? positiveId(c, "AW_QUERY_INVALID") : null; };
export const limitFrom = (url) => { const l = Number(url.searchParams.get("limit") || 50); if (!Number.isSafeInteger(l) || l < 1 || l > 100) invalid("AW_QUERY_INVALID"); return l; };
export { requestId, orderId };
