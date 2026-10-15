/**
 * Developed by [Kumeel Taher Al Nahab / كميل طاهر ال نهاب]
 * For Professional Customer Care
 */
const FILE_EXTENSION_REGEX = /\.[a-zA-Z0-9]+$/;
const INTERNAL_PROXY_HEADER = "X-Tarkeeb-Pro-Internal";
const INTERNAL_PROXY_SECRET_HEADER = "X-Tarkeeb-Pro-Proxy-Secret";
const EXCEL_UPLOAD_PATHS = new Set([
  "/api/operations/excel-import/preview-upload",
  "/api/operations/excel-import/upload",
]);
const LEGACY_BEARER_AUTH_PATHS = new Set([
  "/api/auth/login",
  "/api/auth/register",
]);

const worker = {
  async fetch(request, env) {
    try {
      const url = new URL(request.url);

      if (url.pathname.startsWith("/api/")) {
        return withSecurityHeaders(await proxyApiRequest(request, env), request);
      }

      // During a domain transition, legacy hosts keep serving /api/* for
      // webhooks and non-browser clients while browsers move to the canonical origin.
      const canonicalRedirect = buildLegacyHostRedirect(url, env);
      if (canonicalRedirect) {
        return withSecurityHeaders(Response.redirect(canonicalRedirect, 308), request);
      }

      if (url.pathname.endsWith(".map")) {
        return withSecurityHeaders(textResponse("Not found.", 404), request);
      }

      if (shouldRecoverSpaNavigation(request, url)) {
        return withSecurityHeaders(
          Response.redirect(new URL(url.pathname || "/", url.origin).toString(), 303),
          request
        );
      }

      const isDocumentRequest = isSpaNavigationRequest(request, url);

      if (isDocumentRequest) {
        const indexRequest = createSpaIndexRequest(request, url);
        const indexResponse = await fetchAsset(indexRequest, env);
        if (indexResponse.status !== 404) {
          return withSecurityHeaders(indexResponse, request);
        }

        return withSecurityHeaders(textResponse("Frontend index asset is not available.", 503), request);
      }

      const assetResponse = await fetchAsset(request, env);
      if (assetResponse.status !== 404) {
        return withSecurityHeaders(assetResponse, request);
      }

      if (!isDocumentRequest) {
        return withSecurityHeaders(assetResponse, request);
      }

      const indexRequest = createSpaIndexRequest(request, url);
      return withSecurityHeaders(await fetchAsset(indexRequest, env), request);
    } catch (error) {
      console.error("Frontend worker request failed", {
        method: request.method,
        url: request.url,
        error: error?.message || String(error),
      });
      return withSecurityHeaders(workerErrorResponse(error), request);
    }
  },
};

export default worker;

function buildLegacyHostRedirect(url, env) {
  const canonicalOrigin = String(env.CANONICAL_ORIGIN || "").trim();
  const legacyHosts = String(env.LEGACY_REDIRECT_HOSTS || "")
    .split(",")
    .map((host) => host.trim().toLowerCase())
    .filter(Boolean);
  if (!canonicalOrigin || !legacyHosts.includes(url.hostname.toLowerCase())) {
    return null;
  }
  return new URL(`${url.pathname}${url.search}`, canonicalOrigin).toString();
}

function createSpaIndexRequest(request, url) {
  const indexUrl = new URL("/index.html", url.origin);
  const headers = new Headers();
  for (const name of ["Accept", "Accept-Language", "Cache-Control", "If-None-Match", "If-Modified-Since"]) {
    const value = request.headers.get(name);
    if (value) {
      headers.set(name, value);
    }
  }
  return new Request(indexUrl.toString(), {
    method: "GET",
    headers,
  });
}

