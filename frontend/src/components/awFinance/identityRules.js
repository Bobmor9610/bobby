// Billing identity field rules for the card. Server rules: edge-api/src/services/customerIdentity.js (the server is the authority;
// this only colours the table and gates the buttons). Keep regexes and normalisation identical to the server.
const ARABIC_DIGITS = /[٠-٩۰-۹]/g;
const ZERO_WIDTH = /\u200B|\u200C|\u200D|\u2060|\uFEFF/g;
const VAT = /^3[0-9]{13}3$/;

export const toLatinDigits = (v) => String(v ?? '').replace(ARABIC_DIGITS, (d) => String(d.charCodeAt(0) & 0xf));
const digits = (v) => toLatinDigits(String(v ?? '').replace(ZERO_WIDTH, '')).replace(/[\s-]/g, '');
const clean = (v) => String(v ?? '').replace(ZERO_WIDTH, '').replace(/\s+/g, ' ').trim();

export const IDENTITY_FIELDS = Object.freeze([
  { key: 'legalName', ar: 'الاسم النظامي (عربي)', en: 'Legal name (Arabic)', required: true, min: 2, max: 300 },
  { key: 'legalNameEn', ar: 'الاسم النظامي (إنجليزي)', en: 'Legal name (English)', max: 300 },
  { key: 'tradeName', ar: 'الاسم التجاري', en: 'Trade name', max: 200 },
  { key: 'vatNumber', ar: 'الرقم الضريبي', en: 'VAT number', required: true, digits: true, pattern: VAT },
  { key: 'taxGroupVatNumber', ar: 'رقم المجموعة الضريبية', en: 'VAT group number', digits: true, pattern: VAT },
  { key: 'crNumber', ar: 'السجل التجاري', en: 'CR', required: true, digits: true, pattern: /^[0-9]{10}$/ },
  { key: 'nationalAddress.buildingNumber', ar: 'رقم المبنى', en: 'Building number', required: true, digits: true, pattern: /^[0-9]{4}$/ },
  { key: 'nationalAddress.street', ar: 'الشارع', en: 'Street', required: true, min: 1, max: 120 },
  { key: 'nationalAddress.district', ar: 'الحي', en: 'District', required: true, min: 1, max: 120 },
  { key: 'nationalAddress.city', ar: 'المدينة', en: 'City', required: true, min: 1, max: 80 },
  { key: 'nationalAddress.postalCode', ar: 'الرمز البريدي', en: 'Postal code', required: true, digits: true, pattern: /^[0-9]{5}$/ },
  { key: 'nationalAddress.additionalNumber', ar: 'الرقم الإضافي', en: 'Additional number', required: true, digits: true, pattern: /^[0-9]{4}$/ },
  { key: 'nationalAddress.shortAddress', ar: 'العنوان المختصر', en: 'Short address', upper: true, pattern: /^[A-Z]{4}[0-9]{4}$/ },
]);

export function fieldError(key, raw) {
  const f = IDENTITY_FIELDS.find((x) => x.key === key);
  let value = f.digits ? digits(raw) : clean(raw);
  if (f.upper) value = value.toUpperCase().replace(/\s/g, '');
  if (!value) return f.required ? 'required' : '';
  if (f.pattern && !f.pattern.test(value)) return 'invalid';
  if ((f.min && value.length < f.min) || (f.max && value.length > f.max)) return 'invalid';
  return '';
}

export const getPath = (obj, key) => key.split('.').reduce((o, k) => (o ? o[k] : undefined), obj);
export const setPath = (obj, key, value) => {
  const [head, tail] = key.split('.');
  return tail ? { ...obj, [head]: { ...(obj[head] || {}), [tail]: value } } : { ...obj, [head]: value };
};

// Candidate values per field: the current RentIT account and each Daftra record linked or suggested for it.
// Daftra's mirror has no dedicated national-address fields, so only name, VAT, CR and city come from it.
const DAFTRA_KEYS = { legalName: 'businessName', vatNumber: 'vatNumber', crNumber: 'crNumber', 'nationalAddress.city': 'address.city' };
export function optionsFor(key, read, ar = true) {
  const out = [];
  const accountValue = getPath({ ...read?.account, nationalAddress: read?.account?.nationalAddress || {} }, key);
  if (accountValue) out.push({ source: 'rentit', label: 'RentIT', value: String(accountValue) });
  for (const s of read?.sources || []) {
    const v = DAFTRA_KEYS[key] ? getPath(s.client, DAFTRA_KEYS[key]) : '';
    if (v) out.push({ source: `daftra-${s.client.daftraClientId}`, label: `${ar ? 'دفترة' : 'Daftra'} ${s.client.daftraClientId}`, value: String(v) });
  }
  return out;
}

// Labels for the keys a preview or an outbox row shows: RentIT identity keys (IDENTITY_FIELDS) and Daftra client keys
// (edge-api/src/services/customerIdentity.js: business_name, bn1 = VAT, bn2 = CR, dedicated Saudi address fields).
export const DAFTRA_FIELD_LABELS = Object.freeze({
  business_name: ['اسم العميل', 'Client name'],
  bn1: ['الرقم الضريبي', 'VAT number'],
  bn2: ['السجل التجاري', 'CR'],
  building_no: ['رقم المبنى', 'Building number'],
  address1: ['اسم الشارع', 'Street name'],
  address2: ['الرقم الإضافي', 'Additional number'],
  short_address: ['العنوان المختصر', 'Short address'],
  state: ['الحي', 'District'],
  city: ['المدينة', 'City'],
  postal_code: ['الرمز البريدي', 'Postal code'],
  country_code: ['رمز الدولة', 'Country code'],
});
export function fieldLabel(key, ar, scope = 'rentit') {
  const f = scope === 'daftra' ? DAFTRA_FIELD_LABELS[key] : IDENTITY_FIELDS.find((x) => x.key === key);
  if (!f) return key;
  return Array.isArray(f) ? f[ar ? 0 : 1] : (ar ? f.ar : f.en);
}
