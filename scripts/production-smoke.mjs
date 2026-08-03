#!/usr/bin/env node
import fs from "node:fs/promises";
import path from "node:path";
import process from "node:process";
import { loadEnvFiles, resolveEnvCandidates } from "./load-env.mjs";

loadEnvFiles(resolveEnvCandidates(process.cwd()));

const baseUrl = String(
  process.env.SMOKE_BASE_URL || process.env.OPS_HEALTH_BASE_URL || "https://kumeelalnahab.com"
).replace(/\/+$/, "");
const apiBaseUrl = `${baseUrl}/api`;
const requireAll = String(process.env.SMOKE_REQUIRE_ALL || "").toLowerCase() === "true";
const dryRun = String(process.env.SMOKE_DRY_RUN || "true").toLowerCase() !== "false";
const cleanup = String(process.env.SMOKE_CLEANUP || "").toLowerCase() === "true";
const smokeRunId = String(process.env.SMOKE_RUN_ID || "").trim() || `production_smoke_${Date.now()}`;
const appKey = String(process.env.TECHNICIAN_APP_API_KEY || process.env.SMOKE_TECHNICIAN_APP_API_KEY || "").trim();

const results = [];

function env(name) {
  return String(process.env[name] || "").trim();
}

function addResult(name, status, detail = {}) {
  results.push({ name, status, ...detail });
}

async function requestJson(name, url, options = {}) {
  const response = await fetch(url, options);
  const text = await response.text();
  let body = null;
  try {
    body = text ? JSON.parse(text) : null;
  } catch {
    body = text.slice(0, 300);
  }
  if (!response.ok) {
    throw new Error(`${name} failed with HTTP ${response.status}: ${JSON.stringify(body).slice(0, 500)}`);
  }
  return body;
}

async function runRequired(name, fn) {
  try {
    await fn();
    addResult(name, "passed");
  } catch (error) {
    addResult(name, "failed", { error: error?.message || String(error) });
  }
}

async function runOptional(name, requiredEnvNames, fn) {
  const missing = requiredEnvNames.filter((name) => !env(name));
  if (missing.length > 0) {
    addResult(name, requireAll ? "failed" : "skipped", {
      missing,
      reason: "set these environment variables to run this smoke check",
    });
    return;
  }
  await runRequired(name, fn);
}

async function runMutation(name, requiredEnvNames, fn) {
  const missing = requiredEnvNames.filter((name) => !env(name));
  if (missing.length > 0) {
    addResult(name, requireAll ? "failed" : "skipped", {
      missing,
      reason: "set these environment variables to run this smoke check",
    });
    return;
  }
  if (dryRun) {
    addResult(name, "skipped", {
      reason: "mutating smoke checks require SMOKE_DRY_RUN=false",
    });
    return;
  }
  await runRequired(name, fn);
}

async function login({ email, password, workspaceRole, technician = false }) {
  const headers = { "content-type": "application/json", "x-smoke-test": "production_smoke", "x-smoke-run-id": smokeRunId };
  if (technician && appKey) {
    headers["x-technician-app-key"] = appKey;
  }
  const body = await requestJson("login", `${apiBaseUrl}/auth/login`, {
    method: "POST",
    headers,
    body: JSON.stringify({ email, password, workspaceRole }),
  });
  return body?.token || body?.data?.token || body?.accessToken || body?.session?.access_token || "";
}

function authHeaders(token, technician = false) {
  const headers = { "x-smoke-test": "production_smoke", "x-smoke-run-id": smokeRunId };
  if (token) {
    headers.authorization = `Bearer ${token}`;
  }
  if (technician && appKey) {
    headers["x-technician-app-key"] = appKey;
  }
  return headers;
}

async function fileForm(fieldName, filePath, fallbackType = "application/octet-stream") {
  const bytes = await fs.readFile(filePath);
  const type =
    filePath.endsWith(".jpg") || filePath.endsWith(".jpeg")
      ? "image/jpeg"
      : filePath.endsWith(".png")
        ? "image/png"
        : fallbackType;
  const form = new FormData();
  form.append(fieldName, new Blob([bytes], { type }), path.basename(filePath));
  form.append("source", "production_smoke");
  form.append("is_test", "true");
  form.append("smoke_run_id", smokeRunId);
  return form;
}

let adminToken = "";
let techToken = "";

await runRequired("health", async () => {
  await requestJson("health", `${apiBaseUrl}/health`);
});

await runOptional("login", ["SMOKE_ADMIN_EMAIL", "SMOKE_ADMIN_PASSWORD"], async () => {
  adminToken = await login({
    email: env("SMOKE_ADMIN_EMAIL"),
    password: env("SMOKE_ADMIN_PASSWORD"),
    workspaceRole: env("SMOKE_ADMIN_ROLE") || "operations_manager",
  });
  if (!adminToken) {
    throw new Error("login response did not include a token");
  }
});

await runOptional("technician_login", ["SMOKE_TECH_EMAIL", "SMOKE_TECH_PASSWORD"], async () => {
  techToken = await login({
    email: env("SMOKE_TECH_EMAIL"),
    password: env("SMOKE_TECH_PASSWORD"),
    workspaceRole: env("SMOKE_TECH_ROLE") || "technician",
    technician: true,
  });
  if (!techToken) {
    throw new Error("technician login response did not include a token");
  }
});

