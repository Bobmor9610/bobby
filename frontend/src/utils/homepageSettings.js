const clone = (value) => JSON.parse(JSON.stringify(value));
const isEqual = (left, right) => JSON.stringify(left) === JSON.stringify(right);

export const HOMEPAGE_STORAGE_KEY = 'tarkeeb-pro-homepage-settings-v2';

const HOME_SETTINGS_DEFAULTS = {
  ar: {
    contentVersion: 3,
    heroKicker: 'خدمة عملاء احترافية',
    heroTitle: 'خدمة عملاء احترافية تنمو مع كل تجربة',
    heroSubtitle: 'Live Learn Grow | Dream Plan Do | Progress over perfection',
    heroNote:
      'نحوّل المتابعة اليومية إلى تجربة هادئة وواضحة: نفهم احتياج العميل، نرتب الأولويات، وننفذ الخطوة التالية بثقة.',
    primaryButtonText: 'ابدأ التواصل',
    primaryButtonUrl: '#contact',
    secondaryButtonText: 'تواصل عبر واتساب',
    secondaryButtonUrl: 'https://wa.me/966558232644',
    heroHighlights: ['Live Learn Grow', 'Dream Plan Do', 'Progress over perfection'],
    stats: [
      { value: 'Live', label: 'حضور يومي قريب من العميل' },
      { value: 'Learn', label: 'تعلم مستمر من كل محادثة' },
      { value: 'Grow', label: 'تحسين واضح في التجربة' },
    ],
    aboutTitle: 'من نحن',
    aboutText:
      'نحن مساحة خدمة عملاء احترافية تجمع الهدوء، التنظيم، والمتابعة الدقيقة. هدفنا أن يشعر العميل أن طلبه مفهوم، وأن الفريق يعرف الخطوة التالية دون ارتباك.',
    servicesTitle: 'ما نقدمه',
    services: [
      'استقبال وتنظيم طلبات العملاء',
      'متابعة الحالات من البداية إلى الإغلاق',
      'توحيد التواصل بين الإدارة ومدير العمليات',
      'إدارة البرامج والأجهزة المربوطة',
      'تقارير واضحة للتقدم اليومي',
      'تحسين مستمر للتجربة',
    ],
    featuresTitle: 'منهجيتنا',
    features: ['Live • Learn • Grow', 'Dream • Plan • Do', 'Progress over perfection', 'وضوح في المتابعة', 'تحكم موحد'],
    galleryTitle: 'هوية ملهمة للعمل الهادئ',
    galleryImages: [],
    testimonialsTitle: 'رسائلنا',
    testimonials: ['كل محادثة فرصة للتعلم والنمو.', 'التقدم المستمر أهم من انتظار الكمال.'],
    contactTitle: 'تواصل معنا',
    phone: '0558232644',
    whatsappNumber: '0558232644',
    coverageText: 'خدمة رقمية وتنظيم تشغيلي',
    hoursText: 'متابعة مرنة حسب احتياج العمل',
  },
  en: {
    contentVersion: 3,
    heroKicker: 'Professional Customer Care',
    heroTitle: 'Professional customer care that grows with every experience',
    heroSubtitle: 'Live Learn Grow | Dream Plan Do | Progress over perfection',
    heroNote:
      'We turn daily follow-up into a calm, clear experience: understand the customer, organize priorities, and move the next step with confidence.',
    primaryButtonText: 'Start contact',
    primaryButtonUrl: '#contact',
    secondaryButtonText: 'Chat on WhatsApp',
    secondaryButtonUrl: 'https://wa.me/966558232644',
    heroHighlights: ['Live Learn Grow', 'Dream Plan Do', 'Progress over perfection'],
    stats: [
      { value: 'Live', label: 'Daily presence close to the customer' },
      { value: 'Learn', label: 'Learning from every conversation' },
      { value: 'Grow', label: 'Visible improvement in the experience' },
    ],
    aboutTitle: 'About us',
    aboutText:
      'We are a professional customer care workspace built around calm, organization, and precise follow-up. Customers feel understood, and teams know the next step.',
    servicesTitle: 'What we do',
    services: [
      'Receive and organize customer requests',
      'Track cases from intake to closure',
      'Unify admin and operations communication',
      'Manage connected apps and devices',
      'Clear daily progress reporting',
      'Continuous experience improvement',
    ],
    featuresTitle: 'Our method',
    features: ['Live • Learn • Grow', 'Dream • Plan • Do', 'Progress over perfection', 'Clear follow-up', 'Unified control'],
    galleryTitle: 'A calm work identity',
    galleryImages: [],
    testimonialsTitle: 'Our messages',
    testimonials: ['Every conversation is a chance to learn and grow.', 'Steady progress matters more than waiting for perfection.'],
    contactTitle: 'Contact us',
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

  if (!hasModernContent || version < 3) {
    return defaults;
  }

  return {
    contentVersion: 3,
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
