import fs from "node:fs";
import path from "node:path";
import process from "node:process";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { loadEnvFiles } from "./load-env.mjs";
import { securePgConnection } from "./supabase-backup-connection.mjs";

const execFileAsync = promisify(execFile);
const repoRoot = path.resolve(new URL("..", import.meta.url).pathname);

loadEnvFiles([
  path.join(repoRoot, ".env.local"),
  path.join(repoRoot, ".env"),
]);

const connectionString = process.env.DATABASE_URL || process.env.SUPABASE_DB_URL;
if (!connectionString) {
  console.error("DATABASE_URL or SUPABASE_DB_URL is required.");
  process.exit(1);
}

const outputDir = path.resolve(process.env.BACKUP_DIR || path.join(repoRoot, "backups", "supabase"));
fs.mkdirSync(outputDir, { recursive: true, mode: 0o700 });

const timestamp = new Date().toISOString().replace(/[:.]/g, "-");
const outputPath = path.join(outputDir, `supabase-${timestamp}.dump`);

function redactConnectionDetails(value) {
  return String(value || "")
    .replace(/(postgres(?:ql)?:\/\/[^:\s/]+:)[^@\s/]+@/gi, "$1[REDACTED]@")
    .replace(/(password=)[^\s&]+/gi, "$1[REDACTED]");
}

try {
  const pgConnection = securePgConnection(connectionString);
  await execFileAsync("pg_dump", [
    "--format=custom",
    "--no-owner",
    "--no-privileges",
    "--file",
    outputPath,
    pgConnection.connectionString,
  ], {
    env: {
      ...process.env,
      ...(pgConnection.password ? { PGPASSWORD: pgConnection.password } : {}),
    },
    timeout: Number(process.env.BACKUP_TIMEOUT_MS || 10 * 60 * 1000),
    maxBuffer: 1024 * 1024,
  });
  fs.chmodSync(outputPath, 0o600);
  const stat = fs.statSync(outputPath);
  console.log(JSON.stringify({
    ok: true,
    outputPath,
    bytes: stat.size,
    createdAt: new Date().toISOString(),
    restoreCommand: `pg_restore --clean --if-exists --no-owner --no-privileges --dbname \"$DATABASE_URL\" \"${outputPath}\"`,
  }, null, 2));
} catch (error) {
  try {
    if (fs.existsSync(outputPath)) fs.unlinkSync(outputPath);
  } catch {
    // best effort cleanup only
  }
  console.error(JSON.stringify({
    ok: false,
    error: redactConnectionDetails(error?.message || error || ""),
    hint: "Install PostgreSQL client tools if pg_dump is missing.",
  }, null, 2));
  process.exit(1);
}