await runOptional("list_orders", ["SMOKE_ADMIN_EMAIL", "SMOKE_ADMIN_PASSWORD"], async () => {
  if (!adminToken) {
    adminToken = await login({
      email: env("SMOKE_ADMIN_EMAIL"),
      password: env("SMOKE_ADMIN_PASSWORD"),
      workspaceRole: env("SMOKE_ADMIN_ROLE") || "operations_manager",
    });
  }
  await requestJson("list orders", `${apiBaseUrl}/operations/orders?pageSize=1`, {
    headers: authHeaders(adminToken),
  });
});

await runMutation("upload_excel", ["SMOKE_ADMIN_EMAIL", "SMOKE_ADMIN_PASSWORD", "SMOKE_EXCEL_FILE"], async () => {
  if (!adminToken) {
    adminToken = await login({
      email: env("SMOKE_ADMIN_EMAIL"),
      password: env("SMOKE_ADMIN_PASSWORD"),
      workspaceRole: env("SMOKE_ADMIN_ROLE") || "operations_manager",
    });
  }
  const form = await fileForm("file", env("SMOKE_EXCEL_FILE"), "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
  await requestJson("upload excel", `${apiBaseUrl}/operations/excel-import/preview-upload`, {
    method: "POST",
    headers: authHeaders(adminToken),
    body: form,
  });
});

await runMutation(
  "upload_technician_photo",
  ["SMOKE_TECH_EMAIL", "SMOKE_TECH_PASSWORD", "SMOKE_TEST_ORDER_ID", "SMOKE_PHOTO_FILE"],
  async () => {
    if (!techToken) {
      techToken = await login({
        email: env("SMOKE_TECH_EMAIL"),
        password: env("SMOKE_TECH_PASSWORD"),
        workspaceRole: env("SMOKE_TECH_ROLE") || "technician",
        technician: true,
      });
    }
    const form = await fileForm("photos", env("SMOKE_PHOTO_FILE"), "image/jpeg");
    await requestJson(
      "upload technician photo",
      `${apiBaseUrl}/technician/work-orders/${encodeURIComponent(env("SMOKE_TEST_ORDER_ID"))}/installation-photos`,
      {
        method: "POST",
        headers: authHeaders(techToken, true),
        body: form,
      }
    );
  }
);

await runMutation("update_order_status", ["SMOKE_ADMIN_EMAIL", "SMOKE_ADMIN_PASSWORD", "SMOKE_TEST_ORDER_ID", "SMOKE_UPDATE_STATUS"], async () => {
  if (!adminToken) {
    adminToken = await login({
      email: env("SMOKE_ADMIN_EMAIL"),
      password: env("SMOKE_ADMIN_PASSWORD"),
      workspaceRole: env("SMOKE_ADMIN_ROLE") || "operations_manager",
    });
  }
  await requestJson(
    "update order status",
    `${apiBaseUrl}/operations/orders/${encodeURIComponent(env("SMOKE_TEST_ORDER_ID"))}/status`,
    {
      method: "PUT",
      headers: { ...authHeaders(adminToken), "content-type": "application/json" },
      body: JSON.stringify({
        status: env("SMOKE_UPDATE_STATUS"),
        source: "production_smoke",
        is_test: true,
        smokeRunId,
        technicianId: env("SMOKE_TEST_TECHNICIAN_ID") || undefined,
      }),
    }
  );
});

await runOptional("receive_notification", ["SMOKE_ADMIN_EMAIL", "SMOKE_ADMIN_PASSWORD"], async () => {
  if (!adminToken) {
    adminToken = await login({
      email: env("SMOKE_ADMIN_EMAIL"),
      password: env("SMOKE_ADMIN_PASSWORD"),
      workspaceRole: env("SMOKE_ADMIN_ROLE") || "operations_manager",
    });
  }
  await requestJson("receive notifications", `${apiBaseUrl}/notifications`, {
    headers: authHeaders(adminToken),
  });
});

await runOptional("zamil_sync_diagnostics", ["SMOKE_ADMIN_EMAIL", "SMOKE_ADMIN_PASSWORD"], async () => {
  if (!adminToken) {
    adminToken = await login({
      email: env("SMOKE_ADMIN_EMAIL"),
      password: env("SMOKE_ADMIN_PASSWORD"),
      workspaceRole: env("SMOKE_ADMIN_ROLE") || "operations_manager",
    });
  }
  await requestJson("zamil diagnostics", `${apiBaseUrl}/admin/order-sources/zamil/diagnostics`, {
    headers: authHeaders(adminToken),
  });
});

if (cleanup && dryRun) {
  addResult("cleanup", "skipped", { reason: "cleanup is only relevant when SMOKE_DRY_RUN=false" });
} else if (cleanup) {
  addResult("cleanup", "skipped", {
    reason: "automatic cleanup is not implemented for existing production endpoints; use dedicated test orders/files",
  });
}

const failed = results.filter((result) => result.status === "failed");
console.log(JSON.stringify({ ok: failed.length === 0, baseUrl, dryRun, cleanup, smokeRunId, results }, null, 2));
if (failed.length > 0) {
  process.exitCode = 1;
}
