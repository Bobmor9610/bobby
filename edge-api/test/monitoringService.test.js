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
    store,
  };
}

function createCounterNamespace() {
  const objects = new Map();
  const getCounts = (name) => {
    if (!objects.has(name)) {
      objects.set(name, new Map());
    }
    return objects.get(name);
  };
  return {
    getByName(name) {
      const counts = getCounts(name);
      return {
        async increment(category) {
          const next = Number(counts.get(category) || 0) + 1;
          counts.set(category, next);
          return next;
        },
        async readCounts(categories) {
          return Object.fromEntries(categories.map((category) => [category, Number(counts.get(category) || 0)]));
        },
      };
    },
    count(name, category) {
      return Number(getCounts(name).get(category) || 0);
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

    const browserLoginIncident = classifyMonitoringIncident(
      new Request("https://api.example.test/api/auth/browser/login", { method: "POST" }),
      new Response("failed", { status: 401 })
    );
    assert.equal(browserLoginIncident.category, "login_failed");

    const mobileLoginIncident = classifyMonitoringIncident(
      new Request("https://api.example.test/api/mobile/auth/login", { method: "POST" }),
      new Response("failed", { status: 401 })
    );
    assert.equal(mobileLoginIncident.category, "login_failed");

    const rateLimitIncident = classifyMonitoringIncident(
      new Request("https://api.example.test/api/orders"),
      new Response("slow down", { status: 429 })
    );
    assert.equal(rateLimitIncident.category, "rate_limit");
  });

  it("records incident details in KV and counts atomically through the Durable Object", async () => {
    const kv = createKv();
    const counter = createCounterNamespace();
    const request = new Request("https://api.example.test/api/orders", {
      headers: {
        "CF-Connecting-IP": "203.0.113.10",
        "CF-Ray": "ray-123",
        "X-Request-ID": "request-123",
        "User-Agent": "node-test",
      },
    });

    const env = { LICENSE_KV: kv, MONITORING_COUNTER: counter };
    await recordMonitoringIncident(env, request, {
      category: "http_5xx",
      severity: "critical",
      status: 500,
      message: "Database failed",
    });

    const summary = await readMonitoringSummary(env);
    const today = new Date().toISOString().slice(0, 10);

    assert.equal(summary.available, true);
    assert.equal(summary.counterAvailable, true);
    assert.equal(summary.counterSource, "durable_object_with_legacy_kv_baseline");
    assert.equal(summary.countersToday.http_5xx, 1);
    assert.equal(counter.count(`monitoring:${today}`, "http_5xx"), 1);
    assert.equal(kv.store.has(`monitoring:counter:${today}:http_5xx`), false);
    assert.equal(summary.lastIncidents.http_5xx.status, 500);
    assert.equal(summary.lastIncidents.http_5xx.requestId, "request-123");
    assert.equal(summary.lastIncidents.http_5xx.cfRay, "ray-123");
    assert.equal(summary.recentIncidents.length, 1);
  });

  it("adds the legacy KV baseline during the transition without writing new KV counters", async () => {
    const kv = createKv();
    const counter = createCounterNamespace();
    const today = new Date().toISOString().slice(0, 10);
    await kv.put(`monitoring:counter:${today}:rate_limit`, "4");

    await recordMonitoringIncident(
      { LICENSE_KV: kv, MONITORING_COUNTER: counter },
      new Request("https://api.example.test/api/orders"),
      { category: "rate_limit", severity: "warning", status: 429 }
    );

    const summary = await readMonitoringSummary({ LICENSE_KV: kv, MONITORING_COUNTER: counter });

    assert.equal(summary.countersToday.rate_limit, 5);
    assert.equal(await kv.get(`monitoring:counter:${today}:rate_limit`), "4");
  });

  it("reports a degraded counter state if the Durable Object cannot be read", async () => {
    const kv = createKv();
    const summary = await readMonitoringSummary({
      LICENSE_KV: kv,
      MONITORING_COUNTER: {
        getByName() {
          return {
            async readCounts() {
              throw new Error("Durable Object unavailable");
            },
          };
        },
      },
    });

    assert.equal(summary.available, true);
    assert.equal(summary.counterAvailable, false);
    assert.equal(summary.counterSource, "legacy_kv_baseline_only");
    assert.match(summary.message, /Atomic monitoring counter is unavailable/);
  });

  it("keeps the atomic summary available when legacy KV counter reads fail", async () => {
    const kv = createKv();
    const originalGet = kv.get;
    kv.get = async (key, options) => {
      if (key.startsWith("monitoring:counter:")) {
        throw new Error("KV counter read unavailable");
      }
      return originalGet(key, options);
    };

    const summary = await readMonitoringSummary({
      LICENSE_KV: kv,
      MONITORING_COUNTER: createCounterNamespace(),
    });

    assert.equal(summary.available, true);
    assert.equal(summary.counterAvailable, true);
    assert.equal(summary.counterSource, "durable_object_with_legacy_kv_baseline");
    assert.equal(summary.countersToday.http_5xx, 0);
  });
});
