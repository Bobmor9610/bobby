import { awV2ErrorKind, awV2Message, awV2NextAction, awV2Status } from './awV2';

const withCode = (code, status) => ({ response: { status, data: { code } } });
const FIXED = [
  'AW_V2_WRITES_DISABLED', 'FINANCE_WRITES_DISABLED', 'AW_V2_UNAVAILABLE', 'AW_REQUEST_BUSY', 'AW_CONFLICT',
  'AW_IDEMPOTENCY_KEY_REUSED', 'AW_IDEMPOTENCY_INVALID', 'AW_INVALID_STATE', 'AW_PAYLOAD_INVALID',
  'AW_CONTENT_TYPE_REQUIRED', 'AW_PAYLOAD_TOO_LARGE', 'AW_LINES_INVALID', 'AW_LINE_INVALID', 'AW_QUANTITY_INVALID',
  'AW_MONEY_FORMAT_INVALID', 'AW_CATALOG_ITEM_UNAVAILABLE', 'AW_CATALOG_ITEM_DUPLICATE', 'AW_DISCOUNT_REASON_REQUIRED',
  'AW_TOTAL_INVALID', 'AW_ORDER_NOT_FOUND', 'AW_ORDER_NOT_ELIGIBLE', 'AW_REQUEST_NOT_FOUND', 'AW_CONTRACTOR_UNRESOLVED',
  'AW_RECEIVED_AT_INVALID', 'AW_REASON_REQUIRED', 'AW_RECEIPT_EXISTS', 'AW_CANCELLATION_REQUESTED', 'AW_ACTOR_INVALID',
  'FIN_REFUND_NOT_FOUND', 'FIN_FILE_INVALID', 'FIN_FILE_TOO_LARGE', 'FIN_FILE_ALREADY_USED', 'FIN_MULTIPART_REQUIRED',
  'FIN_SUPPLIER_PROFILE_REQUIRED', 'AW_QUERY_TOO_LARGE',
];

test('Arabic texts for statuses, next actions and errors', () => {
  expect(awV2Status('awaiting_payment', 'ar')).toBe('بانتظار التحصيل');
  expect(awV2Status('cancellation_pending_refund', 'ar')).toBe('أُلغي وبانتظار رد المبلغ');
  expect(awV2NextAction('await_decision', 'ar')).toBe('بانتظار قرار المحاسب');
  expect(awV2Message({ response: { data: { code: 'AW_AMOUNT_MISMATCH' } } }, 'ar')).toBe('المبلغ لا يطابق المستحق بالهللة. لم يُسجَّل أي تحصيل.');
  expect(awV2Message({ response: { data: { code: 'SOMETHING_NEW' } } }, 'ar')).toBe('تعذر إكمال العملية. أعد المحاولة؛ لن تتكرر العملية.');
});

test('every code a technician can receive has its own Arabic and English text', () => {
  FIXED.forEach((code) => {
    const ar = awV2Message(withCode(code, 400), 'ar');
    const en = awV2Message(withCode(code, 400), 'en');
    expect([code, ar]).not.toEqual([code, 'تعذر الحفظ. راجع البيانات وأعد المحاولة.']);
    expect(ar).not.toMatch(/فاتورة|^تعذر إكمال/);
    expect(en).not.toBe(awV2Message(withCode('NOPE', 400), 'en'));
  });
});

test('unknown failures fall back by HTTP status, and 429 and 413 have no code', () => {
  expect(awV2Message(withCode('NEW', 503), 'ar')).toContain('أعد المحاولة؛ لن تتكرر');
  expect(awV2Message(new Error('Network Error'), 'ar')).toContain('أعد المحاولة؛ لن تتكرر');
  expect(awV2Message(withCode('NEW', 422), 'ar')).toBe('تعذر الحفظ. راجع البيانات وأعد المحاولة.');
  expect(awV2Message({ response: { status: 429, data: { message: 'Too many requests' } } }, 'ar')).toBe('انتظر دقيقة ثم أعد المحاولة.');
  expect(awV2Message({ response: { status: 413, data: { code: 'REQUEST_BODY_TOO_LARGE' } } }, 'ar')).toBe('الملف أكبر من 10 ميجابايت.');
});

test('error kinds: retry with the same key, reload the request, or fix the input', () => {
  expect(awV2ErrorKind(withCode('AW_REQUEST_BUSY', 409))).toBe('retry');
  expect(awV2ErrorKind(withCode('AW_V2_UNAVAILABLE', 503))).toBe('retry');
  expect(awV2ErrorKind(new Error('Network Error'))).toBe('retry');
  expect(awV2ErrorKind(withCode('AW_VERSION_CONFLICT', 409))).toBe('reload');
  expect(awV2ErrorKind(withCode('AW_IDEMPOTENCY_KEY_REUSED', 409))).toBe('reload');
  expect(awV2ErrorKind(withCode('FIN_ALLOCATION_EXCEEDS_SOURCE', 409))).toBe('reload');
  expect(awV2ErrorKind(withCode('AW_PAYLOAD_INVALID', 400))).toBe('input');
  expect(awV2ErrorKind({ response: { status: 429, data: {} } })).toBe('retry');
  expect(awV2ErrorKind(withCode('FIN_SETTINGS_MISSING', 503))).toBe('input');
});

test('export limit and missing finance settings have their own texts', () => {
  expect(awV2Message(withCode('AW_EXPORT_LIMIT', 413), 'ar')).toContain('5000');
  expect(awV2Message(withCode('AW_EXPORT_LIMIT', 413), 'ar')).not.toContain('الملف');
  expect(awV2Message(withCode('FIN_SETTINGS_MISSING', 503), 'ar')).toBe('إعدادات المالية غير مكتملة؛ تواصل مع مالك النظام.');
});
