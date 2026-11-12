import assert from 'node:assert/strict';
import { it } from 'node:test';
import { createSupabaseDatabaseAdapter } from '../src/db/supabaseAdapter.js';
import { createAssignmentAutomationService } from '../src/services/assignmentAutomationService.js';
import { createAssignmentPolicyWorkflowService } from '../src/services/assignmentPolicyWorkflowService.js';
const date='2026-10-31';
function setup({actor={id:7,role:'admin'},enabled=true,queueFailure=false,parsedTechId=''}={}){
 const calls=[];
 const policy={policy_key:'dammam',city_code:'dammam',district_key:'',valid_from:date,valid_to:date,enabled:true,
 strategy:'balanced',excel_mode:'disabled',unmatched_action:'review',managers:[{manager_id:10,enabled:true,daily_orders:2,daily_devices:4,priority:0}]};
 const rows=[{id:101,request_number:'SO-101',city:'Dammam',city_code:'dammam',district:'A',scheduled_date:date,ac_count:2,status:'pending',control_version:3}];
 const store={
  readSnapshot:async()=>({version:2,policies:[policy],managerLimits:[{manager_id:10,daily_orders:2,daily_devices:4}]}),
  readManagerFacts:async()=>[{id:10,teamRole:'manager',managerTechnicianId:null,status:'available',accountStatus:'active',coverageCityCodes:['dammam'],excelTechnicianCode:'E-A',contextFingerprint:'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa'}],
  readCapacitySnapshot:async()=>({dateFrom:date,dateTo:date,incompleteCount:0,loads:[]}),
  listCandidates:async(args)=>(calls.push(['read',args]),{results:rows}),
  createPreview:async(args)=>(calls.push(['create',args]),{outcome:'created',previewId:'00000000-0000-4000-8000-000000000001'}),
  commitPreview:async(args)=>(calls.push(['commit',args]),{outcome:'committed',assignments:[{orderId:101,outboxId:4}]}),
 };
 const db={assignmentPolicies:store,referenceCatalogs:{listActive:async()=>({cities:[{code:'dammam',nameEn:'Dammam'}]})}};
 const audits=[];const settings={enabled:true,runOnNewOrders:true};
 db.serviceOrders={getById:async(id)=>rows.find((row)=>row.id===id)||null};
 const service=createAssignmentPolicyWorkflowService({enqueueAssignmentAutomation:async(_env,scope)=>{calls.push(['enqueue',scope]);return {outcome:'queued'};},readAssignmentSettings:async()=>settings,writeAuditLog:async(_env,_request,event)=>audits.push(event),readImportedTechnicianAssignment:()=>({techId:parsedTechId}),getDatabase:()=>db,requireRoles:async(_request,_env,roles)=>{assert.deepEqual(roles,['admin','operations_manager']);return actor;},readJson:async(r)=>r.json(),json:(body,status)=>({body,status}),
 dispatchAssignmentPushOutbox:async(_env,args)=>{calls.push(['dispatch',args]);if(queueFailure)throw new Error('Queue unavailable');return {status:'complete',enqueuedCount:1};}});
 return {service,calls,rows,store,db,audits,settings,env:{ASSIGNMENT_POLICY_HTTP_ENABLED:enabled?'true':'false',ASSIGNMENT_POLICY_WRITES_ENABLED:'false'}};
}
const request=(body)=>new Request('https://example.test/api/operations/assignment-policy/preview',{method:'POST',body:JSON.stringify(body)});
it('builds real engine decisions from database facts and persists only server-derived assignments and actor',async()=>{
 const {service,calls,env}=setup();
 const result=await service.preview(request({dateFrom:date,dateTo:date}),env);
 assert.equal(result.status,200);assert.equal(result.body.decisions[0].managerId,10);
 const saved=calls.find(([type])=>type==='create')[1];
 assert.deepEqual(saved,{actorUserId:7,expectedPolicyVersion:2,assignments:[{orderId:101,managerId:10,policyKey:'dammam',expectedOrderVersion:3,expectedFactsFingerprint:'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa'}]});
});
it('rejects impersonation and candidate injection, unauthorized users and disabled feature without reading data',async()=>{
 for(const body of [{dateFrom:date,dateTo:date,actorUserId:8},{dateFrom:date,dateTo:date,assignments:[]},{dateFrom:date,dateTo:date,managerId:10}]){
  const f=setup();assert.equal((await f.service.preview(request(body),f.env)).status,400);assert.equal(f.calls.length,0);
 }
 const noAuth=setup({actor:null});assert.equal((await noAuth.service.preview(request({}),noAuth.env)).status,403);
 const disabled=setup({enabled:false});assert.equal((await disabled.service.preview(request({}),disabled.env)).status,503);
});
it('keeps writes closed by default and dispatches outbox only after a successful authenticated commit',async()=>{
 const f=setup();const body={previewId:'00000000-0000-4000-8000-000000000001',idempotencyKey:'run-1'};
 assert.equal((await f.service.commit(request(body),f.env)).status,503);assert.equal(f.calls.length,0);
 f.env.ASSIGNMENT_POLICY_WRITES_ENABLED='true';
 const result=await f.service.commit(request(body),f.env);assert.equal(result.status,200);
 assert.deepEqual(f.calls[0],['commit',{actorUserId:7,...body}]);assert.equal(f.calls[1][0],'dispatch');
 f.store.commitPreview=async()=>({outcome:'conflict',reason:'POLICY_STALE'});f.calls.length=0;
 assert.equal((await f.service.commit(request(body),f.env)).status,409);assert.equal(f.calls.length,0);
});
it('reports partial candidate pages and keeps missing canonical codes/versions in review',async()=>{
 const f=setup();f.rows[0].city_code=null;
 let result=await f.service.preview(request({dateFrom:date,dateTo:date}),f.env);
 assert.equal(result.body.decisions[0].action,'review');assert(!f.calls.some(([type])=>type==='create'));
 f.rows[0].city_code='dammam';delete f.rows[0].control_version;
 result=await f.service.preview(request({dateFrom:date,dateTo:date}),f.env);
 assert.equal(result.body.decisions[0].action,'review');
 f.rows[0].control_version=3;
 for(let i=1;i<=500;i++)f.rows.push({...f.rows[0],id:101+i});
 result=await f.service.preview(request({dateFrom:date,dateTo:date}),f.env);
 assert.equal(result.body.hasMoreCandidates,true);assert.equal(result.body.nextAfterOrderId,600);
 assert.equal(result.body.decisions.length,500);
});
it('does not turn a post-commit queue failure into a failed database commit',async()=>{
 const f=setup({queueFailure:true});f.env.ASSIGNMENT_POLICY_WRITES_ENABLED='true';
 const result=await f.service.commit(request({previewId:'00000000-0000-4000-8000-000000000001',idempotencyKey:'run'}),f.env);
 assert.equal(result.body.outcome,'committed');assert.equal(result.body.pushDispatch.status,'pending');
});

