import fs from "node:fs";
import path from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";

const edgeApiDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const configPath = path.join(edgeApiDir, "wrangler.toml");
const source = fs.readFileSync(configPath, "utf8");
const checks = [];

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
  const sections = [];
  for (let start = 0; start < lines.length; start += 1) {
    if (lines[start].trim() !== marker) continue;
    const body = [];
    for (let index = start + 1; index < lines.length; index += 1) {
      if (/^\s*\[/.test(lines[index])) break;
      body.push(lines[index]);
    }
    sections.push(body.join("\n"));
  }
  return sections;
}

function readBoolean(body, key) {
  const match = body.match(new RegExp(`^\\s*${key}\\s*=\\s*(true|false)\\s*$`, "mi"));
  return match ? match[1].toLowerCase() === "true" : null;
}

function readNumber(body, key) {
  const match = body.match(new RegExp(`^\\s*${key}\\s*=\\s*([0-9]+(?:\\.[0-9]+)?)\\s*$`, "m"));
  return match ? Number(match[1]) : null;
}

function readString(body, key) {
  const match = body.match(new RegExp(`^\\s*${key}\\s*=\\s*"([^"]*)"`, "m"));
  return match?.[1]?.trim() || "";
}

function addCheck(name, ok, actual) {
  checks.push({ name, ok: Boolean(ok), actual });
}

function validateEnvironment(prefix, expectedLogSamplingRate) {
  const label = prefix ? "staging" : "production";
  const sectionPrefix = prefix ? `${prefix}.` : "";
  const observability = readSection(`${sectionPrefix}observability`);
  const logs = readSection(`${sectionPrefix}observability.logs`);
  const traces = readSection(`${sectionPrefix}observability.traces`);
  const vars = readSection(prefix ? `${prefix}.vars` : "vars");

  const enabled = readBoolean(observability, "enabled");
  const logSamplingRate = readNumber(logs, "head_sampling_rate");
  const logsEnabled = readBoolean(logs, "enabled");
  const logsPersist = readBoolean(logs, "persist");
  const invocationLogs = readBoolean(logs, "invocation_logs");
  const tracesEnabled = readBoolean(traces, "enabled");
  const traceSamplingRate = readNumber(traces, "head_sampling_rate");
  const tracesPersist = readBoolean(traces, "persist");
  const structuredLogs = readString(vars, "OBSERVABILITY_HTTP_LOGS");
  const legacyQueryCredentials = readString(vars, "LEGACY_QUERY_CREDENTIALS_ENABLED");

  addCheck(`${label}_observability_enabled`, enabled === true, enabled);
  addCheck(`${label}_logs_enabled`, logsEnabled === true, logsEnabled);
  addCheck(`${label}_logs_persist`, logsPersist === true, logsPersist);
  addCheck(`${label}_log_sampling_rate`, logSamplingRate === expectedLogSamplingRate, logSamplingRate);
  addCheck(`${label}_invocation_logs_privacy`, invocationLogs === false, invocationLogs);
  addCheck(`${label}_structured_http_logs`, structuredLogs === "true", structuredLogs || "missing");
  addCheck(
    `${label}_legacy_query_credential_policy`,
    legacyQueryCredentials === (prefix ? "false" : "true"),
    legacyQueryCredentials || "missing",
  );
  addCheck(`${label}_traces_query_secret_guard`, tracesEnabled === false, tracesEnabled);
  addCheck(`${label}_trace_sampling_disabled`, traceSamplingRate === 0, traceSamplingRate);
  addCheck(`${label}_trace_persistence_disabled`, tracesPersist === false, tracesPersist);
}

validateEnvironment("", 0.25);
validateEnvironment("env.staging", 1);

const productionR2 = readArraySections("r2_buckets").find(
  (section) => readString(section, "binding") === "FILES_BUCKET",
);
const productionSecrets = readSection("secrets");
addCheck(
  "production_r2_native_binding",
  Boolean(productionR2) && readString(productionR2, "bucket_name") === "rentit-files",
  productionR2 ? readString(productionR2, "bucket_name") : "missing",
);
addCheck(
  "production_r2_runtime_token_removed",
  !/\bCLOUDFLARE_R2_TOKEN\b/u.test(productionSecrets),
  /\bCLOUDFLARE_R2_TOKEN\b/u.test(productionSecrets) ? "required" : "not_required",
);

const ok = checks.every((check) => check.ok);
console.log(JSON.stringify({ ok, configPath, checks }, null, 2));
process.exit(ok ? 0 : 1);
