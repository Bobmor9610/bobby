#!/usr/bin/env node
// SQL + production shared planner rehearsal. Never dispatches a push or deploys a Worker.
import fs from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomUUID } from 'node:crypto';
import assert from 'node:assert/strict';
import { performance } from 'node:perf_hooks';
import { execFileSync } from 'node:child_process';
import { createAssignmentPolicyWorkflowService } from '../edge-api/src/services/assignmentPolicyWorkflowService.js';
export const STAGING_REF='vujcasxqmzltfmstijwu';
export function parseArgs(args) {
 const options={target:STAGING_REF,execute:false};
 for(let i=0;i<args.length;i++) {
  if(args[i]==='--confirm-staging-assignment-rehearsal') options.execute=true;
  else if(args[i]==='--target') options.target=args[++i];
  else if(args[i]==='--fence-evidence') options.fenceFile=args[++i];
  else if(args[i]!=='--dry-run') throw Error('UNKNOWN_ARGUMENT');
 }
 if(options.target!==STAGING_REF) throw Error('TARGET_DENIED');
 return options;
}
export function validatePooler(raw) {
 const u=new URL(raw);
 if(u.protocol!=='postgresql:' || !/^aws-[0-9]+-[a-z0-9-]+\.pooler\.supabase\.com$/.test(u.hostname)
  || u.username!==`postgres.${STAGING_REF}` || u.pathname!=='/postgres' || u.password || !['5432','6543'].includes(u.port)
  || [...u.searchParams].length) throw Error('POOLER_DENIED');
 return u;
}
export function validateFence(f,now=Date.now()) {
 if(f?.target!==STAGING_REF || f.worker!=='tarkeeb-pro-edge-api-staging'
 || f.workerDatabaseTarget!==STAGING_REF || f.appEnabled!==false || f.policyHttpEnabled!==false || f.policyWritesEnabled!==false
 || f.queueConsumersPaused!==true || f.otherWritersStopped!==true || f.cronsDisabled!==true
 || f.exclusiveWindowApproved!==true || f.triggerInventoryReviewed!==true
 || !Array.isArray(f.pausedQueueIds) || !f.pausedQueueIds.length || f.pausedQueueIds.some(x=>typeof x!=='string'||!x)
 || !Number.isFinite(Date.parse(f.verifiedAt)) || now-Date.parse(f.verifiedAt)>15*60_000 || Date.parse(f.verifiedAt)>now
 || !Number.isFinite(Date.parse(f.expiresAt)) || Date.parse(f.expiresAt)<=now) throw Error('FENCE_DENIED');
 return f;
}
export function assertOwned(rows,ids) {
 const owned=new Set(ids.map(Number));
 if(rows.some(r=>!owned.has(Number(r.id)))) throw Error('FOREIGN_ORDER_ARRIVAL');
}
export function summarize(samples) {
 const result={};
 for(const name of new Set(samples.map(x=>x.operation))) {
  const a=samples.filter(x=>x.operation===name).map(x=>x.ms).sort((a,b)=>a-b);
  const pct=p=>a[Math.max(0,Math.ceil(a.length*p)-1)];
  result[name]={n:a.length,p50Ms:pct(.5),p95Ms:pct(.95),p99Ms:pct(.99)};
 }
 return result;
}
function privateJson(path,data) {
 const fd=fs.openSync(path,'w',0o600);
 try {fs.fchmodSync(fd,0o600);fs.writeFileSync(fd,JSON.stringify(data,null,2));fs.fsyncSync(fd);}finally{fs.closeSync(fd);}
}
async function settleAll(tasks) { const results=await Promise.allSettled(tasks); const error=results.find(r=>r.status==='rejected'); if(error)throw error.reason; return results.map(r=>r.value); }
const successful=(value,outcome='saved')=>{assert.equal(value?.outcome,outcome);return value;};
export async function runRehearsal(sql,{evidenceDir='.superpowers',checkFence=()=>{throw Error('FENCE_REQUIRED');}}={}) {
 const tag=`rh_${randomUUID().replaceAll('-','')}`;
 const ledger={tag,orders:[],users:[],managers:[],cities:[],policies:[],runs:[],previews:[],actor:null,baseline:null,settingsWritten:null,policyVersion:null,identityVersion:null};
 const report={target:STAGING_REF,path:'SQL RPC + shared production workflow/planner; no HTTP, Queue or push dispatch',tag,samples:[],scenarios:[],cleanup:'not_started',passed:false};
 fs.mkdirSync(evidenceDir,{recursive:true});
 const ledgerPath=resolve(evidenceDir,`${tag}-ledger.json`),resultPath=resolve(evidenceDir,'stage4-live-rehearsal-result.json');
 const persist=()=>privateJson(ledgerPath,ledger);
 const timed=async(operation,fn)=>{const start=performance.now();try{return await fn();}finally{report.samples.push({operation,ms:performance.now()-start});}};
 const rpc=async(name,args=[])=>timed(name,async()=>{
  // Function identifiers are internal constants; values always use bound parameters.
  assert.match(name,/^[a-z_]+$/);
  const params=args.map((_,i)=>`$${i+1}`).join(',');
  const value=(await sql.unsafe(`select public.${name}(${params}) as value`,args.map(v=>v!==null&&typeof v==='object'?sql.json(v):v)))[0].value;
  if(name==='claim_assignment_automation_run' && value?.outcome==='claimed' && value.actorUserId===ledger.actor && !ledger.runs.includes(value.runId)){ledger.runs.push(value.runId);persist();}
  return value;
 });
 const policy=()=>rpc('read_assignment_policy_snapshot');
 const globalFence=async()=>{checkFence();assertOwned(await sql`select id from public.service_orders`,ledger.orders);};
 const store={
  readSnapshot:policy,readManagerFacts:()=>rpc('read_assignment_manager_facts'),
  readCapacitySnapshot:({dateFrom,dateTo})=>rpc('read_assignment_capacity_snapshot',[dateFrom,dateTo]),
  listCandidates:async({dateFrom,dateTo,afterOrderId=0,cityCode=''})=>({results:(await sql`select to_jsonb(c) value from public.list_assignment_policy_candidates(${dateFrom},${dateTo},${afterOrderId},${cityCode}) c`).map(r=>r.value)}),
  createPreview:async({actorUserId,expectedPolicyVersion,assignments})=>{
   assert.equal(actorUserId,ledger.actor);assertOwned(assignments.map(a=>({id:a.orderId})),ledger.orders);
   const p=await rpc('create_assignment_policy_preview',[actorUserId,expectedPolicyVersion,assignments]);
   if(p.previewId){ledger.previews.push(p.previewId);persist();}return p;
  },
  commitPreview:async({actorUserId,previewId,idempotencyKey})=>{assert.equal(actorUserId,ledger.actor);assert(ledger.previews.includes(previewId));await globalFence();return rpc('commit_assignment_policy_preview',[actorUserId,previewId,idempotencyKey]);},
 };
 const db={assignmentPolicies:store,referenceCatalogs:{listActive:async()=>({cities:await sql`select * from public.operational_cities where is_active`})},serviceOrders:{getById:async id=>{assert(ledger.orders.includes(Number(id)));return (await sql`select to_jsonb(o) value from public.service_orders o where id=${id}`)[0]?.value;}}};
 const workflow=createAssignmentPolicyWorkflowService({getDatabase:()=>db,requireRoles:async()=>({id:ledger.actor,role:'admin'}),readJson:async x=>x,json:(body,status)=>({body,status}),
  dispatchAssignmentPushOutbox:async()=>({status:'pending',enqueuedCount:0}),readAssignmentSettings:async()=>({enabled:true,runOnNewOrders:true}),
  writeAuditLog:async(_env,_request,a)=>{await sql`insert into public.audit_logs(event_type,actor_user_id,actor_role,target_type,target_id,action,metadata_json) values(${a.eventType},${ledger.actor},'admin',${a.targetType},${a.targetId},${a.action},${sql.json(a.metadata)})`;},
 });
 const env={ASSIGNMENT_POLICY_HTTP_ENABLED:'true',ASSIGNMENT_POLICY_WRITES_ENABLED:'true'};
 const setGuard=async enabled=>{const p=await policy();assert.equal(p.version,ledger.policyVersion);const r=successful(await rpc('set_assignment_write_guard',[ledger.actor,p.version,enabled,tag]));ledger.policyVersion=r.snapshot.version;persist();};
 async function savePolicy(index,cap=2000,limits={}) {
  const p=await policy();assert.equal(p.version,ledger.policyVersion);
  const key=ledger.policies[index];const managers=(index===3?ledger.managers.slice(0,1):ledger.managers).map((id,i)=>({manager_id:id,enabled:true,daily_orders:limits.areaOrders??cap,daily_devices:limits.areaDevices??cap*5,priority:i}));
  const r=successful(await rpc('save_assignment_area_policy',[p.version,ledger.actor,tag,{policy_key:key,city_code:ledger.cities[index],district_key:'',valid_from:ledger.day,valid_to:ledger.tomorrow,enabled:true,strategy:'balanced',excel_mode:'disabled',unmatched_action:'review'},managers,managers.map(m=>({manager_id:m.manager_id,daily_orders:limits.globalOrders??2000,daily_devices:limits.globalDevices??10000}))]));
  ledger.policyVersion=r.snapshot.version;persist();
 }
 async function seedOrders(n,cityIndex=null,taskDay=ledger.day) {
  await globalFence();
  return sql.begin(async tx=>{
  const rows=await tx`insert into public.service_orders(customer_name,phone,request_number,city,city_code,district,scheduled_date,ac_count,status,created_by_user_id)
  select ${tag},'0000000000',${tag}||'-'||gen_random_uuid()::text,${cityIndex===null?'':ledger.cities[cityIndex]},
   case when ${cityIndex}::integer is null then (${sql.array(ledger.cities.slice(0,3))}::text[])[1+(n%3)] else ${cityIndex===null?'':ledger.cities[cityIndex]} end,
   '',${taskDay}::date+case when ${cityIndex}::integer is null then n%2 else 0 end,
   case when ${cityIndex}::integer is null then (array[1,2,5])[1+(n%3)] else 1 end,'new',${ledger.actor}
  from generate_series(1,${n}) n returning id`;
  ledger.orders.push(...rows.map(r=>Number(r.id)));persist();return rows.map(r=>Number(r.id));
  });
 }
 async function claimTen(){
  await globalFence();const outcomes=await settleAll(Array.from({length:10},async()=>{try{return await rpc('claim_assignment_automation_run',['interval']);}catch(e){if(['55P03','40P01','57014'].includes(e.code))return {outcome:'conflict',reason:e.code};throw e;}}));
  const winners=outcomes.filter(r=>r.outcome==='claimed');assert.equal(winners.length,1);
  const r=winners[0];ledger.runs.push(r.runId);persist();report.scenarios.push({name:'ten-claims',outcomes:outcomes.map(({outcome,reason})=>({outcome,reason})),wins:1});return r;
 }
 async function pages(n){
  const ids=await seedOrders(n);let r=await claimTen();const decisions=[],pageSizes=[];let assigned=0;const effects=[];
  for(;;){
   await globalFence();
   const plan=await timed('shared-plan',()=>workflow.planAutomationPage(env,{dateFrom:r.dateFrom,dateTo:r.dateTo,afterOrderId:r.afterOrderId}));
   assertOwned(plan.candidateIds.map(id=>({id})),ids);
   const check=await store.listCandidates({dateFrom:r.dateFrom,dateTo:r.dateTo,afterOrderId:r.afterOrderId});assertOwned(check.results,ledger.orders);
   const p=successful(await rpc('prepare_assignment_automation_run_page',[r.runId,r.leaseToken,plan.policyVersion,plan.candidateIds,plan.assignments,plan.decisions,plan.hasMoreCandidates]),'prepared');
   if(p.previewId)ledger.previews.push(p.previewId);persist();
   if(pageSizes.length===0){
    await sql`update public.assignment_automation_runs set lease_expires_at=clock_timestamp()-interval '1 second' where id=${r.runId} and lease_token=${r.leaseToken}`;
    const stale=await rpc('commit_assignment_automation_run_page',[r.runId,r.leaseToken,p.pageId]);assert.equal(stale.reason,'RUN_LEASE_STALE');
    const old=r;r=successful(await rpc('claim_assignment_automation_run',['interval']),'claimed');assert.equal(old.runId,r.runId);assert.notEqual(old.leaseToken,r.leaseToken);
   }
   const c=successful(await rpc('commit_assignment_automation_run_page',[r.runId,r.leaseToken,p.pageId]),'committed');
   const replay=await rpc('commit_assignment_automation_run_page',[r.runId,r.leaseToken,p.pageId]);assert.deepEqual(replay,c);
   decisions.push(...plan.decisions);pageSizes.push(plan.candidateIds.length);assigned+=c.assignments.length;effects.push(...c.assignments);
   if(!plan.hasMoreCandidates)break;
   r=successful(await rpc('claim_assignment_automation_run',['interval']),'claimed');
  }
  assert.deepEqual(pageSizes,n===500?[500]:[500,500,1]);assert.equal(new Set(decisions.map(d=>d.orderId)).size,n);assert.equal(assigned,n);
  assert.equal(new Set(effects.map(a=>a.orderId)).size,n);assert.equal(new Set(effects.map(a=>a.outboxId)).size,n);assert.equal(new Set(effects.map(a=>a.notificationId)).size,n);
  assert(effects.every(a=>a.outboxId&&a.notificationId&&ledger.managers.includes(Number(a.technicianId))));
  const audits=(await sql`select count(*) n from public.audit_logs where actor_user_id=${ledger.actor} and target_id=any(${sql.array(ids.map(String))}::text[]) and action='auto_assigned_technician'`)[0];assert.equal(Number(audits.n),n);
  const outbox=(await sql`select count(*) n from public.assignment_push_outbox where id=any(${sql.array(effects.map(a=>a.outboxId))}::bigint[])`)[0];assert.equal(Number(outbox.n),n);
  report.scenarios.push({name:`pagination-${n}`,pageSizes,assigned,review:decisions.filter(d=>d.action==='review').length,reject:decisions.filter(d=>d.action==='reject').length,conflict:0,replay:'identical',expiredLease:'rejected'});
  // Only our completed coordinator pointer is cleared. No fabricated completion timestamps.
  const changed=await sql`update public.assignment_automation_run_state set run_id=null where id=1 and run_id=${r.runId} returning id`;assert.equal(changed.length,1);
 }
 async function lastSlot(boundary){
  const usage=await sql`select coalesce(scheduled_date,preferred_date)::text as day,count(*)::integer as orders,sum(ac_count)::integer as devices from public.service_orders where technician_id=${ledger.managers[0]} and status<>'canceled' group by coalesce(scheduled_date,preferred_date)`;
  let taskDay=ledger.day;const limits={areaOrders:2000,areaDevices:10000,globalOrders:2000,globalDevices:10000};
  if(boundary==='area-order')limits.areaOrders=1;
  else if(boundary==='area-device')limits.areaDevices=1;
  else {const metric=boundary==='global-order'?'orders':'devices';const busiest=[...usage].sort((a,b)=>b[metric]-a[metric])[0];taskDay=busiest?.day||ledger.day;limits[boundary==='global-order'?'globalOrders':'globalDevices']=(busiest?.[metric]||0)+1;}
  await savePolicy(3,2000,limits);const ids=await seedOrders(10,3,taskDay);const plan=await workflow.planAutomationPage(env,{dateFrom:ledger.day,dateTo:ledger.tomorrow});
  const fact=(await store.readManagerFacts()).find(m=>Number(m.id)===ledger.managers[0]);
  const previewIds=[];
  for(const id of ids.slice(0,4)){const row=await db.serviceOrders.getById(id);const p=successful(await store.createPreview({actorUserId:ledger.actor,expectedPolicyVersion:plan.policyVersion,assignments:[{orderId:id,managerId:ledger.managers[0],policyKey:ledger.policies[3],expectedOrderVersion:row.control_version,expectedFactsFingerprint:fact.contextFingerprint}]}),'created');previewIds.push(p.previewId);}
  const results=await settleAll(ids.map(async(id,i)=>{
   try {
    if(i<4)return {writer:'policy',result:await store.commitPreview({actorUserId:ledger.actor,previewId:previewIds[i],idempotencyKey:`${tag}:${i}`})};
    if(i<7)return {writer:'manual',result:await rpc('apply_manual_order_assignment',[id,null,ledger.managers[0],{source:tag},{id:ledger.actor,role:'admin'}, {requestId:tag},[{userId:ledger.users[1],kind:'assignment',targetRole:'technician',title:tag,body:tag}]])};
    return {writer:'persisted-intake',result:await workflow.assignPersistedOrder(env,{orderId:id,actor:{id:ledger.actor,role:'admin'},source:{kind:tag}})};
   }catch(e){if(['PT409','P0002','55P03','40P01','57014'].includes(e.code))return {writer:i<4?'policy':i<7?'manual':'persisted-intake',conflict:e.code,reason:e.message};throw e;}
  }));
  const won=await sql`select id from public.service_orders where id=any(${sql.array(ids)}::bigint[]) and technician_id is not null`;assert.equal(won.length,1);
  assert.equal(results.length,10);
  let successes=0;
  const allowed=new Set(['DAILY_ORDER_LIMIT','DAILY_DEVICE_LIMIT','NO_ELIGIBLE_MANAGER','ASSIGNMENT_WRITE_BUSY','ASSIGNMENT_SNAPSHOT_STALE']);
  for(const r of results){
   if(r.conflict){assert(['55P03','40P01','57014'].includes(r.conflict)||(['PT409','P0002'].includes(r.conflict)&&allowed.has(r.reason)));continue;}
   const v=r.result;assert(v&&typeof v==='object');
   if((r.writer==='policy'&&v.outcome==='committed')||(r.writer==='manual'&&v.outcome==='updated')||(r.writer==='persisted-intake'&&v.action==='assigned')){successes++;continue;}
   if(r.writer==='policy')assert(v.outcome==='conflict'&&allowed.has(v.reason));
   else if(r.writer==='persisted-intake')assert(v.action==='review'&&Array.isArray(v.reasonCodes)&&v.reasonCodes.length&&v.reasonCodes.every(x=>allowed.has(x)));
   else assert.fail('Unexpected manual contender result');
  }
  assert.equal(successes,1);
  const effects=(await sql`select (select count(*) from public.audit_logs where actor_user_id=${ledger.actor} and target_id=any(${sql.array(ids.map(String))}::text[]) and action in ('assigned_technician','auto_assigned_technician')) audits,(select count(*) from public.notifications where related_order_id=any(${sql.array(ids)}::bigint[]) and kind='assignment') notifications,(select count(*) from public.assignment_push_outbox b join public.notifications n on n.id=b.notification_id where n.related_order_id=any(${sql.array(ids)}::bigint[]) and n.kind='assignment') outbox`)[0];
  assert.deepEqual(Object.values(effects).map(Number),[1,1,1]);
  report.contentionBoundaries??={tested:[],notTested:[]};report.contentionBoundaries.tested.push(boundary);
  report.scenarios.push({name:'ten-writers-last-capacity',boundary,wins:won.length,contenders:results.map(r=>({writer:r.writer,outcome:r.result?.outcome||r.result?.action||'conflict',reason:r.conflict||r.result?.reason||r.result?.reasonCodes}))});
  await sql.begin(async tx=>{await tx`delete from public.assignment_capacity_ledger where order_id=any(${tx.array(ids)}::bigint[])`;await tx`delete from public.notifications where related_order_id=any(${tx.array(ids)}::bigint[])`;await tx`delete from public.service_orders where id=any(${tx.array(ids)}::bigint[]) and created_by_user_id=${ledger.actor}`;});
  await savePolicy(3);
 }
 async function failClosedMatrix(){
  const [id]=await seedOrders(1,3);
  const planned=await workflow.planAutomationPage(env,{dateFrom:ledger.day,dateTo:ledger.tomorrow});
  const assignments=planned.assignments.filter(a=>a.orderId===id);assert.equal(assignments.length,1);
  const p=successful(await store.createPreview({actorUserId:ledger.actor,expectedPolicyVersion:planned.policyVersion,assignments}),'created');
  const effectSnapshot=async tx=>(await tx`select jsonb_build_object('assigned',(select count(*) from public.service_orders where technician_id is not null),'audits',(select count(*) from public.audit_logs where actor_user_id=${ledger.actor}),'notifications',(select count(*) from public.notifications),'outbox',(select count(*) from public.assignment_push_outbox),'previews',(select count(*) from public.assignment_policy_previews where actor_user_id=${ledger.actor})) value`)[0].value;
  const cases=[];
  async function negative(name,setup,operation,expected){
   const baseline=await effectSnapshot(sql);const rollback=new Error('NEGATIVE_CASE_ROLLBACK');
   try{await sql.begin(async tx=>{
    await setup(tx);let observed;
    try {observed=await tx.savepoint(operation);}catch(e){observed={sqlstate:e.code};}
    if(expected.sqlstate)assert.equal(observed?.sqlstate,expected.sqlstate,name);
    else {assert.equal(observed?.outcome,expected.outcome,name);assert.equal(observed?.reason,expected.reason,name);}
    assert.deepEqual(await effectSnapshot(tx),baseline,name+' effect delta');
    cases.push({name,...expected,effectDelta:0});throw rollback;
   });}catch(e){if(e!==rollback)throw e;}
   assert.deepEqual(await effectSnapshot(sql),baseline);
  }
  const noSetup=async()=>{};
  for(const role of ['anon','authenticated'])await negative(role+' RPC denied',noSetup,async tx=>{await tx.unsafe(`set local role ${role}`);return (await tx`select public.read_assignment_policy_snapshot() value`)[0].value;},{sqlstate:'42501'});
  await negative('unauthorized actor',noSetup,async tx=>(await tx`select public.create_assignment_policy_preview(${ledger.users[1]},${ledger.policyVersion},${tx.json(assignments)}) value`)[0].value,{sqlstate:'42501'});
  const commit=async tx=>(await tx`select public.commit_assignment_policy_preview(${ledger.actor},${p.previewId},${tag+'-negative'}) value`)[0].value;
  await negative('guard false',async tx=>{successful((await tx`select public.set_assignment_write_guard(${ledger.actor},${ledger.policyVersion},false,${tag}) value`)[0].value);},commit,{outcome:'conflict',reason:'ASSIGNMENT_WRITE_GUARD_DISABLED'});
  await negative('policy drift',async tx=>{successful((await tx`select public.set_assignment_write_guard(${ledger.actor},${ledger.policyVersion},true,${tag}) value`)[0].value);},commit,{outcome:'conflict',reason:'POLICY_STALE'});
  await negative('settings stopped',async tx=>{await tx`update public.assignment_settings set settings_json=jsonb_set(settings_json::jsonb,'{enabled}','false')::text where id=1 and settings_json=${ledger.settingsWritten}`;},commit,{outcome:'conflict',reason:'ASSIGNMENT_DISABLED'});
  for(const expired of [false,true])await negative(expired?'expired delegation':'missing delegation',async tx=>{
   const r=(await tx`select public.set_assignment_automation_identity(${ledger.actor},${ledger.identityVersion},${expired?ledger.actor:null},${expired},case when ${expired} then clock_timestamp()+interval '5 milliseconds' else null end,${tag}) value`)[0].value;successful(r);
   if(expired)await tx`select pg_sleep(0.02)`;
  },async tx=>(await tx`select public.create_assignment_automation_preview(${ledger.identityVersion+1},${ledger.policyVersion},${tx.json(assignments)}) value`)[0].value,{outcome:'conflict',reason:'AUTOMATION_IDENTITY_UNAVAILABLE'});
  report.scenarios.push({name:'fail-closed-matrix',cases});
  await sql.begin(async tx=>{await tx`delete from public.notifications where related_order_id=${id}`;await tx`delete from public.service_orders where id=${id} and created_by_user_id=${ledger.actor}`;});
 }
 async function cleanup(){
  report.cleanup='running';persist();
  if(!ledger.baseline||!ledger.actor){report.cleanup='no_mutations';return;}
  // One cleanup transaction: any unknown dependency, foreign drift, or failed restore rolls it all back.
  await sql.begin(async tx=>{
   // Recover committed claims whose response was lost; the synthetic actor is exclusive to this rehearsal.
   const recovered=await tx`select id from public.assignment_automation_runs where actor_user_id=${ledger.actor}`;
   ledger.runs=[...new Set([...ledger.runs,...recovered.map(r=>r.id)])];persist();
   const current=(await tx`select settings_json,updated_at from public.assignment_settings where id=1 for update`)[0];
   if(ledger.settingsWritten!==null && current.settings_json!==ledger.settingsWritten)throw Error('RESTORE_SETTINGS_CAS_FAILED');
   const st=(await tx`select version from public.assignment_policy_state where id=1 for update`)[0];
   if(st.version!==ledger.policyVersion){
    const events=await tx`select version,actor_user_id,reason from public.assignment_policy_events where version>${ledger.policyVersion} and version<=${st.version} order by version`;
    assert.equal(events.length,st.version-ledger.policyVersion,'RESTORE_POLICY_EVENT_GAP');
    if(events.some(e=>Number(e.actor_user_id)!==ledger.actor||e.reason!==tag))throw Error('RESTORE_POLICY_FOREIGN_CHANGE');
    ledger.policyVersion=st.version;persist();
   }
   const identity=(await tx`select version from public.assignment_automation_identity where id=1 for update`)[0];
   if(identity.version!==ledger.identityVersion){
    const events=await tx`select version,actor_user_id,reason from public.assignment_automation_identity_events where version>${ledger.identityVersion} and version<=${identity.version} order by version`;
    assert.equal(events.length,identity.version-ledger.identityVersion,'RESTORE_IDENTITY_EVENT_GAP');
    if(events.some(e=>Number(e.actor_user_id)!==ledger.actor||e.reason!==tag))throw Error('RESTORE_IDENTITY_FOREIGN_CHANGE');
    ledger.identityVersion=identity.version;persist();
   }
   const base=ledger.baseline;
   if(ledger.settingsWritten!==null)await tx`update public.assignment_settings set settings_json=${base.settings.settings_json},updated_at=${base.settings.updated_at} where id=1`;
   const restored=(await tx`select public.set_assignment_automation_identity(${ledger.actor},${identity.version},${base.identity.user_id},${base.identity.enabled},${base.identity.expires_at},${tag+' restore'}) value`)[0].value;successful(restored);
   const pointer=await tx`update public.assignment_automation_run_state set run_id=${base.coordinator.run_id} where id=1 and (run_id is null or run_id=any(${tx.array(ledger.runs)}::uuid[])) returning id`;assert.equal(pointer.length,1,'RESTORE_FOREIGN_COORDINATOR');
   await tx`update public.assignment_automation_runs set current_page_id=null where id=any(${tx.array(ledger.runs)}::uuid[]) and actor_user_id=${ledger.actor}`;
   await tx`delete from public.assignment_automation_run_pages where run_id=any(${tx.array(ledger.runs)}::uuid[])`;
   // Include previews created by a successful SQL transaction before client receipt failed.
   await tx`delete from public.assignment_policy_previews where actor_user_id=${ledger.actor}`;
   await tx`delete from public.assignment_automation_runs where id=any(${tx.array(ledger.runs)}::uuid[]) and actor_user_id=${ledger.actor}`;
   await tx`delete from public.assignment_capacity_ledger where order_id=any(${tx.array(ledger.orders)}::bigint[])`;
   await tx`delete from public.notifications where related_order_id=any(${tx.array(ledger.orders)}::bigint[])`;
   await tx`delete from public.service_orders where id=any(${tx.array(ledger.orders)}::bigint[]) and created_by_user_id=${ledger.actor}`;
   await tx`delete from public.assignment_area_managers where policy_key=any(${tx.array(ledger.policies)}::text[])`;
   await tx`delete from public.assignment_area_policies where policy_key=any(${tx.array(ledger.policies)}::text[])`;
   await tx`delete from public.assignment_manager_limits where manager_id=any(${tx.array(ledger.managers)}::bigint[])`;
   await tx`delete from public.technicians where id=any(${tx.array(ledger.managers)}::bigint[]) and user_id=any(${tx.array(ledger.users)}::bigint[])`;
   await tx`delete from public.users where id=any(${tx.array(ledger.users)}::bigint[]) and id<>${ledger.actor}`;
   await tx`delete from public.operational_cities where code=any(${tx.array(ledger.cities)}::text[])`;
   const guard=(await tx`select public.set_assignment_write_guard(${ledger.actor},${st.version},${base.state.write_guard_enabled},${tag+' restored owned fixtures/settings'}) value`)[0].value;successful(guard);
   await tx`update public.users set status='inactive' where id=${ledger.actor}`;
  });
  const counts=(await sql`select (select count(*) from public.service_orders where id=any(${sql.array(ledger.orders)}::bigint[])) orders,(select count(*) from public.assignment_area_policies where policy_key=any(${sql.array(ledger.policies)}::text[])) policies`)[0];
  assert.equal(Number(counts.orders),0);assert.equal(Number(counts.policies),0);
  const residue=(await sql`select (select count(*) from public.assignment_automation_runs where actor_user_id=${ledger.actor}) runs,(select count(*) from public.assignment_policy_previews where actor_user_id=${ledger.actor}) previews,(select count(*) from public.assignment_automation_run_pages where run_id=any(${sql.array(ledger.runs)}::uuid[])) pages,(select count(*) from public.assignment_automation_run_state where run_id=any(${sql.array(ledger.runs)}::uuid[])) pointer`)[0];assert(Object.values(residue).every(v=>Number(v)===0));
  report.cleanup='restored';report.retainedHistory={actorUserId:ledger.actor,status:'inactive',policyEvents:true,identityEvents:true,auditLogs:true,versions:'monotonically advanced'};
 }
 try {
  checkFence();
  ledger.baseline=await sql.begin('read only',async tx=>{
   const counts=(await tx`select (select count(*) from public.service_orders) orders,(select count(*) from public.assignment_area_policies) policies,(select count(*) from public.assignment_automation_runs where status='active') active`)[0];
   assert.deepEqual(Object.values(counts).map(Number),[0,0,0]);
   const state=(await tx`select * from public.assignment_policy_state where id=1`)[0],identity=(await tx`select * from public.assignment_automation_identity where id=1`)[0];
   assert.equal(state.write_guard_enabled,false);assert.equal(identity.enabled,false);assert.equal(identity.user_id,null);
   const settings=(await tx`select * from public.assignment_settings where id=1`)[0];assert(settings);
   const coordinator=(await tx`select * from public.assignment_automation_run_state where id=1`)[0];assert.equal(coordinator.run_id,null);
   return {state,identity,settings,coordinator};
  });
  ledger.policyVersion=ledger.baseline.state.version;ledger.identityVersion=ledger.baseline.identity.version;persist();
  const days=(await sql`select (clock_timestamp() at time zone 'Asia/Riyadh')::date::text as "day",((clock_timestamp() at time zone 'Asia/Riyadh')::date+1)::text as "tomorrow"`)[0];Object.assign(ledger,days);
  // Each creation transaction records its IDs before commit. A failed commit leaves only harmless absent IDs in the ledger.
  await sql.begin(async tx=>{
   for(let i=0;i<4;i++){
    const u=(await tx`insert into public.users(name,email,password_hash,role,status) values(${tag},${`${tag}_${i}@example.invalid`},${'!NO_LOGIN:'+tag},${i===0?'admin':'technician'},'active') returning id`)[0];
    ledger.users.push(Number(u.id));if(i===0)ledger.actor=Number(u.id);
   }
   for(let i=0;i<4;i++){const city=`${tag}_${i}`;ledger.cities.push(city);ledger.policies.push(city);await tx`insert into public.operational_cities(code,name_ar,name_en) values(${city},${city},${city})`;}
   for(const user of ledger.users.slice(1)){const t=(await tx`insert into public.technicians(user_id,name,phone,zone,team_role,status,coverage_json) values(${user},${tag},'0000000000','', 'manager','available',${tx.json(ledger.cities)}) returning id`)[0];ledger.managers.push(Number(t.id));}
   persist();
  });
  for(let i=0;i<4;i++)await savePolicy(i);
  await setGuard(true);
  const delegated=successful(await rpc('set_assignment_automation_identity',[ledger.actor,ledger.identityVersion,ledger.actor,true,new Date(Date.now()+3600000).toISOString(),tag]));ledger.identityVersion=delegated.version;persist();
  const settings=JSON.stringify({...JSON.parse(ledger.baseline.settings.settings_json),enabled:true,executionMode:'vps_automatic',runOnNewOrders:true,dateRange:'today_tomorrow',automationIntervalMinutes:1});
  await sql.begin(async tx=>{const rows=await tx`update public.assignment_settings set settings_json=${settings},updated_at=clock_timestamp() where id=1 and settings_json=${ledger.baseline.settings.settings_json} returning id`;assert.equal(rows.length,1);ledger.settingsWritten=settings;persist();});
  await pages(500);await pages(1001);await failClosedMatrix();for(const boundary of ['area-order','area-device','global-order','global-device'])await lastSlot(boundary);await globalFence();
  const over=await sql`select o.technician_id,count(*) n,sum(o.ac_count) devices from public.service_orders o join public.assignment_manager_limits l on l.manager_id=o.technician_id group by o.technician_id,coalesce(o.scheduled_date,o.preferred_date),l.daily_orders,l.daily_devices having count(*)>l.daily_orders or sum(o.ac_count)>l.daily_devices`;
  assert.equal(over.length,0);
  const areaOver=await sql`select p.policy_key,o.technician_id from public.service_orders o join public.assignment_area_policies p on p.city_code=o.city_code join public.assignment_area_managers m on m.policy_key=p.policy_key and m.manager_id=o.technician_id group by p.policy_key,o.technician_id,coalesce(o.scheduled_date,o.preferred_date),m.daily_orders,m.daily_devices having count(*)>m.daily_orders or sum(o.ac_count)>m.daily_devices`;assert.equal(areaOver.length,0);
  const dup=await sql`select target_id,count(*) from public.audit_logs where actor_user_id=${ledger.actor} and action in ('assigned_technician','auto_assigned_technician') group by target_id having count(*)>1`;assert.equal(dup.length,0);
  report.capacityOverruns=0;report.passed=true;
 }catch(e){report.error={code:e.code||'ASSERTION_OR_SAFETY_FAILURE',message:String(e.message).slice(0,200)};report.passed=false;}
 finally {
  try{await cleanup();}catch(e){report.cleanup='failed_requires_review';report.cleanupError={code:e.code||'RESTORE_FAILED',message:String(e.message).slice(0,200)};report.passed=false;}
  report.metrics=summarize(report.samples);persist();privateJson(resultPath,report);
 }
 return report;
}
export async function main(args=process.argv.slice(2)) {
 const options=parseArgs(args);
 if(!options.execute)return {target:STAGING_REF,mode:'offline-read-only-preflight',remoteContacted:false,writesPerformed:false,executionRequires:'--confirm-staging-assignment-rehearsal --target vujcasxqmzltfmstijwu --fence-evidence ignored.json'};
 if(!options.fenceFile)throw Error('FENCE_FILE_REQUIRED');
 const ignored=path=>{try{execFileSync('git',['check-ignore','--quiet','--',path],{stdio:'ignore'});}catch{throw Error('IGNORED_FILE_REQUIRED');}};
 ignored(options.fenceFile);ignored('.env.e2e.seed');ignored('.superpowers/stage4-live-rehearsal-result.json');
 const checkFence=()=>validateFence(JSON.parse(fs.readFileSync(options.fenceFile,'utf8')));checkFence();
 if(fs.readFileSync('supabase/.temp/project-ref','utf8').trim()!==STAGING_REF)throw Error('PROJECT_REF_DENIED');
 const pooler=validatePooler(fs.readFileSync('supabase/.temp/pooler-url','utf8').trim());
 const match=fs.readFileSync('.env.e2e.seed','utf8').match(/^SUPABASE_DB_PASSWORD\s*=\s*(.*)$/m);if(!match)throw Error('PASSWORD_ABSENT');
 pooler.password=match[1].trim().replace(/^(['"])(.*)\1$/,'$2');
 const {default:postgres}=await import('postgres');
 const sql=postgres(pooler.toString(),{ssl:'require',max:10,prepare:false,connect_timeout:15,onnotice:()=>{}});
 try{return await runRehearsal(sql,{checkFence});}finally{await sql.end();}
}
if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url))main().then(r=>{console.log(JSON.stringify({target:r.target,mode:r.mode,passed:r.passed,cleanup:r.cleanup,evidence:'.superpowers/stage4-live-rehearsal-result.json'}));if(r.passed===false)process.exitCode=1;}).catch(()=>{console.error('Rehearsal refused or failed; inspect private evidence. No credentials are printed.');process.exitCode=1;});
