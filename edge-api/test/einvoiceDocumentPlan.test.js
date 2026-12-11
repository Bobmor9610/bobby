import assert from "node:assert/strict";
import test from "node:test";
import { planIndividualDocuments } from "../src/services/einvoice/documentPlan.js";

// The three-line example from the 2026-12-12 review (VAT 15%, paid up front 488.75):
//   L1 completed 2 x 100.00                      -> 200.00 + 30.00 = 230.00
//   L2 canceled before start 1 x 150.00, -15.00  -> 135.00 + 20.25 = 155.25
//   L3 10 m x 10.00, -10.00, 7 m executed        ->  90.00 + 13.50 = 103.50 (spec: refund 31.05, keep 72.45)
const base = (l3State) => ({
  requestNumber: "AWR-2026-000123",
  vatRate: "0.15",
  paidAmount: "488.75",
  lines: [
    { lineNo: 1, label: "بند مكتمل", unit: "قطعة", orderedQuantity: "2", unitPrice: "100.00", state: "completed" },
    { lineNo: 2, label: "بند ملغى", unit: "قطعة", orderedQuantity: "1", unitPrice: "150.00", discount: "15.00", state: "canceled" },
    { lineNo: 3, label: "بند جزئي", unit: "متر", orderedQuantity: "10", unitPrice: "10.00", discount: "10.00", state: l3State, executedQuantity: "7" },
  ],
});
const byKey = (plan) => Object.fromEntries(plan.documents.map((d) => [d.key, d]));

test("before the customer accepts line 3: 386 and the line-2 credit note only, no final invoice", () => {
  const plan = planIndividualDocuments(base("partial_pending"));
  assert.equal(plan.status, "awaiting_customer");
  assert.deepEqual(plan.pendingLines, [3]);
  assert.deepEqual(plan.documents.map((d) => d.key), ["AWR-2026-000123:386", "AWR-2026-000123:381:line-2:line_canceled"]);
  const docs = byKey(plan);
  assert.deepEqual(docs["AWR-2026-000123:386"].amounts, { net: "425.00", vat: "63.75", gross: "488.75" });
  assert.deepEqual(docs["AWR-2026-000123:381:line-2:line_canceled"].amounts, { net: "135.00", vat: "20.25", gross: "155.25" });
  assert.deepEqual(plan.refunds.map((r) => r.amount), ["155.25"]);
  assert.equal(plan.totals.held, "333.50");
  assert.equal(plan.totals.retained, null);
});

test("after the customer accepts line 3: second credit note 31.05, then 388 with payable zero", () => {
  const plan = planIndividualDocuments(base("partial_accepted"));
  assert.equal(plan.status, "settled");
  assert.deepEqual(plan.documents.map((d) => d.typeCode), ["386", "381", "381", "388"]);
  const docs = byKey(plan);
  assert.deepEqual(docs["AWR-2026-000123:381:line-3:partial_execution"].amounts, { net: "27.00", vat: "4.05", gross: "31.05" });
  assert.equal(docs["AWR-2026-000123:381:line-3:partial_execution"].lines[0].quantity, "3");
  const final = docs["AWR-2026-000123:388"];
  assert.deepEqual(final.amounts, { net: "263.00", vat: "39.45", gross: "302.45", prepaid: "302.45", payable: "0.00" });
  assert.deepEqual(final.lines.map((l) => [l.lineNo, l.quantity, l.gross]), [[1, "2", "230.00"], [3, "7", "72.45"]]);
  assert.equal(final.references, "AWR-2026-000123:386");
  assert.deepEqual(plan.totals.refunded, { net: "162.00", vat: "24.30", gross: "186.30" });
});

