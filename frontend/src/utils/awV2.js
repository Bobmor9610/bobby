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
  FIN_FILE_NOT_FOUND: ['الملف غير موجود.', 'The file was not found.'],
  FIN_MULTIPART_REQUIRED: ['تعذر إرسال الملف بصيغته المطلوبة. أعد المحاولة.', 'The file upload format is invalid. Retry.'],
  FIN_SUPPLIER_PROFILE_REQUIRED: ['بيانات المنشأة غير مكتملة. اطلب من مالك النظام حفظها.', 'The supplier profile is missing. Ask the system owner to save it.'],
  AW_QUERY_TOO_LARGE: ['النتائج كثيرة جدًا للعرض.', 'Too many results to show.'],
  AW_EXPORT_LIMIT: ['التصدير يتجاوز 5000 صف. ضيّق الفلتر وأعد المحاولة.', 'The export exceeds 5000 rows. Narrow the filter and retry.'],
  FIN_SETTINGS_MISSING: ['إعدادات المالية غير مكتملة؛ تواصل مع مالك النظام.', 'Finance settings are incomplete. Contact the system owner.'],
  AW_V2_DISABLED: ['المسار الجديد للأعمال الإضافية غير مفعّل.', 'The new additional works flow is off.'],
  FINANCE_DISABLED: ['شاشات المحاسبة غير مفعّلة.', 'Accounting screens are off.'],
  AW_ACTION_INVALID: ['الإجراء غير صالح. أعد فتح الطلب.', 'The action is not valid. Reopen the request.'],
  AW_ACTOR_NOT_FOUND: ['تعذر التحقق من حسابك. سجّل الدخول من جديد.', 'Your account could not be verified. Sign in again.'],
  AW_APPROVAL_BELOW_DUE: ['المبلغ الموافق عليه أقل من المستحق. راجع موافقة الشركة.', 'The approved amount is below the amount due. Check the company approval.'],
  AW_BUYER_REQUIRED: ['حدّد المشتري (حساب الشركة) أولًا.', 'Assign the buyer (company account) first.'],
  AW_BUYER_ROOT_MISMATCH: ['الفرع لا يتبع حساب الشركة المختار. اختر فرعًا من الحساب نفسه.', 'The branch does not belong to the chosen company account.'],
  AW_CORRECTION_ZERO: ['التخفيض لا يغيّر المبلغ. اختر كمية أكبر.', 'The correction does not change the amount. Choose a larger quantity.'],
  AW_DECISION_INCOMPLETE: ['أكمل القرار لكل بند معلّق قبل الحفظ.', 'Decide every pending line before saving.'],
  AW_DUE_DATE_REQUIRED: ['اكتب تاريخ استحقاق السداد للشركة.', 'Enter the payment due date for the company.'],
  AW_EXTERNAL_CREDIT_NOTE_EXISTS: ['سُجّل إشعار دائن لهذا الرد أو التصحيح من قبل. أُعيد التحميل.', 'A credit note already exists for this refund or correction. Reloaded.'],
  AW_EXTERNAL_INVOICE_EXISTS: ['سُجّل مرجع فاتورة خارجية لهذا الطلب من قبل. أُعيد التحميل.', 'An external invoice reference already exists. Reloaded.'],
  AW_EXTERNAL_NUMBER_EXISTS: ['رقم المرجع مستخدم من قبل. تحقق من الرقم.', 'This reference number is already used. Check the number.'],
  AW_INVOICE_ACCOUNT_MISMATCH: ['الفاتورة لا تتبع حساب المشتري نفسه.', 'The invoice does not belong to the same buyer account.'],
  AW_ISSUE_DATE_INVALID: ['تاريخ الإصدار غير صالح أو في المستقبل.', 'The issue date is invalid or in the future.'],
  AW_MONEY_INVALID: ['المبلغ غير صالح. اكتب مثل 115.00.', 'The amount is invalid. Write like 115.00.'],
  AW_NOTHING_TO_REFUND: ['لا يوجد مبلغ يُرد لهذا الطلب.', 'There is nothing to refund for this request.'],
  AW_OPEN_INCREASE_EXISTS: ['يوجد طلب زيادة مفتوح مرتبط بهذا الطلب. أنهِه أولًا.', 'An open increase request exists. Finish it first.'],
  AW_QUERY_INVALID: ['معاملات البحث غير صالحة.', 'The search parameters are invalid.'],
  AW_RECEIPT_NOT_VERIFIED: ['لم يُتحقق من التحصيل بعد. أكّد التحويل أولًا.', 'The receipt is not verified yet. Verify the transfer first.'],
  AW_SELF_DECISION_FORBIDDEN: ['لا يمكنك اتخاذ قرار على طلب أنشأته بنفسك.', 'You cannot decide a request you created.'],
  AW_SUPPLY_DATE_INVALID: ['تاريخ التوريد غير صالح أو في المستقبل.', 'The supply date is invalid or in the future.'],
  FIN_ACCOUNT_MISMATCH: ['الحساب لا يطابق السجل المطلوب.', 'The account does not match the record.'],
  FIN_ACCOUNT_NEEDS_REVIEW: ['الحساب بحاجة إلى مراجعة بياناته قبل استخدامه.', 'The account needs review before use.'],
  FIN_ACCOUNT_NOT_FOUND: ['حساب العميل غير موجود.', 'The customer account was not found.'],
  FIN_ALLOCATION_EXCEEDS_DUE: ['المبلغ يتجاوز المستحق على الفاتورة. أُعيد التحميل.', 'The amount exceeds the invoice due. Reloaded.'],
  FIN_AMOUNT_MISMATCH: ['المبلغ لا يطابق المطلوب بالهللة.', 'The amount does not match exactly.'],
  FIN_BANK_TRANSACTION_EXISTS: ['هذه الحركة البنكية مسجّلة من قبل.', 'This bank transaction is already recorded.'],
  FIN_BANK_TRANSACTION_INVALID: ['بيانات الحركة البنكية غير صالحة.', 'The bank transaction data is invalid.'],
  FIN_BANK_TRANSACTION_NOT_FOUND: ['الحركة البنكية غير موجودة أو غير مناسبة لهذا الإجراء.', 'The bank transaction was not found or does not fit this action.'],
  FIN_BATCH_NOT_FOUND: ['دفعة الصرف غير موجودة.', 'The payout batch was not found.'],
  FIN_BATCH_TOTAL_INVALID: ['إجمالي دفعة الصرف غير صالح. راجع المستحقات والمقاصّات.', 'The payout batch total is invalid. Check payables and offsets.'],
  FIN_BRANCH_COMPANY_ONLY: ['الفروع للشركات فقط.', 'Branches are for companies only.'],
  FIN_BRANCH_DUPLICATE: ['اسم الفرع مكرر في الحساب نفسه.', 'The branch name already exists on this account.'],
  FIN_BRANCH_NOT_FOUND: ['الفرع غير موجود.', 'The branch was not found.'],
  FIN_CONTRACTOR_INVALID: ['المقاول غير صالح.', 'The contractor is not valid.'],
  FIN_CONTRACTOR_MISMATCH: ['المقاول لا يطابق السجل المطلوب. أُعيد التحميل.', 'The contractor does not match. Reloaded.'],
  FIN_CUSTODY_NEGATIVE: ['العملية تجعل عهدة المقاول سالبة.', 'The action would make the contractor custody negative.'],
  FIN_CUSTOMER_ACCOUNT_EXISTS: ['يوجد حساب عميل بالبيانات نفسها (الرقم الضريبي أو الاسم).', 'A customer account with the same details already exists.'],
  FIN_FILE_EXISTS: ['هذا الملف مرفوع من قبل.', 'This file was already uploaded.'],
  FIN_INVOICE_NOT_FOUND: ['الفاتورة غير موجودة.', 'The invoice was not found.'],
  FIN_OFFSET_EXCEEDS_RECEIVABLE: ['مبلغ المقاصّة أكبر من المتبقي على المقاول. أُعيد التحميل.', 'The offset exceeds the remaining receivable. Reloaded.'],
  FIN_PAYABLE_NOT_READY: ['مستحق المقاول غير جاهز للصرف. أُعيد التحميل.', 'The payable is not ready for payout. Reloaded.'],
  FIN_PAYLOAD_INVALID: ['راجع البيانات المدخلة.', 'Check the entered data.'],
  FIN_PAYOUT_ITEM_MISSING: ['بند من دفعة الصرف غير موجود. أُعيد التحميل.', 'A payout item is missing. Reloaded.'],
  FIN_RECEIVABLE_NOT_FOUND: ['المبلغ المستحق على المقاول غير موجود.', 'The contractor receivable was not found.'],
  FIN_REDUCTION_INVALID: ['تعذر احتساب التخفيض. راجع الكميات.', 'The reduction could not be computed. Check quantities.'],
  FIN_REFUND_DATE_MISMATCH: ['تاريخ الحركة البنكية لا يطابق تاريخ الرد.', 'The bank transaction date does not match the refund date.'],
  FIN_REFUND_EXCEEDS_AVAILABLE: ['مبلغ الرد أكبر من المتاح. أُعيد التحميل.', 'The refund exceeds the available amount. Reloaded.'],
  FIN_REFUND_EXCEEDS_PAID: ['مبلغ الرد أكبر من المدفوع. أُعيد التحميل.', 'The refund exceeds the amount paid. Reloaded.'],
  FIN_REFUND_PENDING: ['يوجد رد لم يُنفَّذ بعد.', 'A refund is still pending.'],
  FIN_REMITTANCE_CONTRACTOR_MISMATCH: ['التحويل لمقاول غير مقاول الطلب.', 'The transfer is from a different contractor.'],
  FIN_REMITTANCE_DATE_MISMATCH: ['تاريخ التحويل لا يوافق الطلب.', 'The transfer date does not fit the request.'],
  FIN_SOURCE_ACCOUNT_REQUIRED: ['اختر حساب العميل لمصدر السداد.', 'Choose the customer account for the payment source.'],
  FIN_SOURCE_ALREADY_USED: ['هذا المصدر استُخدم بالكامل. أُعيد التحميل.', 'This source is already fully used. Reloaded.'],
  FIN_SOURCE_NOT_FOUND: ['مصدر السداد غير موجود.', 'The payment source was not found.'],
  FIN_VALUE_DATE_INVALID: ['تاريخ القيمة غير صالح أو في المستقبل.', 'The value date is invalid or in the future.'],
  ADDITIONAL_WORKS_LEGACY_READ_ONLY: ['المسار القديم للقراءة فقط. استخدم المسار الجديد.', 'The old flow is read-only.'],
  INST_FOUR_EYES: ['يجب أن يؤكد التحويل محاسب آخر أو مالك النظام', 'Another accountant or the system owner must confirm the transfer'],
  INST_VERSION_CONFLICT: ['تغيّرت البيانات وأُعيد تحميلها. راجع ثم أعد المحاولة.', 'The data changed and was reloaded. Review, then retry.'],
  INST_STATEMENT_CHANGED: ['تغيّرت البيانات وأُعيد تحميلها. راجع ثم أعد المحاولة.', 'The data changed and was reloaded. Review, then retry.'],
  INST_SETTLEMENT_CHANGED: ['تغيّرت البيانات وأُعيد تحميلها. راجع ثم أعد المحاولة.', 'The data changed and was reloaded. Review, then retry.'],
  INST_DEDUCTION_DECIDED: ['تغيّرت البيانات وأُعيد تحميلها. راجع ثم أعد المحاولة.', 'The data changed and was reloaded. Review, then retry.'],
  INST_RULE_DUPLICATE: ['توجد قاعدة بنفس النطاق والتاريخ.', 'A rule with the same scope and date already exists.'],
  INST_PREVIEW_TOO_LARGE: ['المعاينة أكبر من الحد (أكثر من 5000 مستحق مفتوح). ضيّق نطاق القاعدة.', 'The preview is too large (more than 5000 open accruals). Narrow the rule scope.'],
  INST_PERIOD_OPEN: ['الفترة لم تنتهِ بعد.', 'The period has not ended yet.'],
  INST_ALLOCATION_EXCEEDS_DUE: ['المبلغ يتجاوز المستحق على البنود المختارة. أُعيد التحميل.', 'The amount exceeds what is due on the selected lines. Reloaded.'],
  INST_ALLOCATION_EXCEEDS_SOURCE: ['المبلغ يتجاوز المتاح من المقبوض.', 'The amount exceeds what is available on the receipt.'],
  INST_DEDUCTION_EXCEEDS_OPEN: ['الخصم أكبر من المتبقي المفتوح على المقاول.', 'The deduction exceeds the contractor open balance.'],
  INST_INVOICE_DUPLICATE: ['رقم الفاتورة مستخدم من قبل.', 'This invoice number is already used.'],
  INST_INVOICE_RECORDED: ['سُجّل رقم فاتورة لهذه المطالبة من قبل.', 'An invoice number is already recorded for this statement.'],
  INST_STATEMENT_TOO_LARGE: ['الملف أكبر من 5 ميجابايت.', 'The file is larger than 5 MB.'],
  INST_STATEMENT_INVALID: ['كشف الحساب غير صالح. راجع الأخطاء المعروضة في المعاينة.', 'The bank statement is not valid. Check the errors shown in the preview.'],
  INSTALLATION_COPPER_DISABLED: ['مطالبات النحاس غير مفعّلة.', 'Copper claims are off.'],
  INST_COPPER_NOT_FOUND: ['مطالبة النحاس أو الطلب غير موجود.', 'The copper claim or order was not found.'],
  INST_COPPER_INVOICE_NOT_FOUND: ['فاتورة النحاس غير موجودة.', 'The copper invoice was not found.'],
  INST_COPPER_NOT_YOURS: ['هذا الطلب ليس من طلباتك.', 'This order is not one of yours.'],
  INST_COPPER_NOT_ZAMIL: ['مطالبة النحاس لطلبات الزامل فقط.', 'Copper claims are for Zamil orders only.'],
  INST_COPPER_NO_CONTRACTOR: ['لا يوجد مقاول مرتبط بهذا الطلب. تواصل مع المحاسبة.', 'No contractor is linked to this order. Contact accounting.'],
  INST_COPPER_NO_ACCOUNT: ['لا يوجد حساب عميل مرتبط بهذا الطلب. تواصل مع المحاسبة.', 'No customer account is linked to this order. Contact accounting.'],
  INST_COPPER_ORDER_CLOSED: ['الطلب ملغى، ولا تُسجَّل عليه مطالبة نحاس.', 'The order is cancelled; no copper claim can be recorded on it.'],
  INST_COPPER_STATE: ['حالة مطالبة النحاس لا تسمح بهذا الإجراء. أُعيد التحميل.', 'The copper claim status does not allow this action. Reloaded.'],
  INST_COPPER_FINAL: ['مطالبة النحاس نهائية ولا تُعدَّل.', 'The copper claim is final and cannot be changed.'],
  INST_COPPER_BILLED: ['مطالبة النحاس مدرجة في فاتورة نحاس قائمة.', 'The copper claim is on an active copper invoice.'],
  INST_COPPER_CHANGED: ['تغيّر صافي فاتورة النحاس وأُعيد التحميل. راجع ثم أعد المحاولة.', 'The copper invoice net changed and was reloaded. Review, then retry.'],
  INST_COPPER_INVOICE_STATE: ['حالة فاتورة النحاس لا تسمح بهذا الإجراء. أُعيد التحميل.', 'The copper invoice status does not allow this action. Reloaded.'],
  DAFTRA_DISABLED: ['ربط عملاء دفترة غير مفعّل.', 'Daftra client matching is off.'],
  DAFTRA_NOT_CONFIGURED: ['اتصال دفترة غير مضبوط بعد. تواصل مع مالك النظام.', 'The Daftra connection is not set up yet. Contact the system owner.'],
  DAFTRA_PULL_RUNNING: ['يجري جلب من دفترة الآن. انتظر حتى ينتهي.', 'A Daftra pull is already running. Wait for it to finish.'],
  DAFTRA_PULL_TOO_SOON: ['جُلبت البيانات قبل قليل. أعد المحاولة بعد خمس دقائق.', 'Data was pulled a moment ago. Try again in five minutes.'],
  DAFTRA_LINK_TAKEN: ['أحد الطرفين مرتبط بالفعل بسجل آخر. أُعيد التحميل.', 'One side is already linked to another record. Reloaded.'],
  DAFTRA_LINK_STATE_INVALID: ['تغيّرت حالة هذا الربط. أُعيد التحميل.', 'This link changed state. Reloaded.'],
  DAFTRA_LINK_NOT_FOUND: ['الربط غير موجود.', 'The link was not found.'],
  DAFTRA_REASON_REQUIRED: ['اكتب سببًا من 3 أحرف على الأقل.', 'Write a reason of at least 3 characters.'],
  DAFTRA_CLIENT_NOT_FOUND: ['عميل دفترة غير موجود في آخر جلب.', 'The Daftra client is not in the last pull.'],
  DAFTRA_CLIENT_NOT_BUSINESS: ['هذا العميل مسجّل في دفترة كفرد، لا كشركة.', 'This client is an individual in Daftra, not a business.'],
  DAFTRA_CLIENT_ALREADY_LINKED: ['عميل دفترة هذا مرتبط بحساب بالفعل. أُعيد التحميل.', 'This Daftra client is already linked. Reloaded.'],
  DAFTRA_PAYLOAD_INVALID: ['البيانات المرسلة غير صالحة.', 'The data sent is not valid.'],
  DAFTRA_CHANGED_SINCE_PREVIEW: ['تغيّر سجل دفترة منذ المعاينة. اضغط «معاينة» من جديد.', 'The Daftra record changed since the preview. Preview again.'],
  DAFTRA_UNREACHABLE: ['تعذّر الوصول إلى دفترة الآن. أعد المحاولة بعد قليل.', 'Daftra cannot be reached right now. Try again shortly.'],
  DAFTRA_CLIENT_GONE: ['سجل دفترة لم يعد موجودًا. أُعيد التحميل.', 'The Daftra record no longer exists. Reloaded.'],
  DAFTRA_WRITE_IN_PROGRESS: ['تحديث دفترة قيد التنفيذ. انتظر حتى ينتهي.', 'A Daftra update is in progress. Wait for it to finish.'],
  DAFTRA_NOT_LINKED: ['سجل دفترة المختار ليس السجل الأساسي المرتبط بهذا الحساب.', 'The chosen Daftra record is not this account\'s linked primary.'],
  FIN_SOURCE_KEY_TAKEN: ['أحد مفاتيح مصدر الطلبات مستخدم في حساب آخر.', 'One of the order source keys belongs to another account.'],
  FIN_EVIDENCE_INVALID: ['ملف الإثبات مطلوب وغير صالح. ارفع ملفًا جديدًا.', 'The evidence file is required or not valid. Upload a new one.'],
  FIN_IDENTITY_INVALID: ['بيانات الهوية غير صالحة. راجع الحقول.', 'The identity data is not valid. Check the fields.'],
});
// One wording for the finance values the request file and the settlement screens both show (SQL enums), Arabic first.
export const AW_PAYABLE_STATUS = Object.freeze({ awaiting_funds: ['بانتظار التوريد', 'Awaiting funds'], ready: ['جاهز للصرف', 'Ready'],
  in_batch: ['ضمن دفعة صرف', 'In a payout batch'], paid: ['مصروف', 'Paid'], canceled: ['ملغى', 'Canceled'] });
