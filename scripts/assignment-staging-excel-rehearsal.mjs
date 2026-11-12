/** Offline by default. Transport, durable private ledger and ownership fence are supplied by the owner. */
import assert from 'node:assert/strict';
import XLSX from '../edge-api/node_modules/xlsx/xlsx.js';
import { parseExcelOrdersFromArrayBuffer } from '../edge-api/src/services/importService.js';
export const STAGING_REF = 'vujcasxqmzltfmstijwu';
export const SOURCE = 'other_company:stage6-synthetic';
const ORIGINS = new Set(['https://staging.trkeebpro.app', 'https://api-staging.trkeebpro.app']);
const positiveId = n => Number.isSafeInteger(n) && n > 0;
export function assertFixture(f) {
  assert.equal(f.targetRef, STAGING_REF, 'Staging ref required');
  assert.match(f.runId, /^stage6-[a-zA-Z0-9-]{6,80}$/);
  assert.equal(f.actor.role, 'admin'); assert.ok(positiveId(f.actor.id));
  assert.equal(f.ownershipConfirmed, true, 'explicit fixture ownership required');
  assert.ok(Array.isArray(f.managerIds) && f.managerIds.length === 2 && f.managerIds.every(positiveId) && new Set(f.managerIds).size === 2);
  assert.match(f.date, /^\d{4}-\d{2}-\d{2}$/); assert.ok(f.city && f.cityCode);
  assert.equal(f.orders.length, 3);
  for (const field of ['soId','woId']) {
    assert.equal(new Set(f.orders.map(o => o[field])).size, 3, `duplicate ${field}`);
    for (const o of f.orders) assert.ok(o[field].startsWith(`${f.runId}-`), 'foreign reference');
  }
  assert.equal(f.fileName, `${f.runId}.xlsx`);
}
export async function buildExcelWorkbook(f) {
  assertFixture(f);
  const [y,m,d] = f.date.split('-');
  const rows = [['SO ID','WO ID','Customer','Phone','Shipping City','Shipping Address','Installation date','Devices','Status'],
    ...f.orders.map((o,i) => [o.soId,o.woId,`${f.runId} synthetic ${i+1}`,'0500000000',f.city,f.city,`${d}-${m}-${y} 09:00`,'1 x Split AC','Scheduled'])];
  const wb = XLSX.utils.book_new(); XLSX.utils.book_append_sheet(wb,XLSX.utils.aoa_to_sheet(rows),'Stage6');
  const bytes = XLSX.write(wb,{type:'buffer',bookType:'xlsx'});
  const parsed = await parseExcelOrdersFromArrayBuffer(bytes.buffer.slice(bytes.byteOffset,bytes.byteOffset+bytes.byteLength), f.fileName);
  assert.equal(parsed.summary.validOrders,3); assert.equal(parsed.summary.invalidRows,0);
  parsed.orders.forEach((o,i) => { assert.equal(o.soId,f.orders[i].soId); assert.equal(o.woId,f.orders[i].woId); assert.equal(o.preferredDate,f.date); assert.equal(o.acCount,1); assert.equal(o.city,f.city); });
  return {bytes,parsed};
}
/** snapshot comes from authoritative SQL, not HTTP list projections. Preserve raw SQL evidence separately. */
export function assertExcelReconciliation(f,s) {
  assertFixture(f); assert.equal(s.targetRef,STAGING_REF); assert.equal(s.job.id,s.jobId);
  assert.equal(s.job.created_by_user_id,f.actor.id); assert.equal(s.job.file_name,f.fileName); assert.equal(s.job.status,'completed');
  for (const k of ['total_rows','processed_rows','imported_count','created_count']) assert.equal(s.job[k],3,k);
  for (const k of ['updated_count','skipped_count','unchanged_count','archived_count','restored_count']) assert.equal(s.job[k],0,k);
  assert.equal(s.orders.length,3); assert.equal(s.traces.length,3);
  assert.equal(new Set(s.orders.map(o=>o.id)).size,3);
  f.orders.forEach((expected,i) => {
    const matches=s.orders.filter(o=>o.request_number===expected.soId); assert.equal(matches.length,1,'unmapped/duplicate SO');
    const o=matches[0]; assert.equal(o.wo_id,expected.woId); assert.equal(o.city_code,f.cityCode); assert.equal(o.preferred_date,f.date); assert.equal(o.ac_count,1); assert.equal(o.source_channel,SOURCE); assert.equal(o.import_source,SOURCE); assert.equal(o.external_order_id,expected.soId);
    const traces=s.traces.filter(t=>t.orderId===o.id); assert.equal(traces.length,1);
    const t=traces[0]; assert.equal(t.actorId,f.actor.id); assert.equal(t.source.kind,'excel'); assert.equal(t.source.jobId,s.jobId); assert.equal(t.source.fileName,f.fileName); assert.equal(t.source.importOrderIndex,i+1);
    if(i<2) { assert.equal(t.action,'assigned'); assert.ok(f.managerIds.includes(o.technician_id)); assert.equal(t.managerId,o.technician_id); }
    else { assert.equal(t.managerId,null); assert.equal(o.technician_id,null); assert.equal(t.action,'review'); assert.ok(t.reasonCodes.includes('DAILY_ORDER_LIMIT'),'actual capacity reason required'); }
  });
  assert.equal(new Set(s.orders.slice().filter(o=>o.technician_id!==null).map(o=>o.technician_id)).size,2);
  return true;
}
export async function executeExcelRehearsal({fixture:f,authenticatedFetch,fence,persistLedger,reconcile,origin='https://staging.trkeebpro.app',maxPolls=60,pollIntervalMs=1000,sleep=ms=>new Promise(r=>setTimeout(r,ms)),now=()=>new Date(),requestTimeoutMs=15000,totalTimeoutMs=180000}) {
  assertFixture(f); assert.ok(ORIGINS.has(origin),'exact Staging origin required');
  assert.ok(Number.isFinite(requestTimeoutMs)&&requestTimeoutMs>0&&requestTimeoutMs<=60000);
  assert.ok(Number.isFinite(totalTimeoutMs)&&totalTimeoutMs>0&&totalTimeoutMs<=600000);
  const deadline=Date.now()+totalTimeoutMs;
  assert.ok(Number.isInteger(maxPolls)&&maxPolls>0&&maxPolls<=300); assert.ok(pollIntervalMs>=0&&pollIntervalMs<=60000);
  for(const fn of [authenticatedFetch,fence,persistLedger,reconcile]) assert.equal(typeof fn,'function');
  const {bytes}=await buildExcelWorkbook(f);
  const ledger={runId:f.runId,targetRef:STAGING_REF,fileName:f.fileName,actorId:f.actor.id,orders:f.orders,stage:'before-upload',storageCandidateKeys:[],needsStorageVerificationAndCleanup:true};
  const save=async()=>persistLedger(structuredClone(ledger));
  const call=async(path,init)=>{
    const remaining=deadline-Date.now(); assert.ok(remaining>0,'rehearsal wall deadline exceeded');
    const controller=new AbortController(); let timer;
    const timeout=new Promise((_,reject)=>{timer=setTimeout(()=>{controller.abort();reject(new Error('Rehearsal request deadline exceeded; acknowledgement uncertain for POST; retain ledger and do not retry'));},Math.min(requestTimeoutMs,remaining));});
    try {
      return await Promise.race([(async()=>{
        await fence({fixture:f,stage:ledger.stage,ledger:structuredClone(ledger),signal:controller.signal});
        if(controller.signal.aborted) throw new Error('Rehearsal request aborted before transport');
        const response=await authenticatedFetch(`${origin}${path}`,{...init,signal:controller.signal,redirect:'error'});
        // Body consumption shares the request deadline; a hung JSON body cannot outlive the fence.
        const body=await response.json();
        return {status:response.status,json:async()=>body};
      })(),timeout]);
    } finally {clearTimeout(timer);}
  };
  await save();
  const form=new FormData();form.append('file',new Blob([bytes],{type:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'}),f.fileName);
  ledger.uploadStartedAt=now().toISOString();await save();
  const uploaded=await call('/api/operations/excel-import/preview-upload',{method:'POST',headers:{Origin:origin,'X-Workspace-Role':'admin'},body:form});
  assert.equal(uploaded.status,200);const preview=(await uploaded.json()).preview;assert.ok(preview?.previewToken,'missing preview token');
  ledger.previewToken=preview.previewToken;ledger.stage='preview-acknowledged';
  const dates=new Set([ledger.uploadStartedAt.slice(0,10),now().toISOString().slice(0,10)]);
  ledger.storageCandidateKeys=[...dates].map(d=>`excel/${ledger.previewToken}-${d}-${f.fileName}`);await save();
  ledger.stage='before-confirm';await save();
  const confirmed=await call('/api/operations/orders/import-jobs',{method:'POST',headers:{Origin:origin,'X-Workspace-Role':'admin','Content-Type':'application/json'},body:JSON.stringify({previewToken:ledger.previewToken,fileName:f.fileName,chunkSize:25,processMode:'background',sourceChannel:SOURCE,importSource:SOURCE,providerId:'other_company'})});
  assert.equal(confirmed.status,201);const acknowledgement=await confirmed.json();assert.ok(acknowledgement.job?.id);assert.equal(acknowledgement.backgroundQueued,true);
  ledger.jobId=acknowledgement.job.id;ledger.stage='confirm-acknowledged';await save();
  let job;
  for(let i=0;i<maxPolls;i++) {
    const response=await call(`/api/operations/orders/import-jobs/${encodeURIComponent(ledger.jobId)}`,{method:'GET',headers:{Origin:origin,'X-Workspace-Role':'admin'}});
    assert.equal(response.status,200);job=(await response.json()).job;assert.equal(job?.id,ledger.jobId);
    ledger.lastStatus=job.status;await save();
    if(job.status==='failed') throw new Error('Background import failed; retain ledger for owned cleanup');
    if(job.status==='completed') break;
    assert.ok(['pending','processing'].includes(job.status),'unexpected job state');
    if(i+1<maxPolls) { assert.ok(deadline-Date.now()>pollIntervalMs,'rehearsal wall deadline exceeded'); await sleep(pollIntervalMs); }
  }
  assert.equal(job.status,'completed','background poll bound exceeded; no manual fallback permitted');
  const snapshot=await reconcile({fixture:f,ledger:structuredClone(ledger)});assert.equal(snapshot.jobId,ledger.jobId);assertExcelReconciliation(f,snapshot);
  ledger.stage='database-reconciled';await save();
  return {ledger,job,snapshot,needsStorageVerificationAndCleanup:true};
}
if(process.argv[1] && import.meta.url===new URL(`file://${process.argv[1]}`).href) console.log('Offline helper only: inject guarded Staging transport, ownership fence, private durable ledger and authoritative SQL reconciliation. No remote actions performed.');
