import assert from "node:assert/strict";
import { describe, it, mock } from "node:test";
import worker from "./worker.js";

describe("frontend staging proxy", () => {
  it("uses the Staging API service binding and injects only the Worker secret", async () => {
    let upstreamRequest;
    const response = await worker.fetch(
      new Request("https://staging.kumeelalnahab.com/api/health"),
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

  it("sends Excel uploads only to the configured Staging origin", async () => {
    const fetchMock = mock.method(globalThis, "fetch", async (request) => {
      assert.equal(new URL(request.url).origin, "https://api-staging.kumeelalnahab.com");
      assert.equal(request.headers.get("X-Tarkeeb-Pro-Proxy-Secret"), "staging-proxy-secret");
      return Response.json({ accepted: true }, { status: 202 });
    });

    const response = await worker.fetch(
      new Request("https://staging.kumeelalnahab.com/api/operations/excel-import/upload"),
      {
        INTERNAL_PROXY_SECRET: "staging-proxy-secret",
        EXCEL_UPLOAD_ORIGIN: "https://api-staging.kumeelalnahab.com",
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
      new Request("https://staging.kumeelalnahab.com/", {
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
    assert.doesNotMatch(firstPolicy, /https:\/\/api\.kumeelalnahab\.com/);
    assert.ok(firstNonce);
    assert.ok(secondNonce);
    assert.notEqual(firstNonce, secondNonce);
  });
});
