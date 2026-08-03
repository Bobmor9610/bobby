#!/usr/bin/env node
import process from "node:process";
import { pathToFileURL } from "node:url";

export const EXPECTED_REPOSITORY = "Bobmor9610/bobby";
export const EXPECTED_REF = "refs/heads/main";
export const REQUIRED_STAGING_WORKFLOWS = Object.freeze([
  "Staging Release Gate",
  "Staging Load Gate",
  "Staging Resource Recovery Gate",
  "Staging Resilience Gate",
  "Staging Backup Restore Rehearsal",
]);

function text(value) {
  return String(value ?? "").trim();
}

export function validateReadinessEnvironment(env = process.env) {
  const repository = text(env.GITHUB_REPOSITORY);
  const ref = text(env.GITHUB_REF);
  const sha = text(env.GITHUB_SHA).toLowerCase();
  const token = text(env.GITHUB_TOKEN);
  const maxAgeHours = Number(env.PRODUCTION_READINESS_MAX_AGE_HOURS || 24);

  if (repository !== EXPECTED_REPOSITORY) {
    throw new Error(
      `Refusing unexpected repository: ${repository || "missing"}`,
    );
  }
  if (ref !== EXPECTED_REF) {
    throw new Error(`Production readiness must run from ${EXPECTED_REF}`);
  }
  if (!/^[0-9a-f]{40}$/.test(sha)) {
    throw new Error("GITHUB_SHA must be an exact 40-character commit SHA");
  }
  if (!token) {
    throw new Error("GITHUB_TOKEN is required to read workflow evidence");
  }
  if (!Number.isFinite(maxAgeHours) || maxAgeHours <= 0 || maxAgeHours > 168) {
    throw new Error(
      "PRODUCTION_READINESS_MAX_AGE_HOURS must be between 0 and 168",
    );
  }

  return { repository, ref, sha, token, maxAgeHours };
}

export function evaluateWorkflowEvidence({
  runs,
  sha,
  now = new Date(),
  maxAgeHours = 24,
}) {
  const nowMs = now instanceof Date ? now.getTime() : new Date(now).getTime();
  const cutoffMs = nowMs - maxAgeHours * 60 * 60 * 1000;
  const evidence = [];
  const missing = [];
  const stale = [];

  for (const workflowName of REQUIRED_STAGING_WORKFLOWS) {
    const candidates = runs
      .filter(
        (run) =>
          run?.name === workflowName &&
          run?.head_sha === sha &&
          run?.status === "completed" &&
          run?.conclusion === "success",
      )
      .sort(
        (left, right) =>
          new Date(right.updated_at || right.created_at).getTime() -
          new Date(left.updated_at || left.created_at).getTime(),
      );
    const run = candidates[0];
    if (!run) {
      missing.push(workflowName);
      continue;
    }

    const completedAt = run.updated_at || run.created_at;
    if (!completedAt || new Date(completedAt).getTime() < cutoffMs) {
      stale.push(workflowName);
      continue;
    }

    evidence.push({
      workflow: workflowName,
      runId: run.id,
      runAttempt: run.run_attempt,
      completedAt,
      url: run.html_url,
    });
  }

  return {
    ok: missing.length === 0 && stale.length === 0,
    sha,
    maxAgeHours,
    evidence,
    missing,
    stale,
  };
}

export async function fetchWorkflowRuns({
  repository,
  sha,
  token,
  fetchImpl = fetch,
}) {
  const url = new URL(
    `https://api.github.com/repos/${repository}/actions/runs`,
  );
  url.searchParams.set("head_sha", sha);
  url.searchParams.set("per_page", "100");
  const response = await fetchImpl(url, {
    headers: {
      accept: "application/vnd.github+json",
      authorization: `Bearer ${token}`,
      "x-github-api-version": "2022-11-28",
    },
  });
  if (!response.ok) {
    throw new Error(
      `GitHub Actions evidence query failed with HTTP ${response.status}`,
    );
  }
  const body = await response.json();
  if (!Array.isArray(body?.workflow_runs)) {
    throw new Error(
      "GitHub Actions evidence response did not contain workflow_runs",
    );
  }
  return body.workflow_runs;
}

export async function runReadinessGate(env = process.env, fetchImpl = fetch) {
  const target = validateReadinessEnvironment(env);
  const runs = await fetchWorkflowRuns({ ...target, fetchImpl });
  return {
    checkedAt: new Date().toISOString(),
    repository: target.repository,
    ref: target.ref,
    ...evaluateWorkflowEvidence({
      runs,
      sha: target.sha,
      maxAgeHours: target.maxAgeHours,
    }),
  };
}

async function main() {
  try {
    const report = await runReadinessGate();
    console.log(JSON.stringify(report, null, 2));
    if (!report.ok) process.exitCode = 1;
  } catch (error) {
    console.log(
      JSON.stringify(
        {
          ok: false,
          checkedAt: new Date().toISOString(),
          error: text(error?.message || error).slice(0, 500),
        },
        null,
        2,
      ),
    );
    process.exitCode = 1;
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] || "").href) {
  await main();
}
