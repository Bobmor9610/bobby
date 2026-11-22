import apiClient from './api';

// Technician field guide (owner decision 2026-11-13). Published versions are immutable; the server
// re-validates everything below. These rules mirror edge-api/src/services/fieldGuideService.js.
export const FIELD_GUIDE_CATEGORIES = Object.freeze(['deductions', 'app_guide', 'customer_conduct', 'general']);
export const FIELD_GUIDE_LOCALES = Object.freeze(['ar', 'en', 'ur']);
export const FIELD_GUIDE_LIMITS = Object.freeze({ sections: 40, title: 200, body: 20000, id: 64, changeNote: 1000 });

const CATEGORY_LABELS = Object.freeze({
  deductions: ['الخصومات', 'Deductions'],
  app_guide: ['استخدام التطبيق', 'Using the app'],
  customer_conduct: ['التعامل مع العملاء', 'Customer conduct'],
  general: ['عام', 'General'],
});

export const fieldGuideCategoryLabel = (category, lang = 'ar') =>
  (CATEGORY_LABELS[category] || [category, category])[lang === 'ar' ? 0 : 1];

const ERROR_MESSAGES = Object.freeze({
  FIELD_GUIDE_VERSION_CONFLICT: ['نُشرت نسخة أحدث أثناء التحرير. حدّث الصفحة وراجع التغييرات قبل النشر.', 'A newer version was published while you were editing. Refresh and review before publishing.'],
  FIELD_GUIDE_CONTENT_INVALID: ['المحتوى غير صالح', 'The content is invalid'],
  FIELD_GUIDE_ACTOR_INVALID: ['لا تملك صلاحية هذا الإجراء.', 'You are not allowed to do this.'],
  FIELD_GUIDE_NOT_FOUND: ['النسخة غير موجودة.', 'Version not found.'],
  FIELD_GUIDE_DISABLED: ['دليل الفني غير مفعّل في هذه البيئة.', 'The field guide is not enabled in this environment.'],
  FIELD_GUIDE_PAYLOAD_TOO_LARGE: ['المحتوى أكبر من الحد المسموح (256 كيلوبايت).', 'The content is larger than the 256 KiB limit.'],
});

export const fieldGuideErrorMessage = (error, lang = 'ar') => {
  const data = error?.response?.data || {};
  const known = ERROR_MESSAGES[data.code];
  const index = lang === 'ar' ? 0 : 1;
  if (known && data.code === 'FIELD_GUIDE_CONTENT_INVALID' && data.message && data.message !== data.code) {
    return `${known[index]}: ${data.message}`;
  }
  if (known) return known[index];
  return data.message || error?.message || (lang === 'ar' ? 'تعذر تنفيذ الطلب.' : 'The request failed.');
};

const clean = (value) => String(value ?? '').replace(/\r\n/g, '\n').trim();

const localized = (value = {}) => Object.fromEntries(
  FIELD_GUIDE_LOCALES.map((locale) => [locale, clean(value?.[locale])]).filter(([, text]) => text),
);

export const emptyFieldGuideSection = (index = 1) => ({
  id: `section-${index}`,
  category: 'general',
  title: { ar: '', en: '', ur: '' },
  body: { ar: '', en: '', ur: '' },
});

// Turns a published guide (or an imported JSON file) into an editable draft.
export function draftFromGuide(guide) {
  if (!guide) return { title: '', changeNote: '', requiresAcknowledgement: true, sections: [emptyFieldGuideSection(1)] };
  const sections = Array.isArray(guide.sections) && guide.sections.length
    ? guide.sections.map((section, index) => ({
      id: String(section?.id || `section-${index + 1}`),
      category: FIELD_GUIDE_CATEGORIES.includes(section?.category) ? section.category : 'general',
      title: { ar: '', en: '', ur: '', ...(section?.title || {}) },
      body: { ar: '', en: '', ur: '', ...(section?.body || {}) },
    }))
    : [emptyFieldGuideSection(1)];
  return {
    title: String(guide.title || ''),
    changeNote: '',
    requiresAcknowledgement: guide.requiresAcknowledgement !== false,
    sections,
  };
}

