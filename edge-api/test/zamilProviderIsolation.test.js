import {fixtureCaptureRpc} from './helpers/zamilCaptureFixture.js';
import assert from "node:assert/strict";
import { afterEach, describe, it } from "node:test";
import { assertRunnerProviderIsolation } from "../../scripts/zamil-sync-policy.mjs";
import {
  createMemorySimulatorStore,
  createZamilClosureSimulator,
  ZAMIL_SIMULATOR_OTP,
  ZAMIL_SIMULATOR_WORK_ORDERS,
} from "../../workers/zamil-simulator-staging/src/simulator.js";
import { createServiceOrdersService } from "../src/services/ordersService.js";
import {
  findStagingProviderIsolationViolations,
  resolveZamilProviderTarget,
  ZAMIL_SIMULATOR_ORIGIN,
} from "../src/services/zamilProviderTarget.js";
import { requestZamilWithEnv } from "../src/services/zamilTechnicianService.js";

const realFetch = globalThis.fetch;
const LIVE = "https://api.zamilac.com/api";
const binding = (fetchImpl = async () => new Response("{}")) => ({ fetch: fetchImpl });
const STAGING = { ENVIRONMENT: "staging", SUPABASE_API_MODE: "staging" };
const LIVE_CREDENTIALS = { ZAMIL_BEARER_TOKEN: "synthetic-real", ZAMIL_AUTH_PUBLIC: "synthetic-real", ZAMIL_LOGIN_EMAIL: "x@y.z", ZAMIL_LOGIN_PASSWORD: "synthetic-real" };

