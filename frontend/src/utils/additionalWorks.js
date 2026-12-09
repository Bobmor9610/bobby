/* global BigInt */
const messages = {
  DISABLED: ['خدمة الأعمال الإضافية غير مفعلة بعد.', 'Additional works is not enabled yet.'],
  WRITES_DISABLED: ['الحفظ غير مفعل حاليًا؛ يمكنك مراجعة البيانات المتاحة.', 'Changes are currently disabled.'],
  UNAVAILABLE: ['تعذر التأكد من نتيجة العملية. أعد المحاولة بالمفتاح نفسه.', 'The outcome is uncertain. Retry with the same key.'],
  ACTOR_INVALID: ['لا تملك صلاحية هذا الإجراء أو نطاق هذا الطلب.', 'You do not have permission for this action or request.'],
  SELF_DECISION_FORBIDDEN: ['لا يمكنك اعتماد أعمال رفعتها أو عدلتها بنفسك.', 'You cannot approve work you submitted or revised.'],
  ORDER_NOT_FOUND: ['طلب الخدمة غير موجود أو خارج نطاق فريقك.', 'Service order not found or outside your team.'],
  REQUEST_NOT_FOUND: ['طلب الأعمال الإضافية غير موجود أو خارج صلاحيتك.', 'Additional works request not found or outside your scope.'],
  ORDER_NOT_ELIGIBLE: ['يجب أن يكون طلب الخدمة في الطريق أو مكتملًا لرفع أعمال إضافية.', 'The service order must be in transit or completed.'],
  OPEN_REQUEST_EXISTS: ['يوجد طلب أعمال إضافية مفتوح لهذا الطلب. افتحه للمتابعة.', 'An open request already exists for this order. Open it to continue.'],
  IDEMPOTENCY_KEY_REUSED: ['مفتاح المحاولة مرتبط ببيانات مختلفة. راجع الطلب المحفوظ قبل بدء طلب جديد.', 'The retry key belongs to a different payload. Review the saved request first.'],
  IDEMPOTENCY_INVALID: ['مفتاح المحاولة غير صالح. أعد فتح النموذج.', 'Invalid retry key. Reopen the form.'],
  VERSION_CONFLICT: ['تغيّر الطلب منذ فتحه. أعد تحميل أحدث نسخة قبل المتابعة.', 'The request changed. Reload the latest version before continuing.'],
  INVALID_STATE: ['حالة الطلب لا تسمح بهذا الإجراء. أعد تحميله.', 'This action is not allowed in the current state. Reload the request.'],
  LEGACY_READ_ONLY: ['المسار القديم للقراءة فقط. استخدم المسار الجديد.', 'The old flow is read-only. Use the new flow.'],
  CATALOG_VERSION_CONFLICT: ['تغيّرت قائمة الأسعار. أعد تحميلها قبل الحفظ.', 'The price catalog changed. Reload before saving.'],
  CATALOG_CODE_EXISTS: ['رمز البند مستخدم بالفعل.', 'The item code is already in use.'],
  CATALOG_ITEM_UNAVAILABLE: ['أحد البنود أوقف أو تغير. حدّث قائمة الأسعار واختر بندًا متاحًا.', 'An item is unavailable. Refresh the catalog and choose an active item.'],
  CATALOG_ITEM_DUPLICATE: ['لا تكرر بند الكتالوج داخل الطلب نفسه.', 'Do not repeat a catalog item in one request.'],
  CATALOG_ITEM_INVALID: ['راجع رمز البند ووصفه ووحدته وسعره وحدوده.', 'Check the item code, labels, unit, price and limits.'],
  OVERRIDE_REASON_REQUIRED: ['اكتب سبب اختلاف السعر المقترح عن السعر المرجعي.', 'Explain why the proposed price differs from the reference.'],
  ADJUSTMENT_REASON_REQUIRED: ['اكتب سبب كل تعديل في السعر المعتمد.', 'Give a reason for each approved price adjustment.'],
  REASON_REQUIRED: ['سبب الإجراء إلزامي.', 'An action reason is required.'],
  PHOTO_REQUIRED: ['يلزم إرفاق صورة إثبات قبل الاعتماد.', 'An evidence photo is required before approval.'],
  FILE_INVALID: ['الصورة غير صالحة. استخدم JPEG أو PNG أو WebP حتى 5 ميجابايت.', 'Use a valid JPEG, PNG or WebP image up to 5 MiB.'],
  FILE_TOO_LARGE: ['حجم الصورة يتجاوز 5 ميجابايت.', 'The photo exceeds 5 MiB.'],
  FILE_LIMIT: ['الحد الأقصى عشرون صورة لكل طلب.', 'A request can contain at most 20 photos.'],
  FILE_EXISTS: ['الصورة مرتبطة بمحاولة مختلفة. حدّث الطلب للمراجعة.', 'The photo belongs to a different attempt. Reload the request.'],
  QUANTITY_INVALID: ['الكمية غير صالحة أو تتجاوز حد البند. استخدم منزلتين عشريتين كحد أقصى.', 'Invalid quantity or item limit. Use at most two decimals.'],
  PRICE_INVALID: ['السعر غير صالح. استخدم قيمة غير سالبة بمنزلتين عشريتين كحد أقصى.', 'Use a nonnegative price with at most two decimals.'],
  AMOUNT_INVALID: ['المبلغ أو الإجمالي يتجاوز الحدود المسموحة.', 'The amount or total is outside the allowed range.'],
  LINES_INVALID: ['أضف من بند واحد إلى عشرين بندًا.', 'Add between one and 20 lines.'],
  LINE_INVALID: ['راجع بيانات البند والوحدة والسعر.', 'Check the line description, unit and price.'],
  LINE_PRICES_NOT_ALLOWED: ['تعديل الأسعار متاح عند الاعتماد فقط.', 'Price changes are only allowed when approving.'],
  NOTE_TOO_LONG: ['الملاحظة أو السبب يتجاوز الطول المسموح.', 'The note or reason is too long.'],
  PAYLOAD_TOO_LARGE: ['حجم البيانات يتجاوز الحد المسموح.', 'The request payload is too large.'],
  PAYLOAD_INVALID: ['بيانات غير صالحة. راجع الحقول المطلوبة والأرقام.', 'Invalid data. Check required fields and numbers.'],
  QUERY_INVALID: ['راجع التواريخ والفلاتر المحددة.', 'Check the selected dates and filters.'],
  ACTION_INVALID: ['الإجراء المحدد غير متاح.', 'The selected action is unavailable.'],
  CONTENT_TYPE_REQUIRED: ['صيغة إرسال البيانات غير صالحة.', 'Invalid request content type.'],
  MULTIPART_REQUIRED: ['تعذر إرسال الصورة بصيغتها المطلوبة.', 'The photo upload format is invalid.'],
  CERTIFICATE_NOT_APPROVED: ['الشهادة النهائية متاحة للطلبات المعتمدة فقط.', 'Final certificates are available only for approved requests.'],
  DOCUMENT_INVALID: ['تعذر إنشاء المستند من البيانات المحفوظة. راجع المحاسبة.', 'The stored data cannot produce this document. Contact accounting.'],
  EXPORT_LIMIT: ['عدد النتائج يتجاوز حد التصدير. ضيّق الفلاتر وأعد المحاولة.', 'Too many results to export. Narrow the filters and retry.'],
};

