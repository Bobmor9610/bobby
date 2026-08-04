const clone = (value) => JSON.parse(JSON.stringify(value));
const isEqual = (left, right) => JSON.stringify(left) === JSON.stringify(right);

export const HOMEPAGE_STORAGE_KEY = 'tarkeeb-pro-homepage-settings-v2';

const HOME_SETTINGS_DEFAULTS = {
  ar: {
    contentVersion: 4,
    heroKicker: 'نظام إدارة العمليات والطلبات',
    heroTitle: 'الوضوح لا يبطئ العمل. بل يمنحه اتجاهًا.',
    heroSubtitle: 'نظام داخلي يحوّل كل طلب إلى خطوة مفهومة، ومسؤولية معروفة، وأثر يمكن الرجوع إليه.',
    heroNote:
      'نبني التقدم كأثرٍ متصل، لا كمهام متفرقة: نفهم، نقرر، ننفذ، ثم نتعلم.',
    primaryButtonText: 'دخول النظام',
    primaryButtonUrl: '/signin',
    secondaryButtonText: 'اكتشف المنهج',
    secondaryButtonUrl: '#method',
    heroHighlights: ['الوضوح قبل السرعة', 'المسؤولية قبل الادعاء', 'الأثر قبل الظهور'],
    stats: [
      { value: 'وضوح', label: 'نرى الواقع كما هو قبل اتخاذ القرار' },
      { value: 'مسؤولية', label: 'لكل خطوة صاحب ووقت ونتيجة' },
      { value: 'أثر', label: 'ما نتعلمه اليوم يحسّن عمل الغد' },
    ],
    aboutTitle: 'فلسفة النظام',
    aboutText:
      'العمل الجيد لا يحتاج إلى ضجيج. يحتاج إلى حقيقة واضحة، وشخص يتحمل الخطوة التالية، وسجل يحفظ ما حدث دون مبالغة أو نسيان.',
    servicesTitle: 'ما يحفظه النظام',
    services: [
      'سياق الطلب منذ لحظة وصوله',
      'المسؤول عن الخطوة التالية',
      'موعد التنفيذ ونوع المهمة الحقيقي',
      'التواصل بين الإدارة والفريق الميداني',
      'نتيجة التنفيذ وما يثبتها',
      'الدروس التي تجعل العملية القادمة أوضح',
    ],
    featuresTitle: 'مبادئ لا شعارات',
    features: ['نفهم قبل أن نتحرك', 'نسمّي المسؤولية بوضوح', 'لا نخلط السرعة بالعجلة', 'نوثّق كي نتعلم لا كي نراقب', 'نتقدم باستمرار دون ادعاء الكمال'],
    galleryTitle: 'تفاصيل من رحلة العمل',
    galleryImages: [],
    testimonialsTitle: 'ما يبقى بعد كل مهمة',
    testimonials: ['القيمة ليست في كثرة ما ننجزه، بل في وضوح ما تغيّر بعد الإنجاز.', 'النظام الجيد لا يستبدل الإنسان؛ يمنحه مساحة أهدأ لاتخاذ القرار.'],
    contactTitle: 'لسنا نبحث عن المزيد من العمل',
    phone: '0558232644',
    whatsappNumber: '0558232644',
    coverageText: 'خدمة رقمية وتنظيم تشغيلي',
    hoursText: 'متابعة مرنة حسب احتياج العمل',
  },
  en: {
    contentVersion: 4,
    heroKicker: 'Operations and order management system',
    heroTitle: 'Clarity does not slow work down. It gives it direction.',
    heroSubtitle: 'A private system that turns every request into a clear step, known ownership, and a trace worth keeping.',
    heroNote:
      'We build progress as a continuous trace, not scattered tasks: understand, decide, execute, then learn.',
    primaryButtonText: 'Enter the system',
    primaryButtonUrl: '/signin',
    secondaryButtonText: 'Explore the method',
    secondaryButtonUrl: '#method',
    heroHighlights: ['Clarity before speed', 'Ownership before claims', 'Trace before appearance'],
    stats: [
      { value: 'Clarity', label: 'See reality as it is before deciding' },
      { value: 'Ownership', label: 'Every step has an owner, time, and outcome' },
      { value: 'Trace', label: 'What we learn today improves tomorrow' },
    ],
    aboutTitle: 'The system philosophy',
    aboutText:
      'Good work does not need noise. It needs a clear truth, someone who owns the next step, and a record that preserves what happened without exaggeration or loss.',
    servicesTitle: 'What the system preserves',
    services: [
      'The request context from the moment it arrives',
      'The person responsible for the next step',
      'The execution date and true task type',
      'Communication between management and field teams',
      'The execution outcome and its evidence',
      'Lessons that make the next process clearer',
    ],
    featuresTitle: 'Principles, not slogans',
    features: ['Understand before moving', 'Name ownership clearly', 'Do not confuse speed with haste', 'Document to learn, not to watch', 'Progress continuously without claiming perfection'],
    galleryTitle: 'Details from the work journey',
    galleryImages: [],
    testimonialsTitle: 'What remains after each task',
    testimonials: ['Value is not the volume of work completed, but the clarity of what changed afterward.', 'A good system does not replace people; it gives them calmer space to decide.'],
    contactTitle: 'We are not looking for more work',
    phone: '0558232644',
    whatsappNumber: '0558232644',
    coverageText: 'Digital care and operational organization',
    hoursText: 'Flexible follow-up by business need',
  },
};

export const createDefaultHomeSettings = (lang = 'ar') => clone(HOME_SETTINGS_DEFAULTS[lang] || HOME_SETTINGS_DEFAULTS.ar);

