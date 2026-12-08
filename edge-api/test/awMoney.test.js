import assert from "node:assert/strict";
import test from "node:test";
import { formatMoney, lineAmounts, parseMoney, parseQuantity, parseRate, payableNetOfVatV1, roundDiv, share, sumMoney } from "../src/services/awMoney.js";

test("money strings parse to exact halalas and refuse anything else", () => {
  assert.equal(parseMoney("115.00"), 11500n);
  assert.equal(parseMoney("0.01"), 1n);
  for (const bad of ["115", "115.0", "115.001", "-1.00", "01.00", " 1.00", "1e2", 115, null, "١١٥.٠٠"]) {
    assert.throws(() => parseMoney(bad), /AW_MONEY_FORMAT_INVALID/, String(bad));
  }
  assert.equal(formatMoney(10350n), "103.50");
  assert.equal(formatMoney(-3105n), "-31.05");
  assert.equal(sumMoney(["115.00", "230.00"]), "345.00");
});

test("rounding mirrors Postgres round(): half away from zero", () => {
  assert.equal(roundDiv(15525n, 100n), 155n);
  assert.equal(roundDiv(15550n, 100n), 156n);
  assert.equal(roundDiv(1n, 2n), 1n);
  assert.equal(roundDiv(-1n, 2n), -1n);
  assert.equal(parseQuantity("7"), 700n);
  assert.equal(parseQuantity("2.5"), 250n);
  assert.equal(parseRate("0.15"), 1500n);
  assert.equal(parseRate("0.1500"), 1500n);
});

test("line amounts and shares match the spec examples", () => {
  assert.deepEqual(lineAmounts({ quantity: "1", unitPrice: "100.00", discount: "0.00", vatRate: "0.15" }), { net: 10000n, vat: 1500n, gross: 11500n });
  assert.deepEqual(lineAmounts({ quantity: "1", unitPrice: "100.00", discount: "10.00", vatRate: "0.15" }), { net: 9000n, vat: 1350n, gross: 10350n });
  assert.deepEqual(lineAmounts({ quantity: "10", unitPrice: "10.35", discount: "0.00", vatRate: "0.15" }), { net: 10350n, vat: 1553n, gross: 11903n });
  const refund = share(10350n, 300n, 1000n);
  assert.equal(formatMoney(refund), "31.05");
  assert.equal(formatMoney(10350n - refund), "72.45");
  assert.equal(formatMoney(share(9000n, 300n, 1000n)), "27.00");
  assert.equal(payableNetOfVatV1({ retainedNet: 9000n - 2700n }), 6300n);
});
