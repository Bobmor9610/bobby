#!/usr/bin/env node
// Controller-owned fixtures and reconciliation; this module never prepares/deletes SQL or Queue messages.
import fs from 'node:fs';
import {randomUUID} from 'node:crypto';
import {resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
export const TARGET='https://api-staging.trkeebpro.app/api/internal/operations/orders/auto-assign';
const REF='vujcasxqmzltfmstijwu';
const uuid=v=>typeof v==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);
const positive=v=>Number.isSafeInteger(v)&&v>0;
function requireThat(ok,code){if(!ok)throw Error(code);}
export function validateManifest(m,now=Date.now()){
 requireThat(m?.target===TARGET&&m.databaseRef===REF&&m.worker==='tarkeeb-pro-edge-api-staging','TARGET_DENIED');
 requireThat(m.syntheticOnly===true&&positive(m.actorId)&&typeof m.fixtureTag==='string'&&m.fixtureTag.length>8,'OWNERSHIP_REQUIRED');
 requireThat(Array.isArray(m.orderIds)&&m.orderIds.length===501&&m.orderIds.every(positive)&&new Set(m.orderIds).size===501,'OWNED_501_REQUIRED');
 requireThat(m.queueConsumersPaused===true&&m.otherWritersStopped===true&&m.cronsDisabled===true&&m.exclusiveWindowApproved===true,'FENCE_REQUIRED');
 requireThat(m.appEnabled===true&&m.policyHttpEnabled===true&&m.policyWritesEnabled===true&&m.guardEnabled===true&&m.identityReady===true,'FLAGS_NOT_READY');
 requireThat(positive(m.policyVersion)&&positive(m.identityVersion)&&typeof m.baselineId==='string'&&m.baselineId.length>0,'BASELINE_REQUIRED');
 requireThat(Number.isFinite(Date.parse(m.verifiedAt))&&Date.parse(m.verifiedAt)<=now&&now-Date.parse(m.verifiedAt)<900000&&Date.parse(m.expiresAt)>now,'WINDOW_EXPIRED');
 requireThat(m.queueCleanupApproved===true,'QUEUE_CLEANUP_PLAN_REQUIRED');
 return m;
}
export function classify(status,b,m){
 requireThat(b?.automatic===true,'POLICY_RESPONSE_REQUIRED');
 if(status===409&&b?.outcome==='conflict'&&b.retryable===true)return 'conflict';
 requireThat(status===200,'HTTP_FAILURE');
 if(b?.skipped===true){requireThat(typeof b.reason==='string','BAD_SKIP');return 'skipped';}
 requireThat(b?.outcome==='committed'&&uuid(b.runId)&&uuid(b.pageId)&&Array.isArray(b.assignments),'BAD_RECEIPT');
 requireThat(Number.isSafeInteger(b.scannedCount)&&b.scannedCount>=1&&b.scannedCount<=500&&Number.isSafeInteger(b.reviewCount)&&b.reviewCount>=0&&b.reviewCount<=b.scannedCount&&b.assignedCount===b.assignments.length&&b.assignedCount+b.reviewCount<=b.scannedCount,'BAD_COUNTS');
 requireThat(typeof b.hasMoreCandidates==='boolean'&&b.completionStatus===(b.hasMoreCandidates?'partial':'complete')&&(!b.hasMoreCandidates||b.scannedCount===500),'BAD_PAGE');
 requireThat(b.assignments.every(a=>m.orderIds.includes(a.orderId)&&positive(a.managerId)&&positive(a.outboxId))&&new Set(b.assignments.map(a=>a.orderId)).size===b.assignments.length,'FOREIGN_OR_DUPLICATE_ASSIGNMENT');
 requireThat(['pending','complete'].includes(b.pushDispatch?.status)&&Number.isSafeInteger(b.pushDispatch.enqueuedCount)&&b.pushDispatch.enqueuedCount>=0,'BAD_DISPATCH');
 return 'committed';
}
// Hooks must perform live authoritative checks. Their verdicts are not replaced by HTTP success.
// fence(manifest,{phase,receipts,verification}): initial requires exact owned 501 candidates.
// Continuation must reconcile persisted decisions/cursor against remaining owned candidates
// (including unassigned decided rows as appropriate to the real query), prove no missing or
// foreign candidates, and recheck actor/versions/flags/writers/paused Queue.
// reconcile(manifest,receipts): compare unique DB pages, all 501 decisions, assignments,
// audit/notifications/outboxes, capacity limits and absence of foreign writes; return
// {verified:true, complete:boolean, pageScans:[500,1], runId, queueCleanupSafe:false}.
// drain(manifest): stop new writes and wait for DB/Worker in-flight even after AbortSignal;
// return {drained:true}. queueSafety(manifest): preserve queued outbox dependencies and
// return {verified:true}; it must never acknowledge foreign messages or delete live outboxes.
export async function runPilot({manifest:m,token,hooks,fetchImpl=fetch,timeoutMs=30000,maxFollowups=4,onReceipt=()=>{}}){
 validateManifest(m);requireThat(typeof token==='string'&&token.length>0,'STAGING_VPS_AUTOMATION_TOKEN_MISSING');
 requireThat(['fence','reconcile','drain','queueSafety'].every(k=>typeof hooks?.[k]==='function'),'CONTROLLER_HOOKS_REQUIRED');
 requireThat(typeof onReceipt==='function','RECEIPT_SINK_REQUIRED');
 requireThat(Number.isInteger(maxFollowups)&&maxFollowups>=0&&maxFollowups<=4&&timeoutMs>=1&&timeoutMs<=60000,'BOUNDS_DENIED');
 const receipts=[];let verdict;let attempt=0;
 const fence=async phase=>{validateManifest(m);requireThat((await hooks.fence(m,{phase,receipts,verification:verdict}))?.verified===true,'LIVE_FENCE_FAILED');};
 const call=async()=>{
  const started=Date.now();const controller=new AbortController();const timer=setTimeout(()=>controller.abort(),timeoutMs);
  const receipt={attemptId:++attempt,kind:'unresolved',status:null,requestId:randomUUID(),elapsedMs:0,category:'transport'};
  let stage='transport';
  try{
   const r=await fetchImpl(TARGET,{method:'POST',redirect:'error',signal:controller.signal,headers:{'x-vps-automation-token':token,'content-type':'application/json','x-request-id':receipt.requestId},body:JSON.stringify({trigger:'interval'})});
   receipt.status=Number.isInteger(r.status)&&r.status>=100&&r.status<=599?r.status:null;
   const requestId=r.headers?.get('x-request-id');
   // Only UUID request IDs are retained; arbitrary header strings may reflect input.
   if(uuid(requestId)&&!requestId.includes(token))receipt.requestId=requestId;
   stage='redirect';requireThat(!r.redirected&&(!r.url||r.url===TARGET),'REDIRECT_DENIED');
   stage='response';const body=await r.json();receipt.kind=classify(r.status,body,m);
   receipt.category='classified';receipt.body=body;return receipt;
  }catch{
   receipt.category=controller.signal.aborted?'timeout':stage==='redirect'?'redirect_denied':stage==='response'?'invalid_or_http_failure':'transport';
   throw Error('HTTP_ATTEMPT_UNRESOLVED');
  }finally{clearTimeout(timer);receipt.elapsedMs=Date.now()-started;receipts.push(receipt);await onReceipt(receipt);}
 };
 let failure;
 try{
  await fence('initial');
  const initial=await Promise.allSettled(Array.from({length:10},call));
  requireThat(initial.every(r=>r.status==='fulfilled'),'INITIAL_BATCH_UNRESOLVED');
  for(let i=0;i<=maxFollowups;i++){
   verdict=await hooks.reconcile(m,receipts);
   requireThat(verdict?.verified===true,'DB_RECONCILIATION_FAILED');
   if(verdict.complete===true)break;
   requireThat(i<maxFollowups,'FOLLOWUP_BUDGET_EXHAUSTED');await fence('continuation');await call();
  }
  requireThat(uuid(verdict.runId)&&JSON.stringify(verdict.pageScans)==='[500,1]'&&receipts.some(r=>r.kind==='committed'),'EXPECTED_PAGES_NOT_PROVEN');
 }catch(e){failure=e;}finally{
  try {
   const drained=await hooks.drain(m);requireThat(drained?.drained===true,'INFLIGHT_NOT_DRAINED');
   if(failure){try{verdict=await hooks.reconcile(m,receipts);}catch{/* Evidence remains unresolved. */}}
   requireThat((await hooks.queueSafety(m))?.verified===true,'QUEUE_DEPENDENCIES_UNRESOLVED');
  }catch(e){failure=e;}
 }
 if(failure){
  const error=Error('PILOT_UNRESOLVED');
  error.evidence={status:'unresolved',receipts:receipts.map(({attemptId,kind,status,requestId,elapsedMs,category})=>({attemptId,kind,status,requestId,elapsedMs,category}))};
  throw error;
 }
 return {status:'reconciled',receipts,verification:verdict,pushDeliveryVerified:false};
}
export async function main(args=process.argv.slice(2)){
 const permitted=new Set(['--manifest','--controller','--confirm-staging-http-pilot']);let manifestFile,controllerFile,execute=false;
 for(let i=0;i<args.length;i++){requireThat(permitted.has(args[i]),'UNKNOWN_ARGUMENT');if(args[i]==='--manifest')manifestFile=args[++i];else if(args[i]==='--controller')controllerFile=args[++i];else execute=true;}
 requireThat(manifestFile,'MANIFEST_REQUIRED');const manifest=validateManifest(JSON.parse(fs.readFileSync(manifestFile,'utf8')));
 const token=process.env.STAGING_VPS_AUTOMATION_TOKEN;
 if(!execute)return {status:'preflight-only',tokenPresent:Boolean(token),blockers:[...(!token?['STAGING_VPS_AUTOMATION_TOKEN_MISSING']:[]),...(!controllerFile?['CONTROLLER_HOOKS_REQUIRED']:[])],writes:false};
 requireThat(token,'STAGING_VPS_AUTOMATION_TOKEN_MISSING');requireThat(controllerFile,'CONTROLLER_HOOKS_REQUIRED');
 const hooks=await import(pathToFileURL(resolve(controllerFile)).href);return runPilot({manifest,token,hooks});
}
if(process.argv[1]&&import.meta.url===pathToFileURL(resolve(process.argv[1])).href){main().then(v=>console.log(JSON.stringify(v))).catch(e=>{const safeCodes=new Set(['MANIFEST_REQUIRED','STAGING_VPS_AUTOMATION_TOKEN_MISSING','CONTROLLER_HOOKS_REQUIRED','TARGET_DENIED','FENCE_REQUIRED','FLAGS_NOT_READY','WINDOW_EXPIRED','QUEUE_CLEANUP_PLAN_REQUIRED']);if(e.evidence)console.error(JSON.stringify(e.evidence));console.error(safeCodes.has(e.message)?e.message:'PILOT_BLOCKED_OR_UNRESOLVED: inspect controller evidence; transport errors suppressed');process.exitCode=1;});}
