import { execFile } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { findStagingProviderIsolationViolations } from "../src/services/zamilProviderTarget.js";

const execFileAsync = promisify(execFile);
const edgeApiDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const configPath = path.join(edgeApiDir, "wrangler.toml");
const source = fs.readFileSync(configPath, "utf8");
const remote = process.argv.includes("--remote");
const checks = [];

const REQUIRED_SECRETS = [
  "INTERNAL_PROXY_SECRET",
  "JWT_SECRET",
  "SUPABASE_PUBLISHABLE_KEY",
  "SUPABASE_SECRET_KEY",
  "SYNC_TOKEN",
  "VPS_AUTOMATION_TOKEN",
  "TECHNICIAN_APP_API_KEY",
  "WEB_PUSH_PRIVATE_KEY",
  "WHATSAPP_VERIFY_TOKEN",
  "FIREBASE_SERVICE_ACCOUNT_JSON",
];

function addCheck(name, ok, details = {}) {
  checks.push({ name, ok: Boolean(ok), ...details });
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

function readArraySections(section) {
  const lines = source.split(/\r?\n/);
  const marker = `[[${section}]]`;
  const blocks = [];
  for (let index = 0; index < lines.length; index += 1) {
    if (lines[index].trim() !== marker) continue;
    const body = [];
    for (let cursor = index + 1; cursor < lines.length; cursor += 1) {
      if (/^\s*\[/.test(lines[cursor])) break;
      body.push(lines[cursor]);
    }
    blocks.push(body.join("\n"));
  }
  return blocks;
}

function readString(body, key) {
  const match = body.match(new RegExp(`^\\s*${key}\\s*=\\s*"([^"]*)"`, "m"));
  return match?.[1]?.trim() || "";
}

function readTopLevelString(key) {
  const topLevel = source.split(/^\s*\[/m)[0];
  return readString(topLevel, key);
}

function readQuotedList(body, key) {
  const match = body.match(new RegExp(`^\\s*${key}\\s*=\\s*\\[([^\\]]*)\\]`, "m"));
  return [...String(match?.[1] || "").matchAll(/"([^"]+)"/g)].map((entry) => entry[1]);
}

function hasExplicitEmptyList(body, key) {
  return new RegExp(`^\\s*${key}\\s*=\\s*\\[\\s*\\]`, "m").test(body);
}

// Staging may run no cron, or exactly the dedicated monitoring-alert cron. The scheduled
// handler runs only the alert for that expression (see monitoringAlertService.js).
export const STAGING_ALLOWED_ALERT_CRON = "2-59/10 * * * *";
export function isAllowedStagingCronList(body) {
  if (hasExplicitEmptyList(body, "crons")) return true;
  const match = String(body || "").match(/^\s*crons\s*=\s*\[([^\]]*)\]/m);
  if (!match) return false;
  const entries = [...match[1].matchAll(/"([^"]*)"/g)].map((entry) => entry[1]);
  const leftover = match[1].replace(/"[^"]*"/g, "").replace(/[\s,]/g, "");
  return leftover === "" && entries.length === 1 && entries[0] === STAGING_ALLOWED_ALERT_CRON;
}

function readCustomDomainRoutes(body) {
  return [...body.matchAll(/pattern\s*=\s*"([^"]+)"\s*,\s*custom_domain\s*=\s*true/g)]
    .map((entry) => entry[1]);
}

function supabaseProjectRef(value) {
  try {
    const hostname = new URL(value).hostname.toLowerCase();
    const match = hostname.match(/^([a-z0-9-]+)\.(?:storage\.)?supabase\.co$/);
    return match?.[1] || "";
  } catch {
    return "";
  }
}

function isPlaceholder(value) {
  return !value || /required|replace|change[_-]?me|placeholder/i.test(value) || /^0+$/.test(value);
}

async function runWrangler(args) {
  const executable = process.platform === "win32" ? "npx.cmd" : "npx";
  const { stdout } = await execFileAsync(executable, ["wrangler", ...args], {
    cwd: edgeApiDir,
    timeout: 60_000,
    maxBuffer: 4 * 1024 * 1024,
  });
  return stdout;
}

function validateLocalConfig() {
  const productionName = readTopLevelString("name");
  const staging = readSection("env.staging");
  const stagingTriggers = readSection("env.staging.triggers");
  const stagingVars = readSection("env.staging.vars");
  const productionVars = readSection("vars");
  const stagingSecrets = readSection("env.staging.secrets");
  const productionQueue = readString(readArraySections("queues.producers")[0] || "", "queue");
  const stagingQueue = readString(readArraySections("env.staging.queues.producers")[0] || "", "queue");
  const productionKv = readString(readArraySections("kv_namespaces")[0] || "", "id");
  const stagingKv = readString(readArraySections("env.staging.kv_namespaces")[0] || "", "id");
  const productionMonitoringCounter = readArraySections("durable_objects.bindings")[0] || "";
  const stagingMonitoringCounter = readArraySections("env.staging.durable_objects.bindings")[0] || "";
  const stagingName = readString(staging, "name");
  const productionSupabaseUrl = readString(productionVars, "SUPABASE_URL");
  const stagingSupabaseUrl = readString(stagingVars, "SUPABASE_URL");
  const productionProjectRef = supabaseProjectRef(productionSupabaseUrl);
  const stagingProjectRef = supabaseProjectRef(stagingSupabaseUrl);
  const stagingJwksUrl = readString(stagingVars, "SUPABASE_JWKS_URL");
  const stagingStorageEndpoint = readString(stagingVars, "SUPABASE_STORAGE_S3_ENDPOINT");
  const productionR2Bucket = readString(productionVars, "CLOUDFLARE_R2_BUCKET");
  const stagingR2Bucket = readString(stagingVars, "CLOUDFLARE_R2_BUCKET");
  const stagingR2Binding = readArraySections("env.staging.r2_buckets")[0] || "";
  const productionStorageBucket = readString(productionVars, "SUPABASE_STORAGE_S3_BUCKET");
  const stagingStorageBucket = readString(stagingVars, "SUPABASE_STORAGE_S3_BUCKET");
  const stagingWebPushPublicKey = readString(stagingVars, "WEB_PUSH_PUBLIC_KEY");
  const requiredSecrets = readQuotedList(stagingSecrets, "required");
  const stagingCustomDomains = readCustomDomainRoutes(staging);

  addCheck("staging_worker_name", stagingName.includes("staging") && stagingName !== productionName, {
    value: stagingName || "missing",
  });
  addCheck(
    "staging_has_dedicated_domain",
    stagingCustomDomains.length === 1 && stagingCustomDomains[0] === "api-staging.trkeebpro.app",
    { value: stagingCustomDomains.join(",") || "missing-or-invalid" }
  );
  addCheck("staging_cron_alert_only", isAllowedStagingCronList(stagingTriggers), {
    value: hasExplicitEmptyList(stagingTriggers, "crons") ? "explicitly disabled" : "monitoring alert only",
  });
  addCheck(
    "staging_supabase_project",
    Boolean(stagingProjectRef) && !isPlaceholder(stagingProjectRef) && stagingProjectRef !== productionProjectRef,
    { value: stagingProjectRef || "missing-or-invalid" }
  );
  addCheck(
    "staging_supabase_jwks",
    Boolean(stagingProjectRef) && stagingJwksUrl.startsWith(`${stagingSupabaseUrl}/auth/v1/`),
    { value: stagingJwksUrl ? "configured" : "missing" }
  );
  addCheck(
    "staging_storage_endpoint",
    Boolean(stagingProjectRef) && supabaseProjectRef(stagingStorageEndpoint) === stagingProjectRef,
    { value: stagingStorageEndpoint ? "configured" : "missing" }
  );
  addCheck("staging_kv_namespace", /^[a-f0-9]{32}$/i.test(stagingKv) && !isPlaceholder(stagingKv) && stagingKv !== productionKv, {
    value: stagingKv || "missing",
  });
  addCheck(
    "staging_monitoring_counter",
    readString(productionMonitoringCounter, "name") === "MONITORING_COUNTER" &&
      readString(stagingMonitoringCounter, "name") === "MONITORING_COUNTER" &&
      readString(productionMonitoringCounter, "class_name") === "MonitoringCounter" &&
      readString(stagingMonitoringCounter, "class_name") === "MonitoringCounter" &&
      stagingName !== productionName,
    { value: stagingMonitoringCounter ? `${stagingName}:MonitoringCounter` : "missing" }
  );
  addCheck("staging_queue", stagingQueue.includes("staging") && stagingQueue !== productionQueue, {
    value: stagingQueue || "missing",
  });
  addCheck("staging_r2_bucket", stagingR2Bucket.includes("staging") && stagingR2Bucket !== productionR2Bucket, {
    value: stagingR2Bucket || "missing",
  });
  addCheck(
    "staging_r2_binding",
    readString(stagingR2Binding, "binding") === "FILES_BUCKET" &&
      readString(stagingR2Binding, "bucket_name") === stagingR2Bucket,
    { value: readString(stagingR2Binding, "bucket_name") || "missing" }
  );
  addCheck(
    "staging_supabase_storage_bucket",
    stagingStorageBucket.includes("staging") && stagingStorageBucket !== productionStorageBucket,
    { value: stagingStorageBucket || "missing" }
  );
  addCheck("staging_web_push_public_key", !isPlaceholder(stagingWebPushPublicKey), {
    value: stagingWebPushPublicKey ? "configured" : "missing",
  });
  addCheck(
    "auth_rolling_migration_enabled",
    readString(stagingVars, "AUTH_ROLLING_MIGRATION_ENABLED") === "true" &&
      readString(productionVars, "AUTH_ROLLING_MIGRATION_ENABLED") === "true",
    { value: "staging=true,production=true" },
  );
  addCheck(
    "auth_account_lifecycle_enabled",
    readString(stagingVars, "AUTH_ACCOUNT_LIFECYCLE_ENABLED") === "true" &&
      readString(productionVars, "AUTH_ACCOUNT_LIFECYCLE_ENABLED") === "true",
    { value: "staging=true,production=true" },
  );
  const awFinanceFlags = ["AW_V2_HTTP_ENABLED", "AW_V2_WRITES_ENABLED", "FINANCE_HTTP_ENABLED", "FINANCE_WRITES_ENABLED"];
  addCheck(
    "aw_finance_flags_together_in_production",
    ["true", "false"].some((value) => awFinanceFlags.every((flag) => readString(productionVars, flag) === value)),
    { value: awFinanceFlags.map((flag) => `${flag}=${readString(productionVars, flag) || "missing"}`).join(",") },
  );
  addCheck(
    "aw_finance_flags_declared_in_staging",
    awFinanceFlags.every((flag) => ["true", "false"].includes(readString(stagingVars, flag))),
    { value: awFinanceFlags.map((flag) => `${flag}=${readString(stagingVars, flag) || "missing"}`).join(",") },
  );
  const missingSecretDeclarations = REQUIRED_SECRETS.filter((name) => !requiredSecrets.includes(name));
  addCheck("staging_secret_declarations", missingSecretDeclarations.length === 0, {
    missing: missingSecretDeclarations,
  });

  const declaredProviderVars = Object.fromEntries(
    [...stagingVars.matchAll(/^\s*(ZAMIL_[A-Z0-9_]*)\s*=\s*"([^"]*)"/gm)].map((match) => [match[1], match[2]]),
  );
  const simulatorBinding = source.match(/\[\[env\.staging\.services\]\]\s*binding\s*=\s*"ZAMIL_SIMULATOR"\s*service\s*=\s*"([^"]+)"/);
  const providerServices = simulatorBinding ? { ZAMIL_SIMULATOR: simulatorBinding[1] } : {};
  const providerViolations = findStagingProviderIsolationViolations({ vars: declaredProviderVars, services: providerServices });
  addCheck("staging_provider_isolation", providerViolations.length === 0, { violations: providerViolations });

  return { stagingQueue, stagingKv, stagingR2Bucket, requiredSecrets };
}

async function validateRemoteResources(expected) {
  const [secretOutput, queueOutput, kvOutput, r2Output] = await Promise.all([
    runWrangler(["secret", "list", "--env", "staging", "--format", "json", "--config", "wrangler.toml"]),
    runWrangler(["queues", "list", "--config", "wrangler.toml"]),
    runWrangler(["kv", "namespace", "list", "--config", "wrangler.toml"]),
    runWrangler(["r2", "bucket", "list", "--config", "wrangler.toml"]),
  ]);
  const listedSecrets = JSON.parse(secretOutput).map((entry) => entry.name);
  const missingSecrets = expected.requiredSecrets.filter((name) => !listedSecrets.includes(name));
  addCheck("remote_staging_secrets", missingSecrets.length === 0, { missing: missingSecrets });
  const providerSecretViolations = listedSecrets.filter((name) => /^ZAMIL_/.test(name));
  addCheck("remote_staging_provider_secrets", providerSecretViolations.length === 0, { violations: providerSecretViolations });
  addCheck("remote_staging_queue", queueOutput.includes(expected.stagingQueue), { value: expected.stagingQueue });
  addCheck("remote_staging_kv", kvOutput.includes(expected.stagingKv), { value: expected.stagingKv });
  addCheck("remote_staging_r2", r2Output.includes(expected.stagingR2Bucket), { value: expected.stagingR2Bucket });
}

async function main() {
  const expected = validateLocalConfig();
  if (remote && checks.every((check) => check.ok)) {
    await validateRemoteResources(expected);
  }

  const ok = checks.every((check) => check.ok);
  console.log(JSON.stringify({
    ok,
    mode: remote ? "config-and-remote" : "config-only",
    configPath,
    checks,
  }, null, 2));
  process.exit(ok ? 0 : 1);
}

const isDirectRun = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isDirectRun) main().catch((error) => {
  console.error(JSON.stringify({
    ok: false,
    mode: remote ? "config-and-remote" : "config-only",
    error: String(error?.message || error || "Staging safety gate failed"),
  }, null, 2));
  process.exit(1);
});
