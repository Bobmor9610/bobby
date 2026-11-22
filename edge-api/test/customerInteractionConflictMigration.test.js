import assert from 'node:assert/strict';
import test from 'node:test';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';

const signature = 'public.record_customer_interaction(bigint,bigint,bigint,bigint,text,text,text,text,text,text,text,timestamptz,bigint,text,text,text,bigint,bigint,timestamptz,text,text,jsonb)';
const original = readFileSync(new URL('../../supabase/migrations/20260903104500_customer_engagement_commands.sql', import.meta.url), 'utf8');
const originalRoutine = original.slice(0, original.indexOf('create or replace function public.update_customer_follow_up('));
const migration = readFileSync(new URL('../../supabase/migrations/20261116081230_customer_interaction_nonretryable_follow_up_conflict.sql', import.meta.url), 'utf8');

test('a stale atomic interaction returns a non-retryable conflict without writing an interaction', () => {
  const version = readdirSync('/usr/lib/postgresql').sort((a, b) => Number(b) - Number(a))[0];
  const bin = process.env.POSTGRES_BIN || `/usr/lib/postgresql/${version}/bin`;
  const temp = mkdtempSync(join(tmpdir(), 'rentit-interaction-conflict-'));
  const data = join(temp, 'data');
  const socket = join(temp, 'socket');
  mkdirSync(socket);
  const run = (name, args) => execFileSync(join(bin, name), args, { encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe'] });
  const sql = query => run('psql', ['-h', socket, '-p', '55461', '-U', 'postgres', '-d', 'postgres', '-Atq', '-v', 'ON_ERROR_STOP=1', '-c', query]).trim();
  try {
    run('initdb', ['-D', data, '-A', 'trust', '-U', 'postgres']);
    run('pg_ctl', ['-D', data, '-l', join(temp, 'server.log'), '-o', `-F -p 55461 -k ${socket} -h ''`, '-w', 'start']);
    sql(`create role anon; create role authenticated; create role service_role;
      create table users(id bigint primary key, role text, status text);
      create table user_workspace_roles(user_id bigint, role text);
      create table service_orders(id bigint primary key);
      create table complaint_cases(id bigint primary key);
      create table project_sites(id bigint, project_id bigint, site_type text);
      create table customer_interactions(id bigint, actor_user_id bigint, idempotency_key text, request_fingerprint text);
      create table customer_follow_ups(id bigint, service_order_id bigint, complaint_case_id bigint, project_id bigint, project_site_id bigint, version bigint, status text);
      create table audit_logs(id bigint, event_type text, action text, target_type text, target_id text, actor_user_id bigint, metadata_json jsonb);
      insert into users values(1,'customer_service','active');
      insert into service_orders values(1);
      insert into customer_follow_ups values(1,1,null,null,null,2,'open');`);
    sql(originalRoutine);
    const before = sql(`select pg_get_functiondef('${signature}'::regprocedure)`);
    sql(migration);
    const after = sql(`select pg_get_functiondef('${signature}'::regprocedure)`);
    assert.equal(after, before.replaceAll("errcode = '40001'", "errcode = 'PT409'"), 'only the two business-conflict SQLSTATEs change');
    sql(`do $$ declare v_state text; begin
      begin perform public.record_customer_interaction(1,null,null,null,'call','outbound','no_answer','','0098','','',now(),1,'customer_service','synthetic-key-123456',repeat('a',64),1,1,null,null,null,'{}'::jsonb);
      exception when others then get stacked diagnostics v_state = returned_sqlstate; end;
      if v_state is distinct from 'PT409' then raise exception 'Expected PT409, got %',v_state; end if;
    end $$;`);
    assert.equal(sql('select count(*) from customer_interactions'), '0');
    assert.equal(sql('select version from customer_follow_ups where id=1'), '2');
    assert.equal(sql(`select prosecdef from pg_proc where oid='${signature}'::regprocedure`), 'f');
    for (const role of ['anon', 'authenticated']) assert.equal(sql(`select has_function_privilege('${role}','${signature}','execute')`), 'f');
    assert.equal(sql(`select has_function_privilege('service_role','${signature}','execute')`), 't');
  } finally {
    try { run('pg_ctl', ['-D', data, '-m', 'immediate', '-w', 'stop']); } catch { /* init/start may have failed */ }
    rmSync(temp, { recursive: true, force: true });
  }
});