it('rejects stale manager snapshots and strips customer fields from responses',async()=>{
 const f=setup();f.rows[0].phone='SYNTHETIC-PRIVATE';f.rows[0].notes='SYNTHETIC-NOTES';
 const result=await f.service.preview(request({dateFrom:date,dateTo:date}),f.env);
 assert(!JSON.stringify(result).includes('SYNTHETIC'));
 f.store.createPreview=async()=>({outcome:'conflict',reason:'MANAGER_FACTS_STALE'});
 assert.equal((await f.service.preview(request({dateFrom:date,dateTo:date}),f.env)).status,409);
});
it('uses only a server-resolved Excel candidate and honors match-only mode',async()=>{
 const f=setup();
 const snapshot=await f.store.readSnapshot();snapshot.policies[0].excel_mode='match_only';
 f.store.readSnapshot=async()=>snapshot;
 // No parsed code means review: a browser candidate cannot substitute for it.
 assert.equal((await f.service.preview(request({dateFrom:date,dateTo:date}),f.env)).body.decisions[0].action,'review');
 const matched=setup({parsedTechId:'E-A'});const ms=await matched.store.readSnapshot();ms.policies[0].excel_mode='match_only';matched.store.readSnapshot=async()=>ms;
 assert.equal((await matched.service.preview(request({dateFrom:date,dateTo:date}),matched.env)).body.decisions[0].managerId,10);
});
it('bounds dates and cursors and rejects commit-side impersonation',async()=>{
 for(const body of [{dateFrom:date,dateTo:'2027-01-01'},{dateFrom:date,dateTo:date,afterOrderId:'500'},
 {dateFrom:'2026-02-30',dateTo:date}]){
  const f=setup();assert.equal((await f.service.preview(request(body),f.env)).status,400);assert.equal(f.calls.length,0);
 }
 const f=setup();f.env.ASSIGNMENT_POLICY_WRITES_ENABLED='true';
 assert.equal((await f.service.commit(request({previewId:'00000000-0000-4000-8000-000000000001',idempotencyKey:'key',actorUserId:99}),f.env)).status,400);
 assert.equal(f.calls.length,0);
});
it('accepts the actual session sub identity and rejects conflicting or system identities',async()=>{
 const actual=setup({actor:{sub:'7',role:'operations_manager'}});
 assert.equal((await actual.service.preview(request({dateFrom:date,dateTo:date}),actual.env)).status,200);
 assert.equal(actual.calls.find(([kind])=>kind==='create')[1].actorUserId,7);
 for(const actor of [{sub:'7',id:8,role:'admin'},{sub:'0',role:'admin'},{sub:'7',role:'system'}]) {
  const f=setup({actor});assert.equal((await f.service.preview(request({dateFrom:date,dateTo:date}),f.env)).status,403);
  assert.equal(f.calls.length,0);
 }
});
it('runs the existing automatic action through engine preview then atomic commit, with no legacy writer',async()=>{
 const f=setup({actor:{sub:'7',role:'operations_manager'}});f.env.ASSIGNMENT_POLICY_WRITES_ENABLED='true';
 const result=await f.service.autoAssign(request({dateFrom:date,dateTo:date}),f.env);
 assert.equal(result.status,200);assert.equal(result.body.assignedCount,1);
 assert.equal(result.body.scannedCount,1);assert.equal(result.body.previewOnly,false);
 assert.equal(result.body.mode,'assignment_policy');
 assert.deepEqual(f.calls.map(([kind])=>kind),['read','create','commit','dispatch']);
 assert.equal(f.calls.find(([kind])=>kind==='commit')[1].actorUserId,7);
 assert.equal(result.body.previewItems[0].technician.id,10);
});
it('keeps automatic preview read-only for order assignment, and writes gated before planning',async()=>{
 const f=setup();
 const preview=await f.service.autoAssign(request({dateFrom:date,dateTo:date,previewOnly:true}),f.env);
 assert.equal(preview.status,200);assert.equal(preview.body.assignedCount,1);
 assert(!f.calls.some(([kind])=>kind==='commit'));
 f.calls.length=0;
 assert.equal((await f.service.autoAssign(request({dateFrom:date,dateTo:date}),f.env)).status,503);
 assert.equal(f.calls.length,0);
});
it('rejects legacy Excel overrides and candidate injection instead of weakening area policy',async()=>{
 for(const extra of [{mode:'excel_code'},{excelCodeOnly:true},{forceExcelCodeOnly:true},{managerId:10},{actorUserId:9},{assignments:[]},{previewOnly:'true'}]) {
  const f=setup();f.env.ASSIGNMENT_POLICY_WRITES_ENABLED='true';
  assert.equal((await f.service.autoAssign(request({dateFrom:date,dateTo:date,...extra}),f.env)).status,400);
  assert.equal(f.calls.length,0);
 }
});
it('does not commit all-review pages or continue after a stale preview',async()=>{
 const f=setup();f.env.ASSIGNMENT_POLICY_WRITES_ENABLED='true';f.rows[0].city_code=null;
 let result=await f.service.autoAssign(request({dateFrom:date,dateTo:date}),f.env);
 assert.equal(result.status,200);assert.equal(result.body.assignedCount,0);assert.equal(result.body.reviewCount,1);
 assert(!f.calls.some(([kind])=>kind==='commit'));
 f.rows[0].city_code='dammam';f.store.createPreview=async()=>({outcome:'conflict',reason:'POLICY_STALE'});f.calls.length=0;
 result=await f.service.autoAssign(request({dateFrom:date,dateTo:date}),f.env);
 assert.equal(result.status,409);assert(!f.calls.some(([kind])=>kind==='commit'));
});
it('never reports proposed assignments as committed when atomic commit conflicts',async()=>{
 const f=setup();f.env.ASSIGNMENT_POLICY_WRITES_ENABLED='true';
 f.store.commitPreview=async()=>({outcome:'conflict',reason:'DAILY_ORDER_LIMIT'});
 const result=await f.service.autoAssign(request({dateFrom:date,dateTo:date}),f.env);
 assert.equal(result.status,409);assert.equal(result.body.reason,'DAILY_ORDER_LIMIT');
 assert.equal(result.body.assignedCount,undefined);assert(!f.calls.some(([kind])=>kind==='dispatch'));
});
it('enqueues persisted intake without an ordinary actor preview or inline assignment',async()=>{
 const f=setup();f.env.ASSIGNMENT_POLICY_WRITES_ENABLED='true';
 const result=await f.service.assignPersistedOrder(f.env,{orderId:101,actor:{sub:'7',role:'admin'}});
 assert.equal(result.action,'queued');assert.deepEqual(f.calls,[['enqueue',{trigger:'new_orders'}]]);assert.equal(f.audits.length,0);
});
it('preserves existing and terminal assignments without selecting or committing a replacement',async()=>{
 for(const override of [{technician_id:10},{status:'completed'},{status:'canceled'}]) {
  const f=setup();Object.assign(f.rows[0],override);
  const result=await f.service.assignPersistedOrder(f.env,{orderId:101,actor:{sub:'7',role:'admin'}});
  assert.equal(result.action,'skipped');assert.equal(f.calls.length,0);assert.equal(f.audits.length,0);
 }
});
it('records assignment review separately from successfully persisted source data',async()=>{
 const f=setup();
 const result=await f.service.assignPersistedOrder(f.env,{orderId:101,actor:{sub:'7',role:'admin'},source:{kind:'excel',fileName:'source.csv',jobId:'job-1',importOrderIndex:4,phone:'PRIVATE'}});
 assert.equal(result.action,'review');assert.deepEqual(result.reasonCodes,['ASSIGNMENT_POLICY_WRITES_DISABLED']);
 assert.equal(f.calls.length,0);assert.equal(f.audits[0].required,true);
 assert.equal(f.audits[0].metadata.sourceSaved,true);assert.equal(f.audits[0].metadata.importOrderIndex,4);
 assert(!JSON.stringify(f.audits).includes('PRIVATE'));
});
it('never impersonates an admin for uploader or background intake and honors new-order settings',async()=>{
 for(const actor of [{sub:'9',role:'excel_uploader'},{role:'system'}]) {
  const f=setup();f.env.ASSIGNMENT_POLICY_WRITES_ENABLED='true';
  const result=await f.service.assignPersistedOrder(f.env,{orderId:101,actor});
  assert.equal(result.action,'queued');assert.deepEqual(f.calls,[['enqueue',{trigger:'new_orders'}]]);
  assert(!f.calls.some(([kind])=>kind==='create'));
 }
 const f=setup();f.env.ASSIGNMENT_POLICY_WRITES_ENABLED='true';f.settings.runOnNewOrders=false;
 const result=await f.service.assignPersistedOrder(f.env,{orderId:101,actor:{sub:'7',role:'admin'}});
 assert.deepEqual(result.reasonCodes,['ASSIGNMENT_POLICY_NEW_ORDERS_DISABLED']);
});
it('does not infer missing persisted city/version or claim successful commit on stale data',async()=>{
 const f=setup();f.env.ASSIGNMENT_POLICY_WRITES_ENABLED='true';f.rows[0].city_code=null;
 let result=await f.service.assignPersistedOrder(f.env,{orderId:101,actor:{sub:'7',role:'admin'}});
 assert.deepEqual(result.reasonCodes,['CITY_CODE_RECONCILIATION_REQUIRED']);
 f.rows[0].city_code='dammam';delete f.rows[0].control_version;
 result=await f.service.assignPersistedOrder(f.env,{orderId:101,actor:{sub:'7',role:'admin'}});
 assert.equal(result.action,'review');assert.deepEqual(result.reasonCodes,['ORDER_VERSION_MISSING']);
});

