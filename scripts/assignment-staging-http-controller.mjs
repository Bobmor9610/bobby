// Staging-only SQL fixture controller. Caller owns provider inspection and Queue draining.
import fs from 'node:fs';
import {resolve} from 'node:path';
import {randomUUID} from 'node:crypto';
import assert from 'node:assert/strict';
import {TARGET} from './run-assignment-staging-http-pilot.mjs';
export const REF='vujcasxqmzltfmstijwu';
export function assertExact(actual,expected,code='OWNERSHIP_MISMATCH') {
 assert.deepEqual([...actual].map(Number).sort((a,b)=>a-b),[...expected].map(Number).sort((a,b)=>a-b),code);
 assert.equal(new Set(actual.map(Number)).size,actual.length,code);
}
export function verifyPages(pages,orders,managers,receipts=[]) {
 const committed=pages.filter(p=>p.status==='committed').sort((a,b)=>Number(a.start_cursor)-Number(b.start_cursor));
 const decided=[];let cursor=0;
 for(const p of committed){assert.equal(Number(p.start_cursor),cursor,'CURSOR_GAP');assertExact(p.decisions.map(d=>d.orderId),p.candidate_ids);assert(p.decisions.every(d=>d.action==='assign'&&managers.includes(Number(d.managerId))),'NON_ASSIGN_DECISION');assert(p.candidate_ids.every(id=>orders.includes(Number(id))),'FOREIGN_DECISION');cursor=Number(p.next_cursor);assert.equal(cursor,Math.max(...p.candidate_ids));decided.push(...p.candidate_ids);}
 assert.equal(new Set(decided.map(Number)).size,decided.length,'DUPLICATE_DECISION');
 for(const r of receipts.filter(r=>r.kind==='committed')){const p=committed.find(p=>p.id===r.body.pageId);assert(p&&p.run_id===r.body.runId,'FOREIGN_RECEIPT');assert.deepEqual(r.body.assignments,p.result.assignments.map(a=>({orderId:a.orderId,managerId:a.technicianId,outboxId:a.outboxId,...(a.auditId!==undefined?{auditId:a.auditId}:{})})),'RECEIPT_DRIFT');assert.equal(r.body.scannedCount,p.candidate_ids.length);}
 for(const p of pages){assert(p.candidate_ids.every(id=>orders.includes(Number(id))),'FOREIGN_PREPARED_CANDIDATE');assertExact(p.decisions.map(d=>d.orderId),p.candidate_ids);if(p.status==='committed'){assert(p.result?.outcome==='committed');assertExact(p.result.assignments.map(a=>a.orderId),p.candidate_ids);assert(p.result.assignments.every(a=>managers.includes(Number(a.technicianId))));}}
 const complete=decided.length===orders.length;
 if(complete){assertExact(decided,orders);assert.deepEqual(committed.map(p=>p.candidate_ids.length),[500,1]);}
 return {complete,cursor,decided,pageScans:committed.map(p=>p.candidate_ids.length)};
}
// Capacity is computed from live service_orders; assignment_capacity_ledger is a frozen migration shadow.
export function verifyLiveCapacity(snapshot,groups,{managers,day,city}){
 assert.equal(snapshot.ledgerReady,false,'SHADOW_LEDGER_CONTRACT_DRIFT');assert.equal(Number(snapshot.incompleteCount),0,'INCOMPLETE_CAPACITY');
 assertExact(snapshot.loads.map(x=>x.manager_id),managers,'CAPACITY_MANAGER_SET');assertExact(groups.map(x=>x.manager_id),managers,'CAPACITY_MANAGER_SET');
 for(const load of snapshot.loads){assert.equal(load.task_date,day);assert.equal(load.city_code,city);assert.equal(load.district_key,'');const row=groups.find(g=>Number(g.manager_id)===Number(load.manager_id));assert.equal(Number(load.used_orders),Number(row.used_orders));assert.equal(Number(load.used_devices),Number(row.used_devices));assert.equal(Number(row.used_orders),Number(row.used_devices));for(const key of ['area_orders','area_devices','global_orders','global_devices'])assert.equal(Number(row[key]),251,'CAPACITY_LIMIT_DRIFT');assert(Number(row.used_orders)<=Number(row.area_orders)&&Number(row.used_orders)<=Number(row.global_orders)&&Number(row.used_devices)<=Number(row.area_devices)&&Number(row.used_devices)<=Number(row.global_devices),'CAPACITY_EXCEEDED');}
 assert.deepEqual(snapshot.loads.map(x=>Number(x.used_orders)).sort((a,b)=>a-b),[250,251]);return true;
}
export function verifyOwnedOutboxes(rows,assignments,{requireConsumed=false}={}){
 assertExact(rows.map(r=>r.id),assignments.map(a=>a.outboxId),'OUTBOX_SET_MISMATCH');
 for(const row of rows){const a=assignments.find(a=>Number(a.outboxId)===Number(row.id));assert.equal(Number(row.related_order_id),Number(a.orderId),'OUTBOX_ORDER_MISMATCH');assert.equal(Number(row.notification_id),Number(a.notificationId),'OUTBOX_NOTIFICATION_MISMATCH');assert.equal(Number(row.user_id),Number(row.notification_user_id),'OUTBOX_USER_MISMATCH');if(requireConsumed)assert.equal(row.status,'no_recipients','OUTBOX_REAL_CONSUMER_REQUIRED');}
 return true;
}
// Settings writes retain both values until a fresh DB read resolves commit ambiguity.
export function resolveSettingsIntent(current,intent) {
 assert(intent&&typeof intent.before==='string'&&typeof intent.after==='string','SETTINGS_INTENT_REQUIRED');
 assert(current===intent.before||current===intent.after,'SETTINGS_CAS');
 return {value:current,committed:current===intent.after};
}
function privateJson(path,value){const temporary=path+'.tmp';const fd=fs.openSync(temporary,'w',0o600);try{fs.fchmodSync(fd,0o600);fs.writeFileSync(fd,JSON.stringify(value,null,2));fs.fsyncSync(fd);}finally{fs.closeSync(fd);}fs.renameSync(temporary,path);}
export function createHttpPilotController(sql,{providerSafety,evidenceDir='.superpowers/stage5-and-guide',ledger:resume}={}){
 assert.equal(typeof providerSafety,'function','PROVIDER_SAFETY_REQUIRED');
 fs.mkdirSync(evidenceDir,{recursive:true});
 const l=resume??{tag:`hp_${randomUUID().replaceAll('-','')}`,orders:[],users:[],managers:[],policies:[],cities:[],runs:[],actor:null,baseline:null};
 const ledgerPath=resolve(evidenceDir,`${l.tag}-ledger.json`);
 const persist=()=>privateJson(ledgerPath,l);persist();
 const rpc=async(tx,name,args)=>{assert.match(name,/^[a-z_]+$/);return (await tx.unsafe(`select public.${name}(${args.map((_,i)=>`$${i+1}`).join(',')}) value`,args.map(v=>v!==null&&typeof v==='object'?tx.json(v):v)))[0].value;};
 const saved=x=>{assert.equal(x?.outcome,'saved');return x;};
 async function provider(phase){const v=await providerSafety({phase,ledger:l});assert.equal(v?.verified,true,'PROVIDER_UNVERIFIED');assert.equal(v.databaseRef,REF,'TARGET_DENIED');assert.equal(v.worker,'tarkeeb-pro-edge-api-staging');assert(v.queueConsumersPaused&&v.otherWritersStopped&&v.cronsDisabled&&v.exclusiveWindowApproved&&v.triggerInventoryReviewed,'PROVIDER_FENCE_FAILED');assert(Date.now()-Date.parse(v.verifiedAt)<60000&&Date.parse(v.verifiedAt)<=Date.now()&&Date.parse(v.expiresAt)>Date.now(),'STALE_PROVIDER_FENCE');if(phase==='closed')assert(v.appEnabled===false&&v.policyHttpEnabled===false&&v.policyWritesEnabled===false);if(phase==='ready')assert(v.appEnabled===true&&v.policyHttpEnabled===true&&v.policyWritesEnabled===true);return v;}
 async function snapshot(tx=sql){return {orders:await tx`select * from public.service_orders order by id`,runs:await tx`select * from public.assignment_automation_runs`,pages:await tx`select * from public.assignment_automation_run_pages`};}
 async function prepare(){
  await provider('closed');assert.equal(l.baseline,null,'ALREADY_PREPARED');
  l.intent='prepare';persist();
  try{await sql.begin(async tx=>{
   await tx`lock table public.service_orders,public.assignment_area_policies,public.assignment_automation_runs in share row exclusive mode`;
   const s=await snapshot(tx);assert.equal(s.orders.length,0);assert.equal(s.runs.length,0);assert.equal(s.pages.length,0);assert.equal((await tx`select id from public.notifications`).length,0);assert.equal((await tx`select id from public.assignment_push_outbox`).length,0);assert.equal((await tx`select order_id from public.assignment_capacity_ledger`).length,0);assert.equal((await tx`select policy_key from public.assignment_area_policies`).length,0);
   const state=(await tx`select * from public.assignment_policy_state where id=1 for update`)[0],identity=(await tx`select * from public.assignment_automation_identity where id=1 for update`)[0],settings=(await tx`select * from public.assignment_settings where id=1 for update`)[0],coordinator=(await tx`select * from public.assignment_automation_run_state where id=1 for update`)[0];
   assert(state.write_guard_enabled===false&&identity.enabled===false&&identity.user_id===null&&coordinator.run_id===null);assert.equal(JSON.parse(settings.settings_json).enabled,false);
   l.baseline={state,identity,settings,coordinator};l.policyVersion=state.version;l.identityVersion=identity.version;persist();
   Object.assign(l,(await tx`select (clock_timestamp() at time zone 'Asia/Riyadh')::date::text "day",((clock_timestamp() at time zone 'Asia/Riyadh')::date+1)::text "tomorrow"`)[0]);
   l.cities=[l.tag];l.policies=[l.tag];persist();
   for(let i=0;i<3;i++){const u=(await tx`insert into public.users(name,email,password_hash,role,status) values(${l.tag},${l.tag+'_'+i+'@example.invalid'},${'!NO_LOGIN:'+l.tag},${i===0?'admin':'technician'},'active') returning id`)[0];l.users.push(Number(u.id));if(i===0)l.actor=Number(u.id);persist();}
   await tx`insert into public.operational_cities(code,name_ar,name_en) values(${l.tag},${l.tag},${l.tag})`;
   for(const uid of l.users.slice(1)){const t=(await tx`insert into public.technicians(user_id,name,phone,zone,team_role,status,coverage_json) values(${uid},${l.tag},'0000000000','','manager','available',${tx.json(l.cities)}) returning id`)[0];l.managers.push(Number(t.id));persist();}
   const managers=l.managers.map((id,i)=>({manager_id:id,enabled:true,daily_orders:251,daily_devices:251,priority:i}));
   l.policyVersion=saved(await rpc(tx,'save_assignment_area_policy',[l.policyVersion,l.actor,l.tag,{policy_key:l.tag,city_code:l.tag,district_key:'',valid_from:l.day,valid_to:l.tomorrow,enabled:true,strategy:'balanced',excel_mode:'disabled',unmatched_action:'review'},managers,managers.map(m=>({manager_id:m.manager_id,daily_orders:251,daily_devices:251}))])).snapshot.version;persist();
   l.policyVersion=saved(await rpc(tx,'set_assignment_write_guard',[l.actor,l.policyVersion,true,l.tag])).snapshot.version;persist();
   l.identityVersion=saved(await rpc(tx,'set_assignment_automation_identity',[l.actor,l.identityVersion,l.actor,true,new Date(Date.now()+3600000).toISOString(),l.tag])).version;persist();
   l.orders=(await tx`insert into public.service_orders(customer_name,phone,request_number,city,city_code,district,scheduled_date,ac_count,status,created_by_user_id) select ${l.tag},'0000000000',${l.tag}||'-'||n::text,${l.tag},${l.tag},'',${l.day}::date,1,'new',${l.actor} from generate_series(1,501) n returning id`).map(r=>Number(r.id));persist();
   l.settingsWritten=JSON.stringify({...JSON.parse(settings.settings_json),enabled:true,executionMode:'vps_automatic',runOnNewOrders:false,dateRange:'today',automationIntervalMinutes:1440});persist();
   await tx`update public.assignment_settings set settings_json=${l.settingsWritten},updated_at=clock_timestamp() where id=1`;
  });l.prepared=true;l.intent=null;persist();return {ledgerPath,actorId:l.actor,fixtureTag:l.tag,orderIds:l.orders,policyVersion:l.policyVersion,identityVersion:l.identityVersion,baselineId:l.tag,databaseRef:REF,target:TARGET,worker:'tarkeeb-pro-edge-api-staging',syntheticOnly:true};}
  catch(e){l.prepareFailed=true;persist();throw e;}
 }
 async function authoritative(receipts=[]){return sql.begin('read only',async tx=>{const s=await snapshot(tx);assertExact(s.orders.map(o=>o.id),l.orders);assert(s.orders.every(o=>Number(o.created_by_user_id)===l.actor));assert(s.runs.every(r=>Number(r.actor_user_id)===l.actor),'FOREIGN_RUN');assert(s.runs.length<=1,'MULTIPLE_RUNS');l.runs=s.runs.map(r=>r.id);persist();assert(s.pages.every(p=>l.runs.includes(p.run_id)),'FOREIGN_PAGE');const v=verifyPages(s.pages,l.orders,l.managers,receipts);if(v.complete)assert.equal(s.runs[0].status,'completed');if(s.runs.length)assert.equal(Number(s.runs[0].after_order_id),v.cursor);return {...v,...s};});}
 async function fence(_m,{phase}={}){
  await provider('ready');const v=await authoritative();
  const identity=(await sql`select * from public.assignment_automation_identity where id=1`)[0],state=(await sql`select * from public.assignment_policy_state where id=1`)[0],settings=(await sql`select settings_json from public.assignment_settings where id=1`)[0];assert(identity.version===l.identityVersion&&Number(identity.user_id)===l.actor&&identity.enabled&&Date.parse(identity.expires_at)>Date.now());assert(state.version===l.policyVersion&&state.write_guard_enabled);assert.equal(settings.settings_json,l.settingsWritten);
  const candidates=(await sql`select id from public.list_assignment_policy_candidates(${l.day},${l.day},${v.cursor},'')`).map(r=>Number(r.id));assertExact(candidates,l.orders.filter(id=>id>v.cursor&&!v.decided.map(Number).includes(id)));if(phase==='initial'){assert.equal(v.runs.length,0);assert.equal(candidates.length,501);}return {verified:true};
 }
 async function reconcile(_m,receipts=[]){const v=await authoritative(receipts);if(v.complete){
  const effects=await sql`select o.id,o.technician_id,o.audit_log_json,t.user_id,(select count(*) from public.audit_logs a where a.target_type='service_order' and a.target_id=o.id::text and a.actor_user_id=${l.actor}) audits,(select count(*) from public.notifications n where n.related_order_id=o.id and n.user_id=t.user_id) notifications,(select count(*) from public.assignment_push_outbox b join public.notifications n on n.id=b.notification_id where n.related_order_id=o.id and b.user_id=t.user_id) outboxes from public.service_orders o join public.technicians t on t.id=o.technician_id`;
  assert.equal(effects.length,501);assert(effects.every(e=>l.managers.includes(Number(e.technician_id))&&Number(e.audits)===1&&Number(e.notifications)===1&&Number(e.outboxes)===1&&Array.isArray(e.audit_log_json)&&e.audit_log_json.length===1),'EFFECT_MISMATCH');
  const totals=(await sql`select (select count(*) from public.notifications) notifications,(select count(*) from public.assignment_push_outbox) outboxes,(select count(*) from public.assignment_capacity_ledger) ledgers`)[0];assert.deepEqual(Object.values(totals).map(Number),[501,501,0]);
  const counts=l.managers.map(id=>effects.filter(e=>Number(e.technician_id)===id).length).sort((a,b)=>a-b);assert.deepEqual(counts,[250,251]);
  const capacity=await rpc(sql,'read_assignment_capacity_snapshot',[l.day,l.day]);
  const groups=await sql`select o.technician_id manager_id,count(*) used_orders,sum(o.ac_count) used_devices,m.daily_orders area_orders,m.daily_devices area_devices,g.daily_orders global_orders,g.daily_devices global_devices from public.service_orders o join public.assignment_area_policies p on p.policy_key=${l.tag} and p.city_code=o.city_code join public.assignment_area_managers m on m.policy_key=p.policy_key and m.manager_id=o.technician_id join public.assignment_manager_limits g on g.manager_id=o.technician_id where o.status<>'canceled' and coalesce(o.scheduled_date,o.preferred_date)=${l.day}::date group by o.technician_id,m.daily_orders,m.daily_devices,g.daily_orders,g.daily_devices`;
  verifyLiveCapacity(capacity,groups,{managers:l.managers,day:l.day,city:l.tag});l.capacityEvidence={snapshot:capacity,liveGroups:groups,shadowLedgerRows:0};persist();
  const links=await sql`select b.id,b.notification_id,n.related_order_id from public.assignment_push_outbox b join public.notifications n on n.id=b.notification_id`;
  assert.equal(links.length,501);const byOutbox=new Map(links.map(r=>[Number(r.id),r]));assert.equal(byOutbox.size,501);
  for(const p of v.pages.filter(p=>p.status==='committed'))for(const a of p.result.assignments){assert(l.orders.includes(a.orderId)&&l.managers.includes(a.technicianId));assert.equal(Number(effects.find(e=>Number(e.id)===Number(a.orderId))?.technician_id),Number(a.technicianId),'ASSIGNMENT_MANAGER_DRIFT');assert.equal(Number(p.decisions.find(d=>d.orderId===a.orderId)?.managerId),Number(a.technicianId),'DECISION_MANAGER_DRIFT');const link=byOutbox.get(Number(a.outboxId));assert(link,'OUTBOX_LINK_MISSING');assert.equal(Number(link.related_order_id),Number(a.orderId),'OUTBOX_ORDER_DRIFT');assert.equal(Number(link.notification_id),Number(a.notificationId),'OUTBOX_NOTIFICATION_DRIFT');}
  }return {verified:true,complete:v.complete,pageScans:v.pageScans,runId:v.runs[0]?.id,queueCleanupSafe:false};}
 async function drain(){
  const actor=await sql`select id from public.users where id=${l.actor}`;if(!actor.length){assert.equal((await sql`select id from public.users where email like ${l.tag+'_%@example.invalid'}`).length,0);l.noMutations=true;l.drained=true;l.queueSafe=true;persist();return {drained:true};}
  // Disable SQL eligibility before the caller switches Worker flags off.
  l.intent='drain';
  if(!l.settingsIntent){l.settingsIntent={before:l.settingsWritten,after:JSON.stringify({...JSON.parse(l.settingsWritten),enabled:false,runOnNewOrders:false})};persist();}
  try{await sql.begin(async tx=>{const s=(await tx`select settings_json from public.assignment_settings where id=1 for update`)[0];const observed=resolveSettingsIntent(s.settings_json,l.settingsIntent);if(!observed.committed)await tx`update public.assignment_settings set settings_json=${l.settingsIntent.after},updated_at=clock_timestamp() where id=1`;});}
  catch(error){const current=(await sql`select settings_json from public.assignment_settings where id=1`)[0];const observed=resolveSettingsIntent(current.settings_json,l.settingsIntent);l.settingsWritten=observed.value;persist();if(!observed.committed)throw error;}
  const confirmed=(await sql`select settings_json from public.assignment_settings where id=1`)[0];const observed=resolveSettingsIntent(confirmed.settings_json,l.settingsIntent);assert(observed.committed,'DRAIN_SETTINGS_NOT_COMMITTED');l.settingsWritten=observed.value;l.settingsIntent=null;persist();
  const until=Date.now()+150000;while(Date.now()<until){const p=await provider('drain');const active=await sql`select id from public.assignment_automation_runs where lease_token is not null and lease_expires_at>clock_timestamp()`;if(!active.length&&p.inflightEmpty===true){l.drained=true;persist();return {drained:true};}await new Promise(r=>setTimeout(r,1000));}throw Error('INFLIGHT_NOT_DRAINED');
 }
 async function queueSafety(){
  assert.equal(l.drained,true);if(l.noMutations){await provider('closed');return {verified:true,noMutations:true};}
  const v=await authoritative();const assignments=v.pages.filter(p=>p.status==='committed').flatMap(p=>p.result.assignments);
  const readOutboxes=()=>sql`select b.id,b.notification_id,b.user_id,b.status,n.related_order_id,n.user_id notification_user_id from public.assignment_push_outbox b join public.notifications n on n.id=b.notification_id order by b.id`;
  const initial=await readOutboxes();verifyOwnedOutboxes(initial,assignments);
  const subscriptions=await sql`select id from public.push_subscriptions where user_id=any(${sql.array(l.users)}::bigint[])`;assert.equal(subscriptions.length,0,'SYNTHETIC_PUSH_SUBSCRIPTION_PRESENT');
  assert.equal((await sql`select id from public.fcm_device_tokens where user_id=any(${sql.array(l.users)}::bigint[]) and enabled`).length,0,'SYNTHETIC_FCM_RECIPIENT_PRESENT');
  l.queueExpected=initial.map(r=>({outboxId:Number(r.id),notificationId:Number(r.notification_id),orderId:Number(r.related_order_id),userId:Number(r.user_id)}));persist();
  const p=await provider('queue-cleanup');assert(p.queueEmpty===true&&p.ownedPendingEmpty===true,'QUEUE_NOT_DRAINED');
  const final=await readOutboxes();verifyOwnedOutboxes(final,assignments,{requireConsumed:true});
  assert.equal((await sql`select id from public.push_subscriptions where user_id=any(${sql.array(l.users)}::bigint[])`).length,0,'SYNTHETIC_PUSH_SUBSCRIPTION_PRESENT');
  assert.equal((await sql`select id from public.fcm_device_tokens where user_id=any(${sql.array(l.users)}::bigint[]) and enabled`).length,0,'SYNTHETIC_FCM_RECIPIENT_PRESENT');
  l.queueConsumed=final.map(r=>({outboxId:Number(r.id),status:r.status}));l.queueSafe=true;persist();return {verified:true};
 }

 async function alreadyRestored(){
  if(!l.restoreIntent)return false;
  return sql.begin('read only',async tx=>{
   const base=l.baseline;
   const state=(await tx`select * from public.assignment_policy_state where id=1`)[0],identity=(await tx`select * from public.assignment_automation_identity where id=1`)[0],settings=(await tx`select * from public.assignment_settings where id=1`)[0],coordinator=(await tx`select * from public.assignment_automation_run_state where id=1`)[0];
   const anchor=(await tx`select status from public.users where id=${l.actor}`)[0];
   const residue=(await tx`select
    (select count(*) from public.service_orders where id=any(${tx.array(l.orders)}::bigint[]) or created_by_user_id=${l.actor}) orders,
    (select count(*) from public.assignment_capacity_ledger where order_id=any(${tx.array(l.orders)}::bigint[])) ledgers,
    (select count(*) from public.notifications where related_order_id=any(${tx.array(l.orders)}::bigint[])) notifications,
    (select count(*) from public.assignment_automation_runs where actor_user_id=${l.actor}) runs,
    (select count(*) from public.assignment_automation_run_pages where run_id=any(${tx.array(l.runs)}::uuid[])) pages,
    (select count(*) from public.assignment_policy_previews where actor_user_id=${l.actor}) previews,
    (select count(*) from public.assignment_area_policies where policy_key=any(${tx.array(l.policies)}::text[])) policies,
    (select count(*) from public.assignment_area_managers where policy_key=any(${tx.array(l.policies)}::text[])) memberships,
    (select count(*) from public.assignment_manager_limits where manager_id=any(${tx.array(l.managers)}::bigint[])) limits,
    (select count(*) from public.technicians where id=any(${tx.array(l.managers)}::bigint[])) managers,
    (select count(*) from public.users where id=any(${tx.array(l.users)}::bigint[]) and id<>${l.actor}) users,
    (select count(*) from public.operational_cities where code=any(${tx.array(l.cities)}::text[])) cities`)[0];
   if(!Object.values(residue).every(v=>Number(v)===0)||anchor?.status!=='inactive')return false;
   assert.equal(settings.settings_json,base.settings.settings_json,'RESTORED_SETTINGS_DRIFT');assert.equal(new Date(settings.updated_at).toISOString(),new Date(base.settings.updated_at).toISOString());
   assert.equal(state.write_guard_enabled,base.state.write_guard_enabled);assert.equal(identity.enabled,base.identity.enabled);assert.equal(identity.user_id,base.identity.user_id);assert.equal(identity.expires_at===null?null:new Date(identity.expires_at).toISOString(),base.identity.expires_at===null?null:new Date(base.identity.expires_at).toISOString());assert.equal(coordinator.run_id,base.coordinator.run_id);
   assert.equal(state.version,l.restoreIntent.policyVersion);assert.equal(identity.version,l.restoreIntent.identityVersion);
   const pe=await tx`select actor_user_id,reason from public.assignment_policy_events where version=${state.version}`;const ie=await tx`select actor_user_id,reason from public.assignment_automation_identity_events where version=${identity.version}`;
   assert.equal(Number(pe[0]?.actor_user_id),l.actor);assert.equal(pe[0]?.reason,l.tag+' restored owned fixtures/settings');assert.equal(Number(ie[0]?.actor_user_id),l.actor);assert.equal(ie[0]?.reason,l.tag+' restore');
   l.cleaned=true;l.intent=null;persist();return true;
  });
 }
 async function cleanup(){if(l.noMutations)return {restored:true,noMutations:true};assert(l.drained&&l.queueSafe,'DRAIN_AND_QUEUE_PROOF_REQUIRED');await provider('closed');if(await alreadyRestored())return {restored:true,recoveredCommit:true,retainedActorId:l.actor};await queueSafety();l.intent='cleanup';persist();
  await sql.begin(async tx=>{
   // Recover committed claims whose response was lost; the synthetic actor is exclusive to this rehearsal.
   const recovered=await tx`select id from public.assignment_automation_runs where actor_user_id=${l.actor}`;
   l.runs=[...new Set([...l.runs,...recovered.map(r=>r.id)])];persist();
   const current=(await tx`select settings_json,updated_at from public.assignment_settings where id=1 for update`)[0];
   if(l.settingsWritten!==null && current.settings_json!==l.settingsWritten)throw Error('RESTORE_SETTINGS_CAS_FAILED');
   const st=(await tx`select version from public.assignment_policy_state where id=1 for update`)[0];
   if(st.version!==l.policyVersion){
    const events=await tx`select version,actor_user_id,reason from public.assignment_policy_events where version>${l.policyVersion} and version<=${st.version} order by version`;
    assert.equal(events.length,st.version-l.policyVersion,'RESTORE_POLICY_EVENT_GAP');
    if(events.some(e=>Number(e.actor_user_id)!==l.actor||e.reason!==l.tag))throw Error('RESTORE_POLICY_FOREIGN_CHANGE');
    l.policyVersion=st.version;persist();
   }
   const identity=(await tx`select version from public.assignment_automation_identity where id=1 for update`)[0];
   if(identity.version!==l.identityVersion){
    const events=await tx`select version,actor_user_id,reason from public.assignment_automation_identity_events where version>${l.identityVersion} and version<=${identity.version} order by version`;
    assert.equal(events.length,identity.version-l.identityVersion,'RESTORE_IDENTITY_EVENT_GAP');
    if(events.some(e=>Number(e.actor_user_id)!==l.actor||e.reason!==l.tag))throw Error('RESTORE_IDENTITY_FOREIGN_CHANGE');
    l.identityVersion=identity.version;persist();
   }
   const base=l.baseline;l.restoreIntent={policyVersion:st.version+1,identityVersion:identity.version+1};persist();
   if(l.settingsWritten!==null)await tx`update public.assignment_settings set settings_json=${base.settings.settings_json},updated_at=${base.settings.updated_at} where id=1`;
   const restored=(await tx`select public.set_assignment_automation_identity(${l.actor},${identity.version},${base.identity.user_id},${base.identity.enabled},${base.identity.expires_at},${l.tag+' restore'}) value`)[0].value;saved(restored);
   const pointer=await tx`update public.assignment_automation_run_state set run_id=${base.coordinator.run_id} where id=1 and (run_id is null or run_id=any(${tx.array(l.runs)}::uuid[])) returning id`;assert.equal(pointer.length,1,'RESTORE_FOREIGN_COORDINATOR');
   await tx`update public.assignment_automation_runs set current_page_id=null where id=any(${tx.array(l.runs)}::uuid[]) and actor_user_id=${l.actor}`;
   await tx`delete from public.assignment_automation_run_pages where run_id=any(${tx.array(l.runs)}::uuid[])`;
   // Include previews created by a successful SQL transaction before client receipt failed.
   await tx`delete from public.assignment_policy_previews where actor_user_id=${l.actor}`;
   await tx`delete from public.assignment_automation_runs where id=any(${tx.array(l.runs)}::uuid[]) and actor_user_id=${l.actor}`;
   await tx`delete from public.assignment_capacity_ledger where order_id=any(${tx.array(l.orders)}::bigint[])`;
   await tx`delete from public.notifications where related_order_id=any(${tx.array(l.orders)}::bigint[])`;
   await tx`delete from public.service_orders where id=any(${tx.array(l.orders)}::bigint[]) and created_by_user_id=${l.actor}`;
   await tx`delete from public.assignment_area_managers where policy_key=any(${tx.array(l.policies)}::text[])`;
   await tx`delete from public.assignment_area_policies where policy_key=any(${tx.array(l.policies)}::text[])`;
   await tx`delete from public.assignment_manager_limits where manager_id=any(${tx.array(l.managers)}::bigint[])`;
   await tx`delete from public.technicians where id=any(${tx.array(l.managers)}::bigint[]) and user_id=any(${tx.array(l.users)}::bigint[])`;
   await tx`delete from public.users where id=any(${tx.array(l.users)}::bigint[]) and id<>${l.actor}`;
   await tx`delete from public.operational_cities where code=any(${tx.array(l.cities)}::text[])`;
   const guard=(await tx`select public.set_assignment_write_guard(${l.actor},${st.version},${base.state.write_guard_enabled},${l.tag+' restored owned fixtures/settings'}) value`)[0].value;saved(guard);
   await tx`update public.users set status='inactive' where id=${l.actor}`;
  });

 const residue=(await sql`select (select count(*) from public.service_orders where created_by_user_id=${l.actor}) orders,(select count(*) from public.assignment_automation_runs where actor_user_id=${l.actor}) runs,(select count(*) from public.assignment_policy_previews where actor_user_id=${l.actor}) previews,(select count(*) from public.assignment_area_policies where policy_key=${l.tag}) policies`)[0];assert(Object.values(residue).every(v=>Number(v)===0),'CLEANUP_RESIDUE');const restoredSettings=(await sql`select settings_json from public.assignment_settings where id=1`)[0];assert.equal(restoredSettings.settings_json,l.baseline.settings.settings_json);
 l.cleaned=true;l.intent=null;persist();return {restored:true,retainedActorId:l.actor,immutableHistoryPreserved:true};}
 return {prepare,fence,reconcile,drain,queueSafety,cleanup,ledger:l,ledgerPath};
}
