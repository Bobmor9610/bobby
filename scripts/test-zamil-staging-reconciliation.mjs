import fs from "node:fs";
import path from "node:path";
import process from "node:process";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import postgres from "postgres";
import { loadEnvFiles } from "./load-env.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, "..");
loadEnvFiles([path.join(repoRoot, ".env.local"), path.join(repoRoot, ".env")]);

const expectedRef = "dfxmvsydcjabmlkzmsru";
const fixtureWorkOrderId = "990000000001";
const fixtureStateFile = process.env.ZAMIL_STAGING_FIXTURE_STATE
  || "/var/lib/tarkeeb-zamil-runner-staging/fixture-state.json";
const connectionString = process.env.DATABASE_URL || "";

if (!process.argv.includes("--confirm-staging")) {
  throw new Error("--confirm-staging is required.");
}
if (process.env.STAGING_SUPABASE_REF !== expectedRef || !connectionString.includes(`postgres.${expectedRef}:`)) {
  throw new Error("Refusing to run outside the exact Supabase Staging project.");
}
if (process.env.ZAMIL_API_BASE_URL !== "http://127.0.0.1:4317") {
  throw new Error("The reconciliation test requires the localhost synthetic provider.");
}

const sql = postgres(connectionString, { max: 1, idle_timeout: 10, connect_timeout: 15 });

function runImporterOnce() {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [path.join(__dirname, "zamil-import-runner.mjs"), "--once"], {
      env: process.env,
      stdio: ["ignore", "pipe", "pipe"],
    });
    let stderr = "";
    child.stderr.on("data", (chunk) => { stderr += String(chunk); });
    child.on("error", reject);
    child.on("exit", (code) => {
      if (code === 0) return resolve();
      reject(new Error(`Staging importer failed (${code}): ${stderr.trim().slice(0, 500)}`));
    });
  });
}

async function queueSmartRun(phase) {
  const id = `staging-fixture-${Date.now()}-${phase}`;
  await sql`
    insert into sync_runs (
      id, source_id, trigger, status, started_at, message, metadata_json, created_at, updated_at
    ) values (
      ${id}, 'zamil', 'manual', 'queued', now(),
      ${`Synthetic Staging reconciliation: ${phase}`},
      ${sql.json({ requestedMode: "smart", fixture: true, phase })},
      now(), now()
    )
  `;
  await runImporterOnce();
  const rows = await sql`
    select status, import_job_id, metadata_json
    from sync_runs
    where id = ${id}
  `;
  if (rows[0]?.status !== "completed" || !rows[0]?.import_job_id) {
    throw new Error(`Synthetic ${phase} sync did not complete.`);
  }
  return rows[0];
}

async function readFixtureOrder() {
  const rows = await sql`
    select id, status, zamil_status, audit_log_json
    from service_orders
    where external_work_order_id = ${fixtureWorkOrderId}
    order by id desc
    limit 1
  `;
  return rows[0] || null;
}

function auditLength(order) {
  return Array.isArray(order?.audit_log_json) ? order.audit_log_json.length : 0;
}

try {
  const identity = await sql`select current_database() as database, current_user as user`;
  if (identity[0]?.database !== "postgres" || !String(identity[0]?.user || "").includes(expectedRef)) {
    throw new Error("Connected database identity is not Staging.");
  }

  const active = await sql`
    select
      (select count(*)::int from sync_runs where source_id = 'zamil' and status in ('queued', 'running')) as runs,
      (select count(*)::int from import_jobs where file_name like 'zamil-source-sync-%' and status in ('pending', 'processing')) as jobs
  `;
  if (Number(active[0]?.runs || 0) || Number(active[0]?.jobs || 0)) {
    throw new Error("Staging already has active Zamil work; refusing to interfere.");
  }

  await sql`
    update order_source_connections
    set auto_sync_enabled = false,
        last_sync_message = 'Staging uses the localhost synthetic Zamil fixture; automatic sync is disabled.',
        updated_at = now()
    where source_id = 'zamil'
  `;

  fs.writeFileSync(fixtureStateFile, '{"status":"Scheduled"}\n', { mode: 0o600 });
  await queueSmartRun("scheduled");
  const scheduled = await readFixtureOrder();
  if (scheduled?.status !== "scheduled" || scheduled?.zamil_status !== "Scheduled") {
    throw new Error("Synthetic scheduled state was not imported.");
  }

  fs.writeFileSync(fixtureStateFile, '{"status":"Completed"}\n', { mode: 0o600 });
  const completedRun = await queueSmartRun("completed-via-reconciliation");
  const completed = await readFixtureOrder();
  if (completed?.status !== "completed" || completed?.zamil_status !== "Completed") {
    throw new Error("Bounded WO reconciliation did not import the terminal state.");
  }
  const scopeStats = completedRun.metadata_json?.scopeStats || [];
  const reconciliation = scopeStats.find((entry) => entry?.scope === "task_reconciliation");
  if (Number(reconciliation?.selected || 0) < 1) {
    throw new Error("The terminal transition was not observed through task reconciliation.");
  }

  const auditBeforeUnchanged = auditLength(completed);
  const unchangedRun = await queueSmartRun("unchanged-replay");
  const unchanged = await readFixtureOrder();
  const jobs = await sql`
    select unchanged_count, updated_count
    from import_jobs
    where id = ${unchangedRun.import_job_id}
  `;
  if (Number(jobs[0]?.unchanged_count || 0) < 1 || Number(jobs[0]?.updated_count || 0) !== 0) {
    throw new Error("Identical provider replay was not classified as unchanged.");
  }
  if (auditLength(unchanged) !== auditBeforeUnchanged) {
    throw new Error("Identical provider replay appended an audit event.");
  }

  console.log(JSON.stringify({
    ok: true,
    ref: expectedRef,
    workOrderId: fixtureWorkOrderId,
    scheduledImported: true,
    completedViaReconciliation: true,
    unchangedReplaySkippedWrite: true,
    auditStableOnUnchanged: true,
  }));
} finally {
  await sql.end({ timeout: 5 });
}
