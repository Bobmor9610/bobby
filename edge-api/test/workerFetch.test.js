import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { createWorkerFetchHandler } from "../src/workerFetch.js";
import { json } from "../src/modules/responseHelpers.js";
import { readOperationsListQuery } from "../src/services/operationsReadContract.js";

function createFetchHandler(deps = {}) {
  return createWorkerFetchHandler({
    getRouteHandlerDependencies: () => ({
      json,
      ...deps,
    }),
  });
}

function createKv() {
  const store = new Map();
  return {
    async get(key) {
      return store.get(key) || null;
    },
    async put(key, value) {
      store.set(key, String(value));
    },
    async list({ prefix = "", limit = 100 } = {}) {
      return {
        keys: [...store.keys()]
          .filter((key) => key.startsWith(prefix))
          .sort()
          .slice(0, limit)
          .map((name) => ({ name })),
      };
    },
    store,
  };
}

function createCounterNamespace() {
  const counts = new Map();
  return {
    getByName(name) {
      return {
        async increment(category) {
          const key = `${name}:${category}`;
          const next = Number(counts.get(key) || 0) + 1;
          counts.set(key, next);
          return next;
        },
      };
    },
    count(name, category) {
      return Number(counts.get(`${name}:${category}`) || 0);
    },
  };
}