test("halala arithmetic: retained + refunded = paid, and VAT is neither refunded nor charged twice", () => {
  const plan = planIndividualDocuments(base("partial_accepted"));
  const cents = (s) => Math.round(Number(s) * 100);
  const docs = byKey(plan);
  const prepaid = docs["AWR-2026-000123:386"].amounts;
  const credits = plan.documents.filter((d) => d.typeCode === "381");
  const final = docs["AWR-2026-000123:388"].amounts;
  assert.equal(cents(final.gross) + credits.reduce((s, d) => s + cents(d.amounts.gross), 0), cents(prepaid.gross)); // 30245 + 18630 = 48875
  assert.equal(cents(prepaid.vat) - credits.reduce((s, d) => s + cents(d.amounts.vat), 0), cents(final.vat));     // 6375 - 2430 = 3945
  // The line-2 discount (15.00) was never paid, so the refund is the paid net 135.00, not 150.00.
  assert.equal(docs["AWR-2026-000123:381:line-2:line_canceled"].amounts.net, "135.00");
  // Line 3: only the canceled share of the discount (3.00 of 10.00) leaves with the refund: 30.00 - 3.00.
  assert.equal(docs["AWR-2026-000123:381:line-3:partial_execution"].amounts.net, "27.00");
});

test("customer objection or silence keeps line 3 pending: same documents as before acceptance", () => {
  const a = planIndividualDocuments(base("partial_pending"));
  const b = planIndividualDocuments(base("partial_pending"));
  assert.deepEqual(a, b);
  assert.equal(a.documents.some((d) => d.typeCode === "388"), false);
});

test("full cancellation before execution: 386 then one credit note per line, no final invoice", () => {
  const input = base("partial_pending");
  input.lines = input.lines.map((l) => ({ ...l, state: "canceled", executedQuantity: undefined }));
  const plan = planIndividualDocuments(input);
  assert.equal(plan.status, "closed_by_credit_notes");
  assert.deepEqual(plan.documents.map((d) => d.typeCode), ["386", "381", "381", "381"]);
  assert.deepEqual(plan.totals.refunded, { net: "425.00", vat: "63.75", gross: "488.75" });
  assert.equal(plan.totals.held, "0.00");
});

test("replaying the same events gives the same document keys (idempotency handle)", () => {
  const first = planIndividualDocuments(base("partial_accepted")).documents.map((d) => d.key);
  const again = planIndividualDocuments({ ...base("partial_accepted"), lines: [...base("partial_accepted").lines].reverse() }).documents.map((d) => d.key);
  assert.deepEqual(again, first);
  assert.equal(new Set(first).size, first.length);
});

test("full execution at the paid price: 386 then 388 with payable zero and no credit note", () => {
  const plan = planIndividualDocuments({
    requestNumber: "AWR-2026-000124", vatRate: "0.15", paidAmount: "115.00",
    lines: [{ lineNo: 1, label: "بند", unit: "قطعة", orderedQuantity: "1", unitPrice: "100.00", state: "completed" }],
  });
  assert.deepEqual(plan.documents.map((d) => d.typeCode), ["386", "388"]);
  assert.deepEqual(plan.documents[1].amounts, { net: "100.00", vat: "15.00", gross: "115.00", prepaid: "115.00", payable: "0.00" });
});

test("rejects a payment that does not equal the due amount to the halala", () => {
  for (const paidAmount of ["488.74", "488.76", "0.00"]) {
    assert.throws(() => planIndividualDocuments({ ...base("partial_pending"), paidAmount }), { code: "EINV_PAYMENT_MISMATCH" });
  }
});

test("rejects invalid inputs", () => {
  assert.throws(() => planIndividualDocuments({ ...base("completed"), requestNumber: "SO-1" }), { code: "EINV_REQUEST_INVALID" });
  const dup = base("completed"); dup.lines[1].lineNo = 1;
  assert.throws(() => planIndividualDocuments(dup), { code: "EINV_LINES_INVALID" });
  const badState = base("completed"); badState.lines[0].state = "done";
  assert.throws(() => planIndividualDocuments(badState), { code: "EINV_LINE_STATE_INVALID" });
  const badPartial = base("partial_accepted"); badPartial.lines[2].executedQuantity = "10";
  assert.throws(() => planIndividualDocuments(badPartial), { code: "EINV_QUANTITY_INVALID" });
});
