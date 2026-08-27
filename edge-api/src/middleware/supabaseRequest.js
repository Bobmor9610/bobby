import { withSupabase } from "@supabase/server";
import { getSupabaseBackendKey, getSupabasePublicKey } from "../services/supabaseKeyTransport.js";

function getSupabaseEnv(env = {}) {
  const url = String(env.SUPABASE_URL || "").trim();
  const publishableKey = getSupabasePublicKey(env);
  const secretKey = getSupabaseBackendKey(env);
  const jwksUrl = String(env.SUPABASE_JWKS_URL || "").trim();
  const publishableKeys = String(env.SUPABASE_PUBLISHABLE_KEYS || "").trim();
  const secretKeys = String(env.SUPABASE_SECRET_KEYS || "").trim();

  return {
    ...(url ? { url } : {}),
    ...(url ? { SUPABASE_URL: url } : {}),
    ...(publishableKey ? { publishableKeys: { default: publishableKey } } : {}),
    ...(publishableKey || publishableKeys
      ? { SUPABASE_PUBLISHABLE_KEYS: publishableKeys || JSON.stringify({ default: publishableKey }) }
      : {}),
    ...(secretKey ? { secretKeys: { default: secretKey } } : {}),
    ...(secretKey || secretKeys ? { SUPABASE_SECRET_KEYS: secretKeys || JSON.stringify({ default: secretKey }) } : {}),
    ...(jwksUrl ? { jwks: new URL(jwksUrl) } : {}),
    ...(jwksUrl ? { SUPABASE_JWKS: jwksUrl } : {}),
  };
}

/**
 * Adapts @supabase/server's Web API handler to Cloudflare's fetch signature.
 * The Supabase context retains ctx.supabase and ctx.supabaseAdmin, while also
 * exposing the Worker bindings and execution context to application handlers.
 */
export function withCloudflareSupabase(config, handler) {
  return async function supabaseFetch(request, env, executionContext) {
    const supabaseEnv = {
      ...getSupabaseEnv(env),
      ...(config.env || {}),
      ...(config.overrides || {}),
    };
    const fetchWithSupabase = withSupabase(
      {
        ...config,
        env: supabaseEnv,
        overrides: supabaseEnv,
      },
      (supabaseRequest, supabaseContext) =>
        handler(supabaseRequest, {
          ...supabaseContext,
          env,
          executionContext,
        })
    );

    return fetchWithSupabase(request);
  };
}