it('plans automation with the same engine and cap/Excel decisions, without an ordinary preview',async()=>{
 const f=setup();
 const scope={dateFrom:date,dateTo:date,afterOrderId:0};
 const human=await f.service.preview(request(scope),f.env);f.calls.length=0;
 const planned=await f.service.planAutomationPage(f.env,scope);
 assert.equal(planned.policyVersion,human.body.policyVersion);
 assert.deepEqual(planned.decisions,human.body.decisions.map(({orderId,soId,action,managerId,reasonCodes})=>({orderId,soId,action,managerId,reasonCodes})));
 assert.equal(planned.assignments[0].expectedFactsFingerprint,'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa');
 assert(!JSON.stringify(planned.decisions).includes('Fingerprint'));assert(!f.calls.some(([type])=>type==='create'));
 for(let i=1;i<=500;i++)f.rows.push({...f.rows[0],id:101+i});
 const capped=await f.service.planAutomationPage(f.env,scope);
 assert.equal(capped.candidateIds.length,500);assert.equal(capped.hasMoreCandidates,true);
 assert.equal(capped.assignments.length,2);assert.equal(capped.decisions.filter(d=>d.action==='review').length,498);
 const excel=setup({parsedTechId:'UNKNOWN'});const snap=await excel.store.readSnapshot();snap.policies[0].excel_mode='match_only';excel.store.readSnapshot=async()=>snap;
 const unmatched=await excel.service.planAutomationPage(excel.env,scope);
 assert.equal(unmatched.assignments.length,0);assert.equal(unmatched.decisions[0].action,'review');
});
it('rejects malformed internal automation scope and candidate context',async()=>{
 const f=setup();
 for(const scope of [{dateFrom:date,dateTo:date,actorUserId:9},{dateFrom:date,dateTo:'2027-01-01'},{dateFrom:date,dateTo:date,afterOrderId:-1},{dateFrom:'2026-02-30',dateTo:date}]) await assert.rejects(f.service.planAutomationPage(f.env,scope));
 f.rows.push({...f.rows[0]});await assert.rejects(f.service.planAutomationPage(f.env,{dateFrom:date,dateTo:date}));
});