describe("Zamil provider target", () => {
  afterEach(() => { globalThis.fetch = realFetch; });

  it("keeps Production and unmarked runtimes on the live host and ignores simulator settings", async () => {
    const seen = [];
    const liveFetch = async (url, init) => { seen.push([url, init?.method]); return new Response("{}"); };
    for (const env of [
      { SUPABASE_API_MODE: "production", ZAMIL_SIMULATOR: binding() },
      { ENVIRONMENT: "production", ZAMIL_API_BASE_URL: "http://127.0.0.1:4318" },
      {},
    ]) {
      const target = resolveZamilProviderTarget(env, liveFetch);
      assert.equal(target.baseUrl, LIVE);
      assert.equal(target.simulated, false);
      // Delegates to the live fetch (called unbound), never to the simulator binding.
      await target.fetch(`${LIVE}/x`, { method: "GET" });
      assert.deepEqual(seen.at(-1), [`${LIVE}/x`, "GET"]);
    }
  });

  it("treats every non-Production marker as isolated and fails without the binding", () => {
    for (const env of [
      { ENVIRONMENT: "staging" },
      { ENVIRONMENT: "development" },
      { SUPABASE_API_MODE: "staging" },
      { SUPABASE_URL: "https://vujcasxqmzltfmstijwu.supabase.co" },
      { SUPABASE_API_MODE: "production", SUPABASE_URL: "https://vujcasxqmzltfmstijwu.supabase.co" },
    ]) {
      assert.throws(() => resolveZamilProviderTarget(env), { code: "ZAMIL_PROVIDER_ISOLATION" });
      const target = resolveZamilProviderTarget({ ...env, ZAMIL_SIMULATOR: binding() });
      assert.equal(target.simulated, true);
      assert.equal(target.baseUrl, ZAMIL_SIMULATOR_ORIGIN);
    }
  });

  it("rejects a malformed binding and any leftover provider setting", () => {
    for (const env of [
      { ...STAGING, ZAMIL_SIMULATOR: "https://example.test" },
      { ...STAGING, ZAMIL_SIMULATOR: {} },
      { ...STAGING, ZAMIL_SIMULATOR: binding(), ZAMIL_API_BASE_URL: LIVE },
      { ...STAGING, ZAMIL_SIMULATOR: binding(), ZAMIL_API_BASE_URL: "http://127.0.0.1:4318" },
      { ...STAGING, ZAMIL_SIMULATOR: binding(), ZAMIL_BEARER_TOKEN: "x" },
      { ...STAGING, ZAMIL_SIMULATOR: binding(), ZAMIL_AUTH_PUBLIC: "x" },
      { ...STAGING, ZAMIL_SIMULATOR: binding(), ZAMIL_LOGIN_EMAIL: "x" },
      { ...STAGING, ZAMIL_SIMULATOR: binding(), ZAMIL_LOGIN_PASSWORD: "x" },
    ]) {
      assert.throws(() => resolveZamilProviderTarget(env), { code: "ZAMIL_PROVIDER_ISOLATION" });
    }
  });

  it("makes no network call when isolation fails, even with credentials present", async () => {
    const calls = [];
    globalThis.fetch = async (url) => { calls.push(String(url)); return new Response("{}"); };
    await assert.rejects(
      requestZamilWithEnv({ ...STAGING, ...LIVE_CREDENTIALS }, "installation-teams/work-orders/1/verify-installation-otp", { method: "POST", body: { otp: "000000" } }),
      { code: "ZAMIL_PROVIDER_ISOLATION" },
    );
    assert.deepEqual(calls, []);
  });

  it("uses only the binding, never global fetch, and refuses redirects", async () => {
    globalThis.fetch = async () => { throw new Error("global fetch must not be used"); };
    const calls = [];
    const env = { ...STAGING, ZAMIL_SIMULATOR: binding(async (request) => {
      calls.push({ url: request.url, authorization: request.headers.get("authorization"), redirect: request.redirect });
      return new Response(JSON.stringify({ workOrder: {} }), { headers: { "x-zamil-simulator": "1" } });
    }) };
    await requestZamilWithEnv(env, "installation-teams/work-orders/1", { method: "GET" });
    assert.deepEqual(calls, [{ url: `${ZAMIL_SIMULATOR_ORIGIN}/installation-teams/work-orders/1`, authorization: "Bearer simulator", redirect: "manual" }]);
  });

  it("does not accept the simulator header as isolation without the binding", async () => {
    globalThis.fetch = async () => new Response("{}", { headers: { "x-zamil-simulator": "1" } });
    await assert.rejects(
      requestZamilWithEnv(STAGING, "installation-teams/work-orders/1", { method: "GET" }),
      { code: "ZAMIL_PROVIDER_ISOLATION" },
    );
  });

  it("rejects a redirect from the binding instead of following it", async () => {
    const env = { ...STAGING, ZAMIL_SIMULATOR: binding(async () => new Response("{}", { status: 302, headers: { location: LIVE, "x-zamil-simulator": "1" } })) };
    await assert.rejects(requestZamilWithEnv(env, "installation-teams/work-orders/1", { method: "GET" }), { code: "ZAMIL_PROVIDER_ISOLATION" });
  });

  it("rejects a binding response that does not identify as the simulator", async () => {
    await assert.rejects(
      requestZamilWithEnv({ ...STAGING, ZAMIL_SIMULATOR: binding(async () => new Response("{}")) }, "installation-teams/work-orders/1", { method: "GET" }),
      { code: "ZAMIL_PROVIDER_ISOLATION" },
    );
  });

  it("flags provider configuration and a missing or wrong binding", () => {
    const good = { ZAMIL_SIMULATOR: "tarkeeb-zamil-simulator-staging" };
    assert.deepEqual(findStagingProviderIsolationViolations({ vars: {}, secretNames: ["JWT_SECRET"], services: good }), []);
    assert.deepEqual(findStagingProviderIsolationViolations({ vars: {}, secretNames: [], services: {} }), ["ZAMIL_SIMULATOR"]);
    assert.deepEqual(findStagingProviderIsolationViolations({ vars: {}, secretNames: [], services: { ZAMIL_SIMULATOR: "other" } }), ["ZAMIL_SIMULATOR"]);
    assert.deepEqual(
      findStagingProviderIsolationViolations({
        vars: { ZAMIL_API_BASE_URL: "http://127.0.0.1:4318", ZAMIL_AUTH_PUBLIC: "x" },
        secretNames: ["ZAMIL_LOGIN_PASSWORD", "JWT_SECRET"],
        services: good,
      }),
      ["ZAMIL_API_BASE_URL", "ZAMIL_AUTH_PUBLIC", "ZAMIL_LOGIN_PASSWORD"],
    );
  });

  it("stops the Staging runner unless its provider is the loopback fixture", () => {
    const staging = "postgres://postgres.vujcasxqmzltfmstijwu:x@pooler.example/postgres";
    assert.doesNotThrow(() => assertRunnerProviderIsolation({ connectionString: staging, baseUrl: "http://127.0.0.1:4317" }));
    assert.throws(() => assertRunnerProviderIsolation({ connectionString: staging, baseUrl: LIVE }), /loopback/);
    assert.throws(() => assertRunnerProviderIsolation({ connectionString: "postgres://other/postgres", stagingRef: "vujcasxqmzltfmstijwu", baseUrl: LIVE }), /loopback/);
    assert.doesNotThrow(() => assertRunnerProviderIsolation({ connectionString: "postgres://other/postgres", baseUrl: LIVE }));
  });

  it("stops the Staging runner unless it reports to the Staging API", () => {
    const staging = { stagingRef: "vujcasxqmzltfmstijwu", baseUrl: "http://127.0.0.1:4317" };
    assert.doesNotThrow(() => assertRunnerProviderIsolation({ ...staging, apiOrigin: "https://api-staging.trkeebpro.app" }));
    for (const apiOrigin of ["", "https://api.kumeelalnahab.com", "https://api-staging.kumeelalnahab.com", "http://api-staging.trkeebpro.app"]) {
      assert.throws(() => assertRunnerProviderIsolation({ ...staging, apiOrigin }), /Staging API/, apiOrigin);
    }
  });
});

