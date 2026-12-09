// Arabic-first texts for the additional-works accounting flow. RentIT documents are receipts («إيصال»), never «فاتورة»;
// invoices belong to the external billing system.
export const AW_V2_STATUSES = Object.freeze({
  pricing_pending: ['بانتظار قرار التسعير', 'Awaiting pricing decision'],
  awaiting_customer_confirmation: ['بانتظار موافقة العميل على السعر', 'Awaiting customer price confirmation'],
  awaiting_payment: ['بانتظار التحصيل', 'Awaiting payment'],
  awaiting_company_approval: ['بانتظار موافقة الشركة', 'Awaiting company approval'],
  ready_to_execute: ['جاهز للتنفيذ', 'Ready to execute'],
  execution_reported: ['بانتظار مراجعة التنفيذ', 'Execution reported'],
  execution_approved: ['اعتُمد التنفيذ', 'Execution approved'],
  closed: ['مغلق ماليًا', 'Financially closed'],
  canceled_before_payment: ['أُلغي قبل الدفع', 'Canceled before payment'],
  cancellation_pending_refund: ['أُلغي وبانتظار رد المبلغ', 'Canceled, refund pending'],
  canceled_refunded: ['أُلغي ورُدّ المبلغ', 'Canceled and refunded'],
});
const NEXT = Object.freeze({
  collect_full: ['حصّل المبلغ كاملًا', 'Collect the full amount'],
  collect_after_decision: ['حصّل المبلغ بعد قرار المحاسب', 'Collect after the decision'],
  await_decision: ['بانتظار قرار المحاسب', 'Waiting for the accountant'],
  confirm_customer_price: ['أكّد موافقة العميل على السعر', 'Confirm the customer accepted the price'],
  await_company_approval: ['بانتظار موافقة الشركة', 'Waiting for company approval'],
  report_execution: ['سجّل الكميات المنفذة', 'Report executed quantities'],
  await_review: ['بانتظار مراجعة المحاسب', 'Waiting for review'],
  record_refund_proof: ['سجّل إثبات رد المبلغ للعميل', 'Record proof of refund'],
  none: ['لا يوجد إجراء مطلوب', 'No action needed'],
});
const MESSAGES = Object.freeze({
  AW_AMOUNT_MISMATCH: ['المبلغ لا يطابق المستحق بالهللة. لم يُسجَّل أي تحصيل.', 'The amount does not match the due amount. Nothing was recorded.'],
  AW_COLLECTION_BLOCKED_PENDING_DECISION: ['لا يمكن التحصيل قبل قرار المحاسب.', 'Collection waits for the accountant decision.'],
  AW_ALREADY_PAID: ['سُجّل التحصيل لهذا الطلب من قبل.', 'This request is already paid.'],
  AW_VERSION_CONFLICT: ['تغيّر الطلب. أُعيد تحميله؛ راجع ثم أعد المحاولة.', 'The request changed. Reloaded; review and retry.'],
  AW_PRICE_LOCKED: ['السعر مقفل بعد الدفع.', 'The price is locked after payment.'],
  AW_OPEN_REQUEST_EXISTS: ['يوجد طلب مفتوح لهذا الأمر. أضف الزيادة كطلب مرتبط بعد السداد.', 'An open request exists for this order.'],
  AW_PARENT_NOT_PAID: ['الزيادة تُرفع بعد سداد الطلب الأصلي.', 'An increase needs a paid original request.'],
  AW_DISCOUNT_EXCEEDS_LINE: ['الخصم أكبر من قيمة البند.', 'The discount exceeds the line value.'],
  AW_SHORTFALL_REASON_REQUIRED: ['اكتب سبب النقص لكل بند لم يُنفَّذ كاملًا.', 'Give a reason for each shortfall.'],
  AW_EXECUTED_CANNOT_CANCEL: ['لا يمكن الإلغاء الكامل بعد تسجيل التنفيذ.', 'Full cancellation is not possible after execution.'],
  AW_EXTERNAL_INVOICE_REQUIRED: ['سجّل مرجع الفاتورة الخارجية أولًا.', 'Record the external invoice reference first.'],
  AW_EXTERNAL_INVOICE_TOTAL_MISMATCH: ['مراجع الفواتير والإشعارات لا تساوي المبلغ النهائي.', 'Invoice references do not equal the final amount.'],
  AW_EXTERNAL_INVOICE_AMOUNT_MISMATCH: ['مبلغ المرجع لا يطابق المبلغ المطلوب.', 'The reference amount does not match.'],
  AW_REFUND_PENDING: ['يوجد رد لم يُنفَّذ بعد.', 'A refund is still pending.'],
  AW_INVOICE_UNPAID: ['الفاتورة لم تُسدَّد بالكامل.', 'The invoice is not fully paid.'],
  AW_QUANTITY_ALREADY_CORRECTED: ['هذه الكمية صُحّحت من قبل.', 'This quantity was already corrected.'],
  FIN_ALLOCATION_PARTIAL_INVOICE: ['تُسدَّد الفاتورة بكامل مستحقها فقط.', 'Allocate the full due of each invoice.'],
  FIN_ALLOCATION_UNBALANCED: ['مجموع المصادر لا يساوي مجموع الفواتير.', 'Sources and invoices do not balance.'],
  FIN_ALLOCATION_EXCEEDS_SOURCE: ['المبلغ يتجاوز الرصيد المتاح للتحويل.', 'The amount exceeds the available balance.'],
  FIN_REMITTANCE_AMOUNT_MISMATCH: ['مبلغ التحويل لا يساوي عهدة طلب واحد؛ التحويل المجمّع لا يُطابق.', 'The transfer does not equal one request; combined transfers are not matched.'],
  FIN_BATCH_TOTAL_MISMATCH: ['مبلغ التحويل لا يساوي مجموع الدفعة.', 'The transfer does not equal the batch total.'],
  FIN_SECOND_CONFIRMATION_REQUIRED: ['يؤكد التحويل محاسب آخر غير منشئ الدفعة.', 'Another accountant must confirm.'],
  FIN_OWNER_CONFIRMATION_REQUIRED: ['يتطلب هذا المبلغ تأكيد مالك النظام.', 'The system owner must confirm this amount.'],
  FIN_PAYABLE_IN_DRAFT_BATCH: ['المستحق داخل دفعة صرف مسودة. ألغِ الدفعة أولًا.', 'The payable is in a draft batch.'],
  FIN_OWNER_REQUIRED: ['هذا الإجراء لمالك النظام فقط.', 'System owner only.'],
  AW_V2_WRITES_DISABLED: ['الحفظ غير مفعّل حاليًا.', 'Saving is not enabled right now.'],
  FINANCE_WRITES_DISABLED: ['الحفظ غير مفعّل حاليًا.', 'Saving is not enabled right now.'],
  AW_V2_UNAVAILABLE: ['تعذر التأكد من نتيجة العملية. أعد المحاولة؛ لن تتكرر العملية.', 'The outcome is uncertain. Retry; it will not run twice.'],
  AW_REQUEST_BUSY: ['النظام مشغول بهذا الطلب. أعد المحاولة بعد لحظات.', 'The request is busy. Retry in a moment.'],
  AW_CONFLICT: ['تعارض مع تغيير آخر. أعد التحميل ثم حاول.', 'Conflict with another change. Reload and retry.'],
  AW_IDEMPOTENCY_KEY_REUSED: ['سُجّل هذا الإجراء من قبل.', 'This action was already recorded.'],
  AW_IDEMPOTENCY_INVALID: ['تعذر تأمين العملية. أعد فتح الشاشة.', 'Could not secure the action. Reopen the screen.'],
  AW_INVALID_STATE: ['حالة الطلب لا تسمح بهذا الإجراء. أُعيد تحميله.', 'The request state does not allow this. Reloaded.'],
  AW_PAYLOAD_INVALID: ['راجع البيانات المدخلة.', 'Check the entered data.'],
  AW_CONTENT_TYPE_REQUIRED: ['صيغة الإرسال غير صالحة. أعد المحاولة.', 'Invalid content type. Retry.'],
  AW_PAYLOAD_TOO_LARGE: ['البيانات المرسلة كبيرة جدًا.', 'The data is too large.'],
  AW_LINES_INVALID: ['عدد البنود غير صحيح (من 1 إلى 20) أو بند ناقص.', 'Invalid number of lines (1 to 20) or a missing line.'],
  AW_LINE_INVALID: ['راجع بيانات البند.', 'Check the line data.'],
  AW_QUANTITY_INVALID: ['الكمية غير صحيحة. استخدم رقمًا بحد أقصى منزلتين عشريتين.', 'Invalid quantity. Use at most two decimals.'],
  AW_MONEY_FORMAT_INVALID: ['صيغة المبلغ غير صحيحة. اكتب مثل 115.00.', 'Invalid amount format. Write like 115.00.'],
  AW_CATALOG_ITEM_UNAVAILABLE: ['أحد البنود أُوقف أو تغيّر. اختر بندًا متاحًا.', 'An item is unavailable. Choose an active item.'],
  AW_CATALOG_ITEM_DUPLICATE: ['لا تكرر بند القائمة في الطلب نفسه.', 'Do not repeat a catalog item in one request.'],
  AW_DISCOUNT_REASON_REQUIRED: ['اكتب سبب الخصم.', 'Give a reason for the discount.'],
  AW_TOTAL_INVALID: ['إجمالي الطلب غير صالح. راجع البنود.', 'The request total is invalid. Check the lines.'],
  AW_ORDER_NOT_FOUND: ['أمر الخدمة غير موجود أو خارج نطاق فريقك.', 'Service order not found or outside your team.'],
  AW_ORDER_NOT_ELIGIBLE: ['حالة أمر الخدمة لا تسمح بطلب أعمال إضافية.', 'The service order status does not allow this.'],
  AW_REQUEST_NOT_FOUND: ['الطلب غير موجود أو خارج صلاحيتك.', 'Request not found or outside your scope.'],
  AW_CONTRACTOR_UNRESOLVED: ['تعذر تحديد المقاول لهذا الطلب. راجع المحاسبة.', 'The contractor could not be resolved. Contact accounting.'],
  AW_RECEIVED_AT_INVALID: ['وقت الاستلام غير صالح. اختر وقتًا خلال آخر 30 يومًا.', 'Invalid receipt time. Choose a time in the last 30 days.'],
  AW_REASON_REQUIRED: ['اكتب السبب (3 أحرف على الأقل).', 'Give a reason (at least 3 characters).'],
  AW_RECEIPT_EXISTS: ['الإيصال صدر من قبل.', 'The receipt already exists.'],
  AW_CANCELLATION_REQUESTED: ['طُلب إلغاء هذا الطلب. بانتظار قرار المحاسب.', 'Cancellation was requested. Waiting for the accountant.'],
  AW_ACTOR_INVALID: ['لا تملك صلاحية هذا الإجراء أو هذا الطلب.', 'You do not have permission for this action or request.'],
  FIN_REFUND_NOT_FOUND: ['الرد غير موجود أو ليس لطلبك.', 'Refund not found or not yours.'],
  FIN_FILE_INVALID: ['الملف غير صالح. ارفع صورة JPEG أو PNG أو WebP أو ملف PDF.', 'Invalid file. Upload JPEG, PNG, WebP or PDF.'],
  FIN_FILE_TOO_LARGE: ['الملف أكبر من 10 ميجابايت.', 'The file is larger than 10 MB.'],
  FIN_FILE_ALREADY_USED: ['هذا الملف استُخدم من قبل. ارفع ملفًا جديدًا.', 'This file was already used. Upload a new one.'],
  FIN_MULTIPART_REQUIRED: ['تعذر إرسال الملف بصيغته المطلوبة. أعد المحاولة.', 'The file upload format is invalid. Retry.'],
  FIN_SUPPLIER_PROFILE_REQUIRED: ['بيانات المنشأة غير مكتملة. اطلب من مالك النظام حفظها.', 'The supplier profile is missing. Ask the system owner to save it.'],
  AW_QUERY_TOO_LARGE: ['النتائج كثيرة جدًا للعرض.', 'Too many results to show.'],
  AW_EXPORT_LIMIT: ['التصدير يتجاوز 5000 صف. ضيّق الفلتر وأعد المحاولة.', 'The export exceeds 5000 rows. Narrow the filter and retry.'],
  FIN_SETTINGS_MISSING: ['إعدادات المالية غير مكتملة؛ تواصل مع مالك النظام.', 'Finance settings are incomplete. Contact the system owner.'],
  AW_V2_DISABLED: ['المسار الجديد للأعمال الإضافية غير مفعّل.', 'The new additional works flow is off.'],
  FINANCE_DISABLED: ['شاشات المحاسبة غير مفعّلة.', 'Accounting screens are off.'],
  ADDITIONAL_WORKS_LEGACY_READ_ONLY: ['المسار القديم للقراءة فقط. استخدم المسار الجديد.', 'The old flow is read-only.'],
});
const pick = (pair, lang) => (pair ? pair[lang === 'ar' ? 0 : 1] : '');
export const awV2Status = (status, lang) => pick(AW_V2_STATUSES[status], lang) || status;
export const awV2NextAction = (action, lang) => pick(NEXT[action], lang) || action;

