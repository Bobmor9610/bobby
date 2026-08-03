const REQUEST_ID_HEADER = "X-Request-ID";
const MAX_REQUEST_ID_LENGTH = 100;

export function normalizeRequestId(value) {
  const normalized = String(value || "").trim().slice(0, MAX_REQUEST_ID_LENGTH);
  return /^[A-Za-z0-9._:-]+$/.test(normalized) ? normalized : "";
}

export function createRequestObservation(request, now = Date.now()) {
  const requestId =
    normalizeRequestId(request?.headers?.get(REQUEST_ID_HEADER)) ||
    normalizeRequestId(request?.headers?.get("CF-Ray")) ||
    crypto.randomUUID();
  const headers = new Headers(request.headers);
  headers.set(REQUEST_ID_HEADER, requestId);

  return {
    request: new Request(request, { headers }),
    requestId,
    startedAtMs: now,
  };
}

export function finalizeObservedResponse(response, observation, now = Date.now()) {
  const durationMs = Math.max(0, now - Number(observation?.startedAtMs || now));
  const headers = new Headers(response.headers);
  headers.set(REQUEST_ID_HEADER, String(observation?.requestId || ""));
  headers.set("Server-Timing", `app;dur=${durationMs}`);
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}

export function buildRequestCompletionEvent(request, response, observation, now = Date.now()) {
  return {
    event: "http_request_completed",
    requestId: String(observation?.requestId || ""),
    method: String(request?.method || "").toUpperCase(),
    path: safePath(request?.url),
    status: Number(response?.status || 0),
    durationMs: Math.max(0, now - Number(observation?.startedAtMs || now)),
    cfRay: normalizeRequestId(request?.headers?.get("CF-Ray")),
    createdAt: new Date(now).toISOString(),
  };
}

function safePath(url) {
  try {
    return new URL(url).pathname.slice(0, 200);
  } catch {
    return "";
  }
}