export function awMessage(error, lang = 'ar') {
  const code = String(error?.response?.data?.code || error?.code || '');
  const key = code.replace(/^ADDITIONAL_WORKS?_/, '');
  const fallback = ['تعذر إكمال العملية. راجع البيانات وأعد المحاولة.', 'Unable to complete the operation. Review the data and retry.'];
  return (messages[key] || fallback)[lang === 'ar' ? 0 : 1];
}

const statuses = {
  submitted: ['بانتظار الاعتماد', 'Awaiting approval'],
  returned_for_correction: ['معاد للتصحيح', 'Returned for correction'],
  approved: ['معتمد', 'Approved'], rejected: ['مرفوض', 'Rejected'], voided: ['ملغى بعد الاعتماد', 'Voided'],
};
export const awStatus = (status, lang = 'ar') => (statuses[status] || [status, status])[lang === 'ar' ? 0 : 1];
export const awMoney = (value, lang = 'ar') => new Intl.NumberFormat(lang === 'ar' ? 'ar-SA' : 'en-SA', {
  style: 'currency', currency: 'SAR', minimumFractionDigits: 2, maximumFractionDigits: 2,
}).format(Number(value ?? 0));

function decimalText(value) {
  const normalized = String(value ?? '').trim().replace(/[٠-٩]/g, char => String(char.charCodeAt(0) - 0x660))
    .replace(/[۰-۹]/g, char => String(char.charCodeAt(0) - 0x6f0)).replace(/٫/g, '.');
  if (!/^\d{1,10}(\.\d{1,2})?$/.test(normalized)) {
    const error = new Error('Invalid decimal'); error.code = 'ADDITIONAL_WORK_PAYLOAD_INVALID'; throw error;
  }
  return normalized;
}
export const parseAwNumber = value => Number(decimalText(value));
const hundredths = value => {
  const [whole, fraction = ''] = decimalText(value).split('.');
  return BigInt(whole) * BigInt(100) + BigInt(fraction.padEnd(2, '0'));
};
const roundedDivide = (numerator, denominator) => (numerator + denominator / BigInt(2)) / denominator;
export function estimateAwTotals(lines, vatRate = 0.15) {
  const subtotalCents = lines.reduce((sum, line) => sum + roundedDivide(hundredths(line.quantity)
    * hundredths(line.proposedUnitPrice), BigInt(100)), BigInt(0));
  const vatCents = roundedDivide(subtotalCents * hundredths(vatRate), BigInt(100));
  return { subtotal: Number(subtotalCents) / 100, vat: Number(vatCents) / 100, total: Number(subtotalCents + vatCents) / 100 };
}
export const newAwIdempotencyKey = () => {
  if (typeof crypto.randomUUID === 'function') return crypto.randomUUID();
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  bytes[6] = (bytes[6] & 15) | 64; bytes[8] = (bytes[8] & 63) | 128;
  const hex = Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
};
