// edge-api/src/services/daftraClients.js
// Read-only access to Daftra's clients (docs/superpowers/specs/2026-12-17-daftra-client-sync-design.md, D1).
// GET https://<subdomain>.daftra.com/api2/clients.json?page=&limit= with the `apikey` header (docs.daftara.dev,
// "GET All Clients"). This module never sends anything but GET. The key is the Worker secret DAFTRA_API_KEY;
// it is never logged or returned.

export const DAFTRA_PAGE_LIMIT = 100;
export const DAFTRA_MAX_PAGES = 50;
const TIMEOUT_MS = 15000;
const SUBDOMAIN = /^[a-z0-9][a-z0-9-]{1,62}$/;
const VAT = /^3[0-9]{13}3$/;
const CR = /^[0-9]{10}$/;
const ARABIC_DIGITS = /[٠-٩۰-۹]/g;

export class DaftraError extends Error {
  constructor(code) { super(code); this.code = code; }
}

export const daftraConfig = (env = {}) => {
  const subdomain = String(env.DAFTRA_SUBDOMAIN || "").trim().toLowerCase();
  const apiKey = String(env.DAFTRA_API_KEY || "").trim();
  return SUBDOMAIN.test(subdomain) && apiKey ? { subdomain, apiKey } : null;
};

const digits = (value) => String(value ?? "").replace(ARABIC_DIGITS, (d) => String(d.charCodeAt(0) & 0xf)).replace(/[\s-]/g, "");
const clean = (value, max) => String(value ?? "").replace(/\s+/g, " ").trim().slice(0, max);

// Daftra's "modified" is the account's local time (Asia/Riyadh, UTC+3, no daylight saving).
function riyadhTime(value) {
  const match = /^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2}):(\d{2})$/.exec(String(value ?? "").trim());
  if (!match) return null;
  const iso = `${match[1]}-${match[2]}-${match[3]}T${match[4]}:${match[5]}:${match[6]}+03:00`;
  return Number.isNaN(Date.parse(iso)) ? null : new Date(iso).toISOString();
}

// Identity fields only: no email, phone, balance, notes or staff.
export function normalizeDaftraClient(raw) {
  const c = raw?.Client ?? raw;
  const id = Number(c?.id);
  if (!Number.isSafeInteger(id) || id <= 0) return null;
  const type = Number(c.type);
  const vat = digits(c.bn1);
  const cr = digits(c.bn2);
  const address = Object.fromEntries(Object.entries({
    line1: clean(c.address1, 200), line2: clean(c.address2, 200), city: clean(c.city, 200), state: clean(c.state, 120),
    postalCode: clean(c.postal_code, 20), country: clean(c.country_code, 2).toUpperCase(),
  }).filter(([, value]) => value));
  return {
    id, clientNumber: clean(c.client_number, 40), type: type === 2 || type === 3 ? type : 0,
    businessName: clean(c.business_name, 300), personName: clean([c.first_name, c.last_name].filter(Boolean).join(" "), 300),
    vatNumber: VAT.test(vat) ? vat : null, crNumber: CR.test(cr) ? cr : null, address, modifiedAt: riyadhTime(c.modified),
  };
}

export async function fetchClientsPage({ env, page, limit = DAFTRA_PAGE_LIMIT, fetchImpl = fetch }) {
  const config = daftraConfig(env);
  if (!config) throw new DaftraError("DAFTRA_NOT_CONFIGURED");
  const url = `https://${config.subdomain}.daftra.com/api2/clients.json?page=${page}&limit=${limit}`;
  let response;
  try {
    response = await fetchImpl(url, { method: "GET", headers: { apikey: config.apiKey, accept: "application/json" },
      signal: globalThis.AbortSignal.timeout(TIMEOUT_MS) });
  } catch (error) {
    throw new DaftraError(error?.name === "TimeoutError" || error?.name === "AbortError" ? "DAFTRA_TIMEOUT" : "DAFTRA_NETWORK");
  }
  if (!response.ok) throw new DaftraError(`DAFTRA_HTTP_${response.status}`);
  let body;
  try { body = await response.json(); } catch { throw new DaftraError("DAFTRA_RESPONSE_INVALID"); }
  if (!Array.isArray(body?.data)) throw new DaftraError("DAFTRA_RESPONSE_INVALID");
  const rows = body.data.map(normalizeDaftraClient).filter(Boolean);
  const pageCount = Number(body?.pagination?.page_count);
  const last = Number.isSafeInteger(pageCount) ? page >= pageCount : body.data.length < limit;
  return { rows, last, received: body.data.length };
}