function closureHarness(workOrderId, otpBody) {
  const today = "2026-10-02";
  let current = {
    id: 12, status: "in_transit", technician_id: 7, technician_user_id: 42,
    external_work_order_id: workOrderId, closure_policy: "provider_otp", scheduled_date: today,
    work_started_at: "2020-01-01T00:00:00.000Z", standard_duration_minutes: 1, photo_count: 0,
    audit_log_json: "[]", zamil_closure_status: "idle",
  };
  const service = createServiceOrdersService({
    json: (data, status) => ({ data, status }),
    requireRoles: async () => ({ role: "technician", roles: ["technician"], sub: "42" }),
    readJson: async () => otpBody,
    now: () => new Date("2026-10-02T09:00:00.000Z"),
    getDatabase: () => ({
      provider: "supabase",
      requestRpc:fixtureCaptureRpc(()=>current,async patch=>{current={...current,...patch};}),
      operations: { listServiceOrderPhotoRows: async () => ({ results: [] }) },
      serviceOrders: {
        getById: async () => current,
        updateById: async (_id, patch) => { current = { ...current, ...patch }; return current; },
      },
      serviceOrderPhotos: { listByOrderIds: async () => ({ results: [] }) },
    }),
    readInternalAreaClusters: async () => [], readServiceTimeStandards: async () => [],
    mapTechnician: (value) => value, mapOrderStatusLabel: (value) => value,
    readImportedTechnicianAssignment: () => ({ techId: "", techCode: "" }),
    readServiceOrderReferenceIds: () => ({}), extractImportReferenceValue: () => "",
    extractExcelStatusFromNotes: () => "", parseJsonArray: () => [],
    deriveOrderAssignmentPresentation: () => ({}), resolveInternalAreaCluster: () => null,
    resolveOrderRegionFields: () => ({}), normalizeDeliveryType: (value) => value,
    normalizeServiceItems: () => [], parseStoredServiceItems: () => [],
    normalizeAuditLogEntries: (entries) => entries.filter(Boolean),
  });
  return { service, read: () => current };
}

