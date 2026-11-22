import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  buildRequestCompletionEvent,
  createRequestObservation,
  emitRequestCompletionLog,
  finalizeObservedResponse,
  normalizeRequestId,
  recordRequestStage,
} from "../src/services/requestObservability.js";

describe("request observability", () => {
  it("keeps a valid caller request id and propagates it to the response", () => {
    const request = new Request("https://api.example.test/api/orders", {
      headers: { "X-Request-ID": "load-test:batch-500" },
    });
    const observation = createRequestObservation(request, 1_000);
    const response = finalizeObservedResponse(new Response("ok"), observation, 1_125);

    assert.equal(observation.request.headers.get("X-Request-ID"), "load-test:batch-500");
    assert.equal(response.headers.get("X-Request-ID"), "load-test:batch-500");
    assert.equal(response.headers.get("Server-Timing"), "app;dur=125");
  });

  it("replaces unsafe request ids and builds bounded completion events", () => {
    const request = new Request("https://api.example.test/api/orders?secret=ignored", {
      method: "POST",
      headers: { "X-Request-ID": "unsafe value with spaces" },
    });
    const observation = createRequestObservation(request, 2_000);
    const event = buildRequestCompletionEvent(request, new Response(null, { status: 503 }), observation, 2_250);

    assert.match(observation.requestId, /^[0-9a-f-]{36}$/);
    assert.deepEqual(event, {
      event: "http_request_completed",
      requestId: observation.requestId,
      method: "POST",
      path: "/api/orders",
      status: 503,
      durationMs: 250,
      cfRay: "",
      createdAt: new Date(2_250).toISOString(),
    });
    assert.equal(normalizeRequestId("ok:value"), "ok:value");
    assert.equal(normalizeRequestId("not safe"), "");
  });

  it("emits enabled completion logs with severity derived from HTTP status", () => {
    const entries = [];
    const logger = {
      log: (value) => entries.push(["log", value]),
      warn: (value) => entries.push(["warn", value]),
      error: (value) => entries.push(["error", value]),
    };

    assert.equal(emitRequestCompletionLog({ status: 200 }, {}, logger), false);
    assert.equal(emitRequestCompletionLog({ status: 200 }, { OBSERVABILITY_HTTP_LOGS: "true" }, logger), true);
    assert.equal(emitRequestCompletionLog({ status: 429 }, { OBSERVABILITY_HTTP_LOGS: "true" }, logger), true);
    assert.equal(emitRequestCompletionLog({ status: 503 }, { OBSERVABILITY_HTTP_LOGS: "true" }, logger), true);
    assert.deepEqual(entries.map(([severity]) => severity), ["log", "warn", "error"]);
    assert.deepEqual(entries.map(([, value]) => JSON.parse(value).status), [200, 429, 503]);
  });
});

describe("request stage timings", () => {
  it("adds recorded stage durations to Server-Timing only when detail is enabled", async () => {
    const observation = createRequestObservation(new Request("https://api.example.test/api/x"), 1000, { detailTiming: true });
    recordRequestStage(observation.request, "auth_user", 120.4);
    recordRequestStage(observation.request, "auth_profile", 80);
    const response = finalizeObservedResponse(new Response("ok"), observation, 1300);
    assert.equal(response.headers.get("Server-Timing"), "app;dur=300, auth_user;dur=120, auth_profile;dur=80");
  });

  it("keeps the existing Server-Timing value when detail is disabled", () => {
    const observation = createRequestObservation(new Request("https://api.example.test/api/x"), 1000);
    recordRequestStage(observation.request, "auth_user", 50);
    const response = finalizeObservedResponse(new Response("ok"), observation, 1100);
    assert.equal(response.headers.get("Server-Timing"), "app;dur=100");
  });

  it("ignores unknown requests and unsafe stage names", () => {
    recordRequestStage(new Request("https://api.example.test/"), "auth_user", 5);
    const observation = createRequestObservation(new Request("https://api.example.test/api/x"), 1000, { detailTiming: true });
    recordRequestStage(observation.request, "bad name;dur=1", 5);
    recordRequestStage(observation.request, "auth_user", Number.NaN);
    assert.equal(finalizeObservedResponse(new Response("ok"), observation, 1010).headers.get("Server-Timing"), "app;dur=10");
  });
});
