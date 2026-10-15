import { execFile } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);
const frontendDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const configPath = path.join(frontendDir, "wrangler.toml");
const source = fs.readFileSync(configPath, "utf8");
const remote = process.argv.includes("--remote");
const checks = [];
const EXPECTED_CLOUDFLARE_ACCOUNT_ID = "507f6fe5b3957bfe68fcc7f91534c3c3";
const EXPECTED_CLOUDFLARE_ZONE_ID = "1e0a73e4f26e6556d73b2c27cab9df27";

function addCheck(name, ok, value) {
  checks.push({ name, ok: Boolean(ok), value });
}

function readSection(section) {
  const lines = source.split(/\r?\n/);
  const marker = `[${section}]`;
  const start = lines.findIndex((line) => line.trim() === marker);
  if (start < 0) return "";
  const body = [];
  for (let index = start + 1; index < lines.length; index += 1) {
    if (/^\s*\[/.test(lines[index])) break;
    body.push(lines[index]);
  }
  return body.join("\n");
}

function readArraySection(section) {
  const lines = source.split(/\r?\n/);
  const marker = `[[${section}]]`;
  const start = lines.findIndex((line) => line.trim() === marker);
  if (start < 0) return "";
  const body = [];
  for (let index = start + 1; index < lines.length; index += 1) {
    if (/^\s*\[/.test(lines[index])) break;
    body.push(lines[index]);
  }
  return body.join("\n");
}

function readString(body, key) {
  return body.match(new RegExp(`^\\s*${key}\\s*=\\s*"([^"]*)"`, "m"))?.[1]?.trim() || "";
}

function readTopLevelString(key) {
  return readString(source.split(/^\s*\[/m)[0], key);
}

function readQuotedList(body, key) {
  const match = body.match(new RegExp(`^\\s*${key}\\s*=\\s*\\[([^\\]]*)\\]`, "m"));
  return [...String(match?.[1] || "").matchAll(/"([^"]+)"/g)].map((entry) => entry[1]);
}

function readCustomDomains(body) {
  return [...body.matchAll(/\{([^{}]+)\}/g)]
    .map((entry) => entry[1])
    .filter((route) => /(?:^|,)\s*custom_domain\s*=\s*true(?:\s*,|\s*$)/.test(route))
    .map((route) => ({
      pattern: route.match(/(?:^|,)\s*pattern\s*=\s*"([^"]+)"/)?.[1] || "",
      zoneId: route.match(/(?:^|,)\s*zone_id\s*=\s*"([^"]+)"/)?.[1] || "",
    }));
}

async function listRemoteSecrets() {
  const executable = process.platform === "win32" ? "npx.cmd" : "npx";
  const { stdout } = await execFileAsync(
    executable,
    ["wrangler", "secret", "list", "--env", "staging", "--format", "json", "--config", "wrangler.toml"],
    { cwd: frontendDir, timeout: 60_000, maxBuffer: 4 * 1024 * 1024 }
  );
  return JSON.parse(stdout).map((entry) => entry.name);
}

async function main() {
  const productionName = readTopLevelString("name");
  const accountId = readTopLevelString("account_id");
  const staging = readSection("env.staging");
  const stagingAssets = readSection("env.staging.assets");
  const stagingService = readArraySection("env.staging.services");
  const stagingVars = readSection("env.staging.vars");
  const stagingSecrets = readSection("env.staging.secrets");
  const stagingName = readString(staging, "name");
  const domains = readCustomDomains(staging);
  const service = readString(stagingService, "service");
  const requiredSecrets = readQuotedList(stagingSecrets, "required");

  addCheck("staging_frontend_name", stagingName === "tarkeeb-pro-frontend-staging" && stagingName !== productionName, stagingName || "missing");
  addCheck("cloudflare_account_id", accountId === EXPECTED_CLOUDFLARE_ACCOUNT_ID, accountId || "missing");
  addCheck(
    "staging_frontend_domain",
    domains.length === 1 &&
      domains[0].pattern === "staging.trkeebpro.app" &&
      domains[0].zoneId === EXPECTED_CLOUDFLARE_ZONE_ID,
    domains.length ? `${domains[0].pattern}@${domains[0].zoneId || "missing-zone"}` : "missing",
  );
  addCheck("staging_api_service", service === "tarkeeb-pro-edge-api-staging", service || "missing");
  addCheck("staging_api_origin", readString(stagingVars, "API_ORIGIN") === "https://edge-api-staging.internal", readString(stagingVars, "API_ORIGIN") || "missing");
  addCheck("staging_api_fallback", readString(stagingVars, "API_FALLBACK_ORIGIN") === "https://api-staging.trkeebpro.app", readString(stagingVars, "API_FALLBACK_ORIGIN") || "missing");
  addCheck("staging_excel_origin", readString(stagingVars, "EXCEL_UPLOAD_ORIGIN") === "https://api-staging.trkeebpro.app", readString(stagingVars, "EXCEL_UPLOAD_ORIGIN") || "missing");
  addCheck("staging_assets", readString(stagingAssets, "binding") === "ASSETS" && readString(stagingAssets, "directory") === "./build", readString(stagingAssets, "directory") || "missing");
  addCheck("staging_proxy_secret_declared", requiredSecrets.length === 1 && requiredSecrets[0] === "INTERNAL_PROXY_SECRET", requiredSecrets.join(",") || "missing");
  addCheck(
    "production_identifiers_absent_from_staging",
    !stagingService.includes('service = "tarkeeb-pro-edge-api"') &&
      !stagingVars.includes('"https://api.trkeebpro.app"') &&
      !domains.some(({ pattern }) => pattern === "trkeebpro.app") &&
      !domains.some(({ pattern }) => pattern === "www.trkeebpro.app"),
    "checked"
  );

  if (remote && checks.every((check) => check.ok)) {
    const remoteSecrets = await listRemoteSecrets();
    addCheck("remote_staging_proxy_secret", remoteSecrets.includes("INTERNAL_PROXY_SECRET"), remoteSecrets.includes("INTERNAL_PROXY_SECRET") ? "configured" : "missing");
  }

  const ok = checks.every((check) => check.ok);
  console.log(JSON.stringify({ ok, mode: remote ? "config-and-remote" : "config-only", configPath, checks }, null, 2));
  process.exit(ok ? 0 : 1);
}

main().catch((error) => {
  console.error(JSON.stringify({ ok: false, mode: remote ? "config-and-remote" : "config-only", error: String(error?.message || error) }, null, 2));
  process.exit(1);
});
