import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  DEFAULT_REQUEST_BODY_LIMIT_BYTES,
  ROUTE_REQUEST_BODY_LIMITS,
  applyRequestBodyLimit,
  isRequestBodyLimitExceeded,
} from "../src/modules/requestBodyLimit.js";
import { json, readJson } from "../src/modules/responseHelpers.js";
import { createWorkerFetchHandler } from "../src/workerFetch.js";

const streamOf = (bytes, chunk = 64 * 1024) => new ReadableStream({
  start(controller) {
    for (let offset = 0; offset < bytes.length; offset += chunk) controller.enqueue(bytes.subarray(offset, offset + chunk));
    controller.close();
  },
});
const post = (body, headers = {}) => new Request("https://api.example.test/api/x", { method: "POST", body, headers, duplex: "half" });

describe("request body limits", () => {
  it("refuses a declared length above the route limit before reading", () => {
    const request = post("{}", { "content-length": String(DEFAULT_REQUEST_BODY_LIMIT_BYTES + 1) });
    const result = applyRequestBodyLimit(request, "assignmentSettingsUpdate");
    assert.equal(result.error.status, 413);
    assert.equal(result.error.code, "REQUEST_BODY_TOO_LARGE");
  });

  it("rejects a malformed Content-Length header", () => {
    for (const value of ["abc", "-1", "1e9", "12 34"]) {
      const result = applyRequestBodyLimit(post("{}", { "content-length": value }), "assignmentSettingsUpdate");
      assert.equal(result.error.status, 400, value);
      assert.equal(result.error.code, "INVALID_CONTENT_LENGTH");
    }
  });

  it("counts a streamed body without Content-Length and surfaces 413 through readJson", async () => {
    const big = new TextEncoder().encode(`{"x":"${"a".repeat(DEFAULT_REQUEST_BODY_LIMIT_BYTES)}"}`);
    const { request } = applyRequestBodyLimit(post(streamOf(big)), "assignmentSettingsUpdate");
    await assert.rejects(() => readJson(request), (error) => error.status === 413 && error.code === "REQUEST_BODY_TOO_LARGE");
    assert.equal(isRequestBodyLimitExceeded(request), true);
  });

  it("never yields a parseable body past the limit, even when the cut lands on valid JSON", async () => {
    const valid = new TextEncoder().encode(`{"a":1}${" ".repeat(DEFAULT_REQUEST_BODY_LIMIT_BYTES)}`);
    const { request } = applyRequestBodyLimit(post(streamOf(valid)), "assignmentSettingsUpdate");
    await assert.rejects(() => request.clone().json());
    await assert.rejects(() => readJson(request), (error) => error.status === 413);
  });

  it("keeps malformed small JSON on the historical empty-object fallback", async () => {
    const { request } = applyRequestBodyLimit(post(streamOf(new TextEncoder().encode("{not json"))), "assignmentSettingsUpdate");
    assert.deepEqual(await readJson(request), {});
  });

  it("passes bytes through unchanged so signatures over the raw body still verify", async () => {
    const bytes = new Uint8Array(300 * 1024).map((_, index) => (index * 31) % 251);
    const { request } = applyRequestBodyLimit(post(streamOf(bytes, 7_777)), "whatsappWebhookReceive");
    assert.deepEqual(new Uint8Array(await request.arrayBuffer()), bytes);
  });

  it("allows a larger documented contract on its own route only", async () => {
    const body = new TextEncoder().encode(JSON.stringify({ orders: [{ notes: "o".repeat(3 * 1024 * 1024) }] }));
    const { request } = applyRequestBodyLimit(post(streamOf(body)), "importJobCreate");
    assert.equal((await readJson(request)).orders.length, 1);
    assert.ok(ROUTE_REQUEST_BODY_LIMITS.importJobCreate > body.length);
    const other = applyRequestBodyLimit(post(streamOf(body)), "assignmentSettingsUpdate").request;
    await assert.rejects(() => readJson(other), (error) => error.status === 413);
  });

  it("leaves bodiless requests untouched", () => {
    const request = new Request("https://api.example.test/api/x");
    assert.equal(applyRequestBodyLimit(request, "footerSettings").request, request);
  });
});

