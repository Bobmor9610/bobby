#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";
import process from "node:process";
import { pathToFileURL } from "node:url";

export const STAGING_REF = "vujcasxqmzltfmstijwu";
export const STAGING_ONLY_MIGRATIONS = Object.freeze([
  "20260829090512_system_owner_authority.sql",
  "20260829105138_system_owner_bootstrap_actor.sql",
]);

export function prepareStagingMigrationHistory({ repoRoot, stagingRef, linkedRef }) {
  if (stagingRef !== STAGING_REF || linkedRef !== STAGING_REF) {
    throw new Error("Refusing migration history preparation outside exact Staging project");
  }
  const migrationsDir = path.join(repoRoot, "supabase", "migrations");
  const created = [];
  const present = [];
  for (const fileName of STAGING_ONLY_MIGRATIONS) {
    const version = fileName.slice(0, 14);
    const existing = fs.readdirSync(migrationsDir).find((candidate) => candidate.startsWith(`${version}_`));
    if (existing) {
      present.push(existing);
      continue;
    }
    const outputPath = path.join(migrationsDir, fileName);
    fs.writeFileSync(outputPath, `-- Temporary Staging history compatibility marker for ${version}.\n-- The real system-owner migration is intentionally excluded from this Production release candidate.\n`, { flag: "wx", mode: 0o600 });
    created.push(fileName);
  }
  return { ok: true, stagingRef, created, present };
}

function main() {
  const repoRoot = path.resolve(new URL("..", import.meta.url).pathname);
  const refPath = path.join(repoRoot, "supabase", ".temp", "project-ref");
  const linkedRef = fs.readFileSync(refPath, "utf8").trim();
  const result = prepareStagingMigrationHistory({
    repoRoot,
    stagingRef: String(process.env.STAGING_SUPABASE_REF || "").trim(),
    linkedRef,
  });
  console.log(JSON.stringify(result, null, 2));
}

if (import.meta.url === pathToFileURL(process.argv[1] || "").href) {
  try {
    main();
  } catch (error) {
    console.error(JSON.stringify({ ok: false, error: error.message }, null, 2));
    process.exit(1);
  }
}
