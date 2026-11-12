// Refuses a Supabase target that does not match the declared runtime mode, so a
// local or Staging process can never talk to Production by accident (for
// example through a copied .dev.vars). Project refs are not secrets.
export const PRODUCTION_SUPABASE_REF = "ebpdlfweiojtqwrragzc";
export const STAGING_SUPABASE_REF = "vujcasxqmzltfmstijwu";

export function supabaseRefFromUrl(value) {
  const match = String(value || "").trim().toLowerCase().match(/^https:\/\/([a-z0-9]{20})\.supabase\.co(?:\/|$)/);
  return match ? match[1] : "";
}

export function classifySupabaseTarget(value) {
  const ref = supabaseRefFromUrl(value);
  if (ref === PRODUCTION_SUPABASE_REF) return "production";
  if (ref === STAGING_SUPABASE_REF) return "staging";
  if (/^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?(\/|$)/i.test(String(value || "").trim())) return "local";
  return ref ? "other" : "unknown";
}

export function assertSupabaseTargetMatchesMode(env = {}) {
  const mode = String(env.SUPABASE_API_MODE || env.ENVIRONMENT || env.NODE_ENV || "").trim().toLowerCase();
  const target = classifySupabaseTarget(env.SUPABASE_URL);
  if (target === "production" && mode !== "production") {
    throw new Error(`Refusing the Production Supabase project in ${mode || "unspecified"} mode. Use local or Staging credentials.`);
  }
  if (mode === "production" && target === "staging") {
    throw new Error("Refusing the Staging Supabase project in production mode.");
  }
  return target;
}
