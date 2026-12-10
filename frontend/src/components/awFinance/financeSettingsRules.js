import { isMoneyText, normalizeDecimalInput, normalizeMoneyInput } from '../../utils/awMoneyText';

// Field rules of the system-owner finance screen. They mirror finance_supplier_profiles / finance_settings
// (supabase/migrations/20261209090000_aw_finance_parties.sql) and the Worker normalizers (financeRoutes.js); the server stays the authority.
export const PROFILE_FIELDS = Object.freeze([
  ['legalNameAr', 'الاسم النظامي بالعربية', 'Legal name (Arabic)'], ['legalNameEn', 'الاسم النظامي بالإنجليزية', 'Legal name (English)'],
  ['brandNameAr', 'العلامة التجارية', 'Brand'], ['vatNumber', 'رقم التسجيل الضريبي', 'VAT number'],
  ['crNumber', 'الرقم الوطني الموحد / السجل التجاري', 'CR / unified number'], ['addressLine', 'العنوان', 'Address'],
  ['city', 'المدينة', 'City'], ['postalCode', 'الرمز البريدي', 'Postal code'], ['phone', 'الهاتف', 'Phone'], ['email', 'البريد الإلكتروني', 'Email'],
]);
const DIGIT_FIELDS = ['vatNumber', 'crNumber', 'postalCode'];
const msg = (ar) => (a, e) => (ar ? a : e);

const clean = (value) => String(value ?? '').trim();

export function formFromProfile(profile) {
  return Object.fromEntries(PROFILE_FIELDS.map(([key]) => [key, profile?.configured ? clean(profile[key]) : '']));
}

// What is sent: the ten keys only, trimmed, digits written with Latin numerals. Optional fields are sent as empty text.
export function profilePayload(form) {
  return Object.fromEntries(PROFILE_FIELDS.map(([key]) => [key, DIGIT_FIELDS.includes(key) ? normalizeDecimalInput(form[key]) : clean(form[key])]));
}

export function profileErrors(form, ar) {
  const t = msg(ar);
  const p = profilePayload(form);
  const e = {};
  const length = (key, min, max, arLabel, enLabel) => {
    if (p[key].length < min) e[key] = t(`${arLabel}: ${min} أحرف على الأقل.`, `${enLabel}: at least ${min} characters.`);
    else if (p[key].length > max) e[key] = t(`${arLabel}: ${max} حرفًا على الأكثر.`, `${enLabel}: at most ${max} characters.`);
  };
  length('legalNameAr', 2, 300, 'الاسم بالعربية', 'Arabic name');
  length('legalNameEn', 2, 300, 'الاسم بالإنجليزية', 'English name');
  length('addressLine', 3, 300, 'العنوان', 'Address');
  length('city', 2, 120, 'المدينة', 'City');
  if (p.brandNameAr.length > 120) e.brandNameAr = t('العلامة التجارية: 120 حرفًا على الأكثر.', 'Brand: at most 120 characters.');
  if (!/^3\d{13}3$/.test(p.vatNumber)) e.vatNumber = t('الرقم الضريبي 15 رقمًا يبدأ وينتهي بالرقم 3.', 'The VAT number is 15 digits starting and ending with 3.');
  if (!/^\d{10}$/.test(p.crNumber)) e.crNumber = t('الرقم الوطني الموحد أو السجل 10 أرقام.', 'The CR / unified number is 10 digits.');
  if (!/^(\d{5})?$/.test(p.postalCode)) e.postalCode = t('الرمز البريدي 5 أرقام أو اتركه فارغًا.', 'The postal code is 5 digits, or leave it empty.');
  if (p.phone.length > 40) e.phone = t('الهاتف: 40 حرفًا على الأكثر.', 'Phone: at most 40 characters.');
  if (p.email.length > 200) e.email = t('البريد: 200 حرف على الأكثر.', 'Email: at most 200 characters.');
  return e;
}

export const formFromSettings = (settings) => ({ version: settings.version, payoutOwnerThreshold: String(settings.payoutOwnerThreshold ?? ''),
  lateCollectionMinutes: String(settings.lateCollectionMinutes ?? '') });

const MINUTES = /^\d{1,4}$/;
export function settingsErrors(form, ar) {
  const t = msg(ar);
  const e = {};
  // More than two decimals is refused, never rounded; zero is a valid threshold.
  if (!isMoneyText(normalizeMoneyInput(form.payoutOwnerThreshold))) {
    e.payoutOwnerThreshold = t('اكتب المبلغ بأرقام بمنزلتين عشريتين على الأكثر، مثل 5000.00 (حتى 10 خانات صحيحة).', 'Enter the amount with at most two decimals, for example 5000.00.');
  }
  const minutes = normalizeDecimalInput(form.lateCollectionMinutes);
  if (!MINUTES.test(minutes) || Number(minutes) < 1 || Number(minutes) > 1440) {
    e.lateCollectionMinutes = t('الدقائق عدد صحيح من 1 إلى 1440.', 'Minutes is a whole number from 1 to 1440.');
  }
  return e;
}

export const settingsPayload = (form) => ({ expectedVersion: form.version, payoutOwnerThreshold: normalizeMoneyInput(form.payoutOwnerThreshold),
  lateCollectionMinutes: Number(normalizeDecimalInput(form.lateCollectionMinutes)) });
