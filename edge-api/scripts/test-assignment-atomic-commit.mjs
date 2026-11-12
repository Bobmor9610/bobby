import { runManualOverrideChecks } from './assignment-manual-override-checks.mjs';
import { runReactiveAutomationChecks } from './assignment-reactive-automation-checks.mjs';
import { runOperationalQassimChecks } from './assignment-operational-qassim-checks.mjs';
import { runAssignmentAutomationRunChecks } from './assignment-automation-run-checks.mjs';
import { runAssignmentAutomationIdentityChecks } from './assignment-automation-identity-checks.mjs';
import { runAssignmentWriteGuardChecks } from './assignment-write-guard-checks.mjs';
import { runAssignmentPolicyAdminChecks } from './assignment-policy-admin-checks.mjs';
import { createAssignmentPolicyWorkflowService } from '../src/services/assignmentPolicyWorkflowService.js';
import { execFileSync, execFile } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import assert from 'node:assert/strict';
const container='supabase_db_rentit';
const database=`assignment_commit_test_${randomBytes(6).toString('hex')}`;
const prefix=['exec','-i',container];
const args=['psql','-X','-qAt','-U','postgres','-d',database,'-v','ON_ERROR_STOP=1'];
const sql=(input)=>execFileSync('docker',[...prefix,...args],{input,encoding:'utf8',stdio:['pipe','pipe','pipe']}).trim();
const read=(name)=>readFileSync(new URL(`../../supabase/migrations/${name}`,import.meta.url),'utf8');
const asService=(query)=>sql(`set role service_role; ${query}`);
let preview;
function makePreview(ids){
  const fingerprint=JSON.parse(asService('select public.read_assignment_manager_facts();'))[0].contextFingerprint;
  const assignments=ids.map((id)=>({orderId:id,managerId:10,policyKey:'dammam',expectedOrderVersion:0,expectedFactsFingerprint:fingerprint}));
  return JSON.parse(asService(`select public.create_assignment_policy_preview(1,1,'${JSON.stringify(assignments)}');`));
}
const commit=(id,key)=>JSON.parse(asService(`select public.commit_assignment_policy_preview(1,'${id}','${key}');`));
try {
 execFileSync('docker',[...prefix,'createdb','-U','postgres',database]);
 sql(`
 create table public.users(id bigint primary key,role text,status text,name text default 'Test',email text default 'test@invalid');
 create table public.technicians(id bigint primary key,user_id bigint references public.users(id),team_role text,manager_technician_id bigint,
   excel_technician_code text default '',status text default 'available',coverage_json jsonb default '["dammam"]',notes text default '',name text default 'Manager');
 create table public.operational_cities(code text primary key,is_active boolean);
 create table public.service_orders(id bigint primary key,technician_id bigint,scheduled_date date,preferred_date date,city_code text,
   district text default 'A',ac_count integer default 1,status text default 'pending',control_version bigint default 0,
   request_number text default 'TEST',audit_log_json jsonb default '[]',updated_at timestamptz default now());
 create function public.test_order_version() returns trigger language plpgsql as $$begin new.control_version:=old.control_version+1;return new;end$$;
 create trigger test_version before update on public.service_orders for each row execute function public.test_order_version();
 create table public.audit_logs(id bigint generated always as identity primary key,event_type text,actor_user_id bigint,actor_name text,actor_email text,actor_role text,
   target_type text,target_id text,target_label text,action text,before_json jsonb,after_json jsonb,metadata_json jsonb,ip_address text,user_agent text);
 create table public.notifications(id bigint generated always as identity primary key,user_id bigint,title text,body text,kind text,related_order_id bigint,is_read boolean,target_role text);
 create table public.assignment_settings(id bigint primary key,settings_json text);
 insert into public.assignment_settings values(1,'{"enabled":true}');
 grant select,update on public.users,public.technicians,public.operational_cities,public.assignment_settings to service_role;
 insert into public.users(id,role,status) values(1,'admin','active'),(2,'technician','active');
 insert into public.technicians(id,user_id,team_role) values(10,2,'manager');
 insert into public.operational_cities values('dammam',true);
 insert into public.service_orders(id,scheduled_date,city_code) select n,'2026-10-31','dammam' from generate_series(101,120) n;
 `);
 const batch=read('20260809062305_assignment_integrity_outbox.sql');
 sql(batch.slice(0,batch.indexOf('create or replace function public.apply_auto_unassignment_batch'))+
   'grant execute on function public.apply_auto_assignment_batch(jsonb,jsonb,jsonb,jsonb) to service_role;');
 sql(read('20261031002951_assignment_policy_foundation.sql'));
 sql(read('20261031005136_assignment_preview_atomic_commit.sql'));
 sql(read('20261031005844_assignment_policy_manager_facts.sql'));
 // Region coverage uses the same database resolver for preview facts and commit.
 sql(`update public.technicians set coverage_json='["east"]' where id=10;`);
 assert.deepEqual(JSON.parse(asService('select public.read_assignment_manager_facts();'))[0].coverageCityCodes,['dammam']);
 assert.equal(JSON.parse(asService("select jsonb_agg(o.id) from public.list_assignment_policy_candidates('2026-10-31','2026-10-31',118,'dammam') o;")).length,2);
 sql(`update public.technicians set notes='Coverage availability JSON: {"east":{"isAvailable":false}}' where id=10;`);
 assert.deepEqual(JSON.parse(asService('select public.read_assignment_manager_facts();'))[0].coverageCityCodes,[]);
 sql(`update public.technicians set notes='Coverage availability JSON: invalid' where id=10;`);
 assert.deepEqual(JSON.parse(asService('select public.read_assignment_manager_facts();'))[0].coverageCityCodes,[]);
 sql(`update public.technicians set notes='' where id=10;`);
 asService(`select public.save_assignment_area_policy(0,1,'test',
 '{"policy_key":"dammam","city_code":"dammam","district_key":"","valid_from":"2026-10-31","valid_to":"2026-11-01","enabled":true,"strategy":"balanced","excel_mode":"disabled","unmatched_action":"review"}',
 '[{"manager_id":10,"enabled":true,"daily_orders":1,"daily_devices":2,"priority":0}]',
 '[{"manager_id":10,"daily_orders":1,"daily_devices":2}]');`);
 // Tests use actual apply_auto_assignment_batch implementation, including audit/notification/outbox.
 const a=makePreview([101]);const b=makePreview([102]);
 assert.equal(a.outcome,'created');assert.equal(b.outcome,'created');
 const command=(id,key)=>`set role service_role; select public.commit_assignment_policy_preview(1,'${id}','${key}');`;
 const concurrent=async(query,onReady)=>{
   const child=execFile('docker',[...prefix,...args],{encoding:'utf8'});
   child.stdin.end(query);
   return new Promise((resolve,reject)=>{let out='',err='';child.stdout.on('data',(s)=>{out+=s;if(out.includes('READY'))onReady?.();});child.stderr.on('data',(s)=>{err+=s;});child.on('error',reject);child.on('close',(code)=>code?reject(new Error(err)):resolve(JSON.parse(out.trim().split('\n').filter((line)=>line.startsWith('{')).at(-1))));});
 };
 let readyResolve;
 const ready=new Promise((resolve)=>{readyResolve=resolve;});
 const first=concurrent(`begin;set role service_role;lock table public.service_orders in share row exclusive mode;select 'READY';select pg_sleep(0.4);select public.commit_assignment_policy_preview(1,'${a.previewId}','race-a');commit;`,readyResolve);
 await ready;
 const raced=await Promise.all([first,concurrent(command(b.previewId,'race-b'))]);
 assert.equal(raced.filter((r)=>r.outcome==='committed').length,1);
 assert.equal(raced.filter((r)=>r.reason==='DAILY_ORDER_LIMIT').length,1);
 const winner=raced.find((r)=>r.outcome==='committed');
 const key=winner.previewId===a.previewId?'race-a':'race-b';
 assert.deepEqual(commit(winner.previewId,key),winner);
 assert.equal(sql('select count(*) from public.notifications;'),'1');
 assert.equal(sql('select count(*) from public.assignment_push_outbox;'),'1');
 assert.equal(sql('select count(*) from public.audit_logs;'),'1');
 assert.equal(commit(winner.previewId,'another').reason,'PREVIEW_CONSUMED');
 assert.equal(commit(winner.previewId===a.previewId?b.previewId:a.previewId,key).reason,'IDEMPOTENCY_CONFLICT');
 preview=makePreview([103]);sql(`update public.service_orders set ac_count=2 where id=103;`);
 assert.equal(commit(preview.previewId,'stale-order').reason,'ORDER_STALE');
 preview=makePreview([104]);sql(`update public.assignment_policy_previews set expires_at=now()-interval '1 second' where id='${preview.previewId}';`);
 assert.equal(commit(preview.previewId,'expired').reason,'PREVIEW_EXPIRED');
 preview=makePreview([105]);sql(`update public.assignment_policy_state set version=2;`);
 assert.equal(commit(preview.previewId,'stale-policy').reason,'POLICY_STALE');
 sql('update public.assignment_policy_state set version=1;');
 preview=makePreview([106]);sql(`update public.assignment_settings set settings_json='{"enabled":false}';`);
 assert.equal(commit(preview.previewId,'disabled').reason,'ASSIGNMENT_DISABLED');
 sql(`update public.assignment_settings set settings_json='{"enabled":true}';`);
 preview=makePreview([109]);sql(`update public.technicians set status='busy' where id=10;`);
 assert.equal(commit(preview.previewId,'manager-changed').reason,'MANAGER_FACTS_STALE');
 sql(`update public.technicians set status='available' where id=10;`);
 preview=makePreview([110]);sql(`update public.assignment_area_managers set enabled=false;`);
 assert.equal(commit(preview.previewId,'membership-disabled').reason,'MANAGER_OUTSIDE_POOL');
 sql(`update public.assignment_area_managers set enabled=true;`);
 assert.equal(asService("select public.normalize_assignment_district(E'  A\t B  ');"),'a b');
 // Whole-batch rollback: first order fits after releasing existing test work; second does not.
 sql(`update public.service_orders set status='canceled' where technician_id is not null;`);
 preview=makePreview([107,108]);
 assert.equal(commit(preview.previewId,'rollback').reason,'DAILY_ORDER_LIMIT');
 assert.equal(sql('select count(*) from public.service_orders where id in(107,108) and technician_id is not null;'),'0');
 assert.equal(sql('select count(*) from public.assignment_push_outbox;'),'1');
 assert.equal(sql('select count(*) from public.audit_logs;'),'1');
 // Database-level device cap independently blocks a request, without an order-cap failure.
 sql(`update public.assignment_area_managers set daily_orders=10;update public.assignment_manager_limits set daily_orders=10;
   update public.service_orders set ac_count=3 where id=111;`);
 const devicePreview=JSON.parse(asService(`select public.create_assignment_policy_preview(1,1,'[{"orderId":111,"managerId":10,"policyKey":"dammam","expectedOrderVersion":1,"expectedFactsFingerprint":"${JSON.parse(asService('select public.read_assignment_manager_facts();'))[0].contextFingerprint}"}]');`));
 assert.equal(commit(devicePreview.previewId,'device-cap').reason,'DAILY_DEVICE_LIMIT');
 // A storage/outbox error after the order UPDATE rolls the whole transaction back.
 sql(`create function public.test_outbox_fail() returns trigger language plpgsql as $$begin raise exception 'synthetic outbox failure';end$$;
   create trigger test_outbox_fail before insert on public.assignment_push_outbox for each row execute function public.test_outbox_fail();`);
 preview=makePreview([112]);
 assert.throws(()=>commit(preview.previewId,'outbox-failure'),/synthetic outbox failure/);
 assert.equal(sql('select count(*) from public.service_orders where id=112 and technician_id is not null;'),'0');
 assert.equal(sql('select count(*) from public.notifications;'),'1');
 sql('drop trigger test_outbox_fail on public.assignment_push_outbox;drop function public.test_outbox_fail();');
 assert.equal(commit(preview.previewId,'outbox-failure').outcome,'committed');
 assert.equal(sql('select count(*) from public.assignment_push_outbox;'),'2');
 assert.equal(sql("select has_function_privilege('anon','public.commit_assignment_policy_preview(bigint,uuid,text)','execute');"),'f');
 // End-to-end orchestration: real pure engine -> real preview/commit SQL, synthetic authenticated actor.
 const literal=(v)=>"'"+String(v).replaceAll("'","''")+"'";
 const value=(query)=>JSON.parse(asService(query));
 const policies={
   readSnapshot:()=>value('select public.read_assignment_policy_snapshot();'),
   readManagerFacts:()=>value('select public.read_assignment_manager_facts();'),
   readCapacitySnapshot:({dateFrom,dateTo})=>value(`select public.read_assignment_capacity_snapshot(${literal(dateFrom)},${literal(dateTo)});`),
   listCandidates:({dateFrom,dateTo,afterOrderId,cityCode})=>({results:value(`select coalesce(jsonb_agg(to_jsonb(o)),'[]') from public.list_assignment_policy_candidates(${literal(dateFrom)},${literal(dateTo)},${afterOrderId},${literal(cityCode)}) o;`)}),
   createPreview:({actorUserId,expectedPolicyVersion,assignments})=>value(`select public.create_assignment_policy_preview(${actorUserId},${expectedPolicyVersion},${literal(JSON.stringify(assignments))});`),
   commitPreview:({actorUserId,previewId,idempotencyKey})=>value(`select public.commit_assignment_policy_preview(${actorUserId},${literal(previewId)},${literal(idempotencyKey)});`),
 };
 const workflow=createAssignmentPolicyWorkflowService({
   getDatabase:()=>({assignmentPolicies:policies,serviceOrders:{getById:(id)=>value(`select to_jsonb(o) from public.service_orders o where id=${Number(id)};`)},referenceCatalogs:{listActive:()=>({cities:[{code:'dammam',nameEn:'Dammam'}]})}}),
   requireRoles:async()=>({sub:'1',role:'admin'}),readJson:(r)=>r.json(),json:(body,status)=>({body,status}),
   readAssignmentSettings:async()=>({enabled:true,runOnNewOrders:true}),
   writeAuditLog:async(_env,_request,event)=>{
     assert.equal(event.required,true);
     asService(`insert into public.audit_logs(action,target_id,metadata_json) values(${literal(event.action)},${literal(event.targetId)},${literal(JSON.stringify(event.metadata))});`);
   },
   dispatchAssignmentPushOutbox:async()=>({status:'complete',enqueuedCount:1}),
 });
 const env={ASSIGNMENT_POLICY_HTTP_ENABLED:'true',ASSIGNMENT_POLICY_WRITES_ENABLED:'true'};
 const request=(body)=>new Request('https://synthetic.invalid/policy',{method:'POST',body:JSON.stringify(body)});
 const planned=await workflow.preview(request({dateFrom:'2026-10-31',dateTo:'2026-10-31',afterOrderId:112}),env);
 assert.equal(planned.status,200);assert.equal(planned.body.decisions[0].managerId,10);
 const committed=await workflow.commit(request({previewId:planned.body.previewId,idempotencyKey:'workflow-e2e'}),env);
 assert.equal(committed.body.outcome,'committed');assert.equal(sql('select technician_id from public.service_orders where id=113;'),'10');
 await runAssignmentPolicyAdminChecks({value,literal});
 const manual=read('20260815234042_atomic_manual_assignment.sql');
 sql(manual.slice(manual.indexOf('create or replace function public.apply_manual_order_assignment'),manual.indexOf('revoke all on function public.list_assignment_candidate_orders')));
 sql('revoke all on function public.apply_manual_order_assignment(bigint,bigint,bigint,jsonb,jsonb,jsonb,jsonb) from public,anon,authenticated;grant execute on function public.apply_manual_order_assignment(bigint,bigint,bigint,jsonb,jsonb,jsonb,jsonb) to service_role;');
 sql('grant insert,delete on public.service_orders to service_role;');
 sql(read('20261031011449_assignment_legacy_writer_guard.sql'));
 sql(read('20261031020000_assignment_automation_identity.sql'));
 await runAssignmentWriteGuardChecks({sql,asService,value,concurrent,commit,workflow,env,request});
 await runAssignmentAutomationIdentityChecks({sql,asService,value,concurrent});
 sql(read('20261031160453_assignment_automation_runs.sql'));
 await runAssignmentAutomationRunChecks({sql,asService,value,concurrent});
 // The canonical-city trigger runs before the real statement-level assignment guard.
 sql("alter table public.operational_cities add column name_ar text default '',add column name_en text default '',add column aliases text[] default '{}';alter table public.service_orders add column city text default '';update public.operational_cities set name_en='Dammam' where code='dammam';");
 sql(read('20261104000100_service_order_canonical_city.sql'));
 sql(read('20261104000200_assignment_city_resolver_compatibility.sql'));
 assert.equal(asService("insert into public.service_orders(id,city,scheduled_date) values(99999,'Dammam','2026-10-31') returning city_code;"),'dammam');
 runOperationalQassimChecks({sql,asService,value,migration:read('20261105210334_assignment_operational_qassim_city.sql')});
 runReactiveAutomationChecks({sql,asService,value,migration:read('20261106120948_assignment_reactive_automation_fence.sql'),recoveryMigration:read('20261106122558_assignment_revoked_intake_run_recovery.sql')});
 sql(read('20261107052819_manual_assignment_operational_override.sql'));
 sql(read('20261107120000_assignment_guard_existing_owner_moves.sql'));
 await runManualOverrideChecks({sql,asService,value,concurrent});
 console.log('PASS: canonical city persistence with all six policy migrations and the real assignment guard.');
 console.log('PASS: real PostgreSQL concurrent last-slot commit, replay, stale/expired/disabled rejection and all-or-nothing audit/outbox rollback, real policy-workflow integration, assignments-section policy read/save/conflict/overlap, legacy-writer guard with bidirectional mixed races, and explicit automation delegation/revocation including concurrent preview rollback.');
} catch(error){console.error(String(error.stderr||error.stack||error));process.exitCode=1;}
finally{execFileSync('docker',[...prefix,'dropdb','-U','postgres','--if-exists','--force',database]);}
