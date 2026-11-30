// Shared copy for policy v3 fields (day close, carry-forward discipline, late closure),
// used by the end-of-day screen, the PDF and the Excel workbook so all three read the same.

const DAY_CLOSE = {
  ar: { on_time: 'أُغلق في الوقت', late: 'أُغلق متأخراً', not_closed: 'لم يُغلق', pending: 'لم يُغلق بعد', unavailable: 'تعذر تحميل حالة الإغلاق' },
  en: { on_time: 'Closed on time', late: 'Closed late', not_closed: 'Not closed', pending: 'Not closed yet', unavailable: 'Day-close status unavailable' },
};

export const DAY_CLOSE_TONE = { on_time: 'ok', late: 'watch', not_closed: 'risk', pending: 'neutral', unavailable: 'neutral' };

const REASON_CLASS = {
  ar: { customer_reason: 'سبب من العميل', operational_reason: 'سبب تشغيلي', awaiting_reason: 'بلا سبب' },
  en: { customer_reason: 'Customer reason', operational_reason: 'Operational reason', awaiting_reason: 'No reason' },
};

export const COMPONENT_NAMES = {
  ar: { daily_commitment_execution: 'الالتزامات', backlog_recovery: 'المتأخر', emergency_response: 'الطارئ', carry_forward_discipline: 'انضباط الترحيل', closure_quality: 'جودة الإغلاق' },
  en: { daily_commitment_execution: 'Commitments', backlog_recovery: 'Backlog', emergency_response: 'Emergencies', carry_forward_discipline: 'Carry-forward discipline', closure_quality: 'Closure quality' },
};

const language = (lang) => (lang === 'en' ? 'en' : 'ar');

// "أُغلق متأخراً 22:30" ; a close on a later date also names that date.
export function dayCloseText(dayClose, lang = 'ar', operationalDate = '') {
  const copy = DAY_CLOSE[language(lang)];
  const status = dayClose?.status || 'unavailable';
  const base = copy[status] || status;
  if (status !== 'late' || !dayClose?.closedAtRiyadh?.time) return base;
  const { date, time } = dayClose.closedAtRiyadh;
  return date && operationalDate && date !== operationalDate ? `${base} ${date} ${time}` : `${base} ${time}`;
}

export function reasonClassText(reasonClass, lang = 'ar') {
  return REASON_CLASS[language(lang)][reasonClass] || reasonClass || '';
}

export function componentName(key, lang = 'ar') {
  return COMPONENT_NAMES[language(lang)][key] || key;
}

export function findComponent(manager, key) {
  return (manager?.components || []).find((component) => component.key === key) || null;
}
