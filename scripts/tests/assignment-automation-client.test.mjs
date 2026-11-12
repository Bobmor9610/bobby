import test from 'node:test';
import assert from 'node:assert/strict';
import { runAssignmentAutomation, assignmentEndpoint } from '../assignment-automation-client.mjs';
import { main } from '../run-staging-assignment-once.mjs';
const id=n=>`00000000-0000-4000-8000-${String(n).padStart(12,'0')}`;
const page=(more=false,n=1)=>({automatic:true,outcome:'committed',skipped:false,runId:id(1),pageId:id(n+1),previewId:null,scannedCount:more?500:1,reviewCount:more?500:1,assignedCount:0,assignments:[],hasMoreCandidates:more,nextAfterOrderId:more?500:501,completionStatus:more?'partial':'complete'});
const response=(body,status=200)=>new Response(JSON.stringify(body),{status});
const setup=(fetchImpl,extra={})=>runAssignmentAutomation({origin:'https://api-staging.trkeebpro.app',token:'private-token',fetchImpl,onReceipt:async()=>{},sleep:async()=>{},...extra});
test('500+1 continues immediately with persisted outgoing IDs and headers only',async()=>{
 let calls=0; const receipts=[];
 const r=await setup(async(url,init)=>{assert.equal(receipts.at(-1).state,'outgoing');assert.equal(init.redirect,'error');assert.equal(init.headers['x-vps-automation-token'],'private-token');assert(!url.includes('private-token'));return response(page(++calls===1,calls));},{onReceipt:async r=>receipts.push(r)});
 assert.equal(r.status,'complete');assert.deepEqual(r.pages.map(p=>p.scannedCount),[500,1]);assert.equal(new Set(receipts.filter(r=>r.state==='outgoing').map(r=>r.requestId)).size,2);
});
test('replay distinct from progress and bounded',async()=>{const r=await setup(async()=>response(page(true)));assert.equal(r.code,'PAGE_REPLAY_REQUIRES_RECONCILIATION');assert.equal(r.pages.length,1);});
test('busy defers after bounded attempts',async()=>{let calls=0;const r=await setup(async()=>{calls++;return response({automatic:true,skipped:true,reason:'RUN_BUSY'});});assert.equal(calls,3);assert.equal(r.status,'deferred');});
test('401 terminal and 503 ambiguous never blind resend',async()=>{for(const status of [401,503]){let calls=0;const r=await setup(async()=>{calls++;return response({message:'private-token'},status);});assert.equal(calls,1);assert(!JSON.stringify(r).includes('private-token'));assert.equal(r.status,status===401?'failed':'unresolved');}});
test('known conflict bounded retries; ordinary conflict terminal',async()=>{for(const known of [true,false]){let calls=0;const r=await setup(async()=>{calls++;return response(known?{automatic:true,outcome:'conflict',code:'ASSIGNMENT_AUTOMATION_CONFLICT',retryable:true}:{},409);});assert.equal(calls,known?3:1);assert.equal(r.status,known?'deferred':'failed');}});
test('transport secrets and timeouts sanitized',async()=>{const r=await setup(async()=>{throw Error('private-token');});assert.equal(r.status,'unresolved');assert(!JSON.stringify(r).includes('private-token'));const timed=await setup(async(_,init)=>new Promise((_,reject)=>init.signal.addEventListener('abort',()=>reject(Error('private-token')))),{timeoutMs:5});assert.equal(timed.status,'unresolved');});
test('reject malformed pages, changed run, nonmonotonic cursor',async()=>{for(const patch of [{scannedCount:501},{assignedCount:2},{completionStatus:'partial'}])await assert.rejects(setup(async()=>response({...page(),...patch})),/INVALID_POLICY_RESPONSE/);let calls=0;await assert.rejects(setup(async()=>response(++calls===1?page(true):{...page(false,2),runId:id(99)})),/INVALID_POLICY_RESPONSE/);});
test('origin forbids credential/query/path/HTTP and redirects use error',()=>{for(const u of ['http://example.com','https://u:p@example.com','https://example.com?q=x','https://example.com/#x','https://example.com/path'])assert.throws(()=>assignmentEndpoint(u));});
test('dry run does not access token environment or network and unknown options fail',async()=>{const env=new Proxy({},{ownKeys(){throw Error('env touched');},get(){throw Error('env touched');}});assert.equal((await main([],env)).mode,'dry-run');await assert.rejects(main(['--origin','https://evil.test'],env),/UNKNOWN_ARGUMENT/);});
test('page/time budgets stop before a new mutation',async()=>{let calls=0;const r=await setup(async()=>{calls++;return response(page(true));},{maxPages:1});assert.equal(calls,1);assert.equal(r.status,'incomplete');const timed=await setup(async()=>{throw Error('must not fetch');},{now:(()=>{let n=0;return()=>n++*100;})(),deadlineMs:50});assert.equal(timed.code,'DEADLINE_EXHAUSTED');});
test('429 bounded and skip is not success',async()=>{let calls=0;const r=await setup(async()=>{calls++;return response({},429);});assert.equal(calls,3);assert.equal(r.status,'deferred');assert.equal((await setup(async()=>response({automatic:true,skipped:true,reason:'CADENCE_NOT_DUE'}))).status,'skipped');});
test('redirect rejection never leaks exception details or repeats',async()=>{let calls=0;const r=await setup(async(_,init)=>{calls++;assert.equal(init.redirect,'error');throw Error('redirect to https://private-token.example');});assert.equal(calls,1);assert(!JSON.stringify(r).includes('private-token'));});
test('signed fixture envelope rejects tampering, expiry and forged fence',async()=>{
 const {generateKeyPairSync,sign}=await import('node:crypto');
 const {validateSignedManifest,STAGING_ORIGIN,STAGING_REF}=await import('../run-staging-assignment-once.mjs');
 const {publicKey,privateKey}=generateKeyPairSync('ed25519');const now=Date.now();
 const manifest={target:STAGING_ORIGIN+'/api/internal/operations/orders/auto-assign',databaseRef:STAGING_REF,syntheticOnly:true,orderIds:Array.from({length:501},(_,i)=>i+1),verifiedAt:new Date(now).toISOString(),expiresAt:new Date(now+60000).toISOString(),fence:{verified:true,verifiedAt:new Date(now).toISOString(),expiresAt:new Date(now+60000).toISOString()}};
 const envelope={manifest,signature:sign(null,Buffer.from(JSON.stringify(manifest)),privateKey).toString('base64')};
 assert.equal(validateSignedManifest(envelope,publicKey,now),manifest);
 assert.throws(()=>validateSignedManifest(envelope,publicKey,now+60001),/MANIFEST_OR_FENCE_INVALID/);
 manifest.syntheticOnly=false;assert.throws(()=>validateSignedManifest(envelope,publicKey,now),/MANIFEST_SIGNATURE_INVALID/);
});
test('receipt fsync and close precede fetch; persistence failure prevents network',async()=>{
 const {persistReceipt}=await import('../run-staging-assignment-once.mjs');
 const events=[];
 const io={openSync:()=>{events.push('open');return 17;},writeSync:(_fd,_b,_o,length)=>{events.push('write');return length;},fsyncSync:()=>events.push('fsync'),closeSync:()=>events.push('close')};
 await setup(async()=>{assert.deepEqual(events.slice(-4),['open','write','fsync','close']);events.push('fetch');return response(page());},{onReceipt:async receipt=>persistReceipt('ignored',receipt,io)});
 assert(events.includes('fetch'));
 let calls=0;
 await assert.rejects(setup(async()=>{calls++;return response(page());},{onReceipt:async receipt=>persistReceipt('ignored',receipt,{...io,fsyncSync:()=>{throw Error('private-token');}})}),e=>e.message==='RECEIPT_PERSISTENCE_FAILED');
 assert.equal(calls,0);
});
test('nonfinite time budgets fail before networking',async()=>{
 for(const patch of [{deadlineMs:NaN},{timeoutMs:NaN},{deadlineMs:Infinity},{timeoutMs:Infinity}])await assert.rejects(setup(async()=>{throw Error('must not fetch');},patch),/INVALID_BUDGET/);
});
test('slow receipt or fence cannot dispatch after deadline; fence rechecked after persistence',async()=>{
 let clock=0,calls=0,fences=0;
 const expired=await setup(async()=>{calls++;return response(page());},{now:()=>clock,deadlineMs:100,onReceipt:async()=>{clock=101;}});
 assert.equal(expired.code,'DEADLINE_EXHAUSTED');assert.equal(calls,0);assert.equal(expired.attempts,0);
 clock=0;
 await assert.rejects(setup(async()=>{calls++;return response(page());},{now:()=>clock,beforeRequest:async()=>{fences++;if(fences===2)throw Error('FENCE_EXPIRED');}}),/FENCE_EXPIRED/);
 assert.equal(fences,2);assert.equal(calls,0);
 clock=0;fences=0;
 const slowFence=await setup(async()=>{calls++;return response(page());},{now:()=>clock,deadlineMs:100,beforeRequest:async()=>{if(++fences===2)clock=101;}});
 assert.equal(slowFence.code,'DEADLINE_EXHAUSTED');assert.equal(calls,0);
});
test('oversized streamed response cancels without decoding or leaking provider text',async()=>{
 let canceled=false,reads=0;
 const stream=new ReadableStream({pull(controller){reads++;controller.enqueue(new Uint8Array(140000).fill(65));},cancel(){canceled=true;}});
 const receipts=[];
 const r=await setup(async()=>new Response(stream),{onReceipt:async r=>receipts.push(r)});
 assert.equal(r.status,'unresolved');assert(canceled);assert(reads<=4);assert(!JSON.stringify({r,receipts}).includes('AAAA'));
});
test('invalid UTF8 response is unresolved and sanitized',async()=>{
 const r=await setup(async()=>new Response(Uint8Array.of(0xff,0xfe)));
 assert.equal(r.code,'TRANSPORT_OR_RESPONSE_UNRESOLVED');
});
test('committed receipt retains optional audit identity for authoritative SQL reconciliation',async()=>{
 const body={...page(),reviewCount:0,assignedCount:1,assignments:[{orderId:501,managerId:2,outboxId:3,auditId:4}]};
 const receipts=[];const result=await setup(async()=>response(body),{onReceipt:async r=>receipts.push(r)});
 assert.deepEqual(result.pages[0].assignments,body.assignments);
 assert.deepEqual(receipts.find(r=>r.state==='committed').page.assignments,body.assignments);
});
