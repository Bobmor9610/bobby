#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";
import process from "node:process";

const root = process.cwd();
const legacyUrlPattern = /https?:\/\/(?:[a-z0-9-]+\.)*kumeelalnahab\.com/gi;
const cloudflareAccountId = "507f6fe5b3957bfe68fcc7f91534c3c3";
// Files whose job is to forbid the retired domain: their mentions are deny-list entries,
// not runtime URLs, and are checked by the files themselves.
const legacyDenyListFiles = new Set([
  "frontend/scripts/validate-staging-build.mjs",
  "frontend/scripts/validate-staging-config.mjs",
]);

const networkFiles = [
  ".env.example",
  ".github/workflows/deploy-production.yml",
  ".github/workflows/playwright.yml",
  ".github/workflows/production-slo-monitor.yml",
  ".github/workflows/staging-load-gate.yml",
  ".github/workflows/staging-release-gate.yml",
  ".github/workflows/staging-resilience-gate.yml",
  ".github/workflows/staging-resource-readiness.yml",
  "desktop/package.json",
  "edge-api/scripts/validate-staging-config.mjs",
  "edge-api/src/modules/securityGateway.js",
  "edge-api/src/services/applicationService.js",
  "edge-api/wrangler.toml",
  "frontend/cloudflare/worker.js",
  "frontend/scripts/validate-staging-build.mjs",
  "frontend/scripts/validate-staging-config.mjs",
  "frontend/src/services/apiClient.js",
  "frontend/wrangler.toml",
  "package.json",
  "playwright.config.js",
  "scripts/ops-health-check.mjs",
  "scripts/production-slo-monitor.mjs",
  "scripts/production-smoke.mjs",
  "scripts/staging-http-load.mjs",
  "scripts/staging-soak-observability.mjs",
  "scripts/wait-staging-state.mjs",
  "scripts/zamil-import-runner.mjs",
];

const requirements = [
  ["edge-api/wrangler.toml", `account_id = "${cloudflareAccountId}"`],
  ["frontend/wrangler.toml", `account_id = "${cloudflareAccountId}"`],
  // Routes are Custom Domains (custom_domain = true), which need no zone_id: Cloudflare takes the
  // zone from the hostname, and the live Workers and the Staging validators use that form since R12.
  ["frontend/wrangler.toml", 'pattern = "trkeebpro.app"'],
  ["frontend/wrangler.toml", 'pattern = "www.trkeebpro.app"'],
  ["frontend/wrangler.toml", 'pattern = "staging.trkeebpro.app"'],
  ["edge-api/wrangler.toml", 'pattern = "api.trkeebpro.app"'],
  ["edge-api/wrangler.toml", 'pattern = "api-staging.trkeebpro.app"'],
  ["playwright.config.js", "https://staging.trkeebpro.app"],
];

const failures = [];

for (const relativePath of networkFiles) {
  const absolutePath = path.join(root, relativePath);
  if (!fs.existsSync(absolutePath)) {
    failures.push({ file: relativePath, reason: "missing" });
    continue;
  }
  const source = fs.readFileSync(absolutePath, "utf8");
  const legacyUrls = [...source.matchAll(legacyUrlPattern)].map((match) => match[0]);
  if (legacyUrls.length > 0 && !legacyDenyListFiles.has(relativePath)) {
    failures.push({ file: relativePath, reason: "legacy_runtime_url", values: [...new Set(legacyUrls)] });
  }
}

for (const [relativePath, requiredValue] of requirements) {
  const source = fs.readFileSync(path.join(root, relativePath), "utf8");
  if (!source.includes(requiredValue)) {
    failures.push({ file: relativePath, reason: "missing_required_value", value: requiredValue });
  }
}

const result = {
  ok: failures.length === 0,
  canonicalDomains: {
    productionFrontend: "https://trkeebpro.app",
    productionApi: "https://api.trkeebpro.app",
    stagingFrontend: "https://staging.trkeebpro.app",
    stagingApi: "https://api-staging.trkeebpro.app",
  },
  checkedFiles: networkFiles.length,
  failures,
};

console.log(JSON.stringify(result, null, 2));
process.exit(result.ok ? 0 : 1);
