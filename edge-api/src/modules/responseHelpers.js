import { buildCorsHeaders, buildSecurityHeaders } from "./securityGateway.js";
import { isRequestBodyLimitExceeded, requestBodyLimitError } from "./requestBodyLimit.js";

export async function readJson(request) {
  try {
    return await request.json();
  } catch (error) {
    // Malformed JSON keeps the historical {} fallback; an over-limit body must surface as 413.
    if (isRequestBodyLimitExceeded(request, error)) throw requestBodyLimitError(request, error);
    return {};
  }
}

export function json(data, status = 200, request, env = {}, extraHeaders = {}) {
  const headers = new Headers({
    "Content-Type": "application/json",
    ...buildSecurityHeaders(),
    ...buildCorsHeaders(request, env),
  });
  appendHeaders(headers, extraHeaders);

  return new Response(JSON.stringify(data), {
    status,
    headers,
  });
}

function appendHeaders(target, source) {
  if (source instanceof Headers) {
    const setCookies = typeof source.getSetCookie === "function"
      ? source.getSetCookie()
      : typeof source.getAll === "function"
        ? source.getAll("Set-Cookie")
        : [];
    for (const cookie of setCookies) {
      target.append("Set-Cookie", cookie);
    }
    source.forEach((value, name) => {
      if (name.toLowerCase() !== "set-cookie") {
        target.set(name, value);
      }
    });
    return;
  }

  for (const [name, value] of Object.entries(source || {})) {
    if (Array.isArray(value)) {
      value.forEach((entry) => target.append(name, entry));
    } else if (value !== undefined && value !== null) {
      target.set(name, value);
    }
  }
}
