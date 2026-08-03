import { buildCorsHeaders, buildSecurityHeaders } from "./securityGateway.js";

export async function readJson(request) {
  try {
    return await request.json();
  } catch {
    return {};
  }
}

export function json(data, status = 200, request, env = {}, extraHeaders = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "Content-Type": "application/json",
      ...buildSecurityHeaders(),
      ...buildCorsHeaders(request, env),
      ...extraHeaders,
    },
  });
}
