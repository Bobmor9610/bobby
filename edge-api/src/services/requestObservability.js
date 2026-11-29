const REQUEST_ID_HEADER = "X-Request-ID";
const MAX_REQUEST_ID_LENGTH = 100;

export function normalizeRequestId(value) {
  const normalized = String(value || "").trim().slice(0, MAX_REQUEST_ID_LENGTH);
  return /^[A-Za-z0-9._:-]+$/.test(normalized) ? normalized : "";
}

// Per-request stage timings travel on the request object itself (never module state).
const STAGE_TIMINGS = Symbol("requestStageTimings");
const STAGE_NAME = /^[a-z][a-z0-9_]{0,31}$/;
const MAX_STAGES = 16;

export function recordRequestStage(request, name, durationMs) {
  const stages = request?.[STAGE_TIMINGS];
  if (!Array.isArray(stages) || stages.length >= MAX_STAGES) return;
  if (!STAGE_NAME.test(String(name || "")) || !Number.isFinite(durationMs) || durationMs < 0) return;
  stages.push([name, Math.round(durationMs)]);
}

export function createRequestObservation(request, now = Date.now(), { detailTiming = false } = {}) {
  const requestId =
    normalizeRequestId(request?.headers?.get(REQUEST_ID_HEADER)) ||
    normalizeRequestId(request?.headers?.get("CF-Ray")) ||
    crypto.randomUUID();
  const headers = new Headers(request.headers);
  headers.set(REQUEST_ID_HEADER, requestId);

  const observedRequest = new Request(request, { headers });
  const stages = [];
  if (detailTiming) observedRequest[STAGE_TIMINGS] = stages;

  return {
    request: observedRequest,
    requestId,
    startedAtMs: now,
    stages,
  };
}

export function finalizeObservedResponse(response, observation, now = Date.now()) {
  const durationMs = Math.max(0, now - Number(observation?.startedAtMs || now));
  const headers = new Headers(response.headers);
  headers.set(REQUEST_ID_HEADER, String(observation?.requestId || ""));
  const stageEntries = (Array.isArray(observation?.stages) ? observation.stages : [])
    .map(([name, dur]) => `${name};dur=${dur}`);
  headers.set("Server-Timing", [`app;dur=${durationMs}`, ...stageEntries].join(", "));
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

export function emitRequestCompletionLog(event, env = {}, logger = console) {
  if (String(env?.OBSERVABILITY_HTTP_LOGS || "").toLowerCase() !== "true") {
    return false;
  }

  const status = Number(event?.status || 0);
  const serialized = JSON.stringify(event);
  if (status >= 500) {
    logger.error(serialized);
  } else if (status === 429) {
    logger.warn(serialized);
  } else {
    logger.log(serialized);
  }
  return true;
}

function safePath(url) {
  try {
    return new URL(url).pathname.slice(0, 200);
  } catch {
    return "";
  }
}
