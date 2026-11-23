import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { zamilCaptureFailure, zamilCaptureFailureDetail } from "../src/services/zamilCaptureService.js";
import { classifyMonitoringIncident } from "../src/services/monitoringService.js";

describe("Zamil capture failure detail", () => {
  it("names the provider status and message without secrets", () => {
    const error = Object.assign(new Error("Unauthenticated. bearer abc.def.ghi"), { httpStatus: 401 });
    const detail = zamilCaptureFailureDetail(error);
    assert.match(detail, /^zamil_http_401 \| Unauthenticated/);
    assert.doesNotMatch(detail, /abc\.def\.ghi/);
    assert.ok(detail.length <= 220);
  });

  it("keeps database codes and falls back to 'unknown'", () => {
    assert.match(zamilCaptureFailureDetail(Object.assign(new Error("lock timeout"), { code: "55P03" })), /code_55P03 \| lock timeout/);
    assert.equal(zamilCaptureFailureDetail(null), "unknown");
  });

  it("leaves the client-facing failure body unchanged", () => {
    const failure = zamilCaptureFailure(Object.assign(new Error("boom"), { httpStatus: 500 }));
    assert.deepEqual(Object.keys(failure).sort(), ["code", "message", "status"]);
    assert.equal(failure.status, 503);
  });

  it("puts the header reason into the monitoring incident", () => {
    const request = new Request("https://api.example.test/api/operations/orders/1/close-request", { method: "POST" });
    const response = new Response("{}", { status: 503, headers: { "x-rentit-incident-detail": "zamil_http_401 | Unauthenticated." } });
    const incident = classifyMonitoringIncident(request, response);
    assert.equal(incident.category, "http_5xx");
    assert.equal(incident.message, "zamil_http_401 | Unauthenticated.");
  });
});
