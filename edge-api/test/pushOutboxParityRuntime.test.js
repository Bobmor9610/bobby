import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { constants, readFileSync } from "node:fs";
import { access, mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import test from "node:test";

async function postgresBin() {
  const candidates = process.env.POSTGRES_BIN ? [process.env.POSTGRES_BIN] : [];
  for (const entry of String(process.env.PATH || "").split(delimiter)) if (entry) candidates.push(entry);
  try {
    for (const version of await readdir("/usr/lib/postgresql")) candidates.push(`/usr/lib/postgresql/${version}/bin`);
  } catch {}
  for (const candidate of candidates) {
    try {
      await Promise.all(["initdb", "pg_ctl", "psql"].map((name) => access(join(candidate, name), constants.X_OK)));
      return candidate;
    } catch {}
  }
  throw new Error("PostgreSQL binaries are required for project import baseline runtime tests");
}

function run(command, args, input = "") {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { env: { ...process.env, LC_ALL: "C" }, stdio: ["pipe", "pipe", "pipe"] });
    let stdout = "";
    let stderr = "";
    child.stdout.setEncoding("utf8");
    child.stderr.setEncoding("utf8");
    child.stdout.on("data", (chunk) => { stdout += chunk; });
    child.stderr.on("data", (chunk) => { stderr += chunk; });
    child.on("error", reject);
    child.on("close", (code) => code === 0 ? resolve({ stdout, stderr }) : reject(new Error(`${command} exited ${code}\n${stdout}${stderr}`)));
    child.stdin.end(input);
  });
}


const readMigration = (name) => readFileSync(new URL(`../../supabase/migrations/${name}`, import.meta.url), "utf8");
function functionSql(sql, name) {
  const start = sql.indexOf(`create or replace function public.${name}(`);
  assert.ok(start >= 0);
  return sql.slice(start, sql.indexOf("$$;", start) + 3);
}

test("push correction expires only eligible old attempts and returns creation time with backend-only grants", async () => {
  const bin = await postgresBin();
  const dir = await mkdtemp(join(tmpdir(), "rentit-push-parity-"));
  const port = String(59900 + process.pid % 100);
  const pg = (name) => join(bin, name);
  const args = ["-X", "-h", dir, "-p", port, "-U", "postgres", "-d", "postgres", "-v", "ON_ERROR_STOP=1", "-q", "-A", "-t"];
  const execute = (sql) => run(pg("psql"), args, sql);
  let started = false;
  try {
    await run(pg("initdb"), ["-D", dir, "-A", "trust", "-U", "postgres", "--no-sync"]);
    await run(pg("pg_ctl"), ["-D", dir, "-l", join(dir, "postgres.log"), "-o", `-F -p ${port} -k ${dir} -c listen_addresses=`, "-w", "start"]);
    started = true;
    const history = readMigration("20260809062305_assignment_integrity_outbox.sql");
    await execute(`create role anon; create role authenticated; create role service_role bypassrls;
      create table public.users(id bigint primary key);
      create table public.notifications(id bigint primary key, is_read boolean not null default false);
      insert into public.users values (1);
      insert into public.notifications select i, false from generate_series(1,7) i;`);
    await execute(history.slice(0, history.indexOf("grant select, update on table public.service_orders")));
    await execute(functionSql(history, "list_pending_assignment_push_outbox"));
    await execute(functionSql(history, "claim_assignment_push_outbox"));
    const correction = readMigration("20261112124017_reconcile_push_outbox_expiry_contract.sql");
    await execute(correction);
    await execute(correction);
    // Stable now() makes the exact 24-hour boundary deterministic.
    const { stdout } = await execute(`begin;
      insert into public.assignment_push_outbox
        (id,notification_id,user_id,payload_json,status,created_at,available_at,lease_token,lease_expires_at)
      values
        (1,1,1,'{}','pending',now()-interval '25 hours',now(),null,null),
        (2,2,1,'{}','processing',now()-interval '25 hours',now(),'00000000-0000-0000-0000-000000000001',now()-interval '1 second'),
        (3,3,1,'{}','processing',now()-interval '25 hours',now(),'00000000-0000-0000-0000-000000000001',now()+interval '1 hour'),
        (4,4,1,'{}','delivered',now()-interval '25 hours',now(),null,null),
        (5,5,1,'{}','pending',now()-interval '24 hours',now(),null,null),
        (6,6,1,'{}','pending',now()-interval '1 hour',now(),null,null),
        (7,7,1,'{}','pending',now()-interval '1 hour',now()+interval '1 hour',null,null);
      set local role service_role;
      select public.list_pending_assignment_push_outbox(500);
      select jsonb_agg(jsonb_build_object('id',id,'status',status,'lease',lease_token) order by id) from public.assignment_push_outbox;
      select public.claim_assignment_push_outbox(6,'00000000-0000-0000-0000-000000000002',120) ->> 'createdAt'
        = (select to_jsonb(created_at)#>>'{}' from public.assignment_push_outbox where id=6);
      reset role;
      select count(*) from public.notifications where is_read;
      rollback;`);
    const lines = stdout.trim().split("\n");
    assert.deepEqual(JSON.parse(lines[0]).map(x => x.outboxId), [5,6]);
    const rows = JSON.parse(lines[1]);
    assert.deepEqual(rows.map(x => x.status), ['failed_permanent','failed_permanent','processing','delivered','pending','pending','pending']);
    assert.equal(rows[0].lease, null);
    assert.equal(rows[1].lease, null);
    assert.equal(rows[2].lease, '00000000-0000-0000-0000-000000000001');
    assert.equal(lines[2], 't');
    assert.equal(lines[3], '0');
    for (const role of ['anon','authenticated']) {
      await assert.rejects(() => execute(`set role ${role}; select public.list_pending_assignment_push_outbox(1);`), /permission denied/);
      await assert.rejects(() => execute(`set role ${role}; select public.claim_assignment_push_outbox(1,'00000000-0000-0000-0000-000000000002',120);`), /permission denied/);
    }
  } finally {
    if (started) await run(pg("pg_ctl"), ["-D", dir, "-m", "fast", "-w", "stop"]).catch(() => {});
    await rm(dir, { recursive: true, force: true });
  }
});
