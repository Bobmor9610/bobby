// E-invoicing, local stage 1 (owner approval 2026-12-12): which tax documents a paid individual
// additional-works request needs, and their amounts in halalas. Pure and deterministic: no I/O, no
// XML, no signing. Not wired to any route. The amounts reuse awMoney.js, which mirrors the SQL in
// aw_line_amounts / aw_share / aw_review_execution, so a document always equals the ledger.
//
// Documents (ZATCA XML standard, invoice type codes; KSA-2 "02" = simplified):
//   386 prepayment invoice, issued when the customer's full payment is received;
//   381 credit note against the 386, one per canceled line and one per accepted partial line;
//   388 final invoice, once, after every line is settled, deducting the prepayment (payable 0).
// Order "credit notes before the final invoice" is provisional until the accountant confirms it.

import { formatMoney, lineAmounts, parseMoney, parseQuantity, share } from "../awMoney.js";

const fail = (code, detail) => { throw Object.assign(new Error(detail ? `${code}: ${detail}` : code), { code }); };

export const LINE_STATES = Object.freeze([
  "completed",          // executed in full at the agreed value
  "canceled",           // canceled before work started (supervisor confirmed): full refund
  "partial_pending",    // partly executed; the customer has not accepted the proposed value yet
  "partial_accepted",   // partly executed; the customer accepted the value of the executed quantity
]);

const money = (halalas) => formatMoney(halalas);

function lineBasis(line, vatRate) {
  if (!LINE_STATES.includes(line.state)) fail("EINV_LINE_STATE_INVALID", String(line.state));
  const ordered = parseQuantity(line.orderedQuantity);
  if (ordered <= 0n) fail("EINV_QUANTITY_INVALID", `line ${line.lineNo}`);
  const amounts = lineAmounts({ quantity: line.orderedQuantity, unitPrice: line.unitPrice, discount: line.discount ?? "0.00", vatRate });
  let executed = ordered;
  if (line.state === "canceled") executed = 0n;
  if (line.state === "partial_pending" || line.state === "partial_accepted") {
    executed = parseQuantity(line.executedQuantity ?? "");
    if (executed <= 0n || executed >= ordered) fail("EINV_QUANTITY_INVALID", `line ${line.lineNo}`);
  }
  // Same rule as aw_review_execution: cut the net by the canceled share, recompute VAT on what is
  // kept, and refund whatever is left of the paid gross. Retained + refunded = paid, to the halala.
  const netCut = share(amounts.net, ordered - executed, ordered);
  const retainedNet = amounts.net - netCut;
  const retainedVat = executed === ordered ? amounts.vat : lineAmountsVat(retainedNet, vatRate);
  const retainedGross = retainedNet + retainedVat;
  return {
    lineNo: line.lineNo, label: line.label, unit: line.unit, unitPrice: line.unitPrice, state: line.state,
    orderedQuantity: line.orderedQuantity, executedQuantity: formatQuantity(executed),
    paid: amounts, retained: { net: retainedNet, vat: retainedVat, gross: retainedGross },
    refund: { net: netCut, vat: amounts.vat - retainedVat, gross: amounts.gross - retainedGross },
  };
}

function lineAmountsVat(net, vatRate) {
  // round(net * rate, 2) via lineAmounts with quantity 1 and the net as the unit price.
  return lineAmounts({ quantity: "1", unitPrice: money(net), vatRate }).vat;
}

function formatQuantity(hundredths) {
  const whole = hundredths / 100n; const fraction = hundredths % 100n;
  return fraction === 0n ? whole.toString() : `${whole}.${fraction.toString().padStart(2, "0").replace(/0$/, "")}`;
}

const asMoney = ({ net, vat, gross }) => ({ net: money(net), vat: money(vat), gross: money(gross) });

/**
 * @param {object} input
 * @param {string} input.requestNumber   AWR-YYYY-NNNNNN, the provisional invoice reference (owner, 2026-12-12)
 * @param {string} input.vatRate         "0.15"
 * @param {string} input.paidAmount      what the customer paid up front, "488.75"
 * @param {Array}  input.lines           { lineNo, label, unit, orderedQuantity, unitPrice, discount, state, executedQuantity }
 * @returns {{ status, documents, refunds, totals }}
 */
