import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {createZamilBatchProcessor} from './zamil-import-batch.mjs';

// Called by the isolated real-Postgres writer fixture, never by the live runner.
export async function testZamilCaptureOrdering({sql, order, writer}) {
  await sql.unsafe("insert into service_orders(request_number,external_work_order_id,closure_policy) values('policy-only','policy-only','provider_otp');");
  await sql.unsafe(await readFile(new URL('../supabase/migrations/20261113212513_zamil_capture_ordering_fence.sql', import.meta.url), 'utf8'));
  await assert.rejects(sql`update service_orders set scheduled_date='2026-12-01' where external_work_order_id='900050'`, /ZAMIL_CAPTURE_REQUIRED/);
  await assert.rejects(sql`update service_orders set scheduled_date='2026-12-01' where external_work_order_id='policy-only'`,/ZAMIL_CAPTURE_REQUIRED/);
  await sql`insert into service_orders(request_number,source,closure_policy) values('manual-permitted','manual','internal_direct')`;
  await sql`update service_orders set scheduled_date='2026-12-01' where request_number='manual-permitted'`;
  const begin = async () => (await sql`select public.begin_zamil_capture(600) as id`)[0].id;
  const seal = async (id, rows) => sql`select public.seal_zamil_capture(${id},${sql.json(rows)})`;
  const capture = async rows => {const id=await begin();await seal(id,rows);return id;};
  const apply = (id,row) => sql.begin(tx=>writer(tx,{...row,sourceCaptureId:String(id)}));
  const get = async wo => (await sql`select * from service_orders where external_work_order_id=${wo}`)[0];
  const original={...order(400),scheduledDate:'2026-12-04',preferredDate:'2026-12-04'};
  const old=await capture([original]);
  const newer={...original,scheduledDate:'2026-12-02',preferredDate:'2026-12-02'};
  const recent=await capture([newer]);
  assert.equal((await apply(recent,newer)).action,'inserted');
  assert.equal((await apply(old,original)).reason,'stale_capture');
  assert.equal((await get(original.externalWorkOrderId)).scheduled_date.toISOString().slice(0,10),'2026-12-02');
  const before=await get(original.externalWorkOrderId);
  assert.equal((await apply(recent,newer)).action,'unchanged');
  assert.deepEqual(await get(original.externalWorkOrderId),before);
  await assert.rejects(apply(recent,{...newer,scheduledDate:'2026-12-01'}),/ZAMIL_CAPTURE_PAYLOAD_MISMATCH/);
  // Even an identical later observation must advance the fence.
  const middle={...newer,scheduledDate:'2026-12-03',preferredDate:'2026-12-03'};
  const midId=await capture([middle]);
  const identicalId=await capture([newer]);
  assert.equal((await apply(identicalId,newer)).action,'unchanged');
  assert.equal((await apply(midId,middle)).reason,'stale_capture');
  assert.deepEqual(await get(original.externalWorkOrderId),before);
  // Capture ownership expires in database time; old workers cannot seal after takeover.
  const lease=await begin();
  await assert.rejects(begin(),/ZAMIL_CAPTURE_BUSY/);
  await sql`update zamil_capture_cycles set expires_at=clock_timestamp()-interval '1 second' where id=${lease}`;
  const replacement=await begin();
  await assert.rejects(seal(lease,[original]),/ZAMIL_CAPTURE_EXPIRED/);
  await seal(replacement,[]);
  // A failed order write must roll back its watermark, then retry the same capture.
  const invalid={...order(401),acCount:101};
  const badId=await capture([invalid]);
  await assert.rejects(apply(badId,invalid),/DAILY_DEVICE_LIMIT/);
  assert.equal(Number((await sql`select count(*) as n from zamil_source_watermarks where identity_key=${'WO:'+invalid.externalWorkOrderId}`)[0].n),0);
  await sql`alter table service_orders disable trigger guard_test`;
  assert.equal((await apply(badId,invalid)).action,'inserted');
  await sql`alter table service_orders enable trigger guard_test`;
  // Different work orders under one SO remain separate records and fences.
  const sibling={...newer,requestNumber:'900999',externalWorkOrderId:'900999'};
  const siblingId=await capture([sibling]);
  assert.equal((await apply(siblingId,sibling)).action,'inserted');
  assert.equal(Number((await sql`select count(*) as n from service_orders where external_order_id=${newer.externalOrderId}`)[0].n),2);
  await assert.rejects(sql.begin(tx=>writer(tx,{...newer,externalWorkOrderId:'',sourceCaptureId:String(recent)})),/ZAMIL_CAPTURE_AMBIGUOUS_IDENTITY/);
  await assert.rejects(sql`update zamil_capture_items set payload=payload||'{"notes":"changed"}'::jsonb where capture_id=${recent}`,/ZAMIL_CAPTURE_IMMUTABLE/);
  await assert.rejects(sql`update zamil_source_watermarks set capture_id=${old} where identity_key=${'WO:'+newer.externalWorkOrderId}`,/ZAMIL_CAPTURE_WATERMARK_REWIND/);
  await sql`update service_orders set technician_id=123,coordination_note='Local permitted coordination' where external_work_order_id=${newer.externalWorkOrderId}`;
  const forward={...newer,scheduledDate:'2026-12-08',preferredDate:'2026-12-08'};
  const backward={...newer,scheduledDate:'2026-12-01',preferredDate:'2026-12-01'};
  const fId=await capture([forward]);assert.equal((await apply(fId,forward)).action,'updated');
  const bId=await capture([backward]);assert.equal((await apply(bId,backward)).action,'updated');
  assert.equal(Number((await get(newer.externalWorkOrderId)).technician_id),123);
  // Restored historical transaction IDs must not accidentally authorize a write
  // in a different database. Simulate this collision without changing any data.
  await assert.rejects(sql.begin(async tx=>{
    await tx.unsafe('alter table zamil_source_watermarks disable trigger zamil_source_watermarks_monotonic');
    await tx`update zamil_source_watermarks set transaction_id=txid_current() where identity_key=${'WO:'+newer.externalWorkOrderId}`;
    await tx`update service_orders set scheduled_date='2026-12-29' where external_work_order_id=${newer.externalWorkOrderId}`;
  }),/ZAMIL_CAPTURE_REQUIRED/);
  const dryId=await capture([forward]);
  const watermarksBefore=await sql`select * from zamil_source_watermarks order by identity_key`;
  assert.equal((await sql.begin(tx=>writer(tx,{...forward,sourceCaptureId:String(dryId)},true))).action,'would_update');
  assert.deepEqual(await sql`select * from zamil_source_watermarks order by identity_key`,watermarksBefore);
  assert.equal((await sql.begin(tx=>writer(tx,{...original,sourceCaptureId:String(old)},true))).reason,'stale_capture');
  await assert.rejects(sql.begin(tx=>writer(tx,{...forward,notes:'tampered',sourceCaptureId:String(dryId)},true)),/ZAMIL_CAPTURE_PAYLOAD_MISMATCH/);
  // Real chunk cursor + writer integration: older observations are reviewed and
  // consumed once, with the stamp stripped before source normalization.
  const batchOld={...order(402),scheduledDate:'2026-12-12',preferredDate:'2026-12-12'};
  const batchNew={...batchOld,scheduledDate:'2026-12-10',preferredDate:'2026-12-10'};
  const batchOldId=await capture([batchOld]),batchNewId=await capture([batchNew]);
  const rawRows=[{...batchNew,__zamilCaptureId:String(batchNewId)},{...batchOld,__zamilCaptureId:String(batchOldId)}];
  await sql`insert into import_jobs(id,total_rows,status) values('capture-batch',2,'processing')`;
  await sql`insert into import_job_chunks(job_id,chunk_index,row_count,orders_json) values('capture-batch',0,2,${sql.json(rawRows)})`;
  const batch=createZamilBatchProcessor({sql,normalizeOrder:x=>x,upsertOrder:writer,rowLimit:10,dryRun:false});
  const [claimedChunk]=await sql`select * from import_job_chunks where job_id='capture-batch'`;
  const summary=await batch({id:'capture-batch'},claimedChunk);
  assert.equal(summary.inserted,1,JSON.stringify(summary));assert.equal(summary.skipped,1);assert.equal(summary.failed,0);
  const [job]=await sql`select * from import_jobs where id='capture-batch'`;
  assert.equal(job.status,'completed');assert.equal(job.skipped_orders_json[0].reason,'SOURCE_CAPTURE_STALE');
  assert.equal((await get(batchNew.externalWorkOrderId)).scheduled_date.toISOString().slice(0,10),'2026-12-10');
  // Two independent connections race. A NOWAIT loser retries the *same* capture.
  const raceOld={...order(403),scheduledDate:'2026-12-20',preferredDate:'2026-12-20'};
  const raceNew={...raceOld,scheduledDate:'2026-12-19',preferredDate:'2026-12-19'};
  const rOld=await capture([raceOld]),rNew=await capture([raceNew]);
  const raced=await Promise.allSettled([apply(rOld,raceOld),apply(rNew,raceNew)]);
  for(const [index,result] of raced.entries())if(result.status==='rejected'){
    assert.equal(result.reason.code,'55P03');await apply(index?rNew:rOld,index?raceNew:raceOld);
  }
  assert.equal((await get(raceNew.externalWorkOrderId)).scheduled_date.toISOString().slice(0,10),'2026-12-19');
  await sql`update service_orders set status='completed' where external_work_order_id=${raceNew.externalWorkOrderId}`;
  const closedMove={...raceNew,scheduledDate:'2026-12-25',preferredDate:'2026-12-25'};
  const closedId=await capture([closedMove]);await apply(closedId,closedMove);
  assert.equal((await get(raceNew.externalWorkOrderId)).status,'completed');
  assert.equal((await get(raceNew.externalWorkOrderId)).scheduled_date.toISOString().slice(0,10),'2026-12-19');
  // Legacy SQL and API-style updates cannot bypass the database boundary.
  await assert.rejects(sql`update service_orders set preferred_date='2026-12-09' where external_work_order_id=${newer.externalWorkOrderId}`,/ZAMIL_CAPTURE_REQUIRED/);
  await assert.rejects(sql`update service_orders set zamil_status='Installed' where external_work_order_id=${newer.externalWorkOrderId}`,/ZAMIL_CAPTURE_REQUIRED/);
  await assert.rejects(sql`insert into service_orders(source,provider_id,external_work_order_id) values('zamil','zamil','legacy-unversioned')`,/ZAMIL_CAPTURE_REQUIRED/);
  await assert.rejects(sql.begin(async tx=>{await tx.unsafe('set local role anon');await tx`select public.begin_zamil_capture(600)`;}),/permission denied/);
  const guards=await sql`select has_function_privilege('anon','public.begin_zamil_capture(integer)','execute') as anon,has_function_privilege('authenticated','public.seal_zamil_capture(bigint,jsonb)','execute') as authenticated,has_function_privilege('service_role','public.claim_zamil_capture_item(bigint,jsonb)','execute') as backend`;
  assert.deepEqual(guards[0],{anon:false,authenticated:false,backend:true});
  return {ok:true,staleCaptureRejected:true,replayStable:true,identicalAdvancesFence:true,backwardSourceDateAccepted:true,expiredLeaseRejected:true,rollbackRetry:true,separateWorkOrders:true,legacyWritersBlocked:true,dryRunReadOnly:true,batchCursorAndReview:true,concurrentCaptureRetry:true,terminalPreserved:true,snapshotImmutable:true,restoreTransactionCollisionRejected:true,policyOnlyLegacyGuarded:true};
}
