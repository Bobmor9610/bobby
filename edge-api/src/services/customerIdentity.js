// edge-api/src/services/customerIdentity.js
// Billing identity rules (docs/superpowers/specs/2026-12-19-billing-identity-design.md section 3) and the Daftra mapping
// verified in docs/superpowers/specs/2026-12-19-daftra-field-mapping.md. Pure functions: no I/O, no logging.

const ARABIC_DIGITS = /[٠-٩۰-۹]/g;
// Daftra stores address1/address2 with a leading space + U+200B; strip zero-width characters before any comparison.
const ZERO_WIDTH = /\u200B|\u200C|\u200D|\u2060|\uFEFF/g;
const digits = (v) => String(v ?? "").replace(ZERO_WIDTH, "").replace(ARABIC_DIGITS, (d) => String(d.charCodeAt(0) & 0xf)).replace(/[\s-]/g, "");
const clean = (v) => String(v ?? "").replace(ZERO_WIDTH, "").replace(/\s+/g, " ").trim();

const VAT = /^3[0-9]{13}3$/;
const RULES = Object.freeze({
  legalName: { required: true, min: 2, max: 300 },
  legalNameEn: { max: 300 },
  tradeName: { max: 200 },
  vatNumber: { required: true, digits: true, pattern: VAT },
  taxGroupVatNumber: { digits: true, pattern: VAT },
  crNumber: { required: true, digits: true, pattern: /^[0-9]{10}$/ },
});
const ADDRESS_RULES = Object.freeze({
  buildingNumber: { required: true, digits: true, pattern: /^[0-9]{4}$/ },
  street: { required: true, min: 1, max: 120 },
  district: { required: true, min: 1, max: 120 },
  city: { required: true, min: 1, max: 80 },
  postalCode: { required: true, digits: true, pattern: /^[0-9]{5}$/ },
  additionalNumber: { required: true, digits: true, pattern: /^[0-9]{4}$/ },
  shortAddress: { upper: true, pattern: /^[A-Z]{4}[0-9]{4}$/ },
});

function check(rule, raw) {
  if (raw != null && typeof raw !== "string" && typeof raw !== "number") return { value: "", error: "invalid" };
  let value = rule.digits ? digits(raw) : clean(raw);
  if (rule.upper) value = value.toUpperCase().replace(/\s/g, "");
  if (!value) return { value: "", error: rule.required ? "required" : null };
  if (rule.pattern && !rule.pattern.test(value)) return { value, error: "invalid" };
  if ((rule.min && value.length < rule.min) || (rule.max && value.length > rule.max)) return { value, error: "invalid" };
  return { value, error: null };
}

export function normalizeIdentity(input) {
  const src = input && typeof input === "object" ? input : {};
  const addr = src.nationalAddress && typeof src.nationalAddress === "object" ? src.nationalAddress : {};
  const value = { nationalAddress: {} };
  const errors = {};
  for (const [key, rule] of Object.entries(RULES)) {
    const r = check(rule, src[key]);
    value[key] = r.value;
    if (r.error) errors[key] = r.error;
  }
  for (const [key, rule] of Object.entries(ADDRESS_RULES)) {
    const r = check(rule, addr[key]);
    if (r.value || key !== "shortAddress") value.nationalAddress[key] = r.value;
    if (r.error) errors[`nationalAddress.${key}`] = r.error;
  }
  value.taxGroupVatNumber = value.taxGroupVatNumber || null;
  return { value, errors };
}

// Daftra's dedicated Saudi address fields (verified 2026-12-22 on GET /api2/clients/{id}.json, mapping file section 9):
// building_no + address1 (street) and short_address + address2 (additional number) are saved as pairs, state = district.
// A field left out of a write is saved empty, so all of them are always sent; the approved identity is the authority
// (an absent short address is sent as ""). VAT = bn1, CR = bn2.
const DAFTRA_ADDRESS_MAPPING = Object.freeze({
  building_no: (a) => a.buildingNumber,
  address1: (a) => a.street,
  address2: (a) => a.additionalNumber,
  short_address: (a) => a.shortAddress,
  state: (a) => a.district,
  city: (a) => a.city,
  postal_code: (a) => a.postalCode,
  country_code: () => "SA",
});
export const DAFTRA_IDENTITY_KEYS = Object.freeze(["business_name", "bn1", "bn2", ...Object.keys(DAFTRA_ADDRESS_MAPPING)]);
const DAFTRA_READ_ONLY_KEYS = Object.freeze(["id", "created", "modified", "site_id"]);
const SUSPENDED_KEY = "suspend";

export function toDaftraIdentity(identity) {
  const a = identity.nationalAddress || {};
  return { business_name: identity.legalName, bn1: identity.vatNumber, bn2: identity.crNumber,
    ...Object.fromEntries(Object.entries(DAFTRA_ADDRESS_MAPPING).map(([key, fn]) => [key, clean(fn(a))])) };
}

const unwrap = (raw) => raw?.Client ?? raw ?? {};
export const pickDaftraIdentity = (raw) => {
  const c = unwrap(raw);
  return Object.fromEntries(DAFTRA_IDENTITY_KEYS.map((key) => [key, clean(c[key])]));
};
export const isSuspended = (raw) => String(unwrap(raw)[SUSPENDED_KEY] ?? "0") === "1";

// The payload keys whose cleaned value in Daftra differs from what was written. Both the outbox runner (verify after a
// write) and the daily identity check use it, so they agree on what counts as a difference.
export function mismatchedKeys(raw, payload) {
  const current = pickDaftraIdentity(raw);
  return Object.keys(payload || {}).filter((key) => current[key] !== clean(payload[key]));
}

export function diffFields(before, after) {
  return Object.keys(after).filter((key) => clean(before?.[key]) !== clean(after[key]))
    .map((field) => ({ field, from: clean(before?.[field]), to: clean(after[field]) }));
}

// Daftra's update is a full PUT: carry every field of the record read just now (including extra_details, as returned),
// replace only the approved ones, and drop only the server-managed read-only keys.
export function buildDaftraPut(raw, approved) {
  for (const key of Object.keys(approved)) if (!DAFTRA_IDENTITY_KEYS.includes(key)) throw new Error("DAFTRA_PAYLOAD_KEY");
  const client = { ...unwrap(raw) };
  for (const key of DAFTRA_READ_ONLY_KEYS) delete client[key];
  return { Client: { ...client, ...approved } };
}

export async function identityFingerprint(identity) {
  const canonical = JSON.stringify(Object.keys(identity).sort().map((key) => [key, clean(identity[key])]));
  const hash = await globalThis.crypto.subtle.digest("SHA-256", new TextEncoder().encode(canonical));
  return [...new Uint8Array(hash)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

export function accountIdentity(account = {}) {
  const a = account.nationalAddress || {};
  return { legalName: account.legalName || "", legalNameEn: account.legalNameEn || "", tradeName: account.tradeName || "",
    vatNumber: account.vatNumber || "", taxGroupVatNumber: account.taxGroupVatNumber || null, crNumber: account.crNumber || "",
    nationalAddress: Object.fromEntries(Object.keys(ADDRESS_RULES).map((key) => [key, a[key] || ""])) };
}