async function proxyApiRequest(request, env) {
  const incomingUrl = new URL(request.url);
  if (LEGACY_BEARER_AUTH_PATHS.has(incomingUrl.pathname)) {
    return jsonResponse(
      {
        message: "Browser clients must use the cookie-only authentication contract.",
        code: "browser_cookie_auth_required",
      },
      403
    );
  }

  const excelUploadOrigin = String(env.EXCEL_UPLOAD_ORIGIN || "").trim();
  const isExcelUploadRequest = EXCEL_UPLOAD_PATHS.has(incomingUrl.pathname);
  let serviceBindingResponse = null;

  if (isExcelUploadRequest) {
    const uploadOrigin = excelUploadOrigin || String(env.API_FALLBACK_ORIGIN || "https://api.trkeebpro.app").trim();
    if (uploadOrigin) {
      try {
        const uploadUrl = new URL(`${incomingUrl.pathname}${incomingUrl.search}`, uploadOrigin);
        const uploadResponse = await fetch(createOriginProxyRequest(request, uploadUrl.toString(), env, true));
        const location = String(uploadResponse.headers.get("Location") || "").toLowerCase();
        const authenticate = String(uploadResponse.headers.get("WWW-Authenticate") || "").toLowerCase();
        const isAccessRedirect =
          [301, 302, 303, 307, 308].includes(Number(uploadResponse.status || 0)) &&
          (location.includes("cloudflareaccess.com") || authenticate.includes("cloudflare-access"));
        if (!isAccessRedirect && uploadResponse.status < 500) {
          return uploadResponse;
        }
        console.warn("Excel upload origin was not usable", {
          url: request.url,
          uploadOrigin,
          status: uploadResponse.status,
          accessRedirect: isAccessRedirect,
        });
      } catch (error) {
        console.error("Excel upload origin proxy failed", {
          url: request.url,
          uploadOrigin,
          error: error?.message || String(error),
        });
      }
    }

    return jsonResponse(
      {
        message: "Excel upload API is temporarily unavailable through the frontend gateway.",
        code: "excel_upload_gateway_unavailable",
      },
      503
    );
  }

  if (env.EDGE_API) {
    try {
      const serviceResponse = await env.EDGE_API.fetch(createServiceBindingRequest(request, env, incomingUrl));
      const isChallenge = serviceResponse.headers.get("cf-mitigated") === "challenge";
      if (!isChallenge && serviceResponse.status < 500) {
        return serviceResponse;
      }

      if (!isChallenge) {
        serviceBindingResponse = serviceResponse;
      }

      console.warn("Service binding API response was not usable", {
        url: request.url,
        status: serviceResponse.status,
        challenge: isChallenge,
      });
    } catch (error) {
      console.error("Service binding proxy failed", {
        url: request.url,
        error: error?.message || String(error),
      });
    }
  }

  return serviceBindingResponse || textResponse("API service binding is temporarily unavailable.", 502);
}

function createServiceBindingRequest(request, env, incomingUrl) {
  const apiOrigin = env.API_ORIGIN || "https://edge-api.internal";
  const serviceUrl = new URL(`${incomingUrl.pathname}${incomingUrl.search}`, apiOrigin);
  return createProxiedRequest(request, serviceUrl.toString(), env, canRequestHaveBody(request.method) ? request.clone().body : undefined);
}

function createOriginProxyRequest(request, url, env, includeBody) {
  return createProxiedRequest(request, url, env, includeBody && canRequestHaveBody(request.method) ? request.clone().body : undefined);
}

function createProxiedRequest(request, url, env, requestBody) {
  const headers = buildUpstreamHeaders(request, env);
  const internalProxySecret = String(env.INTERNAL_PROXY_SECRET || "").trim();
  if (internalProxySecret) {
    headers.set(INTERNAL_PROXY_SECRET_HEADER, internalProxySecret);
  }

  return new Request(url, {
    method: request.method,
    headers,
    body: canRequestHaveBody(request.method) ? requestBody : undefined,
    ...(requestBody ? { duplex: "half" } : {}),
    redirect: "manual",
  });
}

function buildUpstreamHeaders(request, env) {
  const headers = new Headers();
  const headerNamesToForward = [
    "Accept",
    "Accept-Language",
    "Authorization",
    "Content-Type",
    "Cookie",
    "Idempotency-Key",
    "Origin",
    "Referer",
    "User-Agent",
    "X-Workspace-Role",
    "X-Technician-App-Key",
    "X-Hub-Signature-256",
    "X-Hub-Signature",
  ];

  for (const name of headerNamesToForward) {
    const value = request.headers.get(name);
    if (value) {
      headers.set(name, value);
    }
  }

  headers.set(INTERNAL_PROXY_HEADER, "1");

  const forwardedFor = request.headers.get("CF-Connecting-IP");
  if (forwardedFor) {
    headers.set("X-Forwarded-For", forwardedFor);
  }

  const forwardedProto = request.headers.get("X-Forwarded-Proto");
  if (forwardedProto) {
    headers.set("X-Forwarded-Proto", forwardedProto);
  }

  const originalHost = request.headers.get("Host");
  if (originalHost) {
    headers.set("X-Forwarded-Host", originalHost);
  }

  const rayId = request.headers.get("CF-Ray");
  if (rayId) {
    headers.set("X-Cloudflare-Ray", rayId);
  }

  return headers;
}

function canRequestHaveBody(method) {
  return !["GET", "HEAD"].includes(String(method || "").toUpperCase());
}

function isProtectedWorkspaceApiPath(pathname = "") {
  return (
    pathname.startsWith("/api/admin") ||
    pathname.startsWith("/api/operations") ||
    pathname.startsWith("/api/customer-service")
  );
}

function shouldRecoverSpaNavigation(request, url) {
  const method = String(request.method || "").toUpperCase();
  if (["GET", "HEAD", "OPTIONS"].includes(method)) {
    return false;
  }

  return !FILE_EXTENSION_REGEX.test(url.pathname || "");
}

function isSpaNavigationRequest(request, url) {
  const method = String(request.method || "").toUpperCase();
  return (
    ["GET", "HEAD"].includes(method) &&
    !FILE_EXTENSION_REGEX.test(url.pathname)
  );
}

