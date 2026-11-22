// Compatibility vocabulary only. Active identities and labels belong to operational_cities.
// These spellings never create a city and never overwrite stored provider data.
export const COMPATIBILITY_ALIASES = Object.freeze({
  qassim: ['qas'],
  ahsa: ['hofuf', 'al hassa', 'alhassa', 'hassa', 'al ahsa', 'alahsa'],
  abqaiq: ['bqaiq', 'buqyq', 'buqayq'],
  madinah: ['medina'],
  buraidah: ['buraydah', 'buraida'],
  ras_tanura: ['ras tanurah', 'rastanura'],
  kharj: ['al kharj'],
  ula: ['al ula'],
  unayzah: ['unaizah', 'unaiza'],
  baha: ['al baha'],
});
const LEGACY_REGION_KEYS = new Set(['east', 'west', 'south', 'central']);

function normalize(value) {
  return String(value ?? '').normalize('NFKC').trim().toLowerCase()
    .replace(/[_-]+/g, ' ').replace(/\s+/g, ' ');
}
function review(reasonCode) {
  return { action: 'review', cityCode: null, reasonCode };
}

export function createAssignmentCityResolver(cities = []) {
  if (!Array.isArray(cities)) throw new TypeError('Active city catalog must be an array');
  const byCode = new Map();
  const aliases = new Map();
  const addAlias = (alias, code) => {
    const key = normalize(alias);
    if (!key) return;
    if (!aliases.has(key)) aliases.set(key, new Set());
    aliases.get(key).add(code);
  };
  for (const city of cities) {
    if (city?.isActive === false || city?.is_active === false) continue;
    const code = String(city?.code ?? '').trim();
    if (!/^[a-z0-9][a-z0-9_:-]{0,63}$/.test(code)) throw new TypeError('Invalid canonical city code');
    if (byCode.has(code)) throw new TypeError('Duplicate canonical city code');
    byCode.set(code, { code });
    for (const alias of [code, city.nameAr, city.nameEn, city.name_ar, city.name_en,
      ...(Array.isArray(city.aliases) ? city.aliases : []), ...(COMPATIBILITY_ALIASES[code] || [])]) {
      addAlias(alias, code);
    }
  }
  const resultForCode = (code) => ({ action: 'resolved', cityCode: code, reasonCode: 'CITY_RESOLVED' });
  const resolveName = (value) => {
    const key = normalize(value);
    if (!key) return review('CITY_MISSING');
    const matches = aliases.get(key);
    if (!matches?.size) return review('CITY_UNKNOWN');
    if (matches.size !== 1) return review('CITY_AMBIGUOUS');
    return resultForCode([...matches][0]);
  };
  return Object.freeze({
    resolveOrder(order = {}) {
      const apiCode = String(order.cityCode ?? '').trim();
      const rowCode = String(order.city_code ?? '').trim();
      if (apiCode && rowCode && apiCode !== rowCode) return review('CITY_CODE_CONFLICT');
      const code = apiCode || rowCode;
      const hasName = Boolean(normalize(order.city));
      const named = resolveName(order.city);
      if (!code) return named;
      if (!byCode.has(code)) return review('CITY_CODE_UNKNOWN');
      if (hasName && !named.cityCode) return named;
      if (hasName && named.cityCode !== code) return review('CITY_CODE_CONFLICT');
      return resultForCode(code);
    },
    resolveCoverageCity(key) {
      if (LEGACY_REGION_KEYS.has(normalize(key))) return review('COVERAGE_NOT_CITY');
      return resolveName(key);
    },
  });
}

// Reads only. Callers retain policy version and revalidate it at atomic commit.
// This does not activate the legacy assignment runner or certify coverage eligibility.
export async function readAssignmentGeographyContext(database) {
  const [catalog, policySnapshot] = await Promise.all([
    database.referenceCatalogs.listActive(),
    database.assignmentPolicies.readSnapshot(),
  ]);
  if (!Array.isArray(catalog?.cities) || !policySnapshot || !Number.isSafeInteger(policySnapshot.version)) {
    throw new TypeError('Assignment geography context is incomplete');
  }
  return { policySnapshot, cityResolver: createAssignmentCityResolver(catalog.cities) };
}
