import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { json, readJson } from "../src/modules/responseHelpers.js";

describe("response helpers", () => {
  it("reads valid JSON request bodies", async () => {
    const request = new Request("https://api.example.test/api/items", {
      method: "POST",
      body: JSON.stringify({ name: "item" }),
      headers: { "Content-Type": "application/json" },
    });

    assert.deepEqual(await readJson(request), { name: "item" });
  });

  it("falls back to an empty object for invalid JSON", async () => {
    const request = new Request("https://api.example.test/api/items", {
      method: "POST",
      body: "{not-json",
      headers: { "Content-Type": "application/json" },
    });

    assert.deepEqual(await readJson(request), {});
  });

  it("builds JSON responses with security and CORS headers", async () => {
    const request = new Request("https://api.example.test/api/items", {
      headers: { Origin: "https://app.example.test" },
    });
    const response = json({ ok: true }, 201, request, {
      CORS_ALLOWED_ORIGINS: "https://app.example.test",
    });

    assert.equal(response.status, 201);
    assert.equal(response.headers.get("Content-Type"), "application/json");
    assert.equal(response.headers.get("Access-Control-Allow-Origin"), "https://app.example.test");
    assert.equal(response.headers.get("X-Frame-Options"), "DENY");
    assert.deepEqual(await response.json(), { ok: true });
  });

  it("preserves multiple Set-Cookie headers", () => {
    const headers = new Headers();
    headers.append("Set-Cookie", "access=one; Path=/; HttpOnly");
    headers.append("Set-Cookie", "refresh=two; Path=/api/auth; HttpOnly");

    const response = json(
      { ok: true },
      200,
      new Request("https://api.example.test/api/auth/refresh"),
      {},
      headers
    );

    assert.deepEqual(response.headers.getSetCookie(), [
      "access=one; Path=/; HttpOnly",
      "refresh=two; Path=/api/auth; HttpOnly",
    ]);
  });
});