describe("worker fetch flow", () => {
  it("serves /api/health through matcher, dispatcher, and handlers", async () => {
    const fetchHandler = createFetchHandler();
    const response = await fetchHandler(new Request("https://api.example.test/api/health"), {
      ENVIRONMENT: "development",
      CORS_ALLOWED_ORIGINS: "https://api.example.test",
    });
    const body = await response.json();

    assert.equal(response.status, 200);
    assert.equal(body.message, "ok");
    assert.equal(body.service, "tarkeeb-pro-edge-api");
    assert.match(body.date, /^\d{4}-\d{2}-\d{2}T/);
    assert.equal(response.headers.get("X-Frame-Options"), "DENY");
    assert.match(response.headers.get("X-Request-ID"), /^[0-9a-f-]{36}$/);
    assert.match(response.headers.get("Server-Timing"), /^app;dur=\d+$/);
  });

  it("answers OPTIONS preflight before route dispatch", async () => {
    const fetchHandler = createFetchHandler();
    const response = await fetchHandler(
      new Request("https://api.example.test/api/health", {
        method: "OPTIONS",
        headers: { Origin: "https://app.example.test" },
      }),
      { CORS_ALLOWED_ORIGINS: "https://app.example.test" }
    );

    assert.equal(response.status, 204);
    assert.equal(response.headers.get("Access-Control-Allow-Origin"), "https://app.example.test");
    assert.match(response.headers.get("X-Request-ID"), /^[0-9a-f-]{36}$/);
  });

  it("blocks direct API access in production when the proxy secret is missing or wrong", async () => {
    const fetchHandler = createFetchHandler();
    const response = await fetchHandler(new Request("https://api.example.test/api/orders"), {
      ENVIRONMENT: "production",
      INTERNAL_PROXY_SECRET: "secret",
      JWT_SECRET: "jwt-secret",
    });
    const body = await response.json();

    assert.equal(response.status, 403);
    assert.equal(body.message, "API access must go through the protected application gateway");
  });

  it("allows production API access through the protected gateway", async () => {
    const fetchHandler = createFetchHandler();
    const response = await fetchHandler(
      new Request("https://api.example.test/api/health", {
        headers: { "x-tarkeeb-pro-proxy-secret": "secret" },
      }),
      {
        ENVIRONMENT: "production",
        INTERNAL_PROXY_SECRET: "secret",
        JWT_SECRET: "jwt-secret",
      }
    );

    assert.equal(response.status, 200);
    assert.equal((await response.json()).message, "ok");
  });

  it("blocks API traffic when the global kill switch is disabled", async () => {
    const fetchHandler = createFetchHandler();
    const response = await fetchHandler(new Request("https://api.example.test/api/footer"), {
      ENVIRONMENT: "development",
      APP_ENABLED: "false",
    });
    const body = await response.json();

    assert.equal(response.status, 503);
    assert.deepEqual(body, { message: "Service disabled by kill switch", enabled: false });
  });

  it("keeps technician runtime reachable while the global kill switch is disabled", async () => {
    const fetchHandler = createFetchHandler({
      getTechnicianRuntimeStatus: async (request, env) => json({ enabled: env.APP_ENABLED !== "false" }, 200, request, env),
    });
    const response = await fetchHandler(
      new Request("https://api.example.test/api/technician/runtime", {
        headers: { "x-technician-app-key": "app-key" },
      }),
      {
        ENVIRONMENT: "production",
        APP_ENABLED: "false",
        INTERNAL_PROXY_SECRET: "secret",
        JWT_SECRET: "jwt-secret",
        TECHNICIAN_APP_API_KEY: "app-key",
      }
    );

    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { enabled: false });
  });

  it("keeps the independent Tarkib Pro switch reachable while the website switch is disabled", async () => {
    const fetchHandler = createFetchHandler({
      getTarkibProAppStatus: async (request) => json({ enabled: false, message: "owner switch" }, 200, request, {}),
    });
    const response = await fetchHandler(
      new Request("https://api.example.test/api/tarkib-pro/app-status", {
        method: "POST",
        headers: { "x-tarkeeb-pro-proxy-secret": "secret" },
      }),
      {
        ENVIRONMENT: "production",
        APP_ENABLED: "false",
        INTERNAL_PROXY_SECRET: "secret",
        JWT_SECRET: "jwt-secret",
      }
    );

    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { enabled: false, message: "owner switch" });
  });

  it("returns 429 when the security rate limit denies a request", async () => {
    const fetchHandler = createWorkerFetchHandler({
      createHandlers: () => ({ health: () => Response.json({ ok: true }) }),
      dispatch: async (route, handlers, context) => handlers[route.id](context),
      getRouteHandlerDependencies: () => ({}),
      isTrustedApi: () => true,
      rateLimit: async () => ({ allowed: false, retryAfterSeconds: 45 }),
    });
    const response = await fetchHandler(new Request("https://api.example.test/api/health"), {
      ENVIRONMENT: "development",
    });

    assert.equal(response.status, 429);
    assert.equal(response.headers.get("Retry-After"), "45");
    assert.deepEqual(await response.json(), { message: "Too many requests" });
  });

  it("returns a malformed operations cursor as HTTP 400", async () => {
    const fetchHandler = createWorkerFetchHandler({
      createHandlers: () => ({
        operationsOrdersList: ({ url }) => {
          readOperationsListQuery(url);
          return Response.json({ ok: true });
        },
      }),
      dispatch: async (route, handlers, context) => handlers[route.id](context),
      getRouteHandlerDependencies: () => ({}),
      isEnabled: () => true,
      isProduction: () => false,
      isTrustedApi: () => true,
      rateLimit: async () => ({ allowed: true }),
    });

    const response = await fetchHandler(
      new Request("https://api.example.test/api/operations/orders?cursor=broken"),
      { ENVIRONMENT: "development", DB_PROVIDER: "d1" }
    );

    assert.equal(response.status, 400);
    assert.deepEqual(await response.json(), { message: "Invalid cursor" });
  });

  it("preserves safe search punctuation and rejects wildcard controls at the public boundary", async () => {
    const fetchHandler = createWorkerFetchHandler({
      createHandlers: () => ({
        operationsOrdersList: ({ url }) => Response.json(readOperationsListQuery(url).filters),
      }),
      dispatch: async (route, handlers, context) => handlers[route.id](context),
      getRouteHandlerDependencies: () => ({}),
      isEnabled: () => true,
      isProduction: () => false,
      isTrustedApi: () => true,
      rateLimit: async () => ({ allowed: true }),
    });

    const preserved = await fetchHandler(
      new Request("https://api.example.test/api/operations/orders?search=SO%2C42"),
      { ENVIRONMENT: "development", DB_PROVIDER: "supabase" }
    );
    assert.equal(preserved.status, 200);
    assert.equal((await preserved.json()).search, "SO,42");

    const rejected = await fetchHandler(
      new Request("https://api.example.test/api/operations/orders?search=SO*42"),
      { ENVIRONMENT: "development", DB_PROVIDER: "supabase" }
    );
    assert.equal(rejected.status, 400);
    assert.deepEqual(await rejected.json(), { message: "Invalid search" });
  });

  it("requires a cursor after page one of the effective-date order list", async () => {
    const fetchHandler = createWorkerFetchHandler({
      createHandlers: () => ({
        operationsOrdersList: ({ url }) => {
          readOperationsListQuery(url);
          return Response.json({ ok: true });
        },
      }),
      dispatch: async (route, handlers, context) => handlers[route.id](context),
      getRouteHandlerDependencies: () => ({}),
      isEnabled: () => true,
      isProduction: () => false,
      isTrustedApi: () => true,
      rateLimit: async () => ({ allowed: true }),
    });

    const response = await fetchHandler(
      new Request("https://api.example.test/api/operations/orders?sortBy=scheduledDate&page=2&pageSize=40"),
      { ENVIRONMENT: "development", DB_PROVIDER: "supabase" }
    );

    assert.equal(response.status, 400);
    assert.deepEqual(await response.json(), { message: "Cursor required after page 1 for scheduledDate" });
  });

  it("records monitored incidents for 500 API responses", async () => {
    const kv = createKv();
    const counter = createCounterNamespace();
    const fetchHandler = createWorkerFetchHandler({
      createHandlers: () => ({
        testRoute: () => {
          throw new Error("Supabase read failed");
        },
      }),
      dispatch: async (route, handlers, context) => handlers[route.id](context),
      getRouteHandlerDependencies: () => ({}),
      isTrustedApi: () => true,
      match: () => ({ id: "testRoute" }),
    });

    const response = await fetchHandler(new Request("https://api.example.test/api/test"), {
      ENVIRONMENT: "development",
      LICENSE_KV: kv,
      MONITORING_COUNTER: counter,
    });

    assert.equal(response.status, 500);
    const today = new Date().toISOString().slice(0, 10);
    assert.equal(counter.count(`monitoring:${today}`, "supabase_failed"), 1);
    assert.equal(await kv.get(`monitoring:counter:${today}:supabase_failed`), null);
  });

  it("reports missing production gateway secrets before route dispatch", async () => {
    const fetchHandler = createFetchHandler();
    const response = await fetchHandler(new Request("https://api.example.test/api/health"), {
      ENVIRONMENT: "production",
    });
    const body = await response.json();

    assert.equal(response.status, 500);
    assert.equal(body.message, "Server misconfigured");
    assert.deepEqual(body.missing, ["INTERNAL_PROXY_SECRET", "JWT_SECRET"]);
  });

  it("allows trusted provider sync requests without gateway secrets in production", async () => {
    const fetchHandler = createFetchHandler({
      providerSyncOrders: async (request, env) => json({ ok: true, token: env.SYNC_TOKEN }, 200, request, env),
    });
    const response = await fetchHandler(
      new Request("https://api.example.test/api/provider-sync/orders", {
        method: "POST",
        headers: { Authorization: "Bearer sync-secret" },
      }),
      {
        ENVIRONMENT: "production",
        SYNC_TOKEN: "sync-secret",
      }
    );

    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { ok: true, token: "sync-secret" });
  });

  it("allows only the dedicated VPS token on the automatic assignment service route", async () => {
    const fetchHandler = createFetchHandler({
      runVpsAutomaticAssignment: async (request, env) =>
        json({ ok: true, tokenConfigured: Boolean(env.VPS_AUTOMATION_TOKEN) }, 200, request, env),
    });
    const response = await fetchHandler(
      new Request("https://api.example.test/api/internal/operations/orders/auto-assign", {
        method: "POST",
        headers: { "x-vps-automation-token": "vps-secret" },
      }),
      {
        ENVIRONMENT: "production",
        VPS_AUTOMATION_TOKEN: "vps-secret",
      }
    );

    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { ok: true, tokenConfigured: true });
  });

  it("rejects an invalid VPS automation token before route dispatch", async () => {
    const fetchHandler = createFetchHandler({
      runVpsAutomaticAssignment: async () => {
        throw new Error("must not dispatch");
      },
    });
    const response = await fetchHandler(
      new Request("https://api.example.test/api/internal/operations/orders/auto-assign", {
        method: "POST",
        headers: { "x-vps-automation-token": "wrong" },
      }),
      { ENVIRONMENT: "production", VPS_AUTOMATION_TOKEN: "vps-secret" }
    );

    assert.equal(response.status, 403);
    assert.deepEqual(await response.json(), { message: "Service authentication required" });
  });

  it("rejects a bad VPS token before parsing an invalid assignment cursor", async () => {
    let dispatched = false;
    const fetchHandler = createFetchHandler({
      runVpsAutomaticAssignment: async () => {
        dispatched = true;
        throw new Error("must not dispatch");
      },
    });
    const response = await fetchHandler(
      new Request("https://api.example.test/api/internal/operations/orders/auto-assign", {
        method: "POST",
        headers: { "x-vps-automation-token": "wrong", "Content-Type": "application/json" },
        body: JSON.stringify({ afterOrderId: -1 }),
      }),
      { ENVIRONMENT: "production", VPS_AUTOMATION_TOKEN: "vps-secret" }
    );

    assert.equal(response.status, 403);
    assert.equal(dispatched, false);
  });

  it("routes public settings endpoint with mocked dependency", async () => {
    const fetchHandler = createFetchHandler({
      getFooterSettings: async (request, env) => json({ footer: { ok: true, envName: env.name } }, 200, request, env),
    });
    const response = await fetchHandler(new Request("https://api.example.test/api/footer"), {
      ENVIRONMENT: "development",
      name: "test-env",
    });

    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { footer: { ok: true, envName: "test-env" } });
  });

  it("makes the Supabase context available to route handlers", async () => {
    const supabaseContext = { supabase: {}, supabaseAdmin: {}, authMode: "none" };
    const fetchHandler = createWorkerFetchHandler({
      createHandlers: () => ({}),
      dispatch: async (_route, _handlers, context) =>
        Response.json({ authMode: context.supabaseContext.authMode }),
      getRouteHandlerDependencies: () => ({}),
      isTrustedApi: () => true,
      match: () => ({ id: "test" }),
    });

    const response = await fetchHandler(
      new Request("https://api.example.test/api/test"),
      { ENVIRONMENT: "development" },
      undefined,
      supabaseContext
    );

    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { authMode: "none" });
  });

  it("routes operations summary endpoint with mocked dependency", async () => {
    const fetchHandler = createFetchHandler({
      getOperationsSummary: async (request, env) =>
        json(
          {
            summary: {
              totalOrders: 12,
              activeOrders: 4,
              source: env.DB_PROVIDER || "mock",
            },
          },
          200,
          request,
          env
        ),
    });
    const response = await fetchHandler(new Request("https://api.example.test/api/operations/summary"), {
      ENVIRONMENT: "development",
      DB_PROVIDER: "mock",
    });

    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), {
      summary: {
        totalOrders: 12,
        activeOrders: 4,
        source: "mock",
      },
    });
  });
});
