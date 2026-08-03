import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  evaluateMonitoringState,
  summarizeSamples,
  validateProductionMonitorEnvironment,
} from "../scripts/production-slo-monitor.mjs";

const exactProduction = {
  PRODUCTION_MONITOR_ALLOW_REMOTE: "true",
  PRODUCTION_MONITOR_ENVIRONMENT: "production",
  PRODUCTION_MONITOR_API_URL: "https://api.kumeelalnahab.com",
  PRODUCTION_MONITOR_FRONTEND_URL: "https://kumeelalnahab.com",
  PRODUCTION_SUPABASE_REF: "ebpdlfweiojtqwrragzc",
  PRODUCTION_DB_HOST: "aws-1-ap-northeast-1.pooler.supabase.com",
  PRODUCTION_DB_USER: "postgres.ebpdlfweiojtqwrragzc",
  PRODUCTION_DB_PASSWORD: "test-only",
  CLOUDFLARE_ACCOUNT_ID: "507f6fe5b3957bfe68fcc7f91534c3c3",
  CLOUDFLARE_PRODUCTION_QUEUE: "tarkeeb-import-jobs",
  CLOUDFLARE_PRODUCTION_MONITORING_KV: "8711e7e415f34abba4fd50c91f8a61cf",
  CLOUDFLARE_API_TOKEN: "test-only",
};

describe("Production SLO monitor", () => {
  it("accepts only the exact Production topology", () => {
    assert.equal(
      validateProductionMonitorEnvironment(exactProduction).supabaseRef,
      "ebpdlfweiojtqwrragzc",
    );
    assert.throws(
      () =>
        validateProductionMonitorEnvironment({
          ...exactProduction,
          PRODUCTION_SUPABASE_REF: "dfxmvsydcjabmlkzmsru",
        }),
      /Refusing unexpected Production supabaseRef/,
    );
    assert.throws(
      () =>
        validateProductionMonitorEnvironment({
          ...exactProduction,
          PRODUCTION_MONITOR_ALLOW_REMOTE: "false",
        }),
      /requires PRODUCTION_MONITOR_ALLOW_REMOTE=true/,
    );
    assert.throws(
      () =>
        validateProductionMonitorEnvironment({
          ...exactProduction,
          PRODUCTION_MONITOR_API_URL: "https://api-staging.kumeelalnahab.com",
        }),
      /Refusing unexpected Production apiUrl/,
    );
  });

  it("fails latency or availability outside SLO", () => {
    const thresholds = {
      minSuccessRate: 1,
      maxP95Ms: 100,
      maxP99Ms: 200,
    };
    assert.equal(
      summarizeSamples(
        [
          { ok: true, durationMs: 20 },
          { ok: true, durationMs: 50 },
        ],
        thresholds,
      ).ok,
      true,
    );
    assert.equal(
      summarizeSamples([{ ok: false, durationMs: 20 }], thresholds).ok,
      false,
    );
  });

  it("keeps one outlier in p99 without treating it as sustained p95 latency", () => {
    const samples = Array.from({ length: 20 }, (_, index) => ({
      ok: true,
      durationMs: index === 19 ? 1_200 : 100,
    }));
    const summary = summarizeSamples(samples, {
      minSuccessRate: 1,
      maxP95Ms: 100,
      maxP99Ms: 1_500,
    });

    assert.equal(summary.p95Ms, 100);
    assert.equal(summary.p99Ms, 1_200);
    assert.equal(summary.ok, true);
  });

  it("detects recent critical incidents and abnormal rate limits", () => {
    const healthy = {
      before: {
        http_5xx: 2,
        supabase_failed: 0,
        zamil_sync_failed: 0,
        rate_limit: 4,
      },
      after: {
        http_5xx: 2,
        supabase_failed: 0,
        zamil_sync_failed: 0,
        rate_limit: 5,
      },
      lastIncidents: [],
      nowMs: Date.parse("2026-08-03T18:00:00Z"),
      lookbackMs: 20 * 60_000,
      maxRateLimitToday: 100,
      maxRateLimitDelta: 10,
    };
    assert.equal(evaluateMonitoringState(healthy).ok, true);
    assert.equal(
      evaluateMonitoringState({
        ...healthy,
        lastIncidents: [
          {
            category: "http_5xx",
            status: 500,
            path: "/api/orders",
            createdAt: "2026-08-03T17:55:00Z",
          },
        ],
      }).ok,
      false,
    );
    assert.equal(
      evaluateMonitoringState({
        ...healthy,
        after: { ...healthy.after, rate_limit: 20 },
      }).ok,
      false,
    );
    assert.equal(
      evaluateMonitoringState({
        ...healthy,
        after: { ...healthy.after, http_5xx: 3 },
      }).ok,
      false,
    );
    assert.equal(
      evaluateMonitoringState({
        ...healthy,
        lastIncidents: [
          {
            category: "http_5xx",
            status: 500,
            path: "/api/orders",
            createdAt: "2026-08-03T15:00:00Z",
          },
        ],
      }).ok,
      true,
    );
  });
});
