#!/usr/bin/env node
import { spawnSync } from "node:child_process";
import process from "node:process";
import { loadEnvFiles, resolveEnvCandidates } from "./load-env.mjs";

const envFiles = resolveEnvCandidates(process.cwd());
loadEnvFiles(envFiles);

function hasValue(name) {
  return String(process.env[name] || "").trim().length > 0;
}

function markMissing(missing, name, reason = "required") {
  if (!hasValue(name)) {
    missing.push({ name, reason });
  }
}

const missing = [];
const warnings = [];
const checkCloudflare = String(process.env.PREFLIGHT_CHECK_CLOUDFLARE || "").trim().toLowerCase() === "true";

if (!checkCloudflare) {
  for (const name of [
    "INTERNAL_PROXY_SECRET",
    "JWT_SECRET",
    "TECHNICIAN_APP_API_KEY",
    "SUPABASE_STORAGE_S3_ACCESS_KEY_ID",
    "SUPABASE_STORAGE_S3_SECRET_ACCESS_KEY",
  ]) {
    markMissing(missing, name);
  }

  if (!hasValue("SUPABASE_SECRET_KEY") && !hasValue("SUPABASE_SERVICE_ROLE_KEY")) {
    missing.push({
      name: "SUPABASE_SECRET_KEY",
      reason: "required; SUPABASE_SERVICE_ROLE_KEY is accepted as an alias",
    });
  }

  if (!hasValue("SUPABASE_URL") && !hasValue("SUPABASE_PROJECT_URL")) {
    missing.push({
      name: "SUPABASE_URL",
      reason: "required; SUPABASE_PROJECT_URL is accepted as an alias",
    });
  }
}

const dbProvider = String(process.env.DB_PROVIDER || "supabase").trim().toLowerCase();
if (dbProvider && dbProvider !== "supabase") {
  warnings.push({
    name: "DB_PROVIDER",
    message: `production should use supabase; current value is ${dbProvider}`,
  });
}

const whatsappSecrets = [
  "WHATSAPP_VERIFY_TOKEN",
  "WHATSAPP_APP_SECRET",
  "WHATSAPP_ACCESS_TOKEN",
  "WHATSAPP_PHONE_NUMBER_ID",
];
const whatsappEnabled =
  String(process.env.WHATSAPP_ENABLED || "").trim().toLowerCase() === "true" ||
  whatsappSecrets.some(hasValue);

if (whatsappEnabled) {
  for (const name of whatsappSecrets) {
    markMissing(missing, name, "required when WhatsApp is enabled or partially configured");
  }
}

const pushSecrets = ["WEB_PUSH_PUBLIC_KEY", "WEB_PUSH_PRIVATE_KEY"];
const pushConfigured = pushSecrets.some(hasValue);
if (pushConfigured) {
  for (const name of pushSecrets) {
    markMissing(missing, name, "required when push notifications are enabled or partially configured");
  }
}

const requiredCloudflareSecrets = [
  "INTERNAL_PROXY_SECRET",
  "JWT_SECRET",
  "SUPABASE_PUBLISHABLE_KEY",
  "TECHNICIAN_APP_API_KEY",
  "SUPABASE_SECRET_KEY",
  "SYNC_TOKEN",
  "VPS_AUTOMATION_TOKEN",
  "SUPABASE_STORAGE_S3_ACCESS_KEY_ID",
  "SUPABASE_STORAGE_S3_SECRET_ACCESS_KEY",
  "FIREBASE_SERVICE_ACCOUNT_JSON",
];
let cloudflareSecrets = {
  checked: false,
  missing: [],
};

if (checkCloudflare) {
  cloudflareSecrets.checked = true;
  const result = spawnSync(
    "npm",
    [
      "--prefix",
      "edge-api",
      "exec",
      "--",
      "wrangler",
      "secret",
      "list",
      "--config",
      "edge-api/wrangler.toml",
      "--format",
      "json",
    ],
    { encoding: "utf8" }
  );

  if (result.status !== 0) {
    missing.push({
      name: "Cloudflare Worker secrets",
      reason: `unable to read production secrets with Wrangler: ${String(result.stderr || result.stdout || "").trim()}`,
    });
  } else {
    let listedSecrets = [];
    try {
      const parsed = JSON.parse(result.stdout || "[]");
      listedSecrets = Array.isArray(parsed)
        ? parsed.map((entry) => String(entry?.name || entry || "").trim()).filter(Boolean)
        : [];
    } catch (error) {
      missing.push({
        name: "Cloudflare Worker secrets",
        reason: `Wrangler returned non-JSON secret list: ${error?.message || String(error)}`,
      });
    }
    const secretNames = new Set(listedSecrets);
    cloudflareSecrets.missing = requiredCloudflareSecrets.filter((name) => !secretNames.has(name));
    for (const name of cloudflareSecrets.missing) {
      missing.push({ name, reason: "missing from Cloudflare production Worker secrets" });
    }
  }
}

const report = {
  ok: missing.length === 0,
  checkedAt: new Date().toISOString(),
  loadedEnvFiles: envFiles,
  missing,
  warnings,
  cloudflareSecrets,
  storage: {
    provider: "supabase-storage-s3",
    recommendedAccessMode: "private bucket with signed/proxied URLs for technician and customer photos",
  },
};

console.log(JSON.stringify(report, null, 2));

if (missing.length > 0) {
  process.exitCode = 1;
}
