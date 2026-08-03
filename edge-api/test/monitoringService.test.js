import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  classifyMonitoringIncident,
  readMonitoringSummary,
  recordMonitoringIncident,
} from "../src/services/monitoringService.js";

function createKv() {
  const store = new Map();
  return {
    async get(key, options = {}) {
      const value = store.get(key) || null;
      if (options?.type === "json" && value) {
        return JSON.parse(value);
      }
      return value;
    },
    async put(key, value) {
      store.set(key, String(value));
    },
    async list({ prefix = "", limit = 100 } = {}) {
      return {
        keys: [...store.keys()]
          .filter((key) => key.startsWith(prefix))
          .sort()
          .slice(0, limit)
          .map((name) => ({ name })),
      };
    },
  };
}

describe("monitoring service", () => {
  it("classifies operational failures by route", () => {
    const photoIncident = classifyMonitoringIncident(
      new Request("https://api.example.test/api/technician/work-orders/123/installation-photos", { method: "POST" }),
      new Response("failed", { status: 500 }),
      new Error("Supabase storage failed")
    );
    assert.equal(photoIncident.category, "photo_upload_failed");
    assert.equal(photoIncident.severity, "critical");

    const loginIncident = classifyMonitoringIncident(
      new Request("https://api.example.test/api/auth/login", { method: "POST" }),
      new Response("failed", { status: 401 })
    );
    assert.equal(loginIncident.category, "login_failed");

    const rateLimitIncident = classifyMonitoringIncident(
      new Request("https://api.example.test/api/orders"),
      new Response("slow down", { status: 429 })
    );
    assert.equal(rateLimitIncident.category, "rate_limit");
  });

  it("records incidents and reads a daily summary from KV", async () => {
    const kv = createKv();
    const request = new Request("https://api.example.test/api/orders", {
      headers: {
        "CF-Connecting-IP": "203.0.113.10",
        "CF-Ray": "ray-123",
        "X-Request-ID": "request-123",
        "User-Agent": "node-test",
      },
    });

    await recordMonitoringIncident({ LICENSE_KV: kv }, request, {
      category: "http_5xx",
      severity: "critical",
      status: 500,
      message: "Database failed",
    });

    const summary = await readMonitoringSummary({ LICENSE_KV: kv });

    assert.equal(summary.available, true);
    assert.equal(summary.countersToday.http_5xx, 1);
    assert.equal(summary.lastIncidents.http_5xx.status, 500);
    assert.equal(summary.lastIncidents.http_5xx.requestId, "request-123");
    assert.equal(summary.lastIncidents.http_5xx.cfRay, "ray-123");
    assert.equal(summary.recentIncidents.length, 1);
  });
});
