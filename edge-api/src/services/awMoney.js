// Exact money for additional works accounting (phase 1). Amounts travel as strings with exactly two
// decimals and are held as BigInt halalas. Postgres is the source of truth for every stored amount;
// these helpers validate input, format output, and mirror the SQL rounding for acceptance fixtures.

export const MONEY_PATTERN = /^(0|[1-9]\d{0,9})\.\d{2}$/;
export const QUANTITY_PATTERN = /^(0|[1-9]\d{0,7})(\.\d{1,2})?$/;
const RATE_PATTERN = /^0\.\d{1,4}$/;

const fail = (code) => { throw Object.assign(new Error(code), { code }); };

export function parseMoney(text) {
  if (typeof text !== "string" || !MONEY_PATTERN.test(text)) fail("AW_MONEY_FORMAT_INVALID");
  const [whole, fraction] = text.split(".");
  return BigInt(whole) * 100n + BigInt(fraction);
}

export function formatMoney(halalas) {
  if (typeof halalas !== "bigint") fail("AW_MONEY_FORMAT_INVALID");
  const negative = halalas < 0n;
  const absolute = negative ? -halalas : halalas;
  return `${negative ? "-" : ""}${absolute / 100n}.${String(absolute % 100n).padStart(2, "0")}`;
}

export function parseQuantity(text) {
  if (typeof text !== "string" || !QUANTITY_PATTERN.test(text)) fail("AW_QUANTITY_INVALID");
  const [whole, fraction = ""] = text.split(".");
  return BigInt(whole) * 100n + BigInt(fraction.padEnd(2, "0"));
}

export function parseRate(text) {
  if (typeof text !== "string" || !RATE_PATTERN.test(text)) fail("AW_RATE_INVALID");
  return BigInt(text.split(".")[1].padEnd(4, "0"));
}

// round(numerator / denominator) half away from zero, like Postgres numeric round().
export function roundDiv(numerator, denominator) {
  if (denominator <= 0n) fail("AW_ROUNDING_INVALID");
  const negative = numerator < 0n;
  const n = negative ? -numerator : numerator;
  const q = (2n * n + denominator) / (2n * denominator);
  return negative ? -q : q;
}

// line_net = round(q * p, 2) - discount; line_vat = round(line_net * rate, 2); gross = net + vat.
export function lineAmounts({ quantity, unitPrice, discount = "0.00", vatRate }) {
  const net = roundDiv(parseQuantity(quantity) * parseMoney(unitPrice), 100n) - parseMoney(discount);
  if (net < 0n) fail("AW_DISCOUNT_EXCEEDS_LINE");
  const vat = roundDiv(net * parseRate(vatRate), 10000n);
  return { net, vat, gross: net + vat };
}

// share = round(total * part / whole, 2); the remainder is total - share, so both add up exactly.
export function share(total, part, whole) {
  if (whole <= 0n) return 0n;
  return roundDiv(total * part, whole);
}

// Contractor payable rule net_of_vat_v1 (owner decision 8): the retained amount excluding VAT.
export function payableNetOfVatV1({ retainedNet }) {
  if (typeof retainedNet !== "bigint" || retainedNet < 0n) fail("AW_MONEY_FORMAT_INVALID");
  return retainedNet;
}

export function sumMoney(texts) {
  return formatMoney(texts.reduce((sum, text) => sum + parseMoney(text), 0n));
}
