// Staging sits behind a temporary Cloudflare custom rule (owner plan 2026-11-17,
// docs/audits/2026-11-13-system-completion/STAGING-RESTRICTED-SMOKE-WINDOW-PLAN-2026-11-17.md):
// every request without the secret smoke-window header is refused at the edge with
// Cloudflare's 403 block page, before the Worker. Automated Staging checks send the header
// from STAGING_SMOKE_WINDOW_HEADER. The value is never logged or passed as an argument.

export const STAGING_SMOKE_WINDOW_HEADER_NAME = "x-rentit-smoke-window";

export function readSmokeWindowValue(env = process.env) {
  return String(env?.STAGING_SMOKE_WINDOW_HEADER || "").trim();
}

/** Headers to add to a request sent to a Staging host; empty when no window value is set. */
export function stagingEdgeHeaders(env = process.env) {
  const value = readSmokeWindowValue(env);
  return value ? { [STAGING_SMOKE_WINDOW_HEADER_NAME]: value } : {};
}

/** Never forward the smoke-window credential to Supabase or another external host. */
export function stagingEdgeHeadersForUrl(url, env = process.env) {
  const target = new URL(String(url), "https://staging.trkeebpro.app");
  if (target.protocol !== "https:" || (target.port && target.port !== "443")) return {};
  if (target.hostname !== "staging.trkeebpro.app" && target.hostname !== "api-staging.trkeebpro.app") return {};
  return stagingEdgeHeaders(env);
}

/**
 * True when a response is Cloudflare's own block page rather than an answer from the
 * Worker or the frontend: the edge rule refused the request. Reads at most a short
 * prefix of the body, which the caller must not have consumed.
 */
export async function isCloudflareEdgeBlock(response) {
  if (!response || response.status !== 403) return false;
  if (!/cloudflare/i.test(String(response.headers?.get?.("server") || ""))) return false;
  const body = await response.text().catch(() => "");
  return /Attention Required!? \| Cloudflare|cf-error-details|Sorry, you have been blocked/i.test(body.slice(0, 20_000));
}
