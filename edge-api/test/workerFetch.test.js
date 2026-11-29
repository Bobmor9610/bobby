import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { createWorkerFetchHandler } from "../src/workerFetch.js";
import { json } from "../src/modules/responseHelpers.js";
import { createAuthRequestHelpers } from "../src/middleware/authRequest.js";
import { signJwt } from "../src/services/authService.js";
import { readAnalyticsQuery, readOperationsListQuery } from "../src/services/operationsReadContract.js";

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
  for (const [label, url, dependency] of [
    ["short operations search", "https://api.example.test/api/operations/orders?search=x", "listServiceOrders"],
    ["invalid operations pagination", "https://api.example.test/api/operations/orders?page=0", "listServiceOrders"],
    ["invalid analytics range", "https://api.example.test/api/operations/analytics?dateFrom=2026-08-01&dateTo=2026-09-30", "getOperationsAnalytics"],
  ]) {
    it(`returns a safe 400 through the real route flow for ${label}`, async () => {
      const parse = dependency === "getOperationsAnalytics" ? readAnalyticsQuery : readOperationsListQuery;
      const fetchHandler = createFetchHandler({
        [dependency]: async (_request, nextUrl) => {
          parse(nextUrl);
          throw new Error("must not continue after validation");
        },
      });
      const response = await fetchHandler(new Request(url), { ENVIRONMENT: "development" });
      const body = await response.json();
      assert.equal(response.status, 400);
      assert.match(body.message, /Invalid/);
      assert.equal("error" in body, false);
      assert.doesNotMatch(JSON.stringify(body), /must not continue|stack|supabase/i);
    });
  }

  for (const [label, status, payload] of [
    ["missing operations session", 401, { message: "Authentication required" }],
    ["wrong operations role", 403, { message: "Operations access required" }],
  ]) {
    it(`preserves ${status} through the real focused operations route for ${label}`, async () => {
      const fetchHandler = createFetchHandler({
        getOperationsReferenceData: async (request, env) => json(payload, status, request, env),
      });
      const response = await fetchHandler(
        new Request("https://api.example.test/api/operations/reference-data"),
        { ENVIRONMENT: "development" }
      );
      assert.equal(response.status, status);
      assert.deepEqual(await response.json(), payload);
    });
  }

  it("answers 401, not 403, when a Bearer token could not be verified", async () => {
    const helpers = createAuthRequestHelpers();
    const fetchHandler = createFetchHandler({
      getOperationsReferenceData: async (request, env) => {
        const user = await helpers.requireRoles(request, env, ["operations_manager"]);
        return user ? json({ ok: true }, 200, request, env) : json({ message: "Operations access required" }, 403, request, env);
      },
    });
    const response = await fetchHandler(
      new Request("https://api.example.test/api/operations/reference-data", { headers: { Authorization: "Bearer expired.or.junk" } }),
      { ENVIRONMENT: "development", JWT_SECRET: "test-secret" }
    );
    assert.equal(response.status, 401);
    assert.equal(response.headers.get("X-Auth-Invalidated"), null);
  });

  it("keeps 403 for a verified Bearer token with the wrong role", async () => {
    const helpers = createAuthRequestHelpers();
    const token = await signJwt({ sub: 7, email: "tech@example.com", role: "technician", workspaceRoles: ["technician"] }, "test-secret");
    const fetchHandler = createFetchHandler({
      getOperationsReferenceData: async (request, env) => {
        const user = await helpers.requireRoles(request, env, ["operations_manager"]);
        return user ? json({ ok: true }, 200, request, env) : json({ message: "Operations access required" }, 403, request, env);
      },
    });
    const response = await fetchHandler(
      new Request("https://api.example.test/api/operations/reference-data", { headers: { Authorization: `Bearer ${token}` } }),
      { ENVIRONMENT: "development", JWT_SECRET: "test-secret" }
    );
    assert.equal(response.status, 403);
  });

  it("keeps 403 for a request without any Bearer token", async () => {
    const helpers = createAuthRequestHelpers();
    const fetchHandler = createFetchHandler({
      getOperationsReferenceData: async (request, env) => {
        const user = await helpers.requireRoles(request, env, ["operations_manager"]);
        return user ? json({ ok: true }, 200, request, env) : json({ message: "Operations access required" }, 403, request, env);
      },
    });
    const response = await fetchHandler(
      new Request("https://api.example.test/api/operations/reference-data"),
      { ENVIRONMENT: "development", JWT_SECRET: "test-secret" }
    );
    assert.equal(response.status, 403);
  });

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

  it("serves the daily report through matcher, dispatcher, and handlers", async () => {
    const fetchHandler = createFetchHandler({
      getDailyOperationsReport: async (request, url, env) => json({
        operationalDate: url.searchParams.get("date"),
        summary: { total: 2 },
      }, 200, request, env),
    });
    const response = await fetchHandler(
      new Request("https://api.example.test/api/operations/daily-report?date=2026-08-29"),
      { ENVIRONMENT: "development" }
    );
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), {
      operationalDate: "2026-08-29",
      summary: { total: 2 },
    });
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

it('maps only known archive database conflicts to a safe 409',async()=>{
 for(const code of ['ORDER_ARCHIVE_READ_ONLY','ORDER_ARCHIVE_COMMAND_REQUIRED','ORDER_ARCHIVE_DELETE_REFUSED','ORDER_ARCHIVE_TERMINAL_REQUIRED']){
  const fetchHandler=createWorkerFetchHandler({createHandlers:()=>({test:()=>{throw Object.assign(new Error('Supabase service_orders read failed: '+code),{code:'PT409'});}}),dispatch:async(route,handlers)=>handlers[route.id](),getRouteHandlerDependencies:()=>({}),isTrustedApi:()=>true,match:()=>({id:'test'})});
  const response=await fetchHandler(new Request('https://api.example.test/api/test'),{ENVIRONMENT:'development'});
  assert.equal(response.status,409);assert.equal((await response.json()).code,code);
 }
});
