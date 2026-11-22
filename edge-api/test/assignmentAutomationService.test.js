import assert from 'node:assert/strict';
import { it } from 'node:test';
import { createAssignmentAutomationService } from '../src/services/assignmentAutomationService.js';
const id=n=>`00000000-0000-4000-8000-${String(n).padStart(12,'0')}`;
const req=body=>new Request('https://local.test/internal',{method:'POST',body:JSON.stringify(body)});
function setup() {
 const calls=[];
 const claim={outcome:'claimed',runId:id(1),leaseToken:id(2),identityVersion:1,actorUserId:7,dateFrom:'2026-10-31',dateTo:'2026-11-01',afterOrderId:0,page:null};
 const plan={policyVersion:3,candidateIds:[101],assignments:[{orderId:101,managerId:10,expectedFactsFingerprint:'private'}],
  decisions:[{orderId:101,soId:'SO-101',action:'assign',managerId:10,reasonCodes:['ELIGIBLE'],managerName:'private',phone:'private'}],hasMoreCandidates:false};
 const result={outcome:'committed',runId:id(1),pageId:id(3),previewId:id(4),assignments:[{orderId:101,technicianId:10,source:'policy_engine',notificationId:6,outboxId:5,technicianName:'private'}],scannedCount:1,reviewCount:0,hasMoreCandidates:false,nextAfterOrderId:101,completionStatus:'complete',leaseToken:'private'};
 const store={claimAutomationRun:async a=>(calls.push(['claim',a]),claim),prepareAutomationRunPage:async a=>(calls.push(['prepare',a]),{outcome:'prepared',pageId:id(3),previewId:id(4)}),commitAutomationRunPage:async a=>(calls.push(['commit',a]),result),releaseAutomationRun:async a=>{calls.push(['release',a]);return {outcome:'released'};}};
 const deps={getDatabase:()=>{calls.push(['db']);return {assignmentPolicies:store};},hasValidVpsAutomationToken:()=>true,json:(body,status)=>({body,status}),planAutomationPage:async(_env,a)=>(calls.push(['plan',a]),plan),dispatchAssignmentPushOutbox:async(_env,a)=>(calls.push(['dispatch',a]),{status:'complete',enqueuedCount:1,secret:'private'})};
 deps.logFailure=()=>{};
 const env={ASSIGNMENT_POLICY_HTTP_ENABLED:'true',ASSIGNMENT_POLICY_WRITES_ENABLED:'true'};
 return {calls,claim,plan,result,store,deps,env,run:(body={})=>{const request=req(body);const parse=request.json.bind(request);request.json=()=>{calls.push(['body']);return parse();};return createAssignmentAutomationService(deps).run(request,env);}};
}
it('treats a rolled-back claim lock timeout as busy without planning or releasing a lease',async()=>{
 const f=setup();
 f.store.claimAutomationRun=async()=>{f.calls.push(['claim']);throw Object.assign(new Error('private database detail'),{code:'55P03'});};
 const r=await f.run();
 assert.equal(r.status,200);assert.deepEqual(r.body,{automatic:true,skipped:true,reason:'RUN_BUSY'});
 assert.deepEqual(f.calls,[['body'],['db'],['claim']]);
});
it('keeps unknown claim errors unavailable instead of classifying them as lock contention',async()=>{
 for(const code of ['08006','57014',undefined]){
  const f=setup();f.store.claimAutomationRun=async()=>{throw Object.assign(new Error('private database detail'),{code});};
  const r=await f.run();assert.equal(r.status,503);assert.equal(r.body.code,'ASSIGNMENT_AUTOMATION_UNAVAILABLE');assert(!JSON.stringify(r).includes('private'));
 }
});
it('does not classify a lock error after claiming as a harmless busy claim',async()=>{
 for(const method of ['prepareAutomationRunPage','commitAutomationRunPage']){
  const f=setup();f.store[method]=async()=>{throw Object.assign(new Error('private database detail'),{code:'55P03'});};
  const r=await f.run();assert.equal(r.status,503);assert.equal(r.body.code,'ASSIGNMENT_AUTOMATION_UNAVAILABLE');assert(f.calls.some(c=>c[0]==='release'));assert(!f.calls.some(c=>c[0]==='dispatch'));
 }
});
it('logs only a bounded failure phase and allowlisted code without private messages or payloads',async()=>{
 for(const code of ['PGRST003','private-secret-code']){
  const f=setup(),logs=[];f.deps.logFailure=entry=>logs.push(entry);f.store.claimAutomationRun=async()=>{throw Object.assign(new Error('private database details'),{code});};
  assert.equal((await f.run()).status,503);assert.deepEqual(logs,[{event:'assignment_automation_failed',phase:'claim',code:code==='PGRST003'?code:'UNKNOWN',kind:'ERROR'}]);assert(!JSON.stringify(logs).includes('private'));
 }
 const f=setup();f.deps.logFailure=()=>{throw new Error('logger failure');};f.store.claimAutomationRun=async()=>{throw new Error('private');};assert.equal((await f.run()).status,503);
});
it('distinguishes invalid claim context from transport errors using fixed diagnostic labels',async()=>{
 for(const [error,kind,code] of [[new Error('Invalid claimed context'),'INVALID_CLAIM_CONTEXT','UNKNOWN'],[new TypeError('private request detail'),'TYPE_ERROR','UNKNOWN'],[Object.assign(new Error('private SQL detail'),{code:'23505'}),'ERROR','23505']]){
  const f=setup(),logs=[];f.deps.logFailure=entry=>logs.push(entry);f.store.claimAutomationRun=async()=>{throw error;};assert.equal((await f.run()).status,503);assert.deepEqual(logs,[{event:'assignment_automation_failed',phase:'claim',kind,code}]);assert(!JSON.stringify(logs).includes('private'));
 }
});
it('records only the upstream HTTP status when a gateway fails without a database code',async()=>{
 const f=setup(),logs=[];f.deps.logFailure=entry=>logs.push(entry);f.store.claimAutomationRun=async()=>{throw Object.assign(new Error('private gateway response'),{status:503});};
 assert.equal((await f.run()).status,503);assert.deepEqual(logs,[{event:'assignment_automation_failed',phase:'claim',code:'UNKNOWN',kind:'UPSTREAM_HTTP_ERROR',upstreamStatus:503}]);assert(!JSON.stringify(logs).includes('private'));
});
it('fails closed on the observed upstream 401 without retrying, planning or inventing a lease',async()=>{
 const f=setup(),logs=[];f.deps.logFailure=entry=>logs.push(entry);
 f.store.claimAutomationRun=async()=>{f.calls.push(['claim']);throw Object.assign(new Error('private gateway credential detail'),{status:401,code:''});};
 const r=await f.run();
 assert.equal(r.status,503);assert.equal(r.body.code,'ASSIGNMENT_AUTOMATION_UNAVAILABLE');assert.equal(r.body.retryable,true);
 assert.deepEqual(f.calls,[['body'],['db'],['claim']]);
 assert.deepEqual(logs,[{event:'assignment_automation_failed',phase:'claim',code:'UNKNOWN',kind:'UPSTREAM_HTTP_ERROR',upstreamStatus:401}]);
 assert(!JSON.stringify({response:r,logs}).includes('private'));assert.equal(r.body.runId,undefined);
});
it('classifies PGRST303 messages using fixed JWT labels without retaining private diagnostics',async()=>{
 for(const [message,label] of [['JWT issued at future','ISSUED_IN_FUTURE'],['JWT expired','EXPIRED'],['JWT not yet valid','NOT_YET_VALID'],['JWT not in audience','AUDIENCE_INVALID'],['private unknown diagnostic','UNCLASSIFIED']]){
  const f=setup(),logs=[];f.deps.logFailure=entry=>logs.push(entry);
  f.store.claimAutomationRun=async()=>{f.calls.push(['claim']);throw Object.assign(new Error(`Supabase rpc/claim_assignment_automation_run read failed: ${message}`),{status:401,code:'PGRST303'});};
  const response=await f.run();assert.equal(response.status,503);assert.equal(response.body.code,'ASSIGNMENT_AUTOMATION_UNAVAILABLE');
  assert.deepEqual(f.calls,[['body'],['db'],['claim']]);
  assert.deepEqual(logs,[{event:'assignment_automation_failed',phase:'claim',code:'PGRST303',kind:'UPSTREAM_HTTP_ERROR',upstreamStatus:401,jwtFailureKind:label}]);
  assert(!JSON.stringify({response,logs}).includes(message));
 }
});
it('does not infer JWT claim diagnostics from other error codes',async()=>{
 const f=setup(),logs=[];f.deps.logFailure=entry=>logs.push(entry);
 f.store.claimAutomationRun=async()=>{throw Object.assign(new Error('JWT issued at future'),{status:401,code:'PGRST301'});};
 assert.equal((await f.run()).status,503);assert.equal(logs[0].code,'PGRST301');assert.equal(logs[0].jwtFailureKind,undefined);
});
it('authenticates before body, flags or database and requires literal flags',async()=>{
 const f=setup();f.deps.hasValidVpsAutomationToken=()=>false;
 assert.equal((await f.run()).status,403);assert.deepEqual(f.calls,[]);
 for(const key of Object.keys(f.env)) for(const value of [undefined,true,'TRUE','false']) {
  const g=setup();g.env[key]=value;assert.equal((await g.run()).status,503);assert.deepEqual(g.calls,[]);
 }
});
it('accepts only optional supported trigger without caller scope, actor or preview',async()=>{
 for(const body of [null,[],{trigger:'manual'},{trigger:1},{scope:{}},{actorUserId:1},{dateFrom:'2026-10-31'},{afterOrderId:1},{previewId:id(4)}]) {
  const f=setup();assert.equal((await f.run(body)).status,400);assert.deepEqual(f.calls,[['body']]);
 }
});
it('uses only frozen database scope and exact fenced RPC arguments, strips private decisions/results',async()=>{
 const f=setup();const response=await f.run({trigger:'new_orders'});
 assert.equal(response.status,200);assert.equal(response.body.assignedCount,1);
 assert.deepEqual(f.calls.find(c=>c[0]==='claim')[1],{trigger:'new_orders'});
 assert.deepEqual(f.calls.find(c=>c[0]==='plan')[1],{dateFrom:f.claim.dateFrom,dateTo:f.claim.dateTo,afterOrderId:0});
 assert.deepEqual(f.calls.find(c=>c[0]==='prepare')[1],{runId:id(1),leaseToken:id(2),expectedPolicyVersion:3,candidateIds:[101],assignments:f.plan.assignments,decisions:[{orderId:101,soId:'SO-101',action:'assign',managerId:10,reasonCodes:['ELIGIBLE']}],hasMore:false});
 assert.deepEqual(f.calls.find(c=>c[0]==='commit')[1],{runId:id(1),leaseToken:id(2),pageId:id(3)});
 assert.deepEqual(f.calls.find(c=>c[0]==='dispatch')[1],{outboxIds:[5],requestId:id(3)});
 assert.deepEqual(response.body.assignments,[{orderId:101,managerId:10,outboxId:5}]);assert(!JSON.stringify(response).includes('private'));assert(!JSON.stringify(response).includes('leaseToken'));
});
it('resumes a prepared page without planning or creating any preview',async()=>{
 const f=setup();f.claim.page={pageId:id(3),previewId:id(4)};
 assert.equal((await f.run()).status,200);assert(!f.calls.some(c=>['prepare','plan'].includes(c[0])));
});
it('fails closed on malformed claim identity, scope, cursor and page',async()=>{
 for(const patch of [{runId:'bad'},{leaseToken:'bad'},{dateFrom:'2026-02-30'},{dateTo:'2027-01-01'},{afterOrderId:-1},{afterOrderId:'0'},{identityVersion:0},{actorUserId:0},{page:{}},{page:{pageId:'bad',previewId:null}}]) {
  const f=setup();Object.assign(f.claim,patch);assert.equal((await f.run()).status,503);assert(!f.calls.some(c=>['plan','prepare','commit','dispatch'].includes(c[0])));
 }
});
it('reports busy/not due without planning or failure, whitelists reason',async()=>{
 for(const reason of ['RUN_BUSY','CADENCE_NOT_DUE','private']) {
  const f=setup();Object.assign(f.claim,{outcome:'skipped',reason});const r=await f.run();assert.equal(r.status,200);assert.equal(r.body.skipped,true);assert(!f.calls.some(c=>c[0]==='plan'));assert(!JSON.stringify(r).includes('private'));
 }
});
it('returns SQL actual counts for review-only and partial pages without fictitious dispatch',async()=>{
 const f=setup();Object.assign(f.result,{assignments:[],scannedCount:500,reviewCount:500,hasMoreCandidates:true,completionStatus:'partial'});
 const r=await f.run();assert.equal(r.body.assignedCount,0);assert.equal(r.body.completionStatus,'partial');assert.equal(r.body.nextAfterOrderId,101);assert(!f.calls.some(c=>c[0]==='dispatch'));
});
it('releases matching leases on prepare/commit conflicts and returns no success counts',async()=>{
 for(const method of ['prepareAutomationRunPage','commitAutomationRunPage']) {
  const f=setup();f.store[method]=async()=>({outcome:'conflict',reason:'POLICY_STALE',secret:'private'});
  const r=await f.run();assert.equal(r.status,409);assert.equal(r.body.assignedCount,undefined);assert(!f.calls.some(c=>c[0]==='dispatch'));assert.deepEqual(f.calls.at(-1),['release',{runId:id(1),leaseToken:id(2),reason:'RETRY'}]);assert(!JSON.stringify(r).includes('private'));
 }
});
it('does not expose infrastructure errors or mask them with a release failure',async()=>{
 for(const releaseFails of [false,true]) for(const phase of ['planAutomationPage','prepareAutomationRunPage','commitAutomationRunPage']) {
  const f=setup();const owner=phase==='planAutomationPage'?f.deps:f.store;owner[phase]=async()=>{throw new Error('private database error');};
  if(releaseFails) f.store.releaseAutomationRun=async()=>{throw new Error('private release error');};
  const r=await f.run();assert.equal(r.status,503);assert(!JSON.stringify(r).includes('private'));assert(!f.calls.some(c=>c[0]==='dispatch'));
 }
});
it('keeps durable success when queue fails and whitelists dispatcher output',async()=>{
 const f=setup();f.deps.dispatchAssignmentPushOutbox=async()=>{throw new Error('private');};
 const r=await f.run();assert.equal(r.status,200);assert.equal(r.body.assignedCount,1);assert.deepEqual(r.body.pushDispatch,{status:'pending',enqueuedCount:0});
});
it('maps actual partial/unavailable queue outcomes to pending without changing committed counts',async()=>{
 for(const status of ['partial','unavailable']) {
  const f=setup();f.deps.dispatchAssignmentPushOutbox=async()=>({status,enqueuedCount:0,error:'private'});
  const r=await f.run();assert.equal(r.status,200);assert.equal(r.body.pushDispatch.status,'pending');assert.equal(r.body.assignedCount,1);assert(!JSON.stringify(r).includes('private'));
 }
});
it('rejects invalid SQL result counts and assignment IDs without dispatching unknown outbox work',async()=>{
 for(const patch of [{scannedCount:501},{reviewCount:2},{nextAfterOrderId:0},{assignments:[{orderId:101,technicianId:10,notificationId:0,outboxId:5}]},{completionStatus:'partial'}]) {
  const f=setup();Object.assign(f.result,patch);assert.equal((await f.run()).status,503);assert(!f.calls.some(c=>c[0]==='dispatch'));
 }
});
it('handles unavailable store/claim and claim conflicts without leaking raw state',async()=>{
 for(const claim of [null,{outcome:'unavailable',message:'private'},{outcome:'conflict',reason:'AUTOMATION_IDENTITY_STALE',actorUserId:9}]) {
  const f=setup();f.store.claimAutomationRun=async()=>claim;const r=await f.run();assert.equal(r.status,claim?.outcome==='conflict'?409:503);assert(!JSON.stringify(r).includes('private'));assert(!JSON.stringify(r).includes('actorUserId'));
 }
 const f=setup();f.deps.getDatabase=()=>null;assert.equal((await f.run()).status,503);
});
it('does not accept a commit for a different prepared preview',async()=>{
 const f=setup();f.result.previewId=id(8);assert.equal((await f.run()).status,503);assert(!f.calls.some(c=>c[0]==='dispatch'));
});
it('wires only the policy scheduler branch to the durable runner while preserving legacy flow',async()=>{
 const {readFile}=await import('node:fs/promises');
 const source=await readFile(new URL('../src/services/applicationService.js',import.meta.url),'utf8');
 const manual=source.split('async function autoAssignServiceOrders(request, env, runtime = {}) {')[1].split('async function runVpsAutomaticAssignment(request, env) {')[0];
 const policyBranch=manual.slice(0,manual.indexOf('const assignmentStartedAtMs'));
 assert.match(policyBranch,/if \(runtime.actor \|\| runtime.forceExcelCodeOnly\) \{\s*return json\(\{ code: "ASSIGNMENT_POLICY_SYSTEM_ACTOR_REQUIRED"/);
 assert.doesNotMatch(policyBranch,/runAssignmentAutomation/);
 assert.match(policyBranch,/return autoAssignAssignmentPolicy\(request, env\)/);
 const block=source.split('async function runVpsAutomaticAssignment(request, env) {')[1];
 const prefix=block.slice(0,block.indexOf('const body = await readJson(request);'));
 assert(prefix.indexOf('hasValidVpsAutomationToken')<prefix.indexOf('ASSIGNMENT_POLICY_HTTP_ENABLED'));
 assert.match(prefix,/return runAssignmentAutomation\(request, env\)/);
 assert.doesNotMatch(prefix,/SYSTEM_ACTOR_REQUIRED|writeAssignmentSettings|getVpsAutomaticAssignmentDueState/);
 assert.match(source,/createAssignmentAutomationService\(\{\s*getDatabase, hasValidVpsAutomationToken, json, planAutomationPage, dispatchAssignmentPushOutbox,/);
});
it('rejects malformed JSON with the production shared-helper semantics before claiming storage',async()=>{
 const {readJson}=await import('../src/modules/responseHelpers.js');
 const malformed=()=>new Request('https://local.test/internal',{method:'POST',body:'{"trigger":'});
 assert.deepEqual(await readJson(malformed()),{});
 const f=setup();f.deps.readJson=readJson;
 const r=await createAssignmentAutomationService(f.deps).run(malformed(),f.env);
 assert.equal(r.status,400);assert.equal(r.body.code,'INVALID_ASSIGNMENT_AUTOMATION_REQUEST');assert.deepEqual(f.calls,[]);
});
it('shares the durable runner with trusted Worker events and fences their identity version',async()=>{
 const f=setup();f.deps.hasValidVpsAutomationToken=()=>{throw Error('Internal events never synthesize HTTP credentials');};
 const r=await createAssignmentAutomationService(f.deps).execute(f.env,{trigger:'new_orders',expectedIdentityVersion:4});
 assert.equal(r.status,200);assert.equal(r.body.assignedCount,1);assert.deepEqual(f.calls.find(x=>x[0]==='claim')[1],{trigger:'new_orders',expectedIdentityVersion:4});
});
