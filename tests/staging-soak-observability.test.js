import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  percentile,
  summarizeSamples,
  validateSoakEnvironment,
} from "../scripts/staging-soak-observability.mjs";

const exactStaging = {
  STAGING_SOAK_ALLOW_REMOTE: "true",
  STAGING_SOAK_ENVIRONMENT: "staging",
  STAGING_SOAK_API_URL: "https://api-staging.kumeelalnahab.com",
  STAGING_SOAK_FRONTEND_URL: "https://staging.kumeelalnahab.com",
  STAGING_SUPABASE_REF: "dfxmvsydcjabmlkzmsru",
  STAGING_DB_HOST: "aws-0-ap-northeast-1.pooler.supabase.com",
  STAGING_DB_USER: "postgres.dfxmvsydcjabmlkzmsru",
  STAGING_DB_PASSWORD: "test-only",
  CLOUDFLARE_ACCOUNT_ID: "507f6fe5b3957bfe68fcc7f91534c3c3",
  CLOUDFLARE_STAGING_QUEUE: "tarkeeb-import-jobs-staging",
  CLOUDFLARE_API_TOKEN: "test-only",
};

describe("Staging soak observability gate", () => {
  it("accepts only the exact Staging topology", () => {
    assert.equal(validateSoakEnvironment(exactStaging).supabaseRef, "dfxmvsydcjabmlkzmsru");
    assert.throws(
      () => validateSoakEnvironment({ ...exactStaging, STAGING_SOAK_API_URL: "https://api.kumeelalnahab.com" }),
      /Refusing non-Staging apiUrl/
    );
  });

  it("calculates nearest-rank percentiles", () => {
    assert.equal(percentile([40, 10, 30, 20], 0.5), 20);
    assert.equal(percentile([40, 10, 30, 20], 0.95), 40);
    assert.equal(percentile([], 0.95), null);
  });

  it("fails an availability or latency threshold breach", () => {
    const thresholds = { minSuccessRate: 1, maxP95Ms: 100, maxP99Ms: 200 };
    assert.equal(summarizeSamples([
      { ok: true, durationMs: 20 },
      { ok: true, durationMs: 50 },
    ], thresholds).ok, true);
    assert.equal(summarizeSamples([
      { ok: true, durationMs: 20 },
      { ok: false, durationMs: 10 },
    ], thresholds).ok, false);
    assert.equal(summarizeSamples([
      { ok: true, durationMs: 250 },
    ], thresholds).ok, false);
  });
});
