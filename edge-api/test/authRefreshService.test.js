import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  AUTH_COOKIE_NAME,
  REFRESH_COOKIE_NAME,
} from "../src/services/authService.js";
import { createAuthRefreshService } from "../src/services/authRefreshService.js";

function getSetCookies(response) {
  return response.headers.getSetCookie();
}

describe("auth refresh service", () => {
  it("rotates Supabase access and refresh cookies", async () => {
    const calls = [];
    const service = createAuthRefreshService({
      fetchImpl: async (url, init) => {
        calls.push({ url, init });
        return new Response(JSON.stringify({
          access_token: "new-access-token",
          refresh_token: "new-refresh-token",
          expires_in: 3600,
        }), { status: 200, headers: { "Content-Type": "application/json" } });
      },
    });
    const request = new Request("https://api.example.test/api/auth/refresh", {
      method: "POST",
      headers: { Cookie: `${REFRESH_COOKIE_NAME}=old-refresh-token` },
    });

    const response = await service.refreshAuthSession(request, {
      SUPABASE_URL: "https://project.supabase.co/",
      SUPABASE_PUBLISHABLE_KEY: "publishable-key",
      SUPABASE_ANON_KEY: "legacy-anon-key",
    });

    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { ok: true });
    assert.equal(calls[0].url, "https://project.supabase.co/auth/v1/token?grant_type=refresh_token");
    assert.equal(calls[0].init.headers.apikey, "publishable-key");
    assert.deepEqual(JSON.parse(calls[0].init.body), { refresh_token: "old-refresh-token" });
    const cookies = getSetCookies(response);
    assert.equal(cookies.length, 2);
    assert.match(cookies[0], new RegExp(`^${AUTH_COOKIE_NAME}=new-access-token;`));
    assert.match(cookies[0], /Max-Age=3600/);
    assert.match(cookies[1], new RegExp(`^${REFRESH_COOKIE_NAME}=new-refresh-token;`));
    assert.match(cookies[1], /Path=\/api\/auth/);
    assert.match(cookies[1], /SameSite=Strict/);
  });

  it("rejects a missing refresh cookie and expires both auth cookies", async () => {
    const service = createAuthRefreshService({
      fetchImpl: async () => {
        throw new Error("must not call Supabase without a refresh cookie");
      },
    });

    const response = await service.refreshAuthSession(
      new Request("https://api.example.test/api/auth/refresh", { method: "POST" }),
      { SUPABASE_URL: "https://project.supabase.co", SUPABASE_PUBLISHABLE_KEY: "publishable-key" }
    );

    assert.equal(response.status, 401);
    assert.equal(response.headers.get("X-Auth-Invalidated"), "true");
    const cookies = getSetCookies(response);
    assert.equal(cookies.length, 2);
    assert.match(cookies[0], new RegExp(`^${AUTH_COOKIE_NAME}=;`));
    assert.match(cookies[1], new RegExp(`^${REFRESH_COOKIE_NAME}=;`));
    assert.ok(cookies.every((cookie) => cookie.includes("Max-Age=0")));
  });

  it("keeps refresh state on transient Supabase failures", async () => {
    const service = createAuthRefreshService({
      fetchImpl: async () => new Response(JSON.stringify({ message: "upstream unavailable" }), {
        status: 503,
        headers: { "Content-Type": "application/json" },
      }),
    });
    const request = new Request("https://api.example.test/api/auth/refresh", {
      method: "POST",
      headers: { Cookie: `${REFRESH_COOKIE_NAME}=still-valid-refresh-token` },
    });

    const response = await service.refreshAuthSession(request, {
      SUPABASE_URL: "https://project.supabase.co",
      SUPABASE_PUBLISHABLE_KEY: "publishable-key",
    });

    assert.equal(response.status, 503);
    assert.deepEqual(getSetCookies(response), []);
    assert.equal(response.headers.get("X-Auth-Invalidated"), null);
  });

  it("rotates native mobile tokens without setting browser cookies", async () => {
    const service = createAuthRefreshService({
      fetchImpl: async () => new Response(JSON.stringify({
        access_token: "mobile-access-next",
        refresh_token: "mobile-refresh-next",
        expires_at: 1_800_000_000,
        expires_in: 3600,
      }), { status: 200, headers: { "Content-Type": "application/json" } }),
    });
    const request = new Request("https://api.example.test/api/mobile/auth/refresh", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ refreshToken: "mobile-refresh-current" }),
    });

    const response = await service.refreshMobileSession(request, {
      SUPABASE_URL: "https://project.supabase.co",
      SUPABASE_PUBLISHABLE_KEY: "publishable-key",
    });

    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), {
      accessToken: "mobile-access-next",
      refreshToken: "mobile-refresh-next",
      expiresAt: 1_800_000_000,
    });
    assert.deepEqual(response.headers.getSetCookie(), []);
  });

  it("rejects an invalid native refresh token without exposing provider details", async () => {
    const service = createAuthRefreshService({
      fetchImpl: async () => new Response(JSON.stringify({ error_description: "token already used" }), {
        status: 400,
        headers: { "Content-Type": "application/json" },
      }),
    });
    const request = new Request("https://api.example.test/api/mobile/auth/refresh", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ refreshToken: "used-refresh-token" }),
    });

    const response = await service.refreshMobileSession(request, {
      SUPABASE_URL: "https://project.supabase.co",
      SUPABASE_PUBLISHABLE_KEY: "publishable-key",
    });

    assert.equal(response.status, 401);
    assert.equal(response.headers.get("X-Auth-Invalidated"), "true");
    assert.deepEqual(await response.json(), { message: "Authentication required" });
  });
});
