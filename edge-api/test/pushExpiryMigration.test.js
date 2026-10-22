import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { accessSync, constants, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
function findPostgresBin() {
  const candidates = [process.env.POSTGRES_BIN].filter(Boolean);
  try {
    for (const version of readdirSync("/usr/lib/postgresql").sort((a, b) => Number(b) - Number(a))) {
      candidates.push(`/usr/lib/postgresql/${version}/bin`);
    }
  } catch { /* use PATH candidates below */ }
  for (const pathEntry of String(process.env.PATH || "").split(":")) candidates.push(pathEntry);
  for (const candidate of candidates) {
    try {
      for (const binary of ["initdb", "pg_ctl", "psql"]) {
        accessSync(join(candidate, binary), constants.X_OK);
      }
      return candidate;
    } catch { /* continue */ }
  }
  throw new Error("PostgreSQL initdb, pg_ctl, and psql are required for the push expiry test");
}


test("push expiry preserves inbox history and active leases while exposing claim age", { timeout: 30000 }, () => {
  const bin = findPostgresBin(); const root = mkdtempSync(join(tmpdir(), "rentit-push-expiry-"));
  const data = join(root, "data"); const socket = join(root, "socket"); mkdirSync(socket);
  const port = 54000 + process.pid % 1000; let started = false;
  const run = (name, args, options = {}) => execFileSync(join(bin, name), args, { encoding: "utf8", ...options });
  const psql = input => run("psql", ["-h", socket, "-p", String(port), "-U", "postgres", "-d", "postgres", "-X", "-qAt", "-v", "ON_ERROR_STOP=1"], { input });
  try {
    run("initdb", ["-D", data, "-A", "trust", "-U", "postgres", "--no-sync"]);
    run("pg_ctl", ["-D", data, "-o", `-F -p ${port} -k ${socket} -c listen_addresses=`, "-w", "start"], { stdio: "ignore" }); started = true;
    const original = readFileSync(new URL("../../supabase/migrations/20260809062305_assignment_integrity_outbox.sql", import.meta.url), "utf8");
    psql("create role anon; create role authenticated; create role service_role bypassrls; create table public.users(id bigint primary key); create table public.notifications(id bigint primary key);" + original.slice(0, original.indexOf("grant select, update on table public.service_orders")));
    const migration = readFileSync(new URL("../../supabase/migrations/20261022225854_expire_stale_push_outbox.sql", import.meta.url), "utf8");
    psql(migration); psql(migration);
    psql(`insert into users values(1); insert into notifications values(1),(2),(3),(4);
      insert into assignment_push_outbox(notification_id,user_id,payload_json,created_at,status,lease_expires_at) values
      (1,1,'{}',now()-interval '25 hours','pending',null),
      (2,1,'{}',now(),'pending',null),
      (3,1,'{}',now()-interval '26 hours','processing',now()-interval '1 minute'),
      (4,1,'{}',now()-interval '26 hours','processing',now()+interval '1 minute');`);
    const pending = JSON.parse(psql("set role service_role; select public.list_pending_assignment_push_outbox(500);"));
    assert.deepEqual(pending, [{ outboxId: 2 }]);
    assert.equal(psql("select count(*) from notifications;").trim(), "4");
    assert.equal(psql("select count(*) from assignment_push_outbox where status='failed_permanent' and last_error like 'Notification expired%';").trim(), "2");
    assert.equal(psql("select status from assignment_push_outbox where id=4;").trim(), "processing");
    const claim = JSON.parse(psql("set role service_role; select public.claim_assignment_push_outbox(2,'60a29002-e89e-41d3-a456-426614174000',120);"));
    assert.equal(claim.claimed, true); assert.ok(Number.isFinite(Date.parse(claim.createdAt)));
    assert.equal(psql("select has_function_privilege('anon','public.list_pending_assignment_push_outbox(integer)','execute');").trim(), "f");
  } finally {
    if (started) run("pg_ctl", ["-D", data, "-m", "immediate", "-w", "stop"], { stdio: "ignore" });
    rmSync(root, { recursive: true, force: true });
  }
});
