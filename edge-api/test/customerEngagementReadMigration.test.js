import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { accessSync, constants, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

const sql = readFileSync(new URL("../../supabase/migrations/20260906113000_customer_engagement_read_backbone.sql", import.meta.url), "utf8");
const contactSql = readFileSync(new URL("../../supabase/migrations/20260906150000_customer_engagement_contact_lookup.sql", import.meta.url), "utf8");
const workQueuesSql = readFileSync(new URL("../../supabase/migrations/20260908214907_customer_engagement_work_queues.sql", import.meta.url), "utf8");

function postgresBin() {
  const candidates = [];
  try {
    for (const version of readdirSync("/usr/lib/postgresql").sort((a, b) => Number(b) - Number(a))) candidates.push(`/usr/lib/postgresql/${version}/bin`);
  } catch { /* use PATH */ }
  for (const pathEntry of String(process.env.PATH || "").split(":")) candidates.push(pathEntry);
  for (const candidate of candidates) {
    try {
      for (const binary of ["initdb", "pg_ctl", "psql"]) accessSync(join(candidate, binary), constants.X_OK);
      return candidate;
    } catch { /* continue */ }
  }
  throw new Error("PostgreSQL tools are required");
}

test("customer engagement read backbone is bounded, Riyadh-aware, and backend-only", () => {
  assert.match(sql, /create or replace function public\.read_customer_engagement_summary/i);
  assert.match(sql, /create or replace function public\.list_customer_engagement_follow_ups/i);
  assert.match(sql, /create or replace function public\.list_customer_engagement_timeline/i);
  assert.match(sql, /Asia\/Riyadh/i);
  assert.match(sql, /limit v_limit \+ 1/i);
  assert.match(sql, /\(follow_up\.due_at, follow_up\.id\) > \(p_before_due_at, p_before_id\)/i);
  assert.match(sql, /\(interaction\.occurred_at, interaction\.id\) < \(p_before_occurred_at, p_before_id\)/i);
  for (const routine of ["read_customer_engagement_summary", "list_customer_engagement_follow_ups", "list_customer_engagement_timeline"]) {
    assert.match(sql, new RegExp(`revoke all on function public\\.${routine}[\\s\\S]*from public, anon, authenticated`, "i"));
    assert.match(sql, new RegExp(`grant execute on function public\\.${routine}[\\s\\S]*to service_role`, "i"));
  }
});

test("follow-up assignees are limited to active customer-service or admin identities", () => {
  assert.match(sql, /create or replace function public\.guard_customer_follow_up_assignee/i);
  assert.match(sql, /assignee\.status = 'active'/i);
  assert.match(sql, /assignee\.role in \('admin', 'customer_service'\)/i);
  assert.match(sql, /before insert or update of assigned_user_id/i);
});

test("full contact details are available only through a backend-only on-demand lookup", () => {
  assert.match(contactSql, /create or replace function public\.read_customer_engagement_contact/i);
  assert.match(contactSql, /array\['admin', 'customer_service'\]/i);
  assert.match(contactSql, /CUSTOMER_ENGAGEMENT_SUBJECT_INVALID/i);
  assert.match(contactSql, /external_order_id/i);
  assert.match(contactSql, /whatsapp_phone/i);
  assert.match(contactSql, /revoke all on function public\.read_customer_engagement_contact[\s\S]*from public, anon, authenticated/i);
  assert.match(contactSql, /grant execute on function public\.read_customer_engagement_contact[\s\S]*to service_role/i);
});

test("read backbone compiles and returns bounded data in PostgreSQL", { timeout: 30_000 }, () => {
  const bin = postgresBin();
  const root = mkdtempSync(join(tmpdir(), "rentit-engagement-read-"));
  const data = join(root, "data");
  const socket = join(root, "socket");
  const port = 53_000 + (process.pid % 1_000);
  mkdirSync(socket);
  const run = (name, args, options = {}) => execFileSync(join(bin, name), args, { encoding: "utf8", stdio: options.input ? ["pipe", "pipe", "pipe"] : "pipe", ...options });
  const psql = (input) => run("psql", ["-X", "-q", "-t", "-A", "-v", "ON_ERROR_STOP=1", "-h", socket, "-p", String(port), "-U", "postgres", "postgres"], { input });
  let started = false;
  try {
    run("initdb", ["-D", data, "-A", "trust", "-U", "postgres", "--no-sync"]);
    run("pg_ctl", ["-D", data, "-o", `-F -p ${port} -k ${socket} -c listen_addresses=`, "-w", "start"], { stdio: "ignore" });
    started = true;
    psql(`
      create role anon; create role authenticated; create role service_role;
      create table public.users (id bigint primary key, name text not null, email text not null, role text not null, status text not null);
      create table public.user_workspace_roles (user_id bigint not null references public.users(id), role text not null);
      create table public.service_orders (id bigint primary key, request_number text, external_order_id text, external_work_order_id text, customer_name text, phone text, whatsapp_phone text, closure_policy text);
      create table public.complaint_cases (id bigint primary key, reference text, customer_name text, customer_phone text);
      create table public.project_sites (id bigint, project_id bigint, site_code text, name text, contact_name text, contact_phone text, site_type text, primary key(project_id,id));
      create table public.customer_interactions (
        id bigint primary key, service_order_id bigint, complaint_case_id bigint, project_id bigint, project_site_id bigint,
        channel text, direction text, outcome text, contact_person_name text, contact_phone_last4 text, internal_note text,
        public_note text, actor_user_id bigint, occurred_at timestamptz, created_at timestamptz
      );
      create table public.customer_follow_ups (
        id bigint primary key, service_order_id bigint, complaint_case_id bigint, project_id bigint, project_site_id bigint,
        due_at timestamptz, reason text, priority text, status text, assigned_user_id bigint, created_by_user_id bigint,
        completed_by_user_id bigint, version bigint, created_at timestamptz, updated_at timestamptz, completed_at timestamptz,
        automation_rule text
      );
      grant select on all tables in schema public to service_role;
    `);
    psql(sql);
    psql(contactSql);
    psql(workQueuesSql);
    psql(`
      insert into public.users values (8,'Agent','agent@example.test','customer_service','active');
      insert into public.user_workspace_roles values (8,'customer_service');
      insert into public.service_orders values (42,'SO-42','65910042','','Customer','0500004567','966500004567','provider_otp');
      insert into public.service_orders values (43,'CS-43','','','Internal customer','0500009999','966500009999','internal');
      insert into public.project_sites values (5,3,'SCH-5','School Five','Coordinator','0500001111','school');
      insert into public.customer_follow_ups values (9,42,null,null,null,current_timestamp,'Confirm visit','urgent','open',8,8,null,0,current_timestamp,current_timestamp,null,null);
      insert into public.customer_follow_ups values (11,43,null,null,null,current_timestamp,'Manual order','normal','open',8,8,null,0,current_timestamp,current_timestamp,null,null);
      insert into public.customer_follow_ups values (12,null,null,3,5,current_timestamp,'School visit','normal','open',8,8,null,0,current_timestamp,current_timestamp,null,null);
      insert into public.customer_interactions values (10,42,null,null,null,'call','outbound','confirmed','Customer','4567','private','confirmed',8,current_timestamp,current_timestamp);
    `);
    const output = psql(`
      set role service_role;
      select (public.read_customer_engagement_summary(8,'customer_service')->'mine'->>'total')::int;
      select jsonb_array_length(public.list_customer_engagement_follow_ups(8,'customer_service','mine','all',null,null,25)->'results');
      select jsonb_array_length(public.list_customer_engagement_follow_ups(8,'customer_service','mine','all','zamil','',null,null,25)->'results');
      select jsonb_array_length(public.list_customer_engagement_follow_ups(8,'customer_service','mine','all','school','School Five',null,null,25)->'results');
      select jsonb_array_length(public.list_customer_engagement_follow_ups(8,'customer_service','mine','all','zamil','No numeric match',null,null,25)->'results');
      select jsonb_array_length(public.list_customer_engagement_timeline(8,'customer_service',null,null,25)->'results');
      select (public.read_customer_engagement_contact(8,'customer_service',42,null,null,null)->>'subject_reference') = '65910042';
    `).trim().split(/\s+/);
    assert.deepEqual(output, ["3", "3", "1", "1", "0", "1", "t"]);
  } finally {
    if (started) run("pg_ctl", ["-D", data, "-m", "fast", "-w", "stop"], { stdio: "ignore" });
    rmSync(root, { recursive: true, force: true });
  }
});