// Returns a list of { field, ar, en } problems; empty when the draft can be published.
export function validateFieldGuideDraft(draft) {
  const problems = [];
  const add = (field, ar, en) => problems.push({ field, ar, en });
  const title = clean(draft?.title);
  if (!title) add('title', 'اكتب عنوان الدليل.', 'Write the guide title.');
  else if (title.length > FIELD_GUIDE_LIMITS.title) add('title', `العنوان أطول من ${FIELD_GUIDE_LIMITS.title} حرف.`, `The title is longer than ${FIELD_GUIDE_LIMITS.title} characters.`);
  if (clean(draft?.changeNote).length > FIELD_GUIDE_LIMITS.changeNote) add('changeNote', `ملاحظة التغيير أطول من ${FIELD_GUIDE_LIMITS.changeNote} حرف.`, `The change note is longer than ${FIELD_GUIDE_LIMITS.changeNote} characters.`);
  const sections = Array.isArray(draft?.sections) ? draft.sections : [];
  if (!sections.length) add('sections', 'أضف قسمًا واحدًا على الأقل.', 'Add at least one section.');
  if (sections.length > FIELD_GUIDE_LIMITS.sections) add('sections', `الحد الأقصى ${FIELD_GUIDE_LIMITS.sections} قسمًا.`, `At most ${FIELD_GUIDE_LIMITS.sections} sections.`);
  const seen = new Set();
  sections.forEach((section, index) => {
    const n = index + 1;
    const id = clean(section?.id);
    if (!/^[a-z0-9][a-z0-9_-]{0,63}$/.test(id)) add(`sections.${index}.id`, `القسم ${n}: المعرّف يبدأ بحرف إنجليزي صغير أو رقم، ويقبل الحروف الصغيرة والأرقام و - و _ فقط.`, `Section ${n}: the id starts with a lowercase letter or digit and accepts lowercase letters, digits, - and _ only.`);
    else if (seen.has(id)) add(`sections.${index}.id`, `القسم ${n}: المعرّف مكرر.`, `Section ${n}: duplicate id.`);
    seen.add(id);
    if (!FIELD_GUIDE_CATEGORIES.includes(section?.category)) add(`sections.${index}.category`, `القسم ${n}: اختر التصنيف.`, `Section ${n}: choose a category.`);
    if (!clean(section?.title?.ar)) add(`sections.${index}.title`, `القسم ${n}: العنوان العربي مطلوب.`, `Section ${n}: the Arabic title is required.`);
    if (!clean(section?.body?.ar)) add(`sections.${index}.body`, `القسم ${n}: النص العربي مطلوب.`, `Section ${n}: the Arabic text is required.`);
    FIELD_GUIDE_LOCALES.forEach((locale) => {
      if (clean(section?.title?.[locale]).length > FIELD_GUIDE_LIMITS.title) add(`sections.${index}.title`, `القسم ${n}: العنوان (${locale}) طويل جدًا.`, `Section ${n}: the ${locale} title is too long.`);
      if (clean(section?.body?.[locale]).length > FIELD_GUIDE_LIMITS.body) add(`sections.${index}.body`, `القسم ${n}: النص (${locale}) طويل جدًا.`, `Section ${n}: the ${locale} text is too long.`);
    });
  });
  return problems;
}

export function buildFieldGuidePublishBody(draft, expectedVersion) {
  const changeNote = clean(draft?.changeNote);
  return {
    expectedVersion: Number(expectedVersion) || 0,
    title: clean(draft?.title),
    requiresAcknowledgement: draft?.requiresAcknowledgement !== false,
    changeNote,
    sections: (draft?.sections || []).map((section) => ({
      id: clean(section.id),
      category: section.category,
      title: localized(section.title),
      body: localized(section.body),
    })),
  };
}

export function createFieldGuideApi(client) {
  return {
    readAdmin: async ({ signal } = {}) => (await client.get('/operations/field-guide', { signal })).data || { current: null, versions: [] },
    publish: async (body) => (await client.post('/operations/field-guide/versions', body)).data,
    readAcknowledgements: async (version, { signal } = {}) =>
      (await client.get(`/operations/field-guide/versions/${encodeURIComponent(version)}/acknowledgements`, { signal })).data || { technicians: [] },
  };
}

export const fieldGuideApi = createFieldGuideApi(apiClient);