const normalizeText = (value, fallback = '') => {
  const text = String(value ?? '').trim();
  return text || fallback;
};

const normalizeStringList = (value, fallback = []) => {
  const items = (Array.isArray(value) ? value : [])
    .map((item) => normalizeText(item))
    .filter(Boolean);
  return items.length ? items : clone(fallback);
};

const normalizeStats = (value, fallback = []) => {
  const items = (Array.isArray(value) ? value : [])
    .map((item) => ({
      value: normalizeText(item?.value),
      label: normalizeText(item?.label),
    }))
    .filter((item) => item.value && item.label);
  return items.length ? items : clone(fallback);
};

const LEGACY_GALLERY_IMAGE_URLS = new Set([
  '/home-gallery-1.jpg',
  '/home-gallery-2.png',
  '/home-gallery-2.webp',
  '/home-gallery-3.jpg',
]);

const normalizeGalleryImages = (value) =>
  (Array.isArray(value) ? value : [])
    .map((item) => ({
      title: normalizeText(item?.title),
      caption: normalizeText(item?.caption),
      imageUrl: normalizeText(item?.imageUrl),
    }))
    .filter((item) => item.imageUrl && !LEGACY_GALLERY_IMAGE_URLS.has(item.imageUrl));

export const normalizeHomeSettings = (value) => {
  const defaults = createDefaultHomeSettings('ar');
  const raw = value && typeof value === 'object' ? value : {};
  const version = Number(raw.contentVersion || 0);
  const hasModernContent =
    version >= 2 ||
    raw.aboutTitle ||
    raw.aboutText ||
    Array.isArray(raw.services) ||
    Array.isArray(raw.heroHighlights);

  if (!hasModernContent || version < 4) {
    return defaults;
  }

  return {
    contentVersion: 4,
    heroKicker: normalizeText(raw.heroKicker, defaults.heroKicker),
    heroTitle: normalizeText(raw.heroTitle, defaults.heroTitle),
    heroSubtitle: normalizeText(raw.heroSubtitle, defaults.heroSubtitle),
    heroNote: normalizeText(raw.heroNote, defaults.heroNote),
    primaryButtonText: normalizeText(raw.primaryButtonText, defaults.primaryButtonText),
    primaryButtonUrl: normalizeText(raw.primaryButtonUrl, defaults.primaryButtonUrl),
    secondaryButtonText: normalizeText(raw.secondaryButtonText, defaults.secondaryButtonText),
    secondaryButtonUrl: normalizeText(raw.secondaryButtonUrl, defaults.secondaryButtonUrl),
    heroHighlights: normalizeStringList(raw.heroHighlights, defaults.heroHighlights),
    stats: normalizeStats(raw.stats, defaults.stats),
    aboutTitle: normalizeText(raw.aboutTitle, defaults.aboutTitle),
    aboutText: normalizeText(raw.aboutText, defaults.aboutText),
    servicesTitle: normalizeText(raw.servicesTitle, defaults.servicesTitle),
    services: normalizeStringList(raw.services, defaults.services),
    featuresTitle: normalizeText(raw.featuresTitle, defaults.featuresTitle),
    features: normalizeStringList(raw.features, defaults.features),
    galleryTitle: normalizeText(raw.galleryTitle, defaults.galleryTitle),
    galleryImages: normalizeGalleryImages(raw.galleryImages),
    testimonialsTitle: normalizeText(raw.testimonialsTitle, defaults.testimonialsTitle),
    testimonials: normalizeStringList(raw.testimonials, defaults.testimonials),
    contactTitle: normalizeText(raw.contactTitle, defaults.contactTitle),
    phone: normalizeText(raw.phone, defaults.phone),
    whatsappNumber: normalizeText(raw.whatsappNumber, defaults.whatsappNumber),
    coverageText: normalizeText(raw.coverageText, defaults.coverageText),
    hoursText: normalizeText(raw.hoursText, defaults.hoursText),
  };
};

export const getStoredHomeSettings = (value) => normalizeHomeSettings(value ? JSON.parse(value) : null);

export const localizeHomeSettings = (settings, lang = 'ar') => {
  if (lang !== 'en') {
    return settings;
  }

  const arabicDefaults = createDefaultHomeSettings('ar');
  const englishDefaults = createDefaultHomeSettings('en');
  const current = normalizeHomeSettings(settings);
  const pick = (key) => (isEqual(current[key], arabicDefaults[key]) ? clone(englishDefaults[key]) : current[key]);

  return {
    ...current,
    heroKicker: pick('heroKicker'),
    heroTitle: pick('heroTitle'),
    heroSubtitle: pick('heroSubtitle'),
    heroNote: pick('heroNote'),
    primaryButtonText: pick('primaryButtonText'),
    primaryButtonUrl: pick('primaryButtonUrl'),
    secondaryButtonText: pick('secondaryButtonText'),
    secondaryButtonUrl: pick('secondaryButtonUrl'),
    heroHighlights: pick('heroHighlights'),
    stats: pick('stats'),
    aboutTitle: pick('aboutTitle'),
    aboutText: pick('aboutText'),
    servicesTitle: pick('servicesTitle'),
    services: pick('services'),
    featuresTitle: pick('featuresTitle'),
    features: pick('features'),
    galleryTitle: pick('galleryTitle'),
    galleryImages: pick('galleryImages'),
    testimonialsTitle: pick('testimonialsTitle'),
    testimonials: pick('testimonials'),
    contactTitle: pick('contactTitle'),
    coverageText: pick('coverageText'),
    hoursText: pick('hoursText'),
  };
};
