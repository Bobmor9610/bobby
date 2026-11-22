import test from 'node:test';
import assert from 'node:assert/strict';
import {TARGET,validateManifest,classify,runPilot} from './run-assignment-staging-http-pilot.mjs';
const runId='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const pageId='bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const manifest=()=>({target:TARGET,databaseRef:'vujcasxqmzltfmstijwu',worker:'tarkeeb-pro-edge-api-staging',syntheticOnly:true,actorId:1,fixtureTag:'synthetic-stage5',orderIds:Array.from({length:501},(_,i)=>i+1),queueConsumersPaused:true,otherWritersStopped:true,cronsDisabled:true,exclusiveWindowApproved:true,appEnabled:true,policyHttpEnabled:true,policyWritesEnabled:true,guardEnabled:true,identityReady:true,policyVersion:2,identityVersion:2,baselineId:'baseline',verifiedAt:new Date().toISOString(),expiresAt:new Date(Date.now()+60000).toISOString(),queueCleanupApproved:true});
const committed=(partial=true)=>({automatic:true,outcome:'committed',runId,pageId,assignments:[],assignedCount:0,reviewCount:partial?500:1,scannedCount:partial?500:1,hasMoreCandidates:partial,completionStatus:partial?'partial':'complete',pushDispatch:{status:'complete',enqueuedCount:0}});
const response=body=>new Response(JSON.stringify(body),{headers:{'x-request-id':'test-request'}});
test('hard target, ownership and Queue fences',()=>{
 for(const patch of [{target:'https://api.trkeebpro.app'},{databaseRef:'ebpdlfweiojtqwrragzc'},{queueConsumersPaused:false},{orderIds:[1]},{queueCleanupApproved:false}])assert.throws(()=>validateManifest({...manifest(),...patch}));
});
test('classifies skips conflicts partial complete and rejects malformed/foreign',()=>{
 const m=manifest();assert.equal(classify(200,{automatic:true,skipped:true,reason:'RUN_BUSY'},m),'skipped');assert.equal(classify(409,{automatic:true,outcome:'conflict',retryable:true},m),'conflict');
 assert.equal(classify(200,committed(),m),'committed');assert.equal(classify(200,committed(false),m),'committed');
 for(const b of [{},{...committed(),scannedCount:1},{...committed(),assignedCount:1,assignments:[{orderId:999,managerId:1,outboxId:1}]}])assert.throws(()=>classify(200,b,m));
});
test('ten concurrent requests, replay receipts and bounded sequential followup require DB proof',async()=>{
 let calls=0,drained=0;const hooks={fence:async()=>({verified:true}),reconcile:async()=>({verified:true,complete:calls>10,pageScans:[500,1],runId}),drain:async()=>({drained:++drained===1}),queueSafety:async()=>({verified:true})};
 const result=await runPilot({manifest:manifest(),token:'test-only',hooks,fetchImpl:async(url,init)=>{assert.equal(url,TARGET);assert.equal(init.redirect,'error');calls++;return response(calls===1||calls>10?committed(calls<=10):{automatic:true,skipped:true,reason:'RUN_BUSY'});}});
 assert.equal(calls,11);assert.equal(result.status,'reconciled');assert.equal(result.pushDeliveryVerified,false);
});
test('timeout drains and never fabricates successful completion',async()=>{
 let drained=false,queue=false;const sent=[],persisted=[];
 await assert.rejects(runPilot({manifest:manifest(),token:'test-only',timeoutMs:5,onReceipt:r=>persisted.push(r.requestId),hooks:{fence:async()=>({verified:true}),reconcile:async()=>{throw Error('must not reconcile');},drain:async()=>{drained=true;return {drained:true};},queueSafety:async()=>{queue=true;return {verified:true};}},fetchImpl:async(_,init)=>{sent.push(init.headers['x-request-id']);return new Promise((_,reject)=>init.signal.addEventListener('abort',()=>reject(Error('aborted'))));}}),e=>{
  assert.equal(e.message,'PILOT_UNRESOLVED');assert.equal(new Set(sent).size,10);
  assert.deepEqual(e.evidence.receipts.map(r=>r.requestId).sort(),sent.sort());assert.deepEqual(persisted.sort(),sent.sort());
  assert(sent.every(id=>/^[0-9a-f-]{36}$/.test(id)));return true;
 });
 assert.equal(drained,true);assert.equal(queue,true);
});
test('HTTP 200 cannot replace reconciliation, missing hooks/token prevent transport',async()=>{
 let calls=0;const fetchImpl=async()=>{calls++;return response(committed());};
 await assert.rejects(runPilot({manifest:manifest(),token:'',fetchImpl}),/TOKEN_MISSING/);
 await assert.rejects(runPilot({manifest:manifest(),token:'test-only',fetchImpl}),/HOOKS_REQUIRED/);assert.equal(calls,0);
 await assert.rejects(runPilot({manifest:manifest(),token:'test-only',fetchImpl,hooks:{fence:async()=>({verified:true}),reconcile:async()=>({verified:false}),drain:async()=>({drained:true}),queueSafety:async()=>({verified:true})}}),/PILOT_UNRESOLVED/);
});

