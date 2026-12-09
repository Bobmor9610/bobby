import { parseAwNumber, estimateAwTotals, awMessage } from './additionalWorks';

test('normalizes Arabic and Persian digits without silently accepting malformed money', () => {
  expect(parseAwNumber('١٢٫٥٠')).toBe(12.5);
  expect(parseAwNumber('۲۵.۲۰')).toBe(25.2);
  for (const value of ['', 'abc', '-1', '1,2', '1.001', 'Infinity', '0.1+0.2']) {
    expect(() => parseAwNumber(value)).toThrow();
  }
});

test('preview rounds each line and VAT independently using decimal arithmetic', () => {
  expect(estimateAwTotals([{ quantity: '0.15', proposedUnitPrice: '0.10' }], 0.15))
    .toEqual({ subtotal: 0.02, vat: 0, total: 0.02 });
  expect(estimateAwTotals([{ quantity: '3', proposedUnitPrice: '100' }], 0.15))
    .toEqual({ subtotal: 300, vat: 45, total: 345 });
});

test('error codes are human readable and unknown codes fail visibly', () => {
  expect(awMessage({ response: { data: { code: 'ADDITIONAL_WORK_VERSION_CONFLICT' } } }, 'ar')).toContain('تغي');
  expect(awMessage(new Error('secret internal detail'), 'ar')).not.toContain('secret');
});

test('November screens explain the read-only cutover in text', () => {
  const error = { response: { status: 409, data: { code: 'ADDITIONAL_WORKS_LEGACY_READ_ONLY' } } };
  expect(awMessage(error, 'ar')).toContain('للقراءة فقط');
  expect(awMessage(error, 'en')).toContain('read-only');
});
