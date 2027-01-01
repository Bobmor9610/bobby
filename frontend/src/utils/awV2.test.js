import { AW_READ_FAILED_TEXT, awV2ErrorKind, awV2Message, awV2NextAction, awV2Status } from './awV2';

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


const ACCOUNTANT_CODES = [
  'AW_ACTION_INVALID', 'AW_ACTOR_NOT_FOUND', 'AW_APPROVAL_BELOW_DUE',
  'AW_BUYER_REQUIRED', 'AW_BUYER_ROOT_MISMATCH', 'AW_CORRECTION_ZERO',
  'AW_DECISION_INCOMPLETE', 'AW_DUE_DATE_REQUIRED', 'AW_EXTERNAL_CREDIT_NOTE_EXISTS',
  'AW_EXTERNAL_INVOICE_EXISTS', 'AW_EXTERNAL_NUMBER_EXISTS', 'AW_INVOICE_ACCOUNT_MISMATCH',
  'AW_ISSUE_DATE_INVALID', 'AW_MONEY_INVALID', 'AW_NOTHING_TO_REFUND',
  'AW_OPEN_INCREASE_EXISTS', 'AW_QUERY_INVALID', 'AW_RECEIPT_NOT_VERIFIED',
  'AW_SELF_DECISION_FORBIDDEN', 'AW_SUPPLY_DATE_INVALID', 'FIN_ACCOUNT_MISMATCH',
  'FIN_ACCOUNT_NEEDS_REVIEW', 'FIN_ACCOUNT_NOT_FOUND', 'FIN_ALLOCATION_EXCEEDS_DUE',
  'FIN_AMOUNT_MISMATCH', 'FIN_BANK_TRANSACTION_EXISTS', 'FIN_BANK_TRANSACTION_INVALID',
  'FIN_BANK_TRANSACTION_NOT_FOUND', 'FIN_BATCH_NOT_FOUND', 'FIN_BATCH_TOTAL_INVALID',
  'FIN_BRANCH_COMPANY_ONLY', 'FIN_BRANCH_DUPLICATE', 'FIN_BRANCH_NOT_FOUND',
  'FIN_CONTRACTOR_INVALID', 'FIN_CONTRACTOR_MISMATCH', 'FIN_CUSTODY_NEGATIVE',
  'FIN_CUSTOMER_ACCOUNT_EXISTS', 'FIN_FILE_EXISTS', 'FIN_INVOICE_NOT_FOUND',
  'FIN_OFFSET_EXCEEDS_RECEIVABLE', 'FIN_PAYABLE_NOT_READY', 'FIN_PAYLOAD_INVALID',
  'FIN_PAYOUT_ITEM_MISSING', 'FIN_RECEIVABLE_NOT_FOUND', 'FIN_REDUCTION_INVALID',
  'FIN_REFUND_DATE_MISMATCH', 'FIN_REFUND_EXCEEDS_AVAILABLE', 'FIN_REFUND_EXCEEDS_PAID',
  'FIN_REFUND_PENDING', 'FIN_REMITTANCE_CONTRACTOR_MISMATCH', 'FIN_REMITTANCE_DATE_MISMATCH',
  'FIN_SOURCE_ACCOUNT_REQUIRED', 'FIN_SOURCE_ALREADY_USED', 'FIN_SOURCE_NOT_FOUND',
  'FIN_VALUE_DATE_INVALID',
];

test('every accountant code has its own Arabic and English text', () => {
  ACCOUNTANT_CODES.forEach((code) => {
    const ar = awV2Message(withCode(code, 409), 'ar');
    const en = awV2Message(withCode(code, 409), 'en');
    expect([code, ar]).not.toEqual([code, 'تعذر الحفظ. راجع البيانات وأعد المحاولة.']);
    expect(ar).not.toMatch(/^تعذر إكمال/);
    expect(en).not.toBe(awV2Message(withCode('NOPE', 409), 'en'));
    expect(ar).not.toBe(awV2Message(withCode('NOPE', 409), 'ar'));
  });
});

