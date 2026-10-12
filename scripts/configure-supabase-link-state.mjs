#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";
import process from "node:process";
import { pathToFileURL } from "node:url";

const PRODUCTION_REF = "ebpdlfweiojtqwrragzc";
const PROJECT_REF_PATTERN = /^[a-z]{20}$/;
const POOLER_HOST_PATTERN = /^aws-[0-9]+-[a-z0-9-]+\.pooler\.supabase\.com$/;
const GITHUB_ENV_NAME_PATTERN = /^[A-Z][A-Z0-9_]*$/;

export async function fetchSupabasePoolerLinkState({
  projectRef,
  accessToken,
  fallbackHost = "",
  fetchImpl = fetch,
}) {
  const normalizedRef = String(projectRef || "").trim();
  const normalizedToken = String(accessToken || "").trim();
  if (!PROJECT_REF_PATTERN.test(normalizedRef) || normalizedRef === PRODUCTION_REF) {
    throw new Error("Refusing non-Staging Supabase project ref");
  }
  if (!normalizedToken) {
    throw new Error("SUPABASE_ACCESS_TOKEN is required to resolve the pooler endpoint");
  }

  const response = await fetchImpl(
    `https://api.supabase.com/v1/projects/${normalizedRef}/config/database/pooler`,
    { headers: { Authorization: `Bearer ${normalizedToken}` } },
  );
  if (!response.ok) {
    throw new Error(`Supabase pooler lookup failed with HTTP ${response.status}`);
  }
  const configs = await response.json();
  const primary = Array.isArray(configs)
    ? configs.find((config) => config?.database_type === "PRIMARY")
    : undefined;
  if (!primary && fallbackHost) {
    const host = String(fallbackHost).trim();
    if (!POOLER_HOST_PATTERN.test(host)) {
      throw new Error("Refusing unexpected Supabase fallback pooler host");
    }
    return { host, user: `postgres.${normalizedRef}` };
  }
  if (!primary || typeof primary.connection_string !== "string") {
    throw new Error("Supabase did not return a primary pooler connection string");
  }

  const passwordFree = primary.connection_string.replaceAll(":[YOUR-PASSWORD]", "");
  const connection = new URL(passwordFree);
  const host = connection.hostname;
  const user = decodeURIComponent(connection.username);
  if (!POOLER_HOST_PATTERN.test(host)) {
    throw new Error("Refusing unexpected Supabase pooler host");
  }
  if (user !== `postgres.${normalizedRef}`) {
    throw new Error("Supabase pooler user must match the project ref");
  }
  return { host, user };
}

export function configureSupabaseLinkState({ repoRoot, projectRef, host, user }) {
  const normalizedRef = String(projectRef || "").trim();
  const normalizedHost = String(host || "").trim();
  const normalizedUser = String(user || "").trim();
  if (!PROJECT_REF_PATTERN.test(normalizedRef) || normalizedRef === PRODUCTION_REF) {
    throw new Error("Refusing non-Staging Supabase project ref");
  }
  if (!POOLER_HOST_PATTERN.test(normalizedHost)) {
    throw new Error("Refusing unexpected Supabase pooler host");
  }
  if (normalizedUser !== `postgres.${normalizedRef}`) {
    throw new Error("Supabase pooler user must match the project ref");
  }

  const tempDir = path.join(path.resolve(repoRoot), "supabase", ".temp");
  fs.mkdirSync(tempDir, { recursive: true, mode: 0o700 });
  fs.writeFileSync(path.join(tempDir, "project-ref"), normalizedRef, { mode: 0o600 });
  fs.writeFileSync(
    path.join(tempDir, "pooler-url"),
    `postgresql://${normalizedUser}@${normalizedHost}:5432/postgres`,
    { mode: 0o600 },
  );

  return { ok: true, projectRef: normalizedRef, host: normalizedHost };
}

function readArg(name) {
  const index = process.argv.indexOf(name);
  return index >= 0 ? process.argv[index + 1] : "";
}

async function main() {
  const repoRoot = path.resolve(new URL("..", import.meta.url).pathname);
  const projectRef = readArg("--project-ref");
  const suppliedHost = readArg("--host");
  const suppliedUser = readArg("--user");
  const resolved = suppliedHost && suppliedUser
    ? { host: suppliedHost, user: suppliedUser }
    : await fetchSupabasePoolerLinkState({
      projectRef,
      accessToken: process.env.SUPABASE_ACCESS_TOKEN,
      fallbackHost: readArg("--fallback-host"),
    });
  const result = configureSupabaseLinkState({
    repoRoot,
    projectRef,
    host: resolved.host,
    user: resolved.user,
  });
  const githubEnvName = readArg("--github-env-name");
  if (githubEnvName) {
    if (!GITHUB_ENV_NAME_PATTERN.test(githubEnvName) || !process.env.GITHUB_ENV) {
      throw new Error("A valid GitHub environment variable name and GITHUB_ENV are required");
    }
    fs.appendFileSync(process.env.GITHUB_ENV, `${githubEnvName}=${result.host}\n`, { mode: 0o600 });
  }
  console.log(JSON.stringify(result));
}

if (import.meta.url === pathToFileURL(process.argv[1] || "").href) {
  try {
    await main();
  } catch (error) {
    console.error(JSON.stringify({ ok: false, error: error.message }));
    process.exit(1);
  }
}