describe("closure flow against the simulator", () => {
  afterEach(() => { globalThis.fetch = realFetch; });
  const post = (path) => new Request(`https://api.example.test${path}`, { method: "POST" });
  let env;

  function useSimulator() {
    const store = createMemorySimulatorStore();
    const simulator = createZamilClosureSimulator({ today: () => "2026-10-02", store });
    globalThis.fetch = async () => { throw new Error("global fetch must not be used"); };
    env = { ...STAGING, ZAMIL_SIMULATOR: { fetch: (request) => simulator.handle(request) } };
    return { simulator, store };
  }
  const requestClosure = (service) => service.requestServiceOrderClosure(post("/api/operations/orders/12/close-request"), "12", env);
  const submit = (service) => service.submitServiceOrderClosureOtp(post("/api/operations/orders/12/close-otp"), "12", env);

  it("closes only after the correct code and journals without the code", async () => {
    const { store } = useSimulator();
    const { service, read } = closureHarness(ZAMIL_SIMULATOR_WORK_ORDERS.normal, { otpCode: ZAMIL_SIMULATOR_OTP });
    assert.equal((await requestClosure(service)).status, 200);
    assert.equal(read().zamil_closure_status, "requested");
    assert.equal((await submit(service)).status, 200);
    assert.equal(read().zamil_closure_status, "closed");
    assert.equal(read().status, "completed");
    const actions = store.entries().map(({ action, outcome }) => `${action}:${outcome}`);
    assert.ok(actions.includes("change-status:200"));
    assert.ok(actions.includes("verify-installation-otp:200"));
    assert.equal(JSON.stringify(store.entries()).includes(ZAMIL_SIMULATOR_OTP), false);
  });

  it("rejects a wrong code without closing", async () => {
    const { store } = useSimulator();
    const { service, read } = closureHarness(ZAMIL_SIMULATOR_WORK_ORDERS.normal, { otpCode: "111111" });
    await requestClosure(service);
    assert.equal((await submit(service)).status, 422);
    assert.notEqual(read().zamil_closure_status, "closed");
    assert.equal(JSON.stringify(store.entries()).includes("111111"), false);
  });

  it("reports a canceled provider order", async () => {
    useSimulator();
    const { service } = closureHarness(ZAMIL_SIMULATOR_WORK_ORDERS.canceled, {});
    const response = await requestClosure(service);
    assert.equal(response.status, 409);
    assert.equal(response.data.code, "ZAMIL_ORDER_CANCELED");
  });

  it("reconciles a lost response after the provider accepted the code", async () => {
    useSimulator();
    const { service, read } = closureHarness(ZAMIL_SIMULATOR_WORK_ORDERS.lostResponse, { otpCode: ZAMIL_SIMULATOR_OTP });
    await requestClosure(service);
    const response = await submit(service);
    assert.equal(response.status, 200);
    assert.equal(response.data.closed, true);
    assert.equal(read().zamil_closure_status, "closed");
  });

  it("returns outcome unknown while the provider stays unavailable", async () => {
    useSimulator();
    const { service, read } = closureHarness(ZAMIL_SIMULATOR_WORK_ORDERS.unavailableVerify, { otpCode: ZAMIL_SIMULATOR_OTP });
    await requestClosure(service);
    const response = await submit(service);
    assert.equal(response.status, 503);
    assert.equal(response.data.outcomeUnknown, true);
    assert.notEqual(read().zamil_closure_status, "closed");
  });

  it("serves only its fixed synthetic work orders and refuses other credentials", async () => {
    const { simulator } = useSimulator();
    const call = (id, authorization = "Bearer simulator") => simulator.handle(new Request(`${ZAMIL_SIMULATOR_ORIGIN}/installation-teams/work-orders/${id}`, { headers: { authorization } }));
    assert.equal((await call("52216241355")).status, 404);
    assert.equal((await call("990000000099")).status, 404);
    const rejected = await call(ZAMIL_SIMULATOR_WORK_ORDERS.normal, "Bearer real-token");
    assert.equal(rejected.status, 401);
  });
});