it('runs a real shared planner through the scheduler journal and commit without ordinary previews',async()=>{
 const f=setup();const runId='00000000-0000-4000-8000-000000000010';const leaseToken='00000000-0000-4000-8000-000000000011';const pageId='00000000-0000-4000-8000-000000000012';
 f.store.claimAutomationRun=async()=>({outcome:'claimed',runId,leaseToken,identityVersion:1,actorUserId:7,dateFrom:date,dateTo:date,afterOrderId:0,page:null});
 f.store.prepareAutomationRunPage=async(args)=>{f.calls.push(['journal',args]);return {outcome:'prepared',pageId,previewId:null};};
 f.store.commitAutomationRunPage=async()=>({outcome:'committed',runId,pageId,previewId:null,assignments:[{orderId:101,technicianId:10,source:'policy_engine',notificationId:20,outboxId:21}],scannedCount:1,reviewCount:0,hasMoreCandidates:false,nextAfterOrderId:101,completionStatus:'complete'});
 f.store.releaseAutomationRun=async()=>({outcome:'released'});
 const runner=createAssignmentAutomationService({getDatabase:()=>f.db,hasValidVpsAutomationToken:()=>true,readJson:r=>r.json(),json:(body,status)=>({body,status}),planAutomationPage:f.service.planAutomationPage,dispatchAssignmentPushOutbox:async()=>({status:'complete',enqueuedCount:1})});
 const response=await runner.run(request({trigger:'interval'}),{...f.env,ASSIGNMENT_POLICY_WRITES_ENABLED:'true'});
 assert.equal(response.status,200);assert.equal(response.body.assignedCount,1);
 assert(!f.calls.some(([type])=>['create','commit'].includes(type)));
 const journal=f.calls.find(([type])=>type==='journal')[1];assert.equal(journal.assignments[0].expectedFactsFingerprint,'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa');assert.equal(journal.decisions[0].managerName,undefined);
});

