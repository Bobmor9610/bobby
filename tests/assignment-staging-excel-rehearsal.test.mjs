import {test} from 'node:test';
import assert from 'node:assert/strict';
import {STAGING_REF,SOURCE,buildExcelWorkbook,executeExcelRehearsal,assertExcelReconciliation} from '../scripts/assignment-staging-excel-rehearsal.mjs';
const fixture=()=>({targetRef:STAGING_REF,runId:'stage6-localtest',actor:{role:'admin',id:7},ownershipConfirmed:true,managerIds:[12,13],date:'2026-11-02',city:'الرياض',cityCode:'riyadh',fileName:'stage6-localtest.xlsx',orders:[1,2,3].map(n=>({soId:`stage6-localtest-SO${n}`,woId:`stage6-localtest-WO${n}`}))});
function snapshot(f) {return {targetRef:STAGING_REF,jobId:'job1',job:{id:'job1',created_by_user_id:7,file_name:f.fileName,status:'completed',total_rows:3,processed_rows:3,imported_count:3,created_count:3,updated_count:0,skipped_count:0,unchanged_count:0,archived_count:0,restored_count:0},orders:f.orders.map((o,i)=>({id:i+1,request_number:o.soId,wo_id:o.woId,city_code:f.cityCode,preferred_date:f.date,ac_count:1,source_channel:SOURCE,import_source:SOURCE,external_order_id:o.soId,technician_id:i<2?f.managerIds[i]:null})),traces:f.orders.map((o,i)=>({orderId:i+1,actorId:7,managerId:i<2?f.managerIds[i]:null,action:i<2?'assigned':'review',reasonCodes:i<2?[]:['DAILY_ORDER_LIMIT'],source:{kind:'excel',fileName:f.fileName,jobId:'job1',importOrderIndex:i+1}}))};}
function setup({preview=true,status='completed',queued=true}={}) {
 const f=fixture(),calls=[],ledgers=[];
 return {calls,ledgers,args:{fixture:f,maxPolls:2,pollIntervalMs:0,sleep:async()=>{},fence:async()=>{},persistLedger:async l=>ledgers.push(l),reconcile:async()=>snapshot(f),authenticatedFetch:async(url,init)=>{calls.push({url,init}); if(url.endsWith('preview-upload')) {assert.ok(init.body.get('file').size>0);return Response.json({preview:preview?{previewToken:'preview1'}:{} });} if(init.method==='POST'){const body=JSON.parse(init.body);assert.equal(body.sourceChannel,SOURCE);assert.equal(body.importSource,SOURCE);assert.equal(body.providerId,'other_company');assert.equal(body.processMode,'background');assert.equal(body.chunkSize,25);return Response.json({job:{id:'job1'},backgroundQueued:queued},{status:201});} return Response.json({job:{id:'job1',status}});}}};
}
test('real server parser accepts generated three-row workbook exactly',async()=>{const {parsed}=await buildExcelWorkbook(fixture());assert.equal(parsed.summary.totalDevices,3);assert.equal(parsed.summary.validOrders,3);});
test('actual multipart and confirm routes then GET background completion retain cleanup ledger',async()=>{const s=setup();const result=await executeExcelRehearsal(s.args);assert.equal(result.needsStorageVerificationAndCleanup,true);assert.equal(s.calls.length,3);assert.ok(s.ledgers.some(l=>l.stage==='before-upload'));assert.ok(s.ledgers.some(l=>l.stage==='before-confirm'));assert.ok(result.ledger.storageCandidateKeys[0].startsWith('excel/preview1-'));});
test('missing preview never confirms',async()=>{const s=setup({preview:false});await assert.rejects(executeExcelRehearsal(s.args),/missing preview token/);assert.equal(s.calls.length,1);});
test('failed background job fails without manual fallback',async()=>{const s=setup({status:'failed'});await assert.rejects(executeExcelRehearsal(s.args),/Background import failed/);assert.ok(s.calls.every(c=>!c.url.endsWith('/process')));});
test('poll bound retains known identifiers and stops',async()=>{const s=setup({status:'processing'});await assert.rejects(executeExcelRehearsal(s.args),/poll bound/);assert.equal(s.calls.length,4);assert.equal(s.ledgers.at(-1).jobId,'job1');});
test('fence blocks all HTTP and non-Staging/foreign ownership reject locally',async()=>{const s=setup();s.args.fence=async()=>{throw Error('fenced');};await assert.rejects(executeExcelRehearsal(s.args),/fenced/);assert.equal(s.calls.length,0);await assert.rejects(executeExcelRehearsal({...s.args,origin:'https://trkeebpro.app'}));s.args.fixture.ownershipConfirmed=false;await assert.rejects(executeExcelRehearsal(s.args));});
test('SQL source missing, foreign identity, duplicate SO and unmapped row fail reconciliation',()=>{for(const mutate of [s=>delete s.orders[0].source_channel,s=>s.traces[0].actorId=999,s=>s.orders[1].request_number=s.orders[0].request_number,s=>s.traces[0].source.importOrderIndex=999,s=>s.orders[2].technician_id=999]){const f=fixture(),s=snapshot(f);mutate(s);assert.throws(()=>assertExcelReconciliation(f,s));}});
test('lost confirm acknowledgement preserves preview and before-confirm recovery marker',async()=>{const s=setup();const original=s.args.authenticatedFetch;s.args.authenticatedFetch=async(url,init)=>{if(url.endsWith('import-jobs'))throw Error('lost ack');return original(url,init);};await assert.rejects(executeExcelRehearsal(s.args),/lost ack/);assert.equal(s.ledgers.at(-1).stage,'before-confirm');assert.equal(s.ledgers.at(-1).previewToken,'preview1');});

test('stalled upload, confirm and GET abort without mutation retry and preserve last attempt',async()=>{
 for(const phase of ['upload','confirm','get']) {
  const s=setup();const original=s.args.authenticatedFetch;let aborted=false,stalled=0;
  s.args.requestTimeoutMs=15;s.args.totalTimeoutMs=1000;
  s.args.authenticatedFetch=async(url,init)=>{
   assert.equal(init.redirect,'error');assert.ok(init.signal);
   if((phase==='upload'&&url.endsWith('preview-upload'))||(phase==='confirm'&&url.endsWith('import-jobs'))||(phase==='get'&&init.method==='GET')){
    stalled++;return new Promise((resolve,reject)=>init.signal.addEventListener('abort',()=>{aborted=true;reject(Error('aborted'));},{once:true}));
   }return original(url,init);
  };
  await assert.rejects(executeExcelRehearsal(s.args),/deadline|aborted/);assert.equal(aborted,true);assert.equal(stalled,1);
  assert.equal(s.ledgers.at(-1).stage,phase==='upload'?'before-upload':phase==='confirm'?'before-confirm':'confirm-acknowledged');
 }
});
test('persisted import_source and external SO must match exact fixture',()=>{
 for(const mutate of [s=>s.orders[0].import_source='other_company:foreign',s=>s.orders[0].external_order_id='foreign']){
 const f=fixture(),s=snapshot(f);mutate(s);assert.throws(()=>assertExcelReconciliation(f,s));}
});
