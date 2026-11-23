import { getZamilApiBaseUrl } from "../zamilChat.js";

const STAGING_SUPABASE_REF = "vujcasxqmzltfmstijwu";
const ZAMIL_SIMULATOR_SERVICE = "tarkeeb-zamil-simulator-staging";
const PROVIDER_SETTINGS = ["ZAMIL_API_BASE_URL", "ZAMIL_BEARER_TOKEN", "ZAMIL_AUTH_PUBLIC", "ZAMIL_LOGIN_EMAIL", "ZAMIL_LOGIN_PASSWORD"];

export const ZAMIL_SIMULATOR_ORIGIN = "https://zamil-simulator.internal";
export const ZAMIL_SIMULATOR_SETTINGS = Object.freeze({ bearerToken: "simulator", authPublic: "simulator" });

function isolationError(message) {
  return Object.assign(new Error(message), { code: "ZAMIL_PROVIDER_ISOLATION" });
}

function requiresIsolation(env = {}) {
  const environment = String(env.ENVIRONMENT || "").trim().toLowerCase();
  return (environment !== "" && environment !== "production")
    || String(env.SUPABASE_API_MODE || "").trim().toLowerCase() === "staging"
    || String(env.SUPABASE_URL || "").includes(STAGING_SUPABASE_REF);
}

// Production stays on the fixed live host. Every other marked runtime may reach
// only its service binding; there is no URL setting and no fallback, so a missing
// binding or a leftover provider setting stops here before any connection opens.
export function resolveZamilProviderTarget(env = {}, liveFetch = globalThis.fetch) {
  // Call the live fetch unbound: Workers throws "Illegal invocation" when fetch is invoked as a
  // method of another object (target.fetch(...)), which broke every Production closure read.
  if (!requiresIsolation(env)) return { baseUrl: getZamilApiBaseUrl(), simulated: false, fetch: (url, init) => liveFetch(url, init) };
  if (PROVIDER_SETTINGS.some((name) => String(env[name] || "").trim())) {
    throw isolationError("Zamil provider settings are not allowed in an isolated environment.");
  }
  const binding = env.ZAMIL_SIMULATOR;
  if (typeof binding?.fetch !== "function") {
    throw isolationError("Zamil provider is isolated in this environment and its simulator binding is missing.");
  }
  return {
    baseUrl: ZAMIL_SIMULATOR_ORIGIN,
    simulated: true,
    fetch: (url, init) => binding.fetch(new Request(url, { ...init, redirect: "manual" })),
  };
}

// An identity check only. Isolation itself comes from the transport above.
export function assertSimulatorResponse(target, response) {
  if (target.simulated && (response.headers.get("x-zamil-simulator") !== "1" || (response.status >= 300 && response.status < 400))) {
    throw isolationError("Zamil provider response did not come from the configured simulator.");
  }
}

export function findStagingProviderIsolationViolations({ vars = {}, secretNames = [], services = {} } = {}) {
  const violations = new Set([...secretNames, ...Object.keys(vars)].filter((name) => /^ZAMIL_/.test(name)));
  if (services.ZAMIL_SIMULATOR !== ZAMIL_SIMULATOR_SERVICE) violations.add("ZAMIL_SIMULATOR");
  return [...violations].sort();
}
