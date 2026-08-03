const ZAMIL_API_BASE_URL = "https://api.zamilac.com/api";

const ZAMIL_API_HEADERS = {
  accept: "application/json, text/plain, */*",
  "locale-code": "en",
  os: "installation_team_ui",
};

function cleanString(value, maxLength = 1000) {
  return String(value == null ? "" : value).slice(0, maxLength);
}

function normalizeBearerToken(value) {
  return cleanString(value, 5000).trim().replace(/^Bearer\s+/i, "");
}

function buildZamilRequestHeaders(zamilSettings = {}) {
  const token = normalizeBearerToken(zamilSettings?.bearerToken);
  const authPublic = cleanString(zamilSettings?.authPublic, 500).trim();
  return {
    ...ZAMIL_API_HEADERS,
    authorization: `Bearer ${token}`,
    "x-auth-public": authPublic,
  };
}

export function buildZamilApiHeaders(zamilSettings = {}) {
  return buildZamilRequestHeaders(zamilSettings);
}

export function parseZamilJsonResponse(text) {
  return parseZamilResponseBody(text);
}

export function createZamilHttpError(status, data) {
  return classifyZamilHttpError(status, data);
}

export function getZamilApiBaseUrl() {
  return ZAMIL_API_BASE_URL;
}

function parseZamilResponseBody(text) {
  if (!text) {
    return null;
  }
  try {
    return JSON.parse(text);
  } catch {
    throw new Error("Invalid Zamil response shape. Expected JSON.");
  }
}

function classifyZamilHttpError(status, data) {
  const message = cleanString(data?.message || data?.error || data?.detail, 500).trim();
  if (status === 401) {
    return new Error(message || "Zamil authorization failed. Check Bearer token and x-auth-public.");
  }
  if (status === 403) {
    return new Error(message || "Zamil access denied.");
  }
  if (status >= 500) {
    return new Error(message || `Zamil server error (${status}).`);
  }
  return new Error(message || `Zamil request failed (${status}).`);
}

export function readZamilSettingsFromEnv(env = {}) {
  return {
    bearerToken: cleanString(env.ZAMIL_BEARER_TOKEN, 5000).trim(),
    authPublic: cleanString(env.ZAMIL_AUTH_PUBLIC, 500).trim(),
  };
}
