import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs, { constants } from "node:fs";
import { access, mkdtemp, readdir, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";

const directory = path.dirname(fileURLToPath(import.meta.url));
const migrationPath = path.resolve(directory, "../../supabase/migrations/20260921193000_system_owner_project_baseline_adjustment.sql");
const sql = fs.readFileSync(migrationPath, "utf8");

async function postgresBin() {
  const candidates = [];
  for (const value of String(process.env.PATH || "").split(path.delimiter)) if (value) candidates.push(value);
  try {
    for (const version of await readdir("/usr/lib/postgresql")) candidates.push(`/usr/lib/postgresql/${version}/bin`);
  } catch {}
  for (const candidate of candidates) {
    try {
      await Promise.all(["initdb", "pg_ctl", "psql"].map((name) => access(path.join(candidate, name), constants.X_OK)));
      return candidate;
    } catch {}
  }
  throw new Error("PostgreSQL toolchain is required for baseline adjustment runtime coverage");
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

describe("system owner project baseline adjustment migration", () => {
  it("keeps an append-only, RLS-protected adjustment history", () => {
    assert.match(sql, /create table public\.project_site_baseline_adjustments/i);
    assert.match(sql, /alter table public\.project_site_baseline_adjustments enable row level security/i);
    assert.match(sql, /revoke all on table public\.project_site_baseline_adjustments from public, anon, authenticated/i);
    assert.doesNotMatch(sql, /grant\s+delete/i);
  });

  it("requires the active admin system owner at the database boundary", () => {
    assert.match(sql, /p_actor_role[\s\S]+<> 'admin'/i);
    assert.match(sql, /from public\.system_authority_grants authority[\s\S]+authority\.authority = 'system_owner'[\s\S]+authority\.revoked_at is null/i);
  });

  it("locks the source revision and never lowers baseline below execution facts", () => {
    assert.match(sql, /from public\.projects[\s\S]+for update/i);
    assert.match(sql, /v_project\.source_revision is distinct from p_expected_source_revision/i);
    assert.match(sql, /v_previous is distinct from p_expected_baseline_unit_count/i);
    assert.match(sql, /max\(greatest\([\s\S]+delivered_unit_count[\s\S]+installed_unit_count[\s\S]+accepted_unit_count/i);
    assert.match(sql, /p_new_baseline_unit_count < v_minimum/i);
    assert.match(sql, /set planned_unit_count = p_new_baseline_unit_count,[\s\S]+baseline_unit_count = p_new_baseline_unit_count/i);
    assert.match(sql, /set source_revision = source_revision \+ 1/i);
  });

  it("binds idempotency to a command fingerprint and writes an audit event", () => {
    assert.match(sql, /v_receipt_fingerprint is distinct from v_fingerprint/i);
    assert.match(sql, /PROJECT_IDEMPOTENCY_KEY_REUSED/i);
    assert.match(sql, /insert into public\.project_command_receipts[\s\S]+command_fingerprint/i);
    assert.match(sql, /'project_site_baseline_adjusted'/i);
  });

  it("compiles and atomically enforces owner, replay, revision, and execution-floor rules", async () => {
    const bin = await postgresBin();
    const data = await mkdtemp(path.join(os.tmpdir(), "rentit-baseline-adjustment-"));
    const port = "55458";
    const pg = (name) => path.join(bin, name);
    const args = ["-X", "-q", "-A", "-t", "-v", "ON_ERROR_STOP=1", "-h", data, "-p", port, "-U", "postgres", "-d", "postgres"];
    const execute = (input) => run(pg("psql"), args, input);
    let started = false;
    try {
      await run(pg("initdb"), ["-D", data, "-A", "trust", "-U", "postgres", "--no-sync"]);
      await run(pg("pg_ctl"), ["-D", data, "-l", path.join(data, "postgres.log"), "-o", `-F -p ${port} -k ${data} -c listen_addresses=`, "-w", "start"]);
      started = true;
      await execute(`
        create role anon; create role authenticated; create role service_role bypassrls;
        create table public.users(id bigint primary key, name text, email text, role text, status text);
        create table public.user_workspace_roles(user_id bigint, role text);
        create table public.projects(id bigint primary key, name text, source_revision integer not null default 0, school_operations_enabled boolean not null default false, updated_at timestamptz default now());
        create table public.project_sites(id bigint, project_id bigint, site_code text, name text, site_type text, status text, source_presence_status text, source_revision integer, updated_at timestamptz default now(), primary key(project_id,id));
        create table public.project_equipment_types(id bigint, project_id bigint, code text, status text, primary key(project_id,id));
        create table public.project_site_equipment_targets(id bigint generated by default as identity primary key, project_id bigint, project_site_id bigint, equipment_type_id bigint, planned_unit_count integer, baseline_unit_count integer, source_presence_status text, updated_at timestamptz default now());
        create table public.project_site_equipment_executions(project_id bigint, project_site_id bigint, equipment_type_id bigint, delivered_unit_count integer, installed_unit_count integer, accepted_unit_count integer);
        create table public.project_site_executions(project_id bigint, stage text);
        create table public.system_authority_grants(user_id bigint, authority text, revoked_at timestamptz);
        create table public.project_command_receipts(id bigint generated by default as identity primary key, project_id bigint, actor_user_id bigint, command_type text, idempotency_key text, command_fingerprint text, result jsonb, created_at timestamptz default now(), unique(project_id,actor_user_id,command_type,idempotency_key));
        create table public.audit_logs(id bigint generated by default as identity primary key, event_type text, actor_user_id bigint, actor_name text, actor_email text, actor_role text, target_type text, target_id text, target_label text, action text, before_json jsonb, after_json jsonb, metadata_json jsonb, ip_address text, user_agent text);
      `);
      await execute(sql);
      await execute(`
        insert into public.users values (1,'Owner','owner@example.test','admin','active'),(2,'Admin','admin@example.test','admin','active');
        insert into public.system_authority_grants values (1,'system_owner',null);
        insert into public.projects(id,name,source_revision) values (5,'Eastern Window',8);
        insert into public.project_sites values (91,5,'S-91','School 91','school','active','present',8,now());
        insert into public.project_equipment_types values (7,5,'window','active');
        insert into public.project_site_equipment_targets(project_id,project_site_id,equipment_type_id,planned_unit_count,baseline_unit_count,source_presence_status) values (5,91,7,8,8,'present');
        insert into public.project_site_equipment_executions values (5,91,7,4,3,2);
        set role service_role;
        select public.adjust_project_site_baseline(5,91,7,8,8,9,'Approved quantity correction',1,'admin','{"requestId":"runtime"}'::jsonb,'baseline-1',repeat('a',64));
        select public.adjust_project_site_baseline(5,91,7,8,8,9,'Approved quantity correction',1,'admin','{}'::jsonb,'baseline-1',repeat('a',64));
        reset role;
        do $$
        declare state text;
        begin
          select p.source_revision || ':' || s.source_revision || ':' || t.baseline_unit_count || ':' || t.planned_unit_count into state
          from public.projects p join public.project_sites s on s.project_id=p.id join public.project_site_equipment_targets t on t.project_id=p.id where p.id=5;
          if state <> '9:9:9:9' then raise exception 'unexpected state %', state; end if;
          if (select count(*) from public.project_site_baseline_adjustments) <> 1 then raise exception 'history mismatch'; end if;
          if (select count(*) from public.audit_logs where action='project_site_baseline_adjusted') <> 1 then raise exception 'audit mismatch'; end if;
          begin
            perform public.adjust_project_site_baseline(5,91,7,9,9,3,'Invalid decrease below delivered',1,'admin','{}'::jsonb,'baseline-2',repeat('b',64));
            raise exception 'expected floor rejection';
          exception when others then
            if sqlerrm <> 'PROJECT_BASELINE_BELOW_EXECUTED_QUANTITY' then raise; end if;
          end;
          begin
            perform public.adjust_project_site_baseline(5,91,7,9,9,10,'Ordinary admin must fail',2,'admin','{}'::jsonb,'baseline-3',repeat('c',64));
            raise exception 'expected owner rejection';
          exception when others then
            if sqlerrm <> 'PROJECT_BASELINE_SYSTEM_OWNER_REQUIRED' then raise; end if;
          end;
          if (select source_revision from public.projects where id=5) <> 9 then raise exception 'rollback mismatch'; end if;
        end $$;
      `);
    } finally {
      if (started) await run(pg("pg_ctl"), ["-D", data, "-m", "fast", "-w", "stop"]);
      await rm(data, { recursive: true, force: true });
    }
  });
});
