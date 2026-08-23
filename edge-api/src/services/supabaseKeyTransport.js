function normalizeKey(value) {
  return String(value || "").trim();
}

export function isSupabaseSecretKey(value) {
  return normalizeKey(value).startsWith("sb_secret_");
}

export function isSupabasePublishableKey(value) {
  return normalizeKey(value).startsWith("sb_publishable_");
}

export function isLegacySupabaseJwt(value) {
  const key = normalizeKey(value);
  const parts = key.split(".");
  return parts.length === 3 && parts.every(Boolean) && /^eyJ[A-Za-z0-9_-]*$/.test(parts[0]);
}

export function getSupabaseBackendKeys(env = {}) {
  return [
    env.SUPABASE_SECRET_KEY,
    env.SUPABASE_SERVICE_ROLE_KEY,
    env.SUPABASE_ANON_KEY,
  ]
    .map(normalizeKey)
    .filter(Boolean)
    .filter((value, index, values) => values.indexOf(value) === index);
}

export function getSupabaseBackendKey(env = {}) {
  return getSupabaseBackendKeys(env)[0] || "";
}

export function getSupabasePublicKey(env = {}) {
  return normalizeKey(env.SUPABASE_PUBLISHABLE_KEY || env.SUPABASE_ANON_KEY);
}

export function buildSupabaseServiceHeaders(apiKey) {
  const key = normalizeKey(apiKey);
  if (!key) return {};
  return {
    apikey: key,
    ...(isLegacySupabaseJwt(key) ? { Authorization: `Bearer ${key}` } : {}),
  };
}

export function buildSupabaseUserHeaders(apiKey, accessToken) {
  const key = normalizeKey(apiKey);
  const token = normalizeKey(accessToken);
  return {
    ...(key ? { apikey: key } : {}),
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
  };
}
