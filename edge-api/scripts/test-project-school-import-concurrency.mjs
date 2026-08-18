import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";

const scriptDirectory = path.dirname(fileURLToPath(import.meta.url));
const edgeApiDirectory = path.resolve(scriptDirectory, "..");
const repositoryDirectory = path.resolve(edgeApiDirectory, "..");
const containerName = `rentit-project-school-import-test-${process.pid}`;

function run(command, args, options = {}) {
  const result = spawnSync(command, args, {
    cwd: repositoryDirectory,
    encoding: "utf8",
    maxBuffer: 20 * 1024 * 1024,
    ...options,
  });
  if (result.error) throw result.error;
  return result;
}

function requireSuccess(result, context) {
  if (result.status === 0) return;
  throw new Error(
    `${context} failed with exit ${result.status}:\n${result.stderr || result.stdout}`,
  );
}

function applySqlFile(filePath) {
  const result = run(
    "docker",
    [
      "exec",
      "-i",
      containerName,
      "psql",
      "-X",
      "-q",
      "-v",
      "ON_ERROR_STOP=1",
      "-U",
      "postgres",
      "-d",
      "postgres",
    ],
    { input: readFileSync(filePath, "utf8") },
  );
  requireSuccess(result, `apply ${path.relative(repositoryDirectory, filePath)}`);
}

function cleanup() {
  run("docker", ["stop", containerName], { stdio: "ignore" });
}

const dockerCheck = run("docker", ["version", "--format", "{{.Server.Version}}"]);
requireSuccess(dockerCheck, "Docker availability check");

const imageCheck = run("docker", ["image", "inspect", "postgres:16"]);
requireSuccess(
  imageCheck,
  "postgres:16 image check (install/pull postgres:16 before running this focused test)",
);

const start = run("docker", [
  "run",
  "-d",
  "--rm",
  "--name",
  containerName,
  "-e",
  "POSTGRES_HOST_AUTH_METHOD=trust",
  "postgres:16",
]);
requireSuccess(start, "start isolated PostgreSQL 16 container");

process.once("exit", cleanup);
process.once("SIGINT", () => process.exit(130));
process.once("SIGTERM", () => process.exit(143));

try {
  let ready = false;
  for (let attempt = 0; attempt < 50; attempt += 1) {
    const logs = run("docker", ["logs", containerName]);
    const readiness = run("docker", [
      "exec",
      containerName,
      "pg_isready",
      "-U",
      "postgres",
      "-d",
      "postgres",
    ]);
    if (
      logs.stdout.includes("PostgreSQL init process complete; ready for start up.")
      && readiness.status === 0
    ) {
      ready = true;
      break;
    }
    await delay(100);
  }
  if (!ready) throw new Error("isolated PostgreSQL 16 container did not become ready");

  for (const relativePath of [
    "edge-api/test/fixtures/project-school-import-postgres-base.sql",
    "supabase/migrations/20260612000000_audit_logs.sql",
    "supabase/migrations/20260818090000_project_workspace_foundation.sql",
    "supabase/migrations/20260818150000_project_school_registry.sql",
    "supabase/migrations/20260818151000_project_school_import_rpcs.sql",
    "supabase/migrations/20260818152000_narrow_project_school_import_privileges.sql",
  ]) {
    applySqlFile(path.resolve(repositoryDirectory, relativePath));
  }

  const testResult = run(
    process.execPath,
    [
      "--test",
      path.resolve(
        edgeApiDirectory,
        "test-integration/projectSchoolImportConcurrency.test.mjs",
      ),
    ],
    {
      env: {
        ...process.env,
        PROJECT_SCHOOL_IMPORT_TEST_CONTAINER: containerName,
      },
      stdio: "inherit",
    },
  );
  process.exitCode = testResult.status ?? 1;
} finally {
  cleanup();
  process.removeListener("exit", cleanup);
}
