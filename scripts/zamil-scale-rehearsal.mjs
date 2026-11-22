// Full-scale Zamil writer rehearsal against the isolated RESTORE LAB only (R12, 2026-11-21).
// Never Staging or Production: capture items/cycles/watermarks are permanent by design.
// Usage: node scripts/zamil-scale-rehearsal.mjs --count 10700 --variant 1 [--port 4319] [--timeout-min 120]
import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import postgres from "postgres";

const LAB_REF = "mmgjclxdzxiwtfdrbdhp";
const LAB_HOST = "aws-0-eu-west-1.pooler.supabase.com";
const FORBIDDEN = ["ebpdlfweiojtqwrragzc", "vujcasxqmzltfmstijwu"];
const here = path.dirname(fileURLToPath(import.meta.url));
const arg = (name, fallback) => { const i = process.argv.indexOf(name); return i > 0 ? process.argv[i + 1] : fallback; };

export function labConnectionString(env) {
  const ref = env.RESTORE_REHEARSAL_TARGET_REF, user = env.RESTORE_REHEARSAL_TARGET_USER, host = env.RESTORE_REHEARSAL_TARGET_HOST;
  if (ref !== LAB_REF || user !== `postgres.${LAB_REF}` || host !== LAB_HOST) throw new Error("Refusing: target is not the restore lab.");
  if ([ref, user, host].some((v) => FORBIDDEN.some((bad) => String(v).includes(bad)))) throw new Error("Refusing: Staging/Production identifier.");
  const password = env.RESTORE_REHEARSAL_TARGET_PASSWORD;
  if (!password) throw new Error("Restore lab password missing.");
  return `postgres://${encodeURIComponent(user)}:${encodeURIComponent(password)}@${host}:5432/postgres`;
}

