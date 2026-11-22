import path from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";
import { unstable_dev } from "wrangler";

import { loadEnvFiles, resolveEnvCandidates } from "../../scripts/load-env.mjs";
import { devTargetProblem } from "./check-dev-target.mjs";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const projectDir = path.resolve(__dirname, "..");
const workspaceDir = path.resolve(projectDir, "..");

loadEnvFiles([
  ...resolveEnvCandidates(projectDir),
  path.resolve(projectDir, ".dev.vars"),
  path.resolve(workspaceDir, "frontend", ".env"),
]);

const host = String(process.env.BACKEND_HOST || process.env.HOST || "127.0.0.1").trim() || "127.0.0.1";
const port = Number(process.env.BACKEND_PORT || process.env.PORT || 8787) || 8787;
const watch = String(process.env.BACKEND_WATCH || "true").trim().toLowerCase() !== "false";
const compatibilityDate = String(process.env.BACKEND_COMPATIBILITY_DATE || "2026-06-05").trim();

const localVars = {
  ENVIRONMENT: process.env.ENVIRONMENT || "development",
  NODE_ENV: process.env.NODE_ENV || "development",
  INTERNAL_PROXY_SECRET: process.env.INTERNAL_PROXY_SECRET || "local-internal-proxy-secret",
  JWT_SECRET: process.env.JWT_SECRET || "dev-secret",
  DB_PROVIDER: process.env.DB_PROVIDER || "supabase",
  SUPABASE_API_MODE: process.env.SUPABASE_API_MODE || "local",
  ALLOW_SUPABASE_STAGING_API: process.env.ALLOW_SUPABASE_STAGING_API || "true",
  // Local Supabase stack by default; never Production (checked below after env files load).
  SUPABASE_URL: process.env.SUPABASE_URL || process.env.REACT_APP_SUPABASE_URL || "http://127.0.0.1:54321",
  SUPABASE_PUBLISHABLE_KEY: process.env.SUPABASE_PUBLISHABLE_KEY || process.env.REACT_APP_SUPABASE_PUBLISHABLE_KEY || "",
  SUPABASE_SECRET_KEY: process.env.SUPABASE_SECRET_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY || "",
  SUPABASE_SERVICE_ROLE_KEY: process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_SECRET_KEY || "",
  SUPABASE_SCHEMA: process.env.SUPABASE_SCHEMA || "public",
  CORS_ALLOWED_ORIGINS:
    process.env.CORS_ALLOWED_ORIGINS ||
    "http://localhost:3000,http://127.0.0.1:3000,http://localhost:3001,http://127.0.0.1:3001",
  SYNC_TOKEN: process.env.SYNC_TOKEN || "local-sync-token",
};
localVars.SUPABASE_PUBLISHABLE_KEYS = process.env.SUPABASE_PUBLISHABLE_KEYS || JSON.stringify({ default: localVars.SUPABASE_PUBLISHABLE_KEY });
localVars.SUPABASE_SECRET_KEYS = process.env.SUPABASE_SECRET_KEYS || JSON.stringify({ default: localVars.SUPABASE_SECRET_KEY });

for (const [key, value] of Object.entries(localVars)) {
  if (process.env[key] === undefined) {
    process.env[key] = String(value ?? "");
  }
}

for (const key of Object.keys(localVars)) {
  if (String(localVars[key] ?? "").trim() === "") {
    delete localVars[key];
  }
}

const targetProblem = devTargetProblem({ SUPABASE_URL: localVars.SUPABASE_URL });
if (targetProblem) {
  console.error(`Refusing to start local development: ${targetProblem}`);
  process.exit(1);
}

const worker = await unstable_dev(path.join(projectDir, "src/index.js"), {
  config: path.join(projectDir, "wrangler.toml"),
  envFiles: [".env", ".dev.vars"],
  ip: host,
  port,
  compatibilityDate,
  local: true,
  persist: true,
  watch,
  vars: localVars,
  logLevel: "info",
  experimental: {
    disableExperimentalWarning: true,
    forceLocal: true,
    showInteractiveDevSession: false,
    watch,
  },
});

let shuttingDown = false;

const shutdown = async (signal) => {
  if (shuttingDown) {
    return;
  }

  shuttingDown = true;
  console.log(`Stopping local backend (${signal})...`);

  try {
    await worker.stop();
  } finally {
    process.exit(0);
  }
};

process.on("SIGINT", () => {
  void shutdown("SIGINT");
});

process.on("SIGTERM", () => {
  void shutdown("SIGTERM");
});

console.log(`Local backend running at http://${host}:${worker.port}/api`);
console.log("You can use this server for local development or expose it as the Excel upload backend behind EXCEL_UPLOAD_ORIGIN.");

await worker.waitUntilExit();
