/* global BigInt */
import {
  findExactSubsets, formatSar, fromHalalas, isMoneyText, normalizeDecimalInput, normalizeMoneyInput,
  sumMoneyText, toHalalas, toHundredths,
} from './awMoneyText';

test('money stays text and BigInt, never a float', () => {
  expect(isMoneyText('115.00')).toBe(true);
  expect(isMoneyText(115)).toBe(false);
  expect(isMoneyText('115.0')).toBe(false);
  expect(toHalalas('0.10') + toHalalas('0.20')).toBe(BigInt(30));
  expect(fromHalalas(BigInt(30))).toBe('0.30');
  expect(fromHalalas(BigInt(-5))).toBe('-0.05');
  expect(sumMoneyText(['115.00', '230.00'])).toBe('345.00');
  expect(formatSar('103.50', 'ar')).toBe('103.50 ر.س');
  expect(formatSar('103.50', 'en')).toBe('103.50 SAR');
  expect(formatSar(null, 'ar')).toBe('—');
  expect(() => toHalalas('1.5')).toThrow('AW_MONEY_FORMAT_INVALID');
});

test('suggests open invoices whose dues add up to a transfer to the halala', () => {
  expect(findExactSubsets('345.00', ['115.00', '230.00', '500.00'])).toEqual([[0, 1]]);
  expect(findExactSubsets('315.00', ['115.00', '230.00'])).toEqual([]);
});

test('quantities compare as hundredths so 10 equals 10.00 and 9.5 is short', () => {
  expect(toHundredths('10')).toBe(toHundredths('10.00'));
  expect(toHundredths('9.5') < toHundredths('10.00')).toBe(true);
  expect(toHundredths('10.01') > toHundredths('10.00')).toBe(true);
  expect(() => toHundredths('1.234')).toThrow('AW_QUANTITY_INVALID');
  expect(() => toHundredths('1e3')).toThrow('AW_QUANTITY_INVALID');
});

test('typed numbers accept Arabic-Indic digits and the Arabic decimal separator', () => {
  expect(normalizeDecimalInput(' ١٠٫٥ ')).toBe('10.5');
  expect(normalizeDecimalInput('۱۲')).toBe('12');
  expect(normalizeMoneyInput('١٠')).toBe('10.00');
  expect(normalizeMoneyInput('10.5')).toBe('10.50');
  expect(normalizeMoneyInput('١٠٫٥٠')).toBe('10.50');
  expect(isMoneyText(normalizeMoneyInput('10'))).toBe(true);
  expect(isMoneyText(normalizeMoneyInput('10,5'))).toBe(false);
  expect(isMoneyText(normalizeMoneyInput('1.234'))).toBe(false);
  expect(normalizeDecimalInput(null)).toBe('');
});
