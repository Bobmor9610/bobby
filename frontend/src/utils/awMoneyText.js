/* global BigInt */
// Money in the accounting screens is text with exactly two decimals, added with BigInt. Never use Number for money.
// Patterns mirror edge-api/src/services/awMoney.js.
const MONEY = /^(0|[1-9]\d{0,9})\.\d{2}$/;
const QUANTITY = /^(0|[1-9]\d{0,7})(\.\d{1,2})?$/;
const HUNDRED = BigInt(100);
const ZERO = BigInt(0);

export const isMoneyText = (value) => typeof value === 'string' && MONEY.test(value);
export const isQuantityText = (value) => typeof value === 'string' && QUANTITY.test(value);

export function toHalalas(text) {
  if (!isMoneyText(text)) throw new Error('AW_MONEY_FORMAT_INVALID');
  const [whole, fraction] = text.split('.');
  return BigInt(whole) * HUNDRED + BigInt(fraction);
}

export function fromHalalas(value) {
  const negative = value < ZERO;
  const abs = negative ? -value : value;
  return `${negative ? '-' : ''}${abs / HUNDRED}.${String(abs % HUNDRED).padStart(2, '0')}`;
}

// A valid money text that is greater than zero.
export const positiveMoney = (value) => isMoneyText(value) && toHalalas(value) > ZERO;

export const sumMoneyText = (texts) => fromHalalas(texts.reduce((sum, text) => sum + toHalalas(text), ZERO));

export const formatSar = (text, lang) => (typeof text === 'string' && text
  ? `${text} ${lang === 'ar' ? 'ر.س' : 'SAR'}` : '—');

// Quantities carry one or two decimals; compare them as hundredths, never as strings or floats.
export function toHundredths(text) {
  if (!isQuantityText(text)) throw new Error('AW_QUANTITY_INVALID');
  const [whole, fraction = ''] = text.split('.');
  return BigInt(whole) * HUNDRED + BigInt(fraction.padEnd(2, '0'));
}

// Typed input: trims, maps Arabic-Indic and Persian digits and the Arabic decimal separator to Latin.
export function normalizeDecimalInput(text) {
  return String(text ?? '').trim()
    .replace(/[٠-٩]/g, (char) => String(char.charCodeAt(0) - 0x660))
    .replace(/[۰-۹]/g, (char) => String(char.charCodeAt(0) - 0x6f0))
    .replace(/٫/g, '.');
}

// Money typed by a person: normalized, then padded to two decimals ("10" and "10.5" become "10.00" and "10.50").
export function normalizeMoneyInput(text) {
  const normalized = normalizeDecimalInput(text);
  if (!/^\d+(\.\d{1,2})?$/.test(normalized)) return normalized;
  const [whole, fraction = ''] = normalized.split('.');
  return `${whole}.${fraction.padEnd(2, '0')}`;
}

const MAX_RESULTS = 5;
const STEP_BUDGET = 20000;

// Indexes of items whose dues add up exactly to the target. Bounded: at most 5 results and 20k search steps.
export function findExactSubsets(target, items, max = 4) {
  const goal = toHalalas(target);
  const values = items.map(toHalalas);
  const found = [];
  let steps = 0;
  const walk = (start, picked, sum) => {
    if (sum === goal && picked.length) { found.push([...picked]); return; }
    if (picked.length >= max) return;
    for (let i = start; i < values.length; i += 1) {
      if (found.length >= MAX_RESULTS || steps >= STEP_BUDGET) return;
      steps += 1;
      if (values[i] > ZERO && sum + values[i] <= goal) walk(i + 1, [...picked, i], sum + values[i]);
    }
  };
  walk(0, [], ZERO);
  return found;
}
