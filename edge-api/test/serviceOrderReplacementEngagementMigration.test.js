import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { accessSync, constants, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

const migrationName = "20260905173818_guard_service_order_replacement_engagement.sql";
const migrationUrl = new URL(`../../supabase/migrations/${migrationName}`, import.meta.url);
const sql = readFileSync(migrationUrl, "utf8");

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
  throw new Error("PostgreSQL initdb, pg_ctl, and psql are required for the service-order replacement test");
}

test("replacement guard preserves the legacy RPC contract and checks engagement before deletion", () => {
  assert.match(migrationName, /^20260905\d{6}_/);
  assert.match(sql, /create or replace function public\.replace_service_orders_for_date\(\s*p_date date,\s*p_retained_request_numbers text\[\] default '\{\}'::text\[\]/i);
  assert.match(sql, /returns jsonb\s+language plpgsql\s+security invoker\s+set search_path = public, pg_temp/i);
  assert.match(sql, /order by service_order\.id\s+for update/i);
  for (const table of ["customer_interactions", "customer_follow_ups", "customer_feedback"]) {
    assert.match(sql, new RegExp(`from public\\.${table}[\\s\\S]*service_order_id`, "i"));
  }
  const conflict = sql.indexOf("SERVICE_ORDER_REPLACEMENT_ENGAGEMENT_CONFLICT");
  const firstDelete = sql.indexOf("delete from public.service_order_photos");
  assert.ok(conflict >= 0 && firstDelete > conflict, "engagement preflight must precede physical deletes");
  assert.match(sql, /delete from public\.service_order_photos where order_id = any\(v_order_ids\)/i);
  assert.match(sql, /delete from public\.notifications where related_order_id = any\(v_order_ids\)/i);
  assert.match(sql, /delete from public\.service_order_archives where original_order_id = any\(v_order_ids\)/i);
  assert.match(sql, /delete from public\.service_orders where id = any\(v_order_ids\)/i);
  assert.match(sql, /'date', p_date[\s\S]*'retained_count', cardinality\(v_retained\)[\s\S]*'removed_count', cardinality\(v_order_ids\)/i);
  assert.match(sql, /revoke all on function public\.replace_service_orders_for_date\(date, text\[\]\) from public, anon, authenticated/i);
  assert.match(sql, /grant execute on function public\.replace_service_orders_for_date\(date, text\[\]\) to service_role/i);
});

test("replacement guard removes redundant wide subject indexes without weakening FK paths", () => {
  assert.match(sql, /drop index public\.customer_interactions_subject_history/i);
  assert.match(sql, /alter index public\.customer_interactions_service_order_history_idx\s+rename to customer_interactions_subject_history/i);
  assert.match(sql, /drop index public\.customer_follow_ups_subject_idx/i);
  for (const retainedIndex of [
    "customer_interactions_complaint_case_history_idx",
    "customer_interactions_project_site_history_idx",
    "customer_follow_ups_service_order_id_idx",
    "customer_follow_ups_complaint_case_id_idx",
    "customer_follow_ups_project_site_id_idx",
  ]) {
    assert.doesNotMatch(sql, new RegExp(`drop index(?: if exists)? public\\.${retainedIndex}`, "i"));
  }
});

test("replacement guard is atomic and reports engagement conflicts in PostgreSQL", { timeout: 30_000 }, () => {
  const postgresBin = findPostgresBin();
  const root = mkdtempSync(join(tmpdir(), "rentit-replacement-engagement-"));
  const data = join(root, "data");
  const socket = join(root, "socket");
  const port = 52_000 + (process.pid % 1_000);
  mkdirSync(socket);

  const run = (name, args, options = {}) => execFileSync(join(postgresBin, name), args, {
    encoding: "utf8",
    stdio: options.input ? ["pipe", "pipe", "pipe"] : "pipe",
    ...options,
  });
  const psql = (input) => run("psql", [
    "-X", "-q", "-t", "-A", "-v", "ON_ERROR_STOP=1",
    "-h", socket, "-p", String(port), "-U", "postgres", "postgres",
  ], { input });
  const asService = (input) => psql(`set role service_role;\n${input}`);
  let started = false;

  try {
    run("initdb", ["-D", data, "-A", "trust", "-U", "postgres", "--no-sync"]);
    run("pg_ctl", ["-D", data, "-o", `-F -p ${port} -k ${socket} -c listen_addresses=`, "-w", "start"], { stdio: "ignore" });
    started = true;
    psql(`
      create role anon;
      create role authenticated;
      create role service_role;
      create table public.service_orders (
        id bigint primary key,
        request_number text,
        scheduled_date date,
        preferred_date date,
        created_at timestamptz not null default now()
      );
      create table public.service_order_photos (id bigint primary key, order_id bigint references public.service_orders(id));
      create table public.notifications (id bigint primary key, related_order_id bigint references public.service_orders(id));
      create table public.service_order_archives (id bigint primary key, original_order_id bigint);
      create table public.customer_interactions (
        id bigint primary key,
        service_order_id bigint references public.service_orders(id) on delete restrict,
        complaint_case_id bigint,
        project_id bigint,
        project_site_id bigint,
        occurred_at timestamptz not null default now()
      );
      create table public.customer_follow_ups (
        id bigint primary key,
        service_order_id bigint references public.service_orders(id) on delete restrict,
        complaint_case_id bigint,
        project_id bigint,
        project_site_id bigint
      );
      create table public.customer_feedback (
        id bigint primary key,
        service_order_id bigint references public.service_orders(id) on delete restrict
      );
      create index customer_interactions_subject_history
        on public.customer_interactions (service_order_id, complaint_case_id, project_id, project_site_id, occurred_at desc, id desc);
      create index customer_interactions_service_order_history_idx
        on public.customer_interactions (service_order_id, occurred_at desc, id desc) where service_order_id is not null;
      create index customer_interactions_complaint_case_history_idx
        on public.customer_interactions (complaint_case_id, occurred_at desc, id desc) where complaint_case_id is not null;
      create index customer_interactions_project_site_history_idx
        on public.customer_interactions (project_id, project_site_id, occurred_at desc, id desc) where project_site_id is not null;
      create index customer_follow_ups_subject_idx
        on public.customer_follow_ups (service_order_id, complaint_case_id, project_id, project_site_id);
      create index customer_follow_ups_service_order_id_idx
        on public.customer_follow_ups (service_order_id) where service_order_id is not null;
      create index customer_follow_ups_complaint_case_id_idx
        on public.customer_follow_ups (complaint_case_id) where complaint_case_id is not null;
      create index customer_follow_ups_project_site_id_idx
        on public.customer_follow_ups (project_id, project_site_id) where project_site_id is not null;
      grant select, delete, update on all tables in schema public to service_role;
    `);
    psql(sql);

    assert.equal(psql(`
      select has_function_privilege('anon', 'public.replace_service_orders_for_date(date,text[])', 'EXECUTE')
        || ':' || has_function_privilege('authenticated', 'public.replace_service_orders_for_date(date,text[])', 'EXECUTE')
        || ':' || has_function_privilege('service_role', 'public.replace_service_orders_for_date(date,text[])', 'EXECUTE');
    `).trim(), "false:false:true");
    assert.equal(psql(`
      select count(*)
      from pg_constraint
      where contype = 'f'
        and conrelid in (
          'public.customer_interactions'::regclass,
          'public.customer_follow_ups'::regclass,
          'public.customer_feedback'::regclass
        )
        and confrelid = 'public.service_orders'::regclass
        and confdeltype = 'r';
    `).trim(), "3");
    assert.equal(psql(`
      select count(*)
      from pg_indexes
      where schemaname = 'public'
        and indexname = any(array[
          'customer_interactions_subject_history',
          'customer_interactions_complaint_case_history_idx',
          'customer_interactions_project_site_history_idx',
          'customer_follow_ups_service_order_id_idx',
          'customer_follow_ups_complaint_case_id_idx',
          'customer_follow_ups_project_site_id_idx'
        ]);
    `).trim(), "6");
    assert.equal(psql("select to_regclass('public.customer_follow_ups_subject_idx') is null;").trim(), "t");

    for (const [table, id] of [
      ["customer_interactions", 10],
      ["customer_follow_ups", 20],
      ["customer_feedback", 30],
    ]) {
      psql(`
        truncate public.customer_interactions, public.customer_follow_ups, public.customer_feedback,
          public.service_order_photos, public.notifications, public.service_order_archives, public.service_orders;
        insert into public.service_orders (id, request_number, scheduled_date)
        values (${id}, 'ENGAGED-${id}', '2026-09-05'), (${id + 1}, 'REMOVABLE-${id}', '2026-09-05');
        insert into public.${table} (id, service_order_id) values (${id}, ${id});
        insert into public.service_order_photos (id, order_id) values (${id}, ${id + 1});
      `);
      asService(`
        do $$
        declare
          rejected boolean := false;
        begin
          begin
            perform public.replace_service_orders_for_date('2026-09-05', '{}'::text[]);
          exception when others then
            if sqlstate <> '23503' or sqlerrm <> 'SERVICE_ORDER_REPLACEMENT_ENGAGEMENT_CONFLICT' then
              raise;
            end if;
            rejected := true;
          end;
          if not rejected then raise exception 'EXPECTED_ENGAGEMENT_CONFLICT'; end if;
        end;
        $$;
      `);
      assert.equal(psql("select count(*) || ':' || (select count(*) from public.service_order_photos) from public.service_orders;").trim(), "2:1");
    }

    psql(`
      truncate public.customer_interactions, public.customer_follow_ups, public.customer_feedback,
        public.service_order_photos, public.notifications, public.service_order_archives, public.service_orders;
      insert into public.service_orders (id, request_number, scheduled_date)
      values (40, 'KEEP', '2026-09-05'), (41, 'DROP', '2026-09-05'), (42, 'OTHER-DATE', '2026-09-06');
      insert into public.customer_interactions (id, service_order_id) values (40, 40);
      insert into public.service_order_photos (id, order_id) values (41, 41);
      insert into public.notifications (id, related_order_id) values (41, 41);
      insert into public.service_order_archives (id, original_order_id) values (41, 41);
    `);
    const result = JSON.parse(asService("select public.replace_service_orders_for_date('2026-09-05', array['KEEP'])::text;").trim());
    assert.deepEqual(result, { date: "2026-09-05", retained_count: 1, removed_count: 1 });
    assert.equal(psql("select string_agg(id::text, ',' order by id) from public.service_orders;").trim(), "40,42");
    assert.equal(psql(`
      select (select count(*) from public.service_order_photos)
        || ':' || (select count(*) from public.notifications)
        || ':' || (select count(*) from public.service_order_archives);
    `).trim(), "0:0:0");
    assert.equal(psql("select indexdef from pg_indexes where schemaname='public' and indexname='customer_interactions_subject_history';").trim().includes("WHERE (service_order_id IS NOT NULL)"), true);
  } finally {
    if (started) {
      try { run("pg_ctl", ["-D", data, "-m", "immediate", "-w", "stop"], { stdio: "ignore" }); } catch {}
    }
    rmSync(root, { recursive: true, force: true });
  }
});
