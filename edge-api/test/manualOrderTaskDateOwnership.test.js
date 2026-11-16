import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { it } from "node:test";
const run = promisify(execFile);
it("keeps local reschedules and provider source dates distinct in exact team summaries", async () => {
  const versions = await readdir("/usr/lib/postgresql");
  const bin = process.env.POSTGRES_BIN || `/usr/lib/postgresql/${versions.sort((a,b) => Number(b)-Number(a))[0]}/bin`;
  const dir = await mkdtemp(join(tmpdir(), "rentit-date-ownership-"));
  const pg = name => join(bin, name);
  const port = String(59000 + process.pid % 1000);
  const execute = query => new Promise((resolve, reject) => {
    const child = execFile(pg("psql"), ["-X", "-h", dir, "-p", port, "-U", "postgres", "-Atq", "-v", "ON_ERROR_STOP=1"], (error, stdout, stderr) => error ? reject(new Error(stderr)) : resolve(stdout.trim()));
    child.stdin.end(query);
  });
  let started = false;
  try {
    await run(pg("initdb"), ["-D", dir, "-A", "trust", "-U", "postgres", "--no-sync"]);
    await run(pg("pg_ctl"), ["-D", dir, "-l", join(dir,"postgres.log"), "-o", `-F -p ${port} -k ${dir} -c listen_addresses=`, "-w", "start"]);started = true;
    await execute(`create role anon;create role authenticated;create role service_role bypassrls;
      create table users(id bigint primary key,status text);alter table users enable row level security;
      create table technicians(id bigint primary key,user_id bigint,status text,team_role text,manager_technician_id bigint,excel_technician_code text);alter table technicians enable row level security;
      create table service_orders(id bigint primary key,technician_id bigint,status text,return_phase text,zamil_status text,zamil_closure_status text,warehouse_received_at timestamptz,ac_count integer,notes text,scheduled_date date,preferred_date date,created_at timestamptz,closure_policy text);alter table service_orders enable row level security;
      insert into users values(1,'active'),(2,'active'),(3,'active');
      insert into technicians values(11,1,'available','manager',null,''),(12,2,'available','member',11,''),(13,3,'available','manager',null,'');
      insert into service_orders(id,technician_id,status,ac_count,notes,scheduled_date,closure_policy) values
       (1,12,'scheduled',2,E'Installation date: 2026-11-13','2026-11-17','internal_direct'),
       (2,12,'scheduled',3,E'Installation date: 2026-11-13','2026-11-17','provider_otp'),
       (3,13,'scheduled',99,E'Installation date: 2026-11-13','2026-11-13','internal_direct');
      grant usage on schema public to service_role;grant select on all tables in schema public to service_role;`);
    const old = await readFile(new URL('../../supabase/migrations/20260828101500_fix_technician_workspace_summary_actor_scope.sql',import.meta.url),'utf8');
    const migration = await readFile(new URL('../../supabase/migrations/20261113162751_manual_order_task_date_ownership.sql',import.meta.url),'utf8');
    await execute(old);
    assert.equal(await execute("select get_technician_workspace_summary(1,'2026-11-13')->>'todayOrders';"),"2");
    await execute(migration);
    for (const user of [1,2]) {
      const today = JSON.parse(await execute(`set role service_role;select get_technician_workspace_summary(${user},'2026-11-13');`));
      assert.equal(today.todayOrders,1);assert.equal(today.todayDevices,3);
      const moved = JSON.parse(await execute(`set role service_role;select get_technician_workspace_summary(${user},'2026-11-17');`));
      assert.equal(moved.todayOrders,1);assert.equal(moved.todayDevices,2);
    }
    assert.equal(await execute("select has_function_privilege('anon','public.get_technician_workspace_summary(bigint,date)','execute'),has_function_privilege('authenticated','public.get_technician_workspace_summary(bigint,date)','execute'),has_function_privilege('service_role','public.get_technician_workspace_summary(bigint,date)','execute'),prosecdef from pg_proc where oid='public.get_technician_workspace_summary(bigint,date)'::regprocedure;"),'f|f|t|f');
    await execute(migration);
    assert.equal(await execute("select get_technician_workspace_summary(1,'2026-11-17')->>'todayOrders';"),'1');
  } finally {
    if(started)await run(pg('pg_ctl'),['-D',dir,'-m','immediate','-w','stop']);
    await rm(dir,{recursive:true,force:true});
  }
});
