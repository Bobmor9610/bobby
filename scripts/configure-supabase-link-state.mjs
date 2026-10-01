#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";
import process from "node:process";
import { pathToFileURL } from "node:url";

const PRODUCTION_REF = "ebpdlfweiojtqwrragzc";
const PROJECT_REF_PATTERN = /^[a-z]{20}$/;
const POOLER_HOST_PATTERN = /^aws-[0-9]+-[a-z0-9-]+\.pooler\.supabase\.com$/;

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

function main() {
  const repoRoot = path.resolve(new URL("..", import.meta.url).pathname);
  const result = configureSupabaseLinkState({
    repoRoot,
    projectRef: readArg("--project-ref"),
    host: readArg("--host"),
    user: readArg("--user"),
  });
  console.log(JSON.stringify(result));
}

if (import.meta.url === pathToFileURL(process.argv[1] || "").href) {
  try {
    main();
  } catch (error) {
    console.error(JSON.stringify({ ok: false, error: error.message }));
    process.exit(1);
  }
}
