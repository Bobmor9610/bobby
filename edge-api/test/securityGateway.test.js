import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  buildCorsHeaders,
  buildSecurityHeaders,
  constantTimeEqual,
  enforceSecurityRateLimit,
  getAllowedOrigins,
  isApplicationEnabled,
  isProductionRuntime,
  isTrustedApiRequest,
} from "../src/modules/securityGateway.js";

describe("security gateway helpers", () => {
  it("detects production runtime from environment markers", () => {
    assert.equal(isProductionRuntime({ ENVIRONMENT: "production" }), true);
    assert.equal(isProductionRuntime({ NODE_ENV: "production" }), true);
    assert.equal(isProductionRuntime({ SUPABASE_API_MODE: "production" }), true);
    assert.equal(isProductionRuntime({ CF_PAGES_BRANCH: "production" }), true);
    assert.equal(isProductionRuntime({ ENVIRONMENT: "staging" }), false);
  });

  it("requires the internal proxy secret in production and validates it when configured", () => {
    const request = new Request("https://api.example.test/api/orders");
    const trustedRequest = new Request("https://api.example.test/api/orders", {
      headers: { "x-tarkeeb-pro-proxy-secret": "secret" },
    });

    assert.equal(isTrustedApiRequest(request, { ENVIRONMENT: "production" }), false);
    assert.equal(isTrustedApiRequest(trustedRequest, { ENVIRONMENT: "production", INTERNAL_PROXY_SECRET: "secret" }), true);
    assert.equal(isTrustedApiRequest(request, { ENVIRONMENT: "development" }), true);
    assert.equal(isTrustedApiRequest(request, { ENVIRONMENT: "development", INTERNAL_PROXY_SECRET: "secret" }), true);
  });

  it("allows public health checks in production", () => {
    const request = new Request("https://api.example.test/api/health");

    assert.equal(isTrustedApiRequest(request, { ENVIRONMENT: "production" }), true);
  });

  it("always allows preflight requests", () => {
    const request = new Request("https://api.example.test/api/health", { method: "OPTIONS" });

    assert.equal(isTrustedApiRequest(request, { ENVIRONMENT: "production" }), true);
  });

  it("allows provider sync endpoint in production with a valid sync token", () => {
    const bearerRequest = new Request("https://api.example.test/api/provider-sync/orders", {
      method: "POST",
      headers: { Authorization: "Bearer sync-secret" },
    });
    const headerRequest = new Request("https://api.example.test/api/provider-sync/orders", {
      method: "POST",
      headers: { "X-Provider-Sync-Token": "sync-secret" },
    });
    const wrongRequest = new Request("https://api.example.test/api/provider-sync/orders", {
      method: "POST",
      headers: { Authorization: "Bearer wrong" },
    });

    assert.equal(isTrustedApiRequest(bearerRequest, { ENVIRONMENT: "production", SYNC_TOKEN: "sync-secret" }), true);
    assert.equal(isTrustedApiRequest(headerRequest, { ENVIRONMENT: "production", SYNC_TOKEN: "sync-secret" }), true);
    assert.equal(isTrustedApiRequest(wrongRequest, { ENVIRONMENT: "production", SYNC_TOKEN: "sync-secret" }), false);
  });

  it("allows technician app endpoints in production with a valid app key", () => {
    const trustedRequest = new Request("https://api.example.test/api/technician/work-orders/52216241355", {
      headers: { "x-technician-app-key": "app-secret" },
    });
    const wrongRequest = new Request("https://api.example.test/api/technician/work-orders/52216241355", {
      headers: { "x-technician-app-key": "wrong" },
    });

    assert.equal(
      isTrustedApiRequest(trustedRequest, { ENVIRONMENT: "production", TECHNICIAN_APP_API_KEY: "app-secret" }),
      true
    );
    assert.equal(
      isTrustedApiRequest(wrongRequest, { ENVIRONMENT: "production", TECHNICIAN_APP_API_KEY: "app-secret" }),
      false
    );
  });

  it("allows technician mobile login and assigned orders with a valid app key", () => {
    const env = { ENVIRONMENT: "production", TECHNICIAN_APP_API_KEY: "app-secret" };
    const loginRequest = new Request("https://api.example.test/api/auth/login", {
      method: "POST",
      headers: {
        "x-technician-app-key": "app-secret",
        "x-workspace-role": "technician",
      },
    });
    const ordersRequest = new Request("https://api.example.test/api/operations/technician/orders", {
      headers: { "x-technician-app-key": "app-secret" },
    });
    const photoUploadRequest = new Request("https://api.example.test/api/technician/work-orders/52216241355/installation-photos", {
      method: "POST",
      headers: { "x-technician-app-key": "app-secret" },
    });
    const adminLoginRequest = new Request("https://api.example.test/api/auth/login", {
      method: "POST",
      headers: {
        "x-technician-app-key": "app-secret",
        "x-workspace-role": "admin",
      },
    });
    const browserLoginRequest = new Request("https://api.example.test/api/auth/browser/login", {
      method: "POST",
      headers: {
        "x-technician-app-key": "app-secret",
        "x-workspace-role": "technician",
      },
    });

    assert.equal(isTrustedApiRequest(loginRequest, env), true);
    assert.equal(isTrustedApiRequest(ordersRequest, env), true);
    assert.equal(isTrustedApiRequest(photoUploadRequest, env), true);
    assert.equal(isTrustedApiRequest(adminLoginRequest, env), false);
    assert.equal(isTrustedApiRequest(browserLoginRequest, env), false);
  });

  it("requires an app key for the Kumeeltech app status endpoint", () => {
    const env = {
      ENVIRONMENT: "production",
      INTERNAL_PROXY_SECRET: "proxy-secret",
      TECHNICIAN_APP_API_KEY: "app-secret",
    };
    const trustedRequest = new Request("https://api.example.test/api/kumeeltech/app-status", {
      headers: { "x-technician-app-key": "app-secret" },
    });
    const proxyOnlyRequest = new Request("https://api.example.test/api/kumeeltech/app-status", {
      headers: { "x-tarkeeb-pro-proxy-secret": "proxy-secret" },
    });

    assert.equal(isTrustedApiRequest(trustedRequest, env), true);
    assert.equal(isTrustedApiRequest(proxyOnlyRequest, env), false);
  });

  it("accepts Tarkib Pro runtime checks only through the trusted site proxy", () => {
    const env = { ENVIRONMENT: "production", INTERNAL_PROXY_SECRET: "proxy-secret" };
    const directRequest = new Request("https://api.example.test/api/tarkib-pro/app-status", { method: "POST" });
    const proxyRequest = new Request("https://api.example.test/api/tarkib-pro/app-status", {
      method: "POST",
      headers: { "x-tarkeeb-pro-proxy-secret": "proxy-secret" },
    });

    assert.equal(isTrustedApiRequest(directRequest, env), false);
    assert.equal(isTrustedApiRequest(proxyRequest, env), true);
  });

  it("reads the global application kill switch from APP_ENABLED", () => {
    assert.equal(isApplicationEnabled({ APP_ENABLED: "true" }), true);
    assert.equal(isApplicationEnabled({ APP_ENABLED: "false" }), false);
    assert.equal(isApplicationEnabled({}), true);
  });

  it("uses the Cloudflare auth limiter before the KV fallback", async () => {
    const keys = [];
    let calls = 0;
    const limiter = {
      async limit({ key }) {
        keys.push(key);
        calls += 1;
        return { success: calls <= 2 };
      },
    };
    const request = new Request("https://api.example.test/api/auth/login", {
      method: "POST",
      headers: { "CF-Connecting-IP": "10.0.0.1" },
    });

    assert.deepEqual(await enforceSecurityRateLimit(request, { AUTH_RATE_LIMITER: limiter }), { allowed: true });
    assert.deepEqual(await enforceSecurityRateLimit(request, { AUTH_RATE_LIMITER: limiter }), { allowed: true });
    assert.deepEqual(await enforceSecurityRateLimit(request, { AUTH_RATE_LIMITER: limiter }), {
      allowed: false,
      retryAfterSeconds: 60,
    });
    assert.deepEqual(keys, ["auth:ip:10.0.0.1", "auth:ip:10.0.0.1", "auth:ip:10.0.0.1"]);
  });

  it("applies the auth limiter to native mobile session routes", async () => {
    let authCalls = 0;
    let apiCalls = 0;
    const request = new Request("https://api.example.test/api/mobile/auth/refresh", {
      method: "POST",
      headers: { "CF-Connecting-IP": "10.0.0.2" },
    });
    const env = {
      AUTH_RATE_LIMITER: { limit: async () => { authCalls += 1; return { success: true }; } },
      API_RATE_LIMITER: { limit: async () => { apiCalls += 1; return { success: true }; } },
    };

    assert.deepEqual(await enforceSecurityRateLimit(request, env), { allowed: true });
    assert.equal(authCalls, 1);
    assert.equal(apiCalls, 0);
  });

  it("applies the upload limiter to technician refund proof uploads only", async () => {
    const hits = { upload: 0, technician: 0 };
    const env = {
      EXCEL_RATE_LIMITER: { limit: async () => { hits.upload += 1; return { success: true }; } },
      TECHNICIAN_RATE_LIMITER: { limit: async () => { hits.technician += 1; return { success: true }; } },
    };
    const proof = new Request("https://api.example.test/api/technician/aw-refunds/9/proof", { method: "POST", headers: { "CF-Connecting-IP": "10.0.0.3" } });
    assert.deepEqual(await enforceSecurityRateLimit(proof, env), { allowed: true });
    assert.deepEqual(hits, { upload: 1, technician: 0 });
    const collect = new Request("https://api.example.test/api/technician/aw-requests/9/collections", { method: "POST", headers: { "CF-Connecting-IP": "10.0.0.3" } });
    assert.deepEqual(await enforceSecurityRateLimit(collect, env), { allowed: true });
    assert.deepEqual(hits, { upload: 1, technician: 1 });
  });

  it("uses configured limits only for the KV development fallback", async () => {
    const store = new Map();
    const kv = {
      get: async (key) => store.get(key),
      put: async (key, value) => store.set(key, value),
    };
    const request = new Request("https://api.example.test/api/auth/login", {
      method: "POST",
      headers: { "CF-Connecting-IP": "10.0.0.1" },
    });

    for (let index = 0; index < 3; index += 1) {
      assert.deepEqual(await enforceSecurityRateLimit(request, { LICENSE_KV: kv, RATE_LIMIT_AUTH: "3" }), { allowed: true });
    }

    assert.deepEqual(await enforceSecurityRateLimit(request, { LICENSE_KV: kv, RATE_LIMIT_AUTH: "3" }), {
      allowed: false,
      retryAfterSeconds: 60,
    });
  });

  it("uses a session identity for API reads so shared office IPs do not share one bucket", async () => {
    const keys = [];
    const limiter = {
      async limit({ key }) {
        keys.push(key);
        return { success: true };
      },
    };
    const first = new Request("https://api.example.test/api/operations/orders", {
      headers: { Authorization: "Bearer user-session", "CF-Connecting-IP": "10.0.0.1" },
    });
    const second = new Request("https://api.example.test/api/operations/orders", {
      headers: { Authorization: "Bearer user-session", "CF-Connecting-IP": "10.0.0.2" },
    });

    assert.deepEqual(await enforceSecurityRateLimit(first, { API_RATE_LIMITER: limiter }), { allowed: true });
    assert.deepEqual(await enforceSecurityRateLimit(second, { API_RATE_LIMITER: limiter }), { allowed: true });
    assert.equal(keys.length, 2);
    assert.equal(keys[0], keys[1]);
    assert.match(keys[0], /^api:actor:[0-9a-f]{32}$/);
  });

  it("routes Excel uploads to their dedicated limiter", async () => {
    let excelCalls = 0;
    let apiCalls = 0;
    const request = new Request("https://api.example.test/api/operations/excel-import/preview-upload", {
      method: "POST",
      headers: { Authorization: "Bearer user-session" },
    });
    const env = {
      EXCEL_RATE_LIMITER: { limit: async () => { excelCalls += 1; return { success: true }; } },
      API_RATE_LIMITER: { limit: async () => { apiCalls += 1; return { success: true }; } },
    };

    assert.deepEqual(await enforceSecurityRateLimit(request, env), { allowed: true });
    assert.equal(excelCalls, 1);
    assert.equal(apiCalls, 0);
  });

  it("routes only dynamic project school preview uploads to the Excel limiter", async () => {
    let excelCalls = 0;
    let apiCalls = 0;
    const env = {
      EXCEL_RATE_LIMITER: { limit: async () => { excelCalls += 1; return { success: true }; } },
      API_RATE_LIMITER: { limit: async () => { apiCalls += 1; return { success: true }; } },
    };

    await enforceSecurityRateLimit(
      new Request("https://api.example.test/api/projects/47/site-imports/preview", { method: "POST" }),
      env,
    );
    await enforceSecurityRateLimit(
      new Request("https://api.example.test/api/projects/47/site-imports/commit", { method: "POST" }),
      env,
    );
    await enforceSecurityRateLimit(
      new Request("https://api.example.test/api/projects/47/sites"),
      env,
    );

    assert.equal(excelCalls, 1);
    assert.equal(apiCalls, 2);
  });

  it("routes the customer installation report xlsx export to the Excel limiter", async () => {
    let excelCalls = 0;
    let apiCalls = 0;
    const env = {
      EXCEL_RATE_LIMITER: { limit: async () => { excelCalls += 1; return { success: true }; } },
      API_RATE_LIMITER: { limit: async () => { apiCalls += 1; return { success: true }; } },
    };

    await enforceSecurityRateLimit(
      new Request("https://api.example.test/api/customer/projects/47/installation-report.xlsx"),
      env,
    );
    await enforceSecurityRateLimit(
      new Request("https://api.example.test/api/customer/projects/47/installation-report"),
      env,
    );

    assert.equal(excelCalls, 1);
    assert.equal(apiCalls, 1);
  });

  it("routes customer school photo submissions to the bounded upload limiter", async () => {
    let uploadCalls = 0;
    let apiCalls = 0;
    const env = {
      EXCEL_RATE_LIMITER: { limit: async () => { uploadCalls += 1; return { success: true }; } },
      API_RATE_LIMITER: { limit: async () => { apiCalls += 1; return { success: true }; } },
    };

    await enforceSecurityRateLimit(
      new Request("https://api.example.test/api/customer/projects/47/schools/88/submissions", {
        method: "POST",
        headers: { Authorization: "Bearer customer-session" },
      }),
      env,
    );
    await enforceSecurityRateLimit(
      new Request("https://api.example.test/api/customer/projects/47/schools/88/submissions"),
      env,
    );

    assert.equal(uploadCalls, 1);
    assert.equal(apiCalls, 1);
  });


  it("compares provider sync tokens without accepting empty values", () => {
    assert.equal(constantTimeEqual("sync-secret", "sync-secret"), true);
    assert.equal(constantTimeEqual("sync-secret", "wrong"), false);
    assert.equal(constantTimeEqual("", ""), false);
  });

  it("builds CORS headers from configured and default origins", () => {
    const request = new Request("https://api.example.test/api/health", {
      headers: {
        Origin: "https://app.example.test",
        "Access-Control-Request-Headers": "X-Custom-Header, Authorization",
      },
    });
    const headers = buildCorsHeaders(request, { CORS_ALLOWED_ORIGINS: "https://app.example.test" });

    assert.equal(headers["Access-Control-Allow-Origin"], "https://app.example.test");
    assert.equal(headers["Access-Control-Allow-Credentials"], "true");
    assert.match(headers["Access-Control-Allow-Headers"], /X-Custom-Header/);
    assert.match(headers["Access-Control-Allow-Headers"], /X-Provider-Sync-Token/);
    assert.match(headers["Access-Control-Allow-Headers"], /X-Technician-App-Key/);
    assert.match(headers["Access-Control-Allow-Headers"], /x-tarkeeb-pro-proxy-secret/);
    assert.equal(getAllowedOrigins({ CORS_ALLOWED_ORIGINS: "https://app.example.test" })[0], "https://app.example.test");
  });

  it("does not expose development origins or echo untrusted origins in production", () => {
    const request = new Request("https://api.example.test/api/health", {
      headers: {
        Origin: "https://evil.example",
      },
    });
    const env = {
      ENVIRONMENT: "production",
      CORS_ALLOWED_ORIGINS: "http://localhost:3000,http://127.0.0.1:3000,https://app.example.test",
    };
    const headers = buildCorsHeaders(request, env);

    assert.equal(headers["Access-Control-Allow-Origin"], undefined);
    assert.deepEqual(getAllowedOrigins(env), ["https://app.example.test"]);
  });

  it("returns no-store security headers for API responses", () => {
    const headers = buildSecurityHeaders();

    assert.equal(headers["X-Frame-Options"], "DENY");
    assert.equal(headers["X-Content-Type-Options"], "nosniff");
    assert.equal(headers["Cache-Control"], "private, no-store, no-cache, must-revalidate");
  });
});
