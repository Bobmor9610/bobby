import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import http from "node:http";
import { setTimeout as delay } from "node:timers/promises";
import postgres from "postgres";
import { buildSyntheticWorkOrder } from "./zamil-staging-fixture-server.mjs";

const ref = "vujcasxqmzltfmstijwu";
const dbUrl = new URL(process.env.DATABASE_URL);
assert(process.argv.includes("--confirm-staging"));
assert.equal(process.env.STAGING_SUPABASE_REF, ref);
assert.equal(dbUrl.hostname, `db.${ref}.supabase.co`);
assert.equal(process.env.TARKEEB_API_ORIGIN, "https://api-staging.trkeebpro.app");

const db = postgres(process.env.DATABASE_URL, { connect_timeout: 6, max: 1 });
const prefix = `staging-concurrent-${randomUUID()}`;
const fullId = `${prefix}-full`;
const smartId = `${prefix}-smart`;
const fixtureSuffix = (BigInt(`0x${randomUUID().replaceAll("-", "")}`) % 1_000_000_000n).toString().padStart(9, "0");
const order = { ...buildSyntheticWorkOrder(), id: `991${fixtureSuffix}`, salesOrder: { id: `992${fixtureSuffix}` } };
let blockedResponse;
let child;
const fixture = http.createServer((request, response) => {
  const url = new URL(request.url, "http://127.0.0.1");
  if (url.pathname === "/installation-teams/work-orders" && !url.searchParams.has("statuses") && !url.searchParams.has("from")) {
    blockedResponse = response;
    return;
  }
  response.setHeader("content-type", "application/json");
  if (url.pathname === "/installation-teams/work-orders") {
    response.end(JSON.stringify({ records: [order], paginationInfo: { totalRecords: 1, numberOfPages: 1 } }));
  } else if (url.pathname.endsWith(`/${order.id}`)) {
    response.end(JSON.stringify({ workOrder: order }));
  } else {
    response.statusCode = 404;
    response.end("{}");
  }
});

async function queue(id, mode) {
  await db`insert into sync_runs (id, source_id, trigger, status, started_at, metadata_json)
    values (${id}, 'zamil', 'manual', 'queued', now(), ${db.json({ requestedMode: mode, fixture: true })})`;
}

async function waitFor(label, check) {
  const until = Date.now() + 60_000;
  while (Date.now() < until) {
    if (child?.exitCode != null) throw new Error(`Runner exited before ${label}.`);
    const result = await check();
    if (result) return result;
    await delay(750);
  }
  throw new Error(`Timed out waiting for ${label}.`);
}

try {
  const [state] = await db`select
    (select auto_sync_enabled from order_source_connections where source_id='zamil') as auto_sync,
    exists(select 1 from sync_runs where source_id='zamil' and status in ('queued','running')) as active_runs,
    exists(select 1 from import_jobs where file_name like 'zamil-source-sync-%' and status in ('pending','processing')) as active_jobs`;
  assert.equal(state.auto_sync, false);
  assert.equal(state.active_runs || state.active_jobs, false);
  fixture.listen(0, "127.0.0.1");
  await once(fixture, "listening");
  await queue(fullId, "full");
  child = spawn(process.execPath, [new URL("./zamil-import-runner.mjs", import.meta.url).pathname, "--loop", "--poll-ms=5000"], {
    stdio: "ignore",
    env: {
      ...process.env,
      ZAMIL_API_BASE_URL: `http://127.0.0.1:${fixture.address().port}`,
      ZAMIL_BEARER_TOKEN: "synthetic-fixture",
      ZAMIL_AUTH_PUBLIC: "synthetic-fixture",
      ZAMIL_REQUEST_TIMEOUT_MS: "90000",
      ZAMIL_SMART_RECONCILE_LIMIT: "1",
      VPS_AUTOMATION_TOKEN: "",
    },
  });
  await waitFor("held Full request", () => blockedResponse);
  await queue(smartId, "smart");
  const smart = await waitFor("completed Smart import", async () => {
    const [row] = await db`select j.status, j.total_rows, j.processed_rows, j.skipped_count
      from sync_runs r join import_jobs j on j.id=r.import_job_id where r.id=${smartId}`;
    return row?.status === "completed" && row;
  });
  assert.equal(Number(smart.total_rows), 1);
  assert.equal(Number(smart.processed_rows), 1);
  assert.equal(Number(smart.skipped_count), 0);
  assert.equal(blockedResponse.destroyed, false);
  const [held] = await db`select status from sync_runs where id=${fullId}`;
  assert.equal(held.status, "running");
  console.log(JSON.stringify({ fullId, smartId, smart, fullWhileSmartCompleted: held.status }));
  blockedResponse.setHeader("content-type", "application/json");
  blockedResponse.end(JSON.stringify({ records: [order], paginationInfo: { totalRecords: 1, numberOfPages: 1 } }));
  const full = await waitFor("superseded Full", async () => {
    const [row] = await db`select status, import_job_id from sync_runs where id=${fullId}`;
    return row?.status === "skipped" && row;
  });
  assert(!full.import_job_id);
  console.log(JSON.stringify({ full }));
} finally {
  if (child && child.exitCode === null && child.signalCode === null) {
    const stopped = once(child, "exit");
    child.kill();
    await stopped;
  }
  fixture.closeAllConnections();
  fixture.close();
  await db.end();
}