export const AW_REFUND_STATUS = Object.freeze({ approved: ['معتمد بانتظار التنفيذ', 'Approved, awaiting execution'],
  executed_pending_verification: ['نُفّذ وبانتظار التحقق', 'Executed, awaiting verification'], executed: ['منفّذ', 'Executed'] });
export const AW_REFUND_PAYER = Object.freeze({ company: ['الشركة', 'Company'], contractor: ['المقاول', 'Contractor'] });
export const AW_REFUND_SCOPE = Object.freeze({ full: ['رد كامل', 'Full refund'], partial: ['رد جزئي', 'Partial refund'],
  credit_balance: ['رد رصيد دائن', 'Credit balance refund'] });
// Shown beside every finance write control while FINANCE_WRITES_ENABLED (or AW_V2_WRITES_ENABLED) is off.
export const AW_WRITES_OFF_TEXT = Object.freeze(['الحفظ غير مفعّل حاليًا.', 'Saving is not enabled right now.']);

const pick = (pair, lang) => (pair ? pair[lang === 'ar' ? 0 : 1] : '');
export const awV2Status = (status, lang) => pick(AW_V2_STATUSES[status], lang) || status;
export const awV2NextAction = (action, lang) => pick(NEXT[action], lang) || action;

const STATUS_TEXT = Object.freeze({
  429: ['انتظر دقيقة ثم أعد المحاولة.', 'Wait a minute, then retry.'],
  413: ['الملف أكبر من 10 ميجابايت.', 'The file is larger than 10 MB.'],
});
const RETRY_TEXT = ['تعذر إكمال العملية. أعد المحاولة؛ لن تتكرر العملية.', 'The action did not complete. Retry; it will not run twice.'];
const CHECK_TEXT = ['تعذر الحفظ. راجع البيانات وأعد المحاولة.', 'Could not save. Check the data and retry.'];
// For a read (a file or receipt download): an unknown failure never speaks of saving.
export const AW_READ_FAILED_TEXT = Object.freeze(['تعذّر فتح الملف. أعد المحاولة.', 'The file could not be opened. Retry.']);
const codeOf = (error) => String(error?.response?.data?.code || error?.code || '');
const statusOf = (error) => Number(error?.response?.status) || 0;

// Unknown code: a server or network failure (503, 5xx, no response) is retryable; any other 4xx is a data problem.
// A read passes { fallback } (e.g. AW_READ_FAILED_TEXT) to replace both save-worded fallbacks.
export function awV2Message(error, lang, { fallback } = {}) {
  const code = codeOf(error);
  const status = statusOf(error);
  return pick(MESSAGES[code], lang) || pick(STATUS_TEXT[status], lang)
    || pick(fallback || (status >= 400 && status < 500 ? CHECK_TEXT : RETRY_TEXT), lang);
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