it('uses actual Supabase point-read version for persisted intake without permitting version writes',async()=>{
 const originalFetch=globalThis.fetch;
 const f=setup();f.env.ASSIGNMENT_POLICY_WRITES_ENABLED='true';const projections=[],patches=[];
 const stored={...f.rows[0],technician_id:null,control_version:17};
 try{
  globalThis.fetch=async(input,init={})=>{
   const url=new URL(input);assert.equal(url.pathname,'/rest/v1/service_orders');
   if(init.method==='PATCH'){patches.push(JSON.parse(init.body));return Response.json([stored]);}
   const selected=url.searchParams.get('select').split(',');projections.push(selected);
   return Response.json([Object.fromEntries(Object.entries(stored).filter(([key])=>selected.includes(key)))]);
  };
  const adapter=createSupabaseDatabaseAdapter({SUPABASE_URL:'https://example.supabase.co',SUPABASE_SECRET_KEY:'sb_secret_test'});
  f.db.serviceOrders=adapter.serviceOrders;
  let result=await f.service.assignPersistedOrder(f.env,{orderId:101,actor:{sub:'7',role:'admin'},source:{kind:'excel',fileName:'fixture.xlsx',jobId:'job1',importOrderIndex:1}});
  assert.equal(result.action,'queued');assert(projections[0].includes('control_version'));
  assert(!f.calls.some(([kind])=>kind==='create'));
  await adapter.serviceOrders.updateById(101,{control_version:999,notes:'allowed update'});
  assert.equal(patches.length,1);assert.equal(patches[0].notes,'allowed update');assert(!Object.hasOwn(patches[0],'control_version'),'control version must stay server-owned');
  delete stored.control_version;f.calls.length=0;
  result=await f.service.assignPersistedOrder(f.env,{orderId:101,actor:{sub:'7',role:'admin'}});
  assert.equal(result.action,'review');assert(result.reasonCodes.includes('ORDER_VERSION_MISSING'));assert(!f.calls.some(([kind])=>kind==='create'));
 }finally{globalThis.fetch=originalFetch;}
});
