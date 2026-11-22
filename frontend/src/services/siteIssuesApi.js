import apiClient from './api';

// Technician site-problem reports (owner decision 2026-11-12). A report never changes the
// order's status, date or assignment; operations and customer service resolve it.
export const SITE_ISSUE_CATEGORIES = Object.freeze([
  'customer_unreachable', 'site_not_ready', 'access_refused', 'missing_parts',
  'customer_refused', 'wrong_address', 'safety_hazard', 'other',
]);

const CATEGORY_LABELS = Object.freeze({
  customer_unreachable: ['العميل لا يرد / غير موجود', 'Customer unreachable or absent'],
  site_not_ready: ['الموقع غير جاهز', 'Site not ready'],
  access_refused: ['تعذر الدخول للموقع', 'Access refused'],
  missing_parts: ['نقص قطع أو معدات', 'Missing parts or equipment'],
  customer_refused: ['العميل رفض التنفيذ', 'Customer refused the work'],
  wrong_address: ['العنوان غير صحيح', 'Wrong address'],
  safety_hazard: ['خطر على السلامة', 'Safety hazard'],
  other: ['سبب آخر', 'Other'],
});

export const siteIssueCategoryLabel = (category, lang = 'ar') =>
  (CATEGORY_LABELS[category] || [category, category])[lang === 'ar' ? 0 : 1];

const ERROR_MESSAGES = Object.freeze({
  SITE_ISSUE_ORDER_CLOSED: ['الطلب مغلق؛ لا يمكن الإبلاغ عن مشكلة فيه.', 'The order is closed; a problem cannot be reported.'],
  SITE_ISSUE_ORDER_NOT_FOUND: ['الطلب غير موجود أو ليس ضمن نطاقك.', 'Order not found or outside your scope.'],
  SITE_ISSUE_NOTE_REQUIRED: ['اكتب الملاحظة المطلوبة.', 'Write the required note.'],
  SITE_ISSUE_NOTE_TOO_LONG: ['الملاحظة أطول من 1000 حرف.', 'The note is longer than 1000 characters.'],
  SITE_ISSUE_ALREADY_RESOLVED: ['عولجت هذه المشكلة مسبقًا؛ حُدّثت القائمة.', 'This problem was already resolved; the list was refreshed.'],
  SITE_ISSUE_CATEGORY_INVALID: ['اختر نوع المشكلة.', 'Choose the problem type.'],
  SITE_ISSUE_ACTOR_INVALID: ['لا تملك صلاحية هذا الإجراء.', 'You are not allowed to do this.'],
});

export const siteIssueErrorMessage = (error, lang = 'ar') => {
  const code = error?.response?.data?.code || '';
  const known = ERROR_MESSAGES[code];
  if (known) return known[lang === 'ar' ? 0 : 1];
  return error?.response?.data?.message || error?.message || (lang === 'ar' ? 'تعذر تنفيذ الطلب.' : 'The request failed.');
};

export const newSiteIssueKey = () => {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') return crypto.randomUUID();
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = [...bytes].map((value) => value.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
};

export function createSiteIssuesApi(client) {
  const orderId = (id) => encodeURIComponent(String(id).replace(/^ORD-/i, ''));
  return {
    report: async (id, payload, key) => (await client.post(`/technician/orders/${orderId(id)}/site-issues`, payload, {
      headers: { 'Idempotency-Key': key },
    })).data?.issue,
    listForOrder: async (id, { signal } = {}) => (await client.get(`/operations/orders/${orderId(id)}/site-issues`, { signal })).data?.issues || [],
    listOpen: async ({ limit = 50, signal } = {}) => (await client.get('/operations/site-issues', { params: { limit }, signal })).data?.issues || [],
    resolve: async (issueId, resolutionNote) => (await client.post(`/operations/site-issues/${encodeURIComponent(issueId)}/resolve`, { resolutionNote })).data?.issue,
  };
}

export const siteIssuesApi = createSiteIssuesApi(apiClient);