describe('shared finance words', () => {
  const { AW_PAYABLE_STATUS, AW_REFUND_STATUS, AW_WRITES_OFF_TEXT } = require('./awV2');
  const shared = require('../components/awFinance/settlementShared');
  it('the settlement screens use the same maps and off text as the request file', () => {
    expect(shared.PAYABLE_STATUS).toBe(AW_PAYABLE_STATUS);
    expect(shared.REFUND_STATUS).toBe(AW_REFUND_STATUS);
    expect(shared.OFF_TEXT).toBe(AW_WRITES_OFF_TEXT);
    expect(AW_WRITES_OFF_TEXT[0]).toBe('الحفظ غير مفعّل حاليًا.');
    expect(AW_PAYABLE_STATUS.awaiting_funds[0]).toBe('بانتظار التوريد');
  });
});

test('every copper code has its own Arabic and English text', () => {
  const codes = ['INSTALLATION_COPPER_DISABLED', 'INST_COPPER_NOT_FOUND', 'INST_COPPER_INVOICE_NOT_FOUND', 'INST_COPPER_NOT_YOURS',
    'INST_COPPER_NOT_ZAMIL', 'INST_COPPER_NO_CONTRACTOR', 'INST_COPPER_NO_ACCOUNT', 'INST_COPPER_ORDER_CLOSED', 'INST_COPPER_STATE',
    'INST_COPPER_FINAL', 'INST_COPPER_BILLED', 'INST_COPPER_CHANGED', 'INST_COPPER_INVOICE_STATE'];
  const fallbacks = [awV2Message(withCode('NO_SUCH_CODE', 409), 'ar'), awV2Message(withCode('NO_SUCH_CODE', 503), 'ar')];
  for (const code of codes) {
    const ar = awV2Message(withCode(code, 409), 'ar');
    const en = awV2Message(withCode(code, 409), 'en');
    expect(fallbacks).not.toContain(ar);
    expect(ar).toMatch(/[؀-ۿ]/);
    expect(en).toMatch(/^[\x20-\x7E]+$/);
  }
  expect(awV2Message(withCode('INST_COPPER_NOT_ZAMIL', 409), 'ar')).toBe('مطالبة النحاس لطلبات الزامل فقط.');
});

test('a missing file (FIN_FILE_NOT_FOUND, the receipt and finance file routes) has its own neutral text, never «تعذر الحفظ»', () => {
  expect(awV2Message(withCode('FIN_FILE_NOT_FOUND', 404), 'ar')).toBe('الملف غير موجود.');
  expect(awV2Message(withCode('FIN_FILE_NOT_FOUND', 404), 'en')).toBe('The file was not found.');
});

test('a read passes its own fallback: an unknown read failure never speaks of saving', () => {
  [withCode('NEW', 400), withCode('NEW', 503), new Error('Network Error')].forEach((e) => {
    expect(awV2Message(e, 'ar', { fallback: AW_READ_FAILED_TEXT })).toBe('تعذّر فتح الملف. أعد المحاولة.');
    expect(awV2Message(e, 'ar', { fallback: AW_READ_FAILED_TEXT })).not.toContain('الحفظ');
  });
  expect(awV2Message(withCode('NEW', 400), 'en', { fallback: AW_READ_FAILED_TEXT })).toBe('The file could not be opened. Retry.');
  // A known code keeps its own text.
  expect(awV2Message(withCode('INST_COPPER_NOT_FOUND', 404), 'ar', { fallback: AW_READ_FAILED_TEXT })).not.toBe(AW_READ_FAILED_TEXT[0]);
});

test('an installation item refused as extra work is explained in Arabic', () => {
  expect(awV2Message({ response: { status: 422, data: { code: 'AW_ITEM_NOT_ALLOWED' } } }, 'ar')).toBe('هذا البند للتركيب المدفوع فقط ولا يُضاف كعمل إضافي.');
});