describe("Zamil live session recovery", () => {
  afterEach(() => { globalThis.fetch = realFetch; });
  // A distinct auth-public value per test keeps the module token cache from leaking between tests.
  const live = (tag) => ({ ZAMIL_AUTH_PUBLIC: `synthetic-${tag}`, ZAMIL_LOGIN_EMAIL: "x@y.z", ZAMIL_LOGIN_PASSWORD: "synthetic" });
  const fakeZamil = ({ acceptToken }) => {
    const calls = { login: 0, data: [] };
    let issued = 0;
    globalThis.fetch = async (url, init = {}) => {
      if (String(url).endsWith("/installation-teams/login")) {
        calls.login += 1;
        issued += 1;
        return new Response(JSON.stringify({ installationTeam: { accessToken: `token-${issued}` } }), { status: 200 });
      }
      const token = String(init.headers?.authorization || "").replace(/^Bearer\s+/, "");
      calls.data.push(token);
      return acceptToken(token)
        ? new Response(JSON.stringify({ workOrder: { id: "1" } }), { status: 200 })
        : new Response(JSON.stringify({ message: "Unauthenticated." }), { status: 401 });
    };
    return calls;
  };

  it("signs in again once when Zamil rejects the cached session, then succeeds", async () => {
    const env = live("reauth-ok");
    // First call caches token-1; Zamil then revokes it (another login on the shared account).
    let revoked = false;
    const calls = fakeZamil({ acceptToken: (token) => !(revoked && token === "token-1") });
    await requestZamilWithEnv(env, "installation-teams/work-orders/1", { method: "GET" });
    revoked = true;
    const { body } = await requestZamilWithEnv(env, "installation-teams/work-orders/1", { method: "GET" });
    assert.equal(body.workOrder.id, "1");
    assert.equal(calls.login, 2);
    assert.deepEqual(calls.data, ["token-1", "token-1", "token-2"]);
  });

  it("retries at most once and reports the provider status when the fresh session is also refused", async () => {
    const env = live("reauth-fail");
    const calls = fakeZamil({ acceptToken: () => false });
    await assert.rejects(requestZamilWithEnv(env, "installation-teams/work-orders/1", { method: "GET" }), (error) => error.httpStatus === 401);
    assert.equal(calls.login, 2);
    assert.equal(calls.data.length, 2);
  });
});

describe("Zamil live fetch binding", () => {
  afterEach(() => { globalThis.fetch = realFetch; });
  it("calls the live fetch unbound, as Workers requires (no Illegal invocation)", async () => {
    // Workers' fetch throws when invoked with any receiver other than the global scope.
    globalThis.fetch = function strictFetch(url) {
      if (this !== undefined && this !== globalThis) throw new TypeError("Illegal invocation: function called with incorrect this reference.");
      return Promise.resolve(String(url).endsWith("/installation-teams/login")
        ? new Response(JSON.stringify({ installationTeam: { accessToken: "token" } }), { status: 200 })
        : new Response(JSON.stringify({ workOrder: { id: "1" } }), { status: 200 }));
    };
    const target = resolveZamilProviderTarget({}, globalThis.fetch);
    await target.fetch(`${LIVE}/installation-teams/work-orders/1`, { method: "GET" });
    const env = { ZAMIL_AUTH_PUBLIC: "synthetic-binding", ZAMIL_LOGIN_EMAIL: "x@y.z", ZAMIL_LOGIN_PASSWORD: "synthetic" };
    const { body } = await requestZamilWithEnv(env, "installation-teams/work-orders/1", { method: "GET" });
    assert.equal(body.workOrder.id, "1");
  });
});
