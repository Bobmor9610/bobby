import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { formatMoney, lineAmounts, parseMoney, parseQuantity, parseRate, roundDiv, share, sumMoney } from "../src/services/awMoney.js";

const fixtures = JSON.parse(await readFile(new URL("./fixtures/aw-finance-scenarios.json", import.meta.url), "utf8"));
const byId = Object.fromEntries(fixtures.scenarios.map((s) => [s.id, s]));
const totals = ({ lines, vatRate }) => lines.map((line) => lineAmounts({ ...line, vatRate }))
  .reduce((a, b) => ({ net: a.net + b.net, vat: a.vat + b.vat, gross: a.gross + b.gross }), { net: 0n, vat: 0n, gross: 0n });

// PR 2 SQL rule (ruling R12): the retained side is computed, the refund is the remainder.
//   retained_net = net - share(net); retained_vat = round(retained_net * rate, 2);
//   retained = retained_net + retained_vat; refund = gross - retained.
function cancelSplit(input) {
  const t = totals(input);
  const canceled = parseQuantity(input.canceled);
  const whole = parseQuantity(input.lines[0].quantity);
  const refundNet = share(t.net, canceled, whole);
  const retainedNet = t.net - refundNet;
  const retainedVat = roundDiv(retainedNet * parseRate(input.vatRate), 10000n);
  const retained = retainedNet + retainedVat;
  return { ...t, refundNet, retainedNet, retainedVat, retained, refund: t.gross - retained, refundVat: t.gross - retained - refundNet };
}

test("R1-1 and C-2: due amounts", () => {
  assert.equal(formatMoney(totals(byId["R1-1"].input).gross), byId["R1-1"].expected.due);
  assert.equal(formatMoney(totals(byId["C-2"].input).gross), byId["C-2"].expected.due);
});

test("R3-1: partial refund, VAT split, retained, payable net of VAT", () => {
  const s = byId["R3-1"]; const c = cancelSplit(s.input);
  assert.equal(formatMoney(c.gross), s.expected.paid);
  assert.equal(formatMoney(c.refund), s.expected.refund);
  assert.equal(formatMoney(c.refundNet), s.expected.refundNet);
  assert.equal(formatMoney(c.refundVat), s.expected.refundVat);
  assert.equal(formatMoney(c.retained), s.expected.retained);
  assert.equal(formatMoney(c.retainedNet), s.expected.payable);
});

test("R2-2: company invoice basis after canceled quantity", () => {
  const s = byId["R2-2"]; const c = cancelSplit(s.input);
  assert.equal(formatMoney(c.gross), s.expected.approvedGross);
  assert.equal(formatMoney(c.retained), s.expected.finalGross);
  assert.equal(formatMoney(c.retainedNet), s.expected.finalNet);
  assert.equal(formatMoney(c.retainedNet), s.expected.payable);
});

test("R2-5, R2-6, R2-7: allocation arithmetic is exact", () => {
  assert.equal(sumMoney(byId["R2-5"].input.invoices), byId["R2-5"].input.transfer);
  const r26 = byId["R2-6"].input;
  assert.equal(parseMoney(r26.credit) + parseMoney(r26.transfer), parseMoney(r26.invoice));
  const r27 = byId["R2-7"].input;
  assert.equal(formatMoney(parseMoney(r27.transfer) - parseMoney(r27.invoices[0])), byId["R2-7"].expected.credit);
});

test("R3-6 and R3-7: receivable equals the net share already paid", () => {
  const r36 = byId["R3-6"]; const c36 = cancelSplit(r36.input);
  assert.equal(formatMoney(c36.refundNet), r36.expected.receivable);
  const t37 = totals(byId["R3-7"].input);
  assert.equal(formatMoney(t37.gross), byId["R3-7"].expected.refund);
  assert.equal(formatMoney(t37.net), byId["R3-7"].expected.receivable);
});

test("every non-deferred scenario is exercised by the SQL checks", async () => {
  const sql = await readFile(new URL("../../supabase/tests/aw_finance_commands.sql", import.meta.url), "utf8");
  for (const s of fixtures.scenarios) {
    if (s.deferred) { assert.equal(s.deferred, "decision 15"); continue; }
    if (s.id.startsWith("C-")) continue;
    assert.match(sql, new RegExp(s.id.replace("-", "\\-")), `${s.id} missing from supabase/tests/aw_finance_commands.sql`);
  }
});
