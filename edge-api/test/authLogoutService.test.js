import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { AUTH_COOKIE_NAME, REFRESH_COOKIE_NAME } from "../src/services/authService.js";
import { createAuthLogoutService } from "../src/services/authLogoutService.js";

describe("auth logout service", () => {
  it("revokes the current Supabase session before clearing both cookies", async () => {
    const calls = [];
    const service = createAuthLogoutService({
      fetchImpl: async (url, init) => {
        calls.push({ url, init });
        return new Response(null, { status: 204 });
      },
    });
    const request = new Request("https://api.example.test/api/auth/logout", {
      method: "POST",
      headers: {
        Cookie: `${AUTH_COOKIE_NAME}=access-token; ${REFRESH_COOKIE_NAME}=refresh-token`,
      },
    });

    const response = await service.logout(request, {
      SUPABASE_URL: "https://project.supabase.co/",
      SUPABASE_PUBLISHABLE_KEY: "publishable-key",
    });

    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { ok: true });
    assert.equal(calls[0].url, "https://project.supabase.co/auth/v1/logout?scope=local");
    assert.equal(calls[0].init.headers.Authorization, "Bearer access-token");
    assert.equal(calls[0].init.headers.apikey, "publishable-key");
    const cookies = response.headers.getSetCookie();
    assert.equal(cookies.length, 2);
    assert.ok(cookies.every((cookie) => cookie.includes("Max-Age=0")));
  });

  it("keeps legacy logout local and does not call Supabase without a refresh cookie", async () => {
    let fetchCalled = false;
    const service = createAuthLogoutService({
      fetchImpl: async () => {
        fetchCalled = true;
        return new Response(null, { status: 204 });
      },
    });
    const request = new Request("https://api.example.test/api/auth/logout", {
      method: "POST",
      headers: { Cookie: `${AUTH_COOKIE_NAME}=legacy-jwt` },
    });

    const response = await service.logout(request, {
      SUPABASE_URL: "https://project.supabase.co",
      SUPABASE_PUBLISHABLE_KEY: "publishable-key",
    });

    assert.equal(response.status, 200);
    assert.equal(fetchCalled, false);
    assert.equal(response.headers.getSetCookie().length, 2);
  });

  it("revokes a native mobile session when the refresh token is supplied in JSON", async () => {
    let calledUrl = "";
    const service = createAuthLogoutService({
      fetchImpl: async (url) => {
        calledUrl = url;
        return new Response(null, { status: 204 });
      },
    });
    const request = new Request("https://api.example.test/api/mobile/auth/logout", {
      method: "POST",
      headers: {
        Authorization: "Bearer mobile-access-token",
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ refreshToken: "mobile-refresh-token" }),
    });

    const response = await service.logout(request, {
      SUPABASE_URL: "https://project.supabase.co",
      SUPABASE_PUBLISHABLE_KEY: "publishable-key",
    });

    assert.equal(response.status, 200);
    assert.equal(calledUrl, "https://project.supabase.co/auth/v1/logout?scope=local");
  });
});
