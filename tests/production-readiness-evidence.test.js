import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  REQUIRED_STAGING_WORKFLOWS,
  evaluateWorkflowEvidence,
  validateReadinessEnvironment,
} from "../scripts/production-readiness-evidence.mjs";

const sha = "a".repeat(40);
const exactEnvironment = {
  GITHUB_REPOSITORY: "Bobmor9610/bobby",
  GITHUB_REF: "refs/heads/main",
  GITHUB_SHA: sha,
  GITHUB_TOKEN: "test-only",
  PRODUCTION_READINESS_MAX_AGE_HOURS: "24",
};

function successfulRuns(updatedAt = "2026-08-03T12:00:00.000Z") {
  return REQUIRED_STAGING_WORKFLOWS.map((name, index) => ({
    id: index + 1,
    name,
    head_sha: sha,
    status: "completed",
    conclusion: "success",
    updated_at: updatedAt,
    html_url: `https://example.test/runs/${index + 1}`,
    run_attempt: 1,
  }));
}

describe("Production readiness evidence gate", () => {
  it("accepts only main in the canonical repository", () => {
    assert.equal(validateReadinessEnvironment(exactEnvironment).sha, sha);
    assert.throws(
      () =>
        validateReadinessEnvironment({
          ...exactEnvironment,
          GITHUB_REF: "refs/heads/feature",
        }),
      /must run from refs\/heads\/main/,
    );
    assert.throws(
      () =>
        validateReadinessEnvironment({
          ...exactEnvironment,
          GITHUB_REPOSITORY: "fork/bobby",
        }),
      /unexpected repository/,
    );
  });

  it("requires every successful workflow on the exact SHA", () => {
    const now = new Date("2026-08-03T13:00:00.000Z");
    assert.equal(
      evaluateWorkflowEvidence({ runs: successfulRuns(), sha, now }).ok,
      true,
    );

    const withoutRelease = successfulRuns().filter(
      (run) => run.name !== "Staging Release Gate",
    );
    const missing = evaluateWorkflowEvidence({
      runs: withoutRelease,
      sha,
      now,
    });
    assert.equal(missing.ok, false);
    assert.deepEqual(missing.missing, ["Staging Release Gate"]);

    const wrongSha = successfulRuns().map((run) => ({
      ...run,
      head_sha: "b".repeat(40),
    }));
    assert.equal(
      evaluateWorkflowEvidence({ runs: wrongSha, sha, now }).missing.length,
      5,
    );
  });

  it("rejects stale and failed evidence", () => {
    const now = new Date("2026-08-05T13:00:00.000Z");
    const stale = evaluateWorkflowEvidence({
      runs: successfulRuns(),
      sha,
      now,
      maxAgeHours: 24,
    });
    assert.equal(stale.ok, false);
    assert.deepEqual(stale.stale, [...REQUIRED_STAGING_WORKFLOWS]);

    const failedRuns = successfulRuns("2026-08-05T12:00:00.000Z");
    failedRuns[0].conclusion = "failure";
    const failed = evaluateWorkflowEvidence({
      runs: failedRuns,
      sha,
      now,
      maxAgeHours: 24,
    });
    assert.deepEqual(failed.missing, [REQUIRED_STAGING_WORKFLOWS[0]]);
  });
});
