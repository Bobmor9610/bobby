import assert from "node:assert/strict";
import { describe, it, mock } from "node:test";
import worker from "./worker.js";

describe("frontend staging proxy", () => {
  it("uses the Staging API service binding and injects only the Worker secret", async () => {
    let upstreamRequest;
    const response = await worker.fetch(
      new Request("https://staging.trkeebpro.app/api/health"),
      {
        INTERNAL_PROXY_SECRET: "staging-proxy-secret",
        API_ORIGIN: "https://edge-api-staging.internal",
        EDGE_API: {
          fetch: async (request) => {
            upstreamRequest = request;
            return Response.json({ message: "ok" });
          },
        },
      }
    );

    assert.equal(response.status, 200);
    assert.equal(new URL(upstreamRequest.url).origin, "https://edge-api-staging.internal");
    assert.equal(upstreamRequest.headers.get("X-Tarkeeb-Pro-Internal"), "1");
    assert.equal(upstreamRequest.headers.get("X-Tarkeeb-Pro-Proxy-Secret"), "staging-proxy-secret");
  });

  it("preserves the idempotency key for audited multipart project commands", async () => {
    let upstreamRequest;
    const body = new FormData();
    body.set("siteId", "42");
    body.set("action", "confirm_delivery");
    const response = await worker.fetch(
      new Request("https://staging.trkeebpro.app/api/projects/7/execution/actions", {
        method: "POST",
        headers: { "Idempotency-Key": "4d8e1d20-3ad4-4ae2-a46d-39ff251ba084" },
        body,
      }),
      {
        INTERNAL_PROXY_SECRET: "staging-proxy-secret",
        EDGE_API: {
          fetch: async (request) => {
            upstreamRequest = request;
            return Response.json({ accepted: true });
          },
        },
      }
    );

    assert.equal(response.status, 200);
    assert.equal(upstreamRequest.headers.get("Idempotency-Key"), "4d8e1d20-3ad4-4ae2-a46d-39ff251ba084");
    assert.match(upstreamRequest.headers.get("Content-Type") || "", /^multipart\/form-data; boundary=/);
  });

  it("forwards the browser Origin and Sec-Fetch-Site so the API can refuse cross-site cookie writes", async () => {
    let upstreamRequest;
    await worker.fetch(
      new Request("https://staging.trkeebpro.app/api/operations/orders/7", {
        method: "PUT",
        headers: { Origin: "https://staging.trkeebpro.app", "Sec-Fetch-Site": "same-site", "Content-Type": "application/json" },
        body: "{}",
      }),
      { INTERNAL_PROXY_SECRET: "staging-proxy-secret", EDGE_API: { fetch: async (request) => { upstreamRequest = request; return Response.json({}); } } }
    );
    assert.equal(upstreamRequest.headers.get("Origin"), "https://staging.trkeebpro.app");
    assert.equal(upstreamRequest.headers.get("Sec-Fetch-Site"), "same-site");
  });

  it("preserves rotated access and refresh cookies from the API Worker", async () => {
    const upstreamHeaders = new Headers();
    upstreamHeaders.append("Set-Cookie", "tarkeeb_session=access; Path=/; HttpOnly");
    upstreamHeaders.append("Set-Cookie", "tarkeeb_refresh=refresh; Path=/api/auth; HttpOnly");

    const response = await worker.fetch(
      new Request("https://staging.trkeebpro.app/api/auth/refresh", { method: "POST" }),
      {
        INTERNAL_PROXY_SECRET: "staging-proxy-secret",
        EDGE_API: {
          fetch: async () => new Response(JSON.stringify({ ok: true }), {
            status: 200,
            headers: upstreamHeaders,
          }),
        },
      }
    );

    assert.deepEqual(response.headers.getSetCookie(), [
      "tarkeeb_session=access; Path=/; HttpOnly",
      "tarkeeb_refresh=refresh; Path=/api/auth; HttpOnly",
    ]);
  });

  for (const legacyPath of ["/api/auth/login", "/api/auth/register"]) {
    it(`blocks the legacy bearer response at the browser gateway for ${legacyPath}`, async () => {
      let serviceBindingCalled = false;
      const response = await worker.fetch(
        new Request(`https://staging.trkeebpro.app${legacyPath}`, { method: "POST" }),
        {
          EDGE_API: {
            fetch: async () => {
              serviceBindingCalled = true;
              return Response.json({ token: "must-not-reach-browser" });
            },
          },
        }
      );

      assert.equal(response.status, 403);
      assert.equal(serviceBindingCalled, false);
      assert.deepEqual(await response.json(), {
        message: "Browser clients must use the cookie-only authentication contract.",
        code: "browser_cookie_auth_required",
      });
    });
  }

  it("proxies the native mobile auth contract without treating it as a browser login", async () => {
    let upstreamRequest;
    const response = await worker.fetch(
      new Request("https://staging.trkeebpro.app/api/mobile/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: "mobile@example.test", password: "password" }),
      }),
      {
        INTERNAL_PROXY_SECRET: "staging-proxy-secret",
        EDGE_API: {
          fetch: async (request) => {
            upstreamRequest = request;
            return Response.json({
              accessToken: "access",
              refreshToken: "refresh",
              expiresAt: 1_800_000_000,
              user: { id: "user-1" },
            });
          },
        },
      }
    );

    assert.equal(response.status, 200);
    assert.equal(new URL(upstreamRequest.url).pathname, "/api/mobile/auth/login");
    assert.equal(upstreamRequest.headers.get("X-Tarkeeb-Pro-Proxy-Secret"), "staging-proxy-secret");
    assert.deepEqual(await response.json(), {
      accessToken: "access",
      refreshToken: "refresh",
      expiresAt: 1_800_000_000,
      user: { id: "user-1" },
    });
  });

  it("refuses Excel uploads without an explicit origin and makes no network call", async () => {
    const fetchMock = mock.method(globalThis, "fetch", async () => {
      throw new Error("An unconfigured upload must not leave the Worker");
    });
    const response = await worker.fetch(
      new Request("https://staging.trkeebpro.app/api/operations/excel-import/upload"),
      {}
    );
    assert.equal(response.status, 503);
    assert.equal((await response.json()).code, "excel_upload_gateway_unavailable");
    assert.equal(fetchMock.mock.callCount(), 0);
  });

  it("sends Excel uploads only to the configured Staging origin", async () => {
    const fetchMock = mock.method(globalThis, "fetch", async (request) => {
      assert.equal(new URL(request.url).origin, "https://api-staging.trkeebpro.app");
      assert.equal(request.headers.get("X-Tarkeeb-Pro-Proxy-Secret"), "staging-proxy-secret");
      return Response.json({ accepted: true }, { status: 202 });
    });

    const response = await worker.fetch(
      new Request("https://staging.trkeebpro.app/api/operations/excel-import/upload"),
      {
        INTERNAL_PROXY_SECRET: "staging-proxy-secret",
        EXCEL_UPLOAD_ORIGIN: "https://api-staging.trkeebpro.app",
      }
    );

    assert.equal(response.status, 202);
    assert.equal(fetchMock.mock.callCount(), 1);
  });

  it("uses a unique nonce and same-origin connections in the document policy", async () => {
    const env = {
      ASSETS: {
        fetch: async () => new Response("<!doctype html><title>Staging</title>", {
          headers: { "Content-Type": "text/html; charset=utf-8" },
        }),
      },
    };
    const request = () =>
      new Request("https://staging.trkeebpro.app/", {
        headers: { Accept: "text/html" },
      });
    const firstResponse = await worker.fetch(request(), env);
    const secondResponse = await worker.fetch(request(), env);

    const firstPolicy = firstResponse.headers.get("Content-Security-Policy") || "";
    const secondPolicy = secondResponse.headers.get("Content-Security-Policy") || "";
    const scriptDirective = firstPolicy.match(/script-src [^;]+/)?.[0] || "";
    const firstNonce = firstPolicy.match(/'nonce-([^']+)'/)?.[1];
    const secondNonce = secondPolicy.match(/'nonce-([^']+)'/)?.[1];

    assert.match(firstPolicy, /connect-src 'self'(?:;|$)/);
    assert.doesNotMatch(scriptDirective, /'unsafe-inline'/);
    assert.doesNotMatch(firstPolicy, /https:\/\/api\.trkeebpro\.app/);
    assert.ok(firstNonce);
    assert.ok(secondNonce);
    assert.notEqual(firstNonce, secondNonce);
  });
});

