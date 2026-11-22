import assert from "node:assert/strict";
import test from "node:test";
import { isCrossSiteCookieWrite } from "../src/modules/securityGateway.js";

const env = { CORS_ALLOWED_ORIGINS: "https://staging.trkeebpro.app" };
const req = (method, headers) => new Request("https://edge-api.internal/api/operations/orders/7", { method, headers });
const cookie = { Cookie: "tarkeeb_session=abc" };

test("cookie-authenticated writes from a foreign or unknown site are rejected", () => {
  assert.equal(isCrossSiteCookieWrite(req("PUT", { ...cookie, Origin: "https://evil.example" }), env), true);
  assert.equal(isCrossSiteCookieWrite(req("POST", { ...cookie, Origin: "null" }), env), true);
  assert.equal(isCrossSiteCookieWrite(req("DELETE", { ...cookie, Origin: "https://staging.trkeebpro.app.evil.example" }), env), true);
  assert.equal(isCrossSiteCookieWrite(req("PATCH", { ...cookie, "Sec-Fetch-Site": "same-site" }), env), true);
  assert.equal(isCrossSiteCookieWrite(req("POST", { ...cookie, "Sec-Fetch-Site": "cross-site" }), env), true);
});

test("allowed origins, safe methods, bearer clients and non-browser callers are unaffected", () => {
  assert.equal(isCrossSiteCookieWrite(req("PUT", { ...cookie, Origin: "https://staging.trkeebpro.app" }), env), false);
  assert.equal(isCrossSiteCookieWrite(req("GET", { ...cookie, Origin: "https://evil.example" }), env), false);
  assert.equal(isCrossSiteCookieWrite(req("PUT", { Origin: "https://evil.example", Authorization: "Bearer token" }), env), false);
  assert.equal(isCrossSiteCookieWrite(req("PUT", { Origin: "https://evil.example" }), env), false);
  assert.equal(isCrossSiteCookieWrite(req("PUT", { ...cookie, "Sec-Fetch-Site": "same-origin" }), env), false);
  assert.equal(isCrossSiteCookieWrite(req("PUT", { ...cookie }), env), false);
});
