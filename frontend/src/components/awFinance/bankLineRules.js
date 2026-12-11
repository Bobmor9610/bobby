import { isMoneyText, normalizeMoneyInput, toHalalas } from '../../utils/awMoneyText';

// Labels and client-side mirrors of the checks in fin_record_bank_transaction and the Worker normalizer. The server answers most of them
// with one generic text (FIN_PAYLOAD_INVALID), so each is checked here and reported on its own field.
export const PURPOSES = {
  customer_receipt: ['تحويل من عميل', 'Customer receipt'],
  contractor_remittance: ['توريد من مقاول', 'Contractor remittance'],
  contractor_payout: ['صرف لمقاول', 'Contractor payout'],
  customer_refund: ['رد لعميل', 'Customer refund'],
  unknown: ['غير معروف', 'Unknown'],
};
export const DIRECTIONS = { in: ['وارد', 'In'], out: ['صادر', 'Out'] };
// finance_bank_transactions_purpose_direction: every purpose but "unknown" fixes the direction.
export const FORCED_DIRECTION = { customer_receipt: 'in', contractor_remittance: 'in', contractor_payout: 'out', customer_refund: 'out' };
export const needsContractor = (purpose) => purpose === 'contractor_remittance' || purpose === 'contractor_payout';
export const takesCustomer = (purpose) => purpose === 'customer_receipt' || purpose === 'customer_refund';
// Statement credits (fin_read_customer_statement). Only credit notes and customer-receipt bank lines are usable customer sources: they
// alone can be refunded or allocated. Any other line is listed with its purpose and no action; «غير مصنّفة» is only for a missing or
// unknown purpose. totals.unallocated and totals.unclassified are SQL sums and are never recomputed here.
export const UNCLASSIFIED = ['غير مصنّفة', 'Unclassified'];
export const CREDIT_KINDS = { bank_transaction: ['حوالة بنكية', 'Bank transfer'], credit_note: ['إشعار دائن', 'Credit note'] };
export const isUsableCreditSource = (credit) => credit?.kind === 'credit_note' || (credit?.kind === 'bank_transaction' && credit?.purpose === 'customer_receipt');
export const creditTypeWords = (credit, ar) => {
  const i = ar ? 0 : 1;
  if (credit?.kind === 'credit_note') return CREDIT_KINDS.credit_note[i];
  const known = credit?.purpose && credit.purpose !== 'unknown' && PURPOSES[credit.purpose];
  return `${(CREDIT_KINDS[credit?.kind] || [credit?.kind || '—', credit?.kind || '—'])[i]} · ${(known || UNCLASSIFIED)[i]}`;
};
export const MAX_AMOUNT = '10000000.00';
export const MAX_PROOF_BYTES = 10 * 1024 * 1024;
export const PROOF_TYPES = ['image/jpeg', 'image/png', 'image/webp', 'application/pdf'];

export const word = (map, key, ar) => (map[key] ? map[key][ar ? 0 : 1] : key || '—');
export const riyadhToday = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Riyadh' }).format(new Date());

export function isCalendarDate(value) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value || '')) return false;
  const parsed = new Date(`${value}T00:00:00Z`);
  return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}

export const normalizedReference = (text) => String(text || '').trim().toUpperCase().replace(/[^\p{L}\p{N}]/gu, '');
export const directionOf = (form) => FORCED_DIRECTION[form.purpose] || form.direction;

export function bankLineErrors(form, file, ar, today = riyadhToday()) {
  const e = {};
  const msg = (a, en) => (ar ? a : en);
  if (FORCED_DIRECTION[form.purpose] && form.direction !== FORCED_DIRECTION[form.purpose]) {
    e.direction = msg('هذا الغرض لا يقبل هذا الاتجاه.', 'This purpose does not allow that direction.');
  }
  if (!isCalendarDate(form.valueDate)) e.valueDate = msg('اختر تاريخ القيمة.', 'Choose the value date.');
  else if (form.valueDate > today) e.valueDate = msg('تاريخ القيمة لا يكون في المستقبل.', 'The value date cannot be in the future.');
  const amount = normalizeMoneyInput(form.amount);
  if (!isMoneyText(amount)) e.amount = msg('اكتب المبلغ بأرقام بمنزلتين عشريتين على الأكثر، مثل 345.00.', 'Enter the amount with at most two decimals, for example 345.00.');
  else if (toHalalas(amount) <= toHalalas('0.00')) e.amount = msg('المبلغ يجب أن يكون أكبر من صفر.', 'The amount must be greater than zero.');
  else if (toHalalas(amount) > toHalalas(MAX_AMOUNT)) e.amount = msg('المبلغ أكبر من الحد الأعلى (10,000,000.00 ر.س).', 'The amount is above the limit (10,000,000.00 SAR).');
  const reference = normalizedReference(form.bankReference);
  if (reference.length < 2 || reference.length > 120 || form.bankReference.trim().length > 200) {
    e.bankReference = msg('مرجع البنك من حرفين إلى 120 حرفًا أو رقمًا (الرموز لا تُحسب).', 'The bank reference needs 2 to 120 letters or digits (symbols do not count).');
  }
  if (form.counterparty.trim().length > 300) e.counterparty = msg('اسم الطرف أطول من 300 حرف.', 'The counterparty is longer than 300 characters.');
  if (needsContractor(form.purpose) && !form.contractor) e.contractor = msg('اختر المقاول لهذا الغرض.', 'Choose the contractor for this purpose.');
  if (file) {
    if (!PROOF_TYPES.includes(file.type)) e.file = msg('المرفق صورة (JPG أو PNG أو WebP) أو PDF.', 'The proof must be an image (JPG, PNG, WebP) or a PDF.');
    else if (!file.size || file.size > MAX_PROOF_BYTES) e.file = msg('المرفق فارغ أو أكبر من 10 ميغابايت.', 'The proof is empty or larger than 10 MB.');
  }
  return e;
}

// The wire body of POST /accounting/bank-transactions (the optional proof id is added at send time).
export function bankLinePayload(form) {
  const counterparty = form.counterparty.trim();
  return { direction: directionOf(form), valueDate: form.valueDate, amount: normalizeMoneyInput(form.amount), bankReference: form.bankReference.trim(),
    ...(counterparty ? { counterparty } : {}), purpose: form.purpose,
    ...(takesCustomer(form.purpose) && form.customer ? { customerAccountId: form.customer.id } : {}),
    ...(needsContractor(form.purpose) && form.contractor ? { contractorTechnicianId: form.contractor.id } : {}) };
}

export function lineStatus(line, ar) {
  if (line.direction === 'out') return ar ? 'بانتظار الربط' : 'Awaiting link';
  if (line.available && line.available === line.amount) return ar ? 'غير مستخدم' : 'Unused';
  return ar ? 'مستخدم جزئيًا' : 'Partly used';
}