const STATUS_TEXT = Object.freeze({
  429: ['انتظر دقيقة ثم أعد المحاولة.', 'Wait a minute, then retry.'],
  413: ['الملف أكبر من 10 ميجابايت.', 'The file is larger than 10 MB.'],
});
const RETRY_TEXT = ['تعذر إكمال العملية. أعد المحاولة؛ لن تتكرر العملية.', 'The action did not complete. Retry; it will not run twice.'];
const CHECK_TEXT = ['تعذر الحفظ. راجع البيانات وأعد المحاولة.', 'Could not save. Check the data and retry.'];
const codeOf = (error) => String(error?.response?.data?.code || error?.code || '');
const statusOf = (error) => Number(error?.response?.status) || 0;

// Unknown code: a server or network failure (503, 5xx, no response) is retryable; any other 4xx is a data problem.
export function awV2Message(error, lang) {
  const code = codeOf(error);
  const status = statusOf(error);
  return pick(MESSAGES[code], lang) || pick(STATUS_TEXT[status], lang)
    || pick(status >= 400 && status < 500 ? CHECK_TEXT : RETRY_TEXT, lang);
}

// How a screen should react: keep the same key and body (retry), reload the request (reload), or fix input (input).
const RELOAD = new Set(['AW_VERSION_CONFLICT', 'AW_INVALID_STATE', 'AW_IDEMPOTENCY_KEY_REUSED', 'AW_CONFLICT']);
const RETRY = new Set(['AW_REQUEST_BUSY', 'AW_V2_UNAVAILABLE']);
export function awV2ErrorKind(error) {
  const code = codeOf(error);
  const status = statusOf(error);
  if (code === 'FIN_SETTINGS_MISSING') return 'input';
  if (RELOAD.has(code)) return 'reload';
  if (status === 429) return 'retry';
  if (RETRY.has(code) || status === 0 || status >= 500) return 'retry';
  if (status === 409) return 'reload';
  return 'input';
}