export function planIndividualDocuments(input) {
  if (!input || typeof input.requestNumber !== "string" || !/^AWR-\d{4}-\d{6,}$/.test(input.requestNumber)) fail("EINV_REQUEST_INVALID");
  if (!Array.isArray(input.lines) || input.lines.length < 1 || input.lines.length > 20) fail("EINV_LINES_INVALID");
  const seen = new Set();
  for (const line of input.lines) {
    if (!Number.isInteger(line.lineNo) || seen.has(line.lineNo)) fail("EINV_LINES_INVALID");
    seen.add(line.lineNo);
  }
  const lines = [...input.lines].sort((a, b) => a.lineNo - b.lineNo).map((line) => lineBasis(line, input.vatRate));
  const sum = (pick) => lines.reduce((acc, l) => ({ net: acc.net + pick(l).net, vat: acc.vat + pick(l).vat, gross: acc.gross + pick(l).gross }), { net: 0n, vat: 0n, gross: 0n });
  const paid = sum((l) => l.paid);
  if (parseMoney(input.paidAmount) !== paid.gross) fail("EINV_PAYMENT_MISMATCH", `paid ${input.paidAmount}, due ${money(paid.gross)}`);

  const ref = input.requestNumber;
  const prepaymentKey = `${ref}:386`;
  const documents = [{
    key: prepaymentKey, typeCode: "386", subtype: "0200000", reason: "prepayment_received",
    amounts: asMoney(paid),
    lines: lines.map((l) => ({ lineNo: l.lineNo, label: l.label, unit: l.unit, unitPrice: l.unitPrice, quantity: l.orderedQuantity, ...asMoney(l.paid) })),
  }];
  const refunds = [];
  for (const l of lines) {
    if (l.state !== "canceled" && l.state !== "partial_accepted") continue;
    if (l.refund.gross === 0n) continue;
    const kind = l.state === "canceled" ? "line_canceled" : "partial_execution";
    const key = `${ref}:381:line-${l.lineNo}:${kind}`;
    documents.push({
      key, typeCode: "381", subtype: "0200000", reason: kind, references: prepaymentKey,
      amounts: asMoney(l.refund),
      lines: [{ lineNo: l.lineNo, label: l.label, unit: l.unit, unitPrice: l.unitPrice,
        quantity: formatQuantity(parseQuantity(l.orderedQuantity) - parseQuantity(l.executedQuantity)), ...asMoney(l.refund) }],
    });
    refunds.push({ key: `${key}:refund`, creditNote: key, amount: money(l.refund.gross) });
  }

  const pending = lines.filter((l) => l.state === "partial_pending").map((l) => l.lineNo);
  const retained = sum((l) => l.retained);
  const refunded = sum((l) => (l.state === "canceled" || l.state === "partial_accepted" ? l.refund : { net: 0n, vat: 0n, gross: 0n }));
  let status = "awaiting_customer";
  if (pending.length === 0) {
    if (retained.gross === 0n) {
      status = "closed_by_credit_notes";
    } else {
      status = "settled";
      documents.push({
        key: `${ref}:388`, typeCode: "388", subtype: "0200000", reason: "final_settlement", references: prepaymentKey,
        amounts: { ...asMoney(retained), prepaid: money(retained.gross), payable: "0.00" },
        // The part of the 386 still held after the credit notes, applied in full (BT-113, KSA-31/32).
        prepayment: asMoney(retained),
        // Deducted per original line: each line's VAT was rounded on its own net, so each deduction meets
        // BR-KSA-79 (+/-0.01) exactly, whatever the number of lines; BR-KSA-80 sums them to BT-113.
        prepayments: lines.filter((l) => l.retained.gross > 0n).map((l) => ({ lineNo: l.lineNo, ...asMoney(l.retained) })),
        lines: lines.filter((l) => l.retained.gross > 0n).map((l) => ({ lineNo: l.lineNo, label: l.label, unit: l.unit, unitPrice: l.unitPrice, quantity: l.executedQuantity, ...asMoney(l.retained) })),
      });
    }
  }

  // Invariants: nothing is refunded twice and nothing is lost to rounding.
  const held = paid.gross - refunded.gross;
  if (status !== "awaiting_customer" && held !== retained.gross) fail("EINV_INVARIANT", "held != retained");
  if (paid.vat - refunded.vat < 0n) fail("EINV_INVARIANT", "vat refunded above paid");
  return {
    status, pendingLines: pending, documents, refunds,
    totals: {
      paid: asMoney(paid), refunded: asMoney(refunded), held: money(held),
      retained: status === "awaiting_customer" ? null : asMoney(retained),
    },
  };
}