describe("request body limits in the worker pipeline", () => {
  const calls = [];
  const handler = createWorkerFetchHandler({
    isEnabled: () => true,
    isProduction: () => false,
    isTrustedApi: () => true,
    rateLimit: async () => ({ allowed: true }),
    getRouteHandlerDependencies: () => ({}),
    createHandlers: () => ({
      assignmentSettingsUpdate: async ({ request, env }) => {
        const body = await readJson(request);
        calls.push(body);
        return json({ ok: true }, 200, request, env);
      },
      notFound: async ({ request, env }) => json({ message: "Not found" }, 404, request, env),
    }),
  });
  const env = { DB_PROVIDER: "supabase", ENVIRONMENT: "development" };
  const put = (body, headers = {}) => new Request("https://api.example.test/api/operations/assignment-settings", {
    method: "PUT", body, headers: { "content-type": "application/json", ...headers }, duplex: "half",
  });

  it("answers 413 for a streamed over-limit body without Content-Length and never hands the handler data", async () => {
    calls.length = 0;
    const big = new TextEncoder().encode(`{"strictness":"balanced","pad":"${"a".repeat(DEFAULT_REQUEST_BODY_LIMIT_BYTES)}"}`);
    const response = await handler(put(streamOf(big)), env, { waitUntil() {} });
    assert.equal(response.status, 413);
    assert.equal((await response.json()).code, "REQUEST_BODY_TOO_LARGE");
    assert.equal(calls.length, 0);
  });

  it("answers 413 from the declared length and 400 for a malformed one, before the handler", async () => {
    calls.length = 0;
    let response = await handler(put("{}", { "content-length": String(DEFAULT_REQUEST_BODY_LIMIT_BYTES + 10) }), env, { waitUntil() {} });
    assert.equal(response.status, 413);
    response = await handler(put("{}", { "content-length": "12abc" }), env, { waitUntil() {} });
    assert.equal(response.status, 400);
    assert.equal(calls.length, 0);
  });

  it("delivers an in-limit streamed body unchanged", async () => {
    calls.length = 0;
    const response = await handler(put(streamOf(new TextEncoder().encode('{"strictness":"balanced"}'))), env, { waitUntil() {} });
    assert.equal(response.status, 200);
    assert.deepEqual(calls, [{ strictness: "balanced" }]);
  });
});

describe("finance upload body ceilings", () => {
  const MAX_PROOF = 10 * 1024 * 1024;
  for (const routeId of ["awTechnicianRefundProof", "financeFileUpload", "copperTechRecord"]) {
    it(`${routeId} admits a 10 MiB proof plus multipart overhead and refuses more than 11 MiB`, async () => {
      assert.equal(ROUTE_REQUEST_BODY_LIMITS[routeId], 11 * 1024 * 1024);
      assert.ok(ROUTE_REQUEST_BODY_LIMITS[routeId] >= MAX_PROOF + 64 * 1024);
      const small = new Uint8Array(2 * 1024 * 1024).fill(7);
      const ok = applyRequestBodyLimit(post(streamOf(small), { "content-length": String(small.length) }), routeId);
      assert.equal(ok.error, undefined);
      assert.equal((await ok.request.arrayBuffer()).byteLength, small.length);
      const declared = applyRequestBodyLimit(post("{}", { "content-length": String(11 * 1024 * 1024 + 1) }), routeId);
      assert.equal(declared.error.status, 413);
      assert.equal(declared.error.code, "REQUEST_BODY_TOO_LARGE");
      const big = new Uint8Array(11 * 1024 * 1024 + 1).fill(7);
      const { request } = applyRequestBodyLimit(post(streamOf(big)), routeId);
      const seen = await request.arrayBuffer();
      assert.equal(isRequestBodyLimitExceeded(request), true);
      assert.ok(seen.byteLength <= 11 * 1024 * 1024 + 4, "never yields the full oversized body");
    });
  }
});