async function fetchAsset(request, env) {
  if (!env.ASSETS?.fetch) {
    return textResponse("Static assets binding is not available.", 503);
  }

  try {
    return await env.ASSETS.fetch(request);
  } catch (error) {
    console.error("Asset fetch failed", {
      url: request.url,
      error: error?.message || String(error),
    });
    return textResponse("Static assets are temporarily unavailable.", 503);
  }
}

function withSecurityHeaders(response, request) {
  const headers = new Headers(response.headers);
  const url = new URL(request.url);
  const pathname = url.pathname;
  const isHtml =
    headers.get("content-type")?.includes("text/html") ||
    (request.method === "GET" &&
      request.headers.get("Accept")?.includes("text/html") &&
      !FILE_EXTENSION_REGEX.test(url.pathname));
  const isApiRequest = pathname.startsWith("/api/");
  const isServiceWorker = pathname === "/service-worker.js";
  const isStaticAsset = pathname.startsWith("/static/") || FILE_EXTENSION_REGEX.test(pathname);
  const isFingerprintedAsset = /\/static\/.+\.[0-9a-f]{8,}\./i.test(pathname);

  headers.set("Strict-Transport-Security", "max-age=31536000; includeSubDomains; preload");
  headers.set("X-Frame-Options", "DENY");
  headers.set("X-Content-Type-Options", "nosniff");
  headers.set("Referrer-Policy", "no-referrer");
  headers.set("Permissions-Policy", "camera=(), geolocation=(), microphone=(), payment=(), usb=()");
  headers.set("Cross-Origin-Opener-Policy", "same-origin");
  headers.set("Origin-Agent-Cluster", "?1");
  headers.set("Cross-Origin-Resource-Policy", "same-origin");
  headers.set("X-Permitted-Cross-Domain-Policies", "none");
  headers.set("X-Robots-Tag", "noindex, nofollow, noarchive");

  if (isHtml) {
    headers.set("Content-Type", headers.get("Content-Type") || "text/html; charset=utf-8");
    headers.set("Content-Security-Policy", buildContentSecurityPolicy(createCspNonce()));
  }

  if (isHtml || isApiRequest) {
    headers.set("Vary", appendVary(headers.get("Vary"), "Cookie"));
  }

  if (isHtml || isApiRequest || isServiceWorker) {
    headers.set("Cache-Control", "private, no-store, no-cache, must-revalidate");
    headers.set("Pragma", "no-cache");
    headers.set("Expires", "0");
  } else if (isFingerprintedAsset) {
    headers.set("Cache-Control", "public, max-age=31536000, immutable");
    headers.delete("Pragma");
    headers.delete("Expires");
  } else if (isStaticAsset) {
    headers.set("Cache-Control", "public, max-age=3600");
    headers.delete("Pragma");
    headers.delete("Expires");
  }

  if (isHtml && pathname === "/login") {
    headers.set("Clear-Site-Data", "\"cache\", \"storage\"");
  }

  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}

function buildContentSecurityPolicy(nonce) {
  // Cloudflare Precursor/Javascript Detections parses a nonce from the response
  // CSP and applies it to the inline bootstrap it injects after this Worker.
  // Keep the nonce unique per no-store HTML response; never fall back to
  // 'unsafe-inline' or a hash because the injected bootstrap is dynamic.
  const directives = [
    "default-src 'self'",
    "base-uri 'self'",
    "object-src 'none'",
    "frame-ancestors 'none'",
    "form-action 'self'",
    "img-src 'self' data: blob: https:",
    "font-src 'self' data: https://fonts.gstatic.com",
    "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
    `script-src 'self' 'nonce-${nonce}' https://static.cloudflareinsights.com`,
    "script-src-attr 'none'",
    "connect-src 'self'",
    "worker-src 'self' blob:",
    "manifest-src 'self'",
    "upgrade-insecure-requests",
  ];

  return directives.join("; ");
}

function createCspNonce() {
  const bytes = crypto.getRandomValues(new Uint8Array(18));
  return btoa(String.fromCharCode(...bytes));
}

function appendVary(currentValue, nextValue) {
  const existing = String(currentValue || "")
    .split(",")
    .map((part) => part.trim())
    .filter(Boolean);

  if (existing.includes(nextValue)) {
    return existing.join(", ");
  }

  return [...existing, nextValue].join(", ");
}

function workerErrorResponse(error) {
  return textResponse(error?.message || "Unhandled worker error.", 500);
}

function textResponse(message, status) {
  return new Response(message, {
    status,
    headers: {
      "Content-Type": "text/plain; charset=utf-8",
      "Cache-Control": "private, no-store, no-cache, must-revalidate",
      "X-Content-Type-Options": "nosniff",
    },
  });
}

function jsonResponse(payload, status) {
  return new Response(JSON.stringify(payload || {}), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "private, no-store, no-cache, must-revalidate",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
