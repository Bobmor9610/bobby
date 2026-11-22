import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { createPasswordChangeGate, PASSWORD_CHANGE_ALLOWED_PATHS } from "../src/middleware/passwordChangeGate.js";
import { json } from "../src/modules/responseHelpers.js";
import { createWorkerFetchHandler } from "../src/workerFetch.js";

const ENFORCED = { AUTH_BEARER_PASSWORD_CHANGE_ENFORCED: "true" };
const bearer = (path, method = "GET") => new Request(`https://api.example.test${path}`, { method, headers: { authorization: "Bearer token" } });
const user = (mustChangePassword) => async () => ({ sub: "1", role: "technician", mustChangePassword });

function gate(readAuthUser) {
  const calls = { read: 0 };
  return { calls, enforce: createPasswordChangeGate({
    readAuthUser: async (...args) => { calls.read += 1; return readAuthUser(...args); },
    json: (data, status) => new Response(JSON.stringify(data), { status }),
  }) };
}

describe("password change gate for Bearer sessions", () => {
  it("does nothing and reads nothing while the flag is off", async () => {
    const { enforce, calls } = gate(user(true));
    for (const env of [{}, { AUTH_BEARER_PASSWORD_CHANGE_ENFORCED: "false" }]) {
      assert.equal(await enforce(bearer("/api/technician/orders"), env), null);
    }
    assert.equal(calls.read, 0);
  });

  it("rejects business reads and commands with a stable code", async () => {
    const { enforce } = gate(user(true));
    for (const [path, method] of [
      ["/api/technician/orders", "GET"],
      ["/api/technician/orders/1", "GET"],
      ["/api/technician/team-summary", "GET"],
      ["/api/operations/orders/1/status", "PUT"],
      ["/api/operations/orders/1/close-request", "POST"],
      ["/api/operations/orders/1/close-otp", "POST"],
      ["/api/operations/orders/1/photos", "POST"],
      ["/api/notifications/fcm-token", "POST"],
    ]) {
      const response = await enforce(bearer(path, method), ENFORCED);
      assert.equal(response?.status, 403, path);
      assert.equal((await response.json()).code, "PASSWORD_CHANGE_REQUIRED", path);
    }
  });

  it("allows completion, session and sign-out without reading the user", async () => {
    const { enforce, calls } = gate(user(true));
    for (const path of ["/api/auth/session", "/api/auth/password", "/api/auth/refresh", "/api/auth/logout", "/api/mobile/auth/login", "/api/mobile/auth/refresh", "/api/mobile/auth/logout"]) {
      assert.equal(PASSWORD_CHANGE_ALLOWED_PATHS.has(path), true, path);
      assert.equal(await enforce(bearer(path, "POST"), ENFORCED), null, path);
    }
    assert.equal(calls.read, 0);
  });

  it("passes accounts that do not need a change and unauthenticated or non-user tokens", async () => {
    assert.equal(await gate(user(false)).enforce(bearer("/api/technician/orders"), ENFORCED), null);
    assert.equal(await gate(async () => null).enforce(bearer("/api/technician/orders"), ENFORCED), null);
  });

  it("leaves browser cookie sessions to the existing check and ignores non-API paths", async () => {
    const { enforce, calls } = gate(user(true));
    const cookie = new Request("https://api.example.test/api/technician/orders", { headers: { cookie: "a=b" } });
    assert.equal(await enforce(cookie, ENFORCED), null);
    assert.equal(await enforce(bearer("/health"), ENFORCED), null);
    assert.equal(calls.read, 0);
  });

  it("keeps a valid session: 403 without invalidation or cookie clearing", async () => {
    const enforce = createPasswordChangeGate({ readAuthUser: user(true), json });
    const response = await enforce(bearer("/api/technician/orders"), ENFORCED);
    assert.equal(response.status, 403);
    assert.equal(response.headers.get("X-Auth-Invalidated"), null);
    assert.equal(response.headers.get("Set-Cookie"), null);
    assert.equal((await response.json()).code, "PASSWORD_CHANGE_REQUIRED");
  });

  it("does not match allowed paths by prefix", async () => {
    const response = await gate(user(true)).enforce(bearer("/api/auth/session/extra"), ENFORCED);
    assert.equal(response?.status, 403);
  });

  it("stops the Worker before the route handler runs", async () => {
    let dispatched = 0;
    const handler = createWorkerFetchHandler({
      buildCors: () => ({}),
      dispatch: async () => { dispatched += 1; return new Response("{}"); },
      createHandlers: () => ({}),
      getRouteHandlerDependencies: () => ({}),
      isProduction: () => false,
      isEnabled: () => true,
      isTrustedApi: () => true,
      rateLimit: async () => ({ allowed: true }),
      match: () => ({ id: "technicianOrders" }),
      jsonResponse: (data, status) => new Response(JSON.stringify(data), { status }),
      enforcePasswordChange: gate(user(true)).enforce,
    });
    const blocked = await handler(bearer("/api/technician/orders"), { ...ENFORCED, DB_PROVIDER: "d1" }, { waitUntil() {} });
    assert.equal(blocked.status, 403);
    assert.equal(dispatched, 0);
    const allowed = await handler(bearer("/api/technician/orders"), { DB_PROVIDER: "d1" }, { waitUntil() {} });
    assert.equal(allowed.status, 200);
    assert.equal(dispatched, 1);
  });
});