describe("legacy domain transition", () => {
  const legacyEnv = (fetchSpy) => ({
    INTERNAL_PROXY_SECRET: "production-proxy-secret",
    API_ORIGIN: "https://edge-api.internal",
    CANONICAL_ORIGIN: "https://trkeebpro.app",
    LEGACY_REDIRECT_HOSTS: "legacy.example, www.legacy.example",
    EDGE_API: { fetch: fetchSpy },
    ASSETS: { fetch: async () => new Response("<html></html>", { headers: { "Content-Type": "text/html" } }) },
  });

  it("permanently redirects legacy page requests to the canonical origin with path and query", async () => {
    const response = await worker.fetch(
      new Request("https://www.legacy.example/orders/12?tab=history", { headers: { Accept: "text/html" } }),
      legacyEnv(async () => assert.fail("API must not be called"))
    );

    assert.equal(response.status, 308);
    assert.equal(response.headers.get("Location"), "https://trkeebpro.app/orders/12?tab=history");
  });

  it("keeps API traffic on legacy hosts working for webhooks and non-browser clients", async () => {
    let upstreamRequest;
    const response = await worker.fetch(
      new Request("https://legacy.example/api/whatsapp/webhook", { method: "POST", body: "{}" }),
      legacyEnv(async (request) => {
        upstreamRequest = request;
        return Response.json({ ok: true });
      })
    );

    assert.equal(response.status, 200);
    assert.equal(new URL(upstreamRequest.url).pathname, "/api/whatsapp/webhook");
  });

  it("does not redirect canonical hosts or when no legacy hosts are configured", async () => {
    const canonical = await worker.fetch(
      new Request("https://trkeebpro.app/", { headers: { Accept: "text/html" } }),
      legacyEnv(async () => Response.json({}))
    );
    assert.equal(canonical.status, 200);

    const unconfigured = await worker.fetch(
      new Request("https://legacy.example/", { headers: { Accept: "text/html" } }),
      { ...legacyEnv(async () => Response.json({})), LEGACY_REDIRECT_HOSTS: "" }
    );
    assert.equal(unconfigured.status, 200);
  });
});