test('gateway header matches source; redirect and transport secret never escape',async()=>{
 const token='private-test-token';let drained=0;
 const hooks={fence:async()=>({verified:true}),reconcile:async()=>({verified:true,complete:true,pageScans:[500,1],runId}),drain:async()=>{drained++;return {drained:true};},queueSafety:async()=>({verified:true})};
 await assert.rejects(runPilot({manifest:manifest(),token,hooks,fetchImpl:async(url,init)=>{
  assert.equal(url,TARGET);assert.equal(init.headers['x-vps-automation-token'],token);assert.equal(init.headers.authorization,undefined);assert.equal(init.redirect,'error');
  return {redirected:true,url:'https://api.trkeebpro.app',json:async()=>{throw Error('redirect body must not be read');}};
 }}),e=>e.message==='PILOT_UNRESOLVED'&&!e.message.includes(token));
 await assert.rejects(runPilot({manifest:manifest(),token,hooks,fetchImpl:async()=>{throw Error(token);}}),e=>e.message==='PILOT_UNRESOLVED'&&!e.message.includes(token));
 assert.equal(drained,2);
 assert.throws(()=>classify(200,{...committed(),automatic:false},manifest()),/POLICY_RESPONSE_REQUIRED/);
});
test('mixed failure receipts retain safe attempt metadata after drain',async()=>{
 let calls=0,drained=false,reconciledAfterDrain=false;
 await assert.rejects(runPilot({manifest:manifest(),token:'private-test-token',timeoutMs:10,hooks:{fence:async()=>({verified:true}),reconcile:async()=>{reconciledAfterDrain=drained;return {verified:true,complete:false};},drain:async()=>{drained=true;return {drained:true};},queueSafety:async()=>({verified:true})},fetchImpl:async(_,init)=>{
  const n=++calls;if(n===1)return new Response(JSON.stringify({secret:'private-test-token'}),{status:503,headers:{'x-request-id':runId}});
  if(n===2)return new Promise((_,reject)=>init.signal.addEventListener('abort',()=>reject(Error('private-test-token'))));
  return response(committed());
 }}),e=>{assert.equal(e.evidence.receipts.length,10);assert.equal(new Set(e.evidence.receipts.map(r=>r.attemptId)).size,10);assert(e.evidence.receipts.some(r=>r.status===503&&r.requestId===runId));assert(e.evidence.receipts.some(r=>r.category==='timeout'));assert(!JSON.stringify(e.evidence).includes('private-test-token'));return true;});
 assert.equal(reconciledAfterDrain,true);
});
test('continuation fence receives reconciled cursor context after assigned first page',async()=>{
 let calls=0;const phases=[];const first={...committed(),assignedCount:500,reviewCount:0,assignments:Array.from({length:500},(_,i)=>({orderId:i+1,managerId:1,outboxId:i+1}))};
 await runPilot({manifest:manifest(),token:'test-only',hooks:{fence:async(m,context)=>{phases.push(context.phase);if(context.phase==='continuation'){assert.equal(context.verification.remainingOwnedIds.length,1);assert.equal(context.verification.remainingOwnedIds[0],501);assert(context.receipts.some(r=>r.body?.assignedCount===500));}else assert.equal(m.orderIds.length,501);return {verified:true};},reconcile:async()=>({verified:true,complete:calls>10,pageScans:[500,1],runId,remainingOwnedIds:[501],afterOrderId:500}),drain:async()=>({drained:true}),queueSafety:async()=>({verified:true})},fetchImpl:async()=>{calls++;return response(calls===1?first:calls>10?{...committed(false),pageId:'cccccccc-cccc-4ccc-8ccc-cccccccccccc'}:{automatic:true,skipped:true,reason:'RUN_BUSY'});}});
 assert.deepEqual(phases,['initial','continuation']);
});
