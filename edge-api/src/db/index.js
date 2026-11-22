import { createD1DatabaseAdapter } from "../services/d1.js";
import { createSupabaseDatabaseAdapter } from "./supabaseAdapter.js";
import { assertSupabaseTargetMatchesMode } from "./supabaseTargetGuard.js";

/**
 * Database adapter boundary.
 *
 * Supabase/Postgres is the default runtime. D1 remains available only as an
 * explicit legacy fallback by setting DB_PROVIDER=d1.
 */
export function getDatabase(env = {}) {
  const provider = String(env.DB_PROVIDER || "supabase").trim().toLowerCase();

  if (provider === "d1" || !provider) {
    return createD1DatabaseAdapter(env);
  }

  if (provider === "supabase" || provider === "postgres") {
    if (!isSupabaseRuntimeAllowed(env)) {
      throw new Error(
        "Supabase database adapter is gated. Set SUPABASE_API_MODE=local|staging|production, or ALLOW_SUPABASE_STAGING_API=true for local/staging validation."
      );
    }
    assertSupabaseTargetMatchesMode(env);
    return createSupabaseDatabaseAdapter(env);
  }

  throw new Error(`Unsupported database provider: ${provider}`);
}

function isSupabaseRuntimeAllowed(env = {}) {
  const mode = String(env.SUPABASE_API_MODE || env.ENVIRONMENT || env.NODE_ENV || "").trim().toLowerCase();
  const explicitAllow = String(env.ALLOW_SUPABASE_STAGING_API || "").trim().toLowerCase() === "true";
  const production = String(env.CF_PAGES_BRANCH || env.ENVIRONMENT || "").trim().toLowerCase() === "production";

  if (mode === "production") {
    return true;
  }

  return !production && (explicitAllow || ["local", "staging", "development", "test"].includes(mode));
}