async function main() {
  process.loadEnvFile(process.env.REHEARSAL_ENV_FILE || "/home/bob/rentit/.env.restore.local");
  const count = Math.max(1, Math.min(20000, Number(arg("--count", "10700"))));
  const variant = Number(arg("--variant", "1"));
  const port = Number(arg("--port", "4319"));
  const pollMs = arg("--poll-ms", "20000"), maxChunks = arg("--max-chunks", "3"), logPath = arg("--log", "zamil-scale-runner.log");
  const timeoutMs = Number(arg("--timeout-min", "120")) * 60000;
  const url = labConnectionString(process.env);
  const sql = postgres(url, { max: 2, connect_timeout: 20, onnotice: () => {} });

  const runId = `zamil-scale-${variant}-${Date.now()}`;
  await sql`update order_source_connections set auto_sync_enabled=false where source_id='zamil'`;
  await sql`insert into sync_runs (id, source_id, trigger, status, started_at, message, metadata_json, created_at, updated_at)
            values (${runId}, 'zamil', 'manual', 'queued', now(), 'R12 scale rehearsal', ${sql.json({ syncMode: "full", requestedMode: "full", rehearsal: true })}, now(), now())`;

  const childEnv = { PATH: process.env.PATH, HOME: process.env.HOME };
  const fixture = spawn(process.execPath, [path.join(here, "zamil-staging-fixture-server.mjs")], {
    env: { ...childEnv, ZAMIL_STAGING_FIXTURE_ENABLED: "true", ZAMIL_STAGING_FIXTURE_PORT: String(port), ZAMIL_STAGING_FIXTURE_STATE: "/nonexistent", ZAMIL_STAGING_FIXTURE_SCALE: String(count), ZAMIL_STAGING_FIXTURE_SCALE_VARIANT: String(variant) },
    stdio: ["ignore", "ignore", "inherit"],
  });
  for (let i = 0; i < 50; i += 1) { try { if ((await fetch(`http://127.0.0.1:${port}/health`)).ok) break; } catch {} await new Promise((r) => setTimeout(r, 200)); }

  const runnerLog = { chunks: 0, errors: 0, lastError: "" };
  const log = fs.createWriteStream(logPath, { flags: "a" });
  const redact = (d) => String(d).replace(/postgres(ql)?:\/\/[^@\s]+@/g, "postgres://<redacted>@");
  let runner, stopping = false; runnerLog.restarts = 0;
  // Mirror Production systemd: Restart=always, RestartSec=10s.
  const startRunner = () => {
  runner = spawn(process.execPath, [path.join(here, "zamil-import-runner.mjs"), "--loop", "--limit", "100", "--poll-ms", pollMs], {
    env: {
      ...childEnv,
      SUPABASE_DB_URL: url,
      STAGING_SUPABASE_REF: "vujcasxqmzltfmstijwu", // turns on the runner's loopback/Staging-API isolation guard
      ZAMIL_API_BASE_URL: `http://127.0.0.1:${port}`,
      TARKEEB_API_ORIGIN: "https://api-staging.trkeebpro.app",
      VPS_AUTOMATION_TOKEN: "", // no API calls: automatic assignment off
      ZAMIL_BEARER_TOKEN: "fixture", ZAMIL_AUTH_PUBLIC: "fixture",
      ZAMIL_IMPORT_RUNNER_MAX_CHUNKS_PER_CYCLE: maxChunks, ZAMIL_SYNC_CHUNK_SIZE: "100", NODE_EXTRA_CA_CERTS: process.env.NODE_EXTRA_CA_CERTS || "",
      ZAMIL_SYNC_MAX_ROWS: "20000", // default 10000 rejects a full sync above 10k rows
    },
    stdio: ["ignore", "pipe", "pipe"],
  });
  runner.stdout.on("data", (d) => { log.write(redact(d)); runnerLog.chunks += (String(d).match(/"chunkIndex"/g) || []).length; });
  runner.stderr.on("data", (d) => { log.write("[stderr] " + redact(d)); runnerLog.errors += 1; runnerLog.lastError = redact(d).slice(0, 300); });
  runner.on("exit", (code) => { log.write(`[exit] code=${code} at ${new Date().toISOString()}\n`); if (!stopping) { runnerLog.restarts += 1; setTimeout(startRunner, 10000); } });
  };
  startRunner();

  const started = Date.now();
  const samples = { n: 0, waitingMax: 0, waitingSum: 0, longestWaitMs: 0, lockHeldSamples: 0 };
  let job = null;
  while (Date.now() - started < timeoutMs) {
    await new Promise((r) => setTimeout(r, 2000));
    const [s] = await sql`select count(*) filter (where wait_event_type='Lock')::int waiting,
        coalesce(max(extract(epoch from now()-query_start)*1000) filter (where wait_event_type='Lock'),0)::int longest_ms
      from pg_stat_activity where datname='postgres' and pid<>pg_backend_pid()`;
    const [h] = await sql`select count(*)::int held from pg_locks l join pg_class c on c.oid=l.relation
      where c.relname='service_orders' and l.mode in ('RowExclusiveLock','ShareRowExclusiveLock','ExclusiveLock','AccessExclusiveLock') and l.granted`;
    samples.n += 1; samples.waitingSum += s.waiting; samples.waitingMax = Math.max(samples.waitingMax, s.waiting);
    samples.longestWaitMs = Math.max(samples.longestWaitMs, s.longest_ms); if (h.held > 0) samples.lockHeldSamples += 1;
    [job] = await sql`select j.id, j.status, j.processed_rows, j.total_rows, j.created_count, j.updated_count, j.unchanged_count, j.skipped_count, j.last_error
      from sync_runs r join import_jobs j on j.id = r.import_job_id where r.id=${runId}`;
    const [run] = await sql`select status from sync_runs where id=${runId}`;
    if (job && ["completed", "failed"].includes(job.status)) break;
    if (run && run.status === "failed") break;
  }
  const elapsedS = Math.round((Date.now() - started) / 1000);
  stopping = true; runner.kill("SIGTERM"); fixture.kill("SIGTERM");
  const [orders] = await sql`select count(*)::int n from service_orders where coalesce(external_work_order_id,'') ~ '^9901'`;
  const result = {
    runId, count, variant, elapsedSeconds: elapsedS,
    rowsPerSecond: job?.processed_rows ? Number((job.processed_rows / Math.max(1, elapsedS)).toFixed(1)) : 0,
    job: job ? { status: job.status, processed: job.processed_rows, total: job.total_rows, created: job.created_count, updated: job.updated_count, unchanged: job.unchanged_count, skipped: job.skipped_count, lastError: String(job.last_error || "").slice(0, 200) } : null,
    syntheticOrdersInLab: orders.n,
    locks: { samples: samples.n, maxWaiting: samples.waitingMax, avgWaiting: Number((samples.waitingSum / Math.max(1, samples.n)).toFixed(2)), longestWaitMs: samples.longestWaitMs, serviceOrdersWriteLockHeldPct: Math.round(100 * samples.lockHeldSamples / Math.max(1, samples.n)) },
    runner: runnerLog,
  };
  console.log(JSON.stringify(result, null, 1));
  await sql.end({ timeout: 5 });
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((error) => { console.error(String(error?.message || error).replace(/postgres:\/\/[^@]+@/g, "postgres://<redacted>@")); process.exit(1); });
}
