import {createZamilOrderSourceEngine,resolveZamilTaskDateInfo} from '../sync/sources/zamil/zamilOrderSourceEngine.js';
import {mergeZamilHistory,readZamilHistory,mapZamilHistory} from '../sync/sources/zamil/zamilHistory.js';
import {normalizeClosureDate} from './orderClosureDatePolicy.js';
import {isZamilOpenReturnStatus,isZamilClosedReturnStatus} from './returnsService.js';
import {requestZamilWithEnv} from './zamilTechnicianService.js';
import {normalizeZamilOperationalStatus} from '../sync/sources/zamil/zamilStatusPolicy.js';

const terminal=status=>['completed','canceled','cancelled'].includes(String(status||'').toLowerCase());
const array=value=>Array.isArray(value)?value:JSON.parse(value||'[]');
function stable(value){if(Array.isArray(value))return value.map(stable);if(value&&typeof value==='object')return Object.fromEntries(Object.keys(value).sort().map(k=>[k,stable(value[k])]));return value;}
const same=(a,b)=>JSON.stringify(stable(a))===JSON.stringify(stable(b));
export function isZamilSourceInput(value={}) {
 return [value.provider_id,value.providerId,value.source,value.sourceChannel,value.order_source_code,value.orderSourceCode].some(x=>String(x||'').trim().toLowerCase()==='zamil')
  || String(value.closure_policy||value.closurePolicy||'')==='provider_otp';
}
export function captureOrderExpectation(order) {
 return {status:order.status,scheduled_date:order.scheduled_date||null,technician_id:order.technician_id||null,updated_at:order.updated_at||null,
  ...(order.control_version!==undefined?{control_version:Number(order.control_version)}:{})};
}
export function zamilCaptureFailure(error) {
 const code=String(error?.message||'').match(/ZAMIL_(?:CAPTURE_[A-Z_]+|SOURCE_[A-Z_]+|CLOSURE_IN_PROGRESS)/)?.[0];
 const conflict=code&&/ORDER_CONFLICT|BUSY|EXPIRED|PAYLOAD_MISMATCH|AMBIGUOUS_IDENTITY|IDENTITY_CHANGE|SOURCE_|CLOSURE_IN_PROGRESS/.test(code);
 return {status:conflict||error?.code==='55P03'?409:503,code:conflict?code:'ZAMIL_CAPTURE_UNAVAILABLE',message:'تعذر تثبيت قراءة الزامل بأمان. حدّث الطلب وأعد المحاولة.'};
}
// A short, secret-free reason for monitoring: provider HTTP status, database code, or error text.
// Sent as a response header so the incident record says why, even when logs are sampled away.
export function zamilCaptureFailureDetail(error) {
 const parts=[];
 if(error?.httpStatus)parts.push(`zamil_http_${Number(error.httpStatus)}`);
 if(error?.code&&/^[A-Z0-9_]{2,40}$/i.test(String(error.code)))parts.push(`code_${error.code}`);
 const text=String(error?.message||'').replace(/(bearer|token|password|secret|key)\S*\s*\S+/gi,'$1 <redacted>').replace(/[^\p{L}\p{N} ._:()\-\/]/gu,' ').replace(/\s+/g,' ').trim().slice(0,160);
 if(text)parts.push(text);
 return parts.join(' | ').slice(0,220)||'unknown';
}

// Supabase is the supported runtime. Absence of its RPC is a hard failure, never
// a reason to stamp client input or to fall back to an unguarded database write.
export function createZamilCaptureService({database,env,requestProvider=requestZamilWithEnv,now=()=>new Date()}) {
 async function rpc(name,args){
  if(typeof database.requestRpc!=='function')throw new Error('Capture RPC unavailable');
  const result=await database.requestRpc(name,args);return result?.body;
 }
 // Single-order captures lease only the identities they observe (the WO, plus the old
 // identity a reference correction detaches); the runner keeps the global bulk lease.
 async function capture(workOrderId,build,writeRpc='apply_zamil_captured_write',extraIdentities=[]) {
  const wo=String(workOrderId||'').trim();
  if(!/^\d{1,120}$/.test(wo))throw new Error('ZAMIL_SOURCE_WORK_ORDER_REQUIRED');
  let captureId;let proposedDate='';
  try {
   const identities=[{externalWorkOrderId:wo},...extraIdentities.filter(x=>String(x?.externalWorkOrderId||x?.externalOrderId||'').trim())];
   captureId=await rpc('begin_zamil_identity_capture',{p_identities:identities,p_ttl_seconds:120});
   if(!captureId)throw new Error('Capture RPC returned no identity');
   const response=await requestProvider(env,`installation-teams/work-orders/${encodeURIComponent(wo)}`,{method:'GET'});
   const record=response?.body?.workOrder||response?.body?.record||response?.body;
   if(!record||String(record.id||'').trim()!==wo)throw new Error('ZAMIL_SOURCE_IDENTITY_MISMATCH');
   const info=resolveZamilTaskDateInfo(record);
   const date=['created','fallback'].includes(info.basis)?'':normalizeClosureDate(info.date);
   proposedDate=date;
   const payload=await build({record,date,wo});
   const applied=await rpc(writeRpc,{p_capture_id:String(captureId),p_payload:payload});
   if(writeRpc==='apply_zamil_reference_correction')return applied;
   if(!applied?.order||applied.action==='stale')throw new Error('ZAMIL_CAPTURE_ORDER_CONFLICT');
   return {...applied,record,date};
  }catch(error){
   error.proposedDate=proposedDate;
   if(captureId){try{await rpc('abort_zamil_capture',{p_capture_id:String(captureId)});}catch{/* Preserve the original failure; the bounded lease expires. */}}
   throw error;
  }
 }
 async function observe(order) {
  return capture(order.external_work_order_id,({record,date,wo})=>{
   const patch={};
   if(date&&!terminal(order.status)&&(date!==normalizeClosureDate(order.scheduled_date)||date!==normalizeClosureDate(order.preferred_date))){
    patch.scheduled_date=date;patch.preferred_date=date;
    patch.audit_log_json=[...array(order.audit_log_json),{type:'zamil_date_sync',actor:'system',source:'zamil',message:`تم تحديث تاريخ الطلب من موقع الزامل من ${normalizeClosureDate(order.scheduled_date)||'بدون تاريخ'} إلى ${date}.`,createdAt:now().toISOString()}];
   }
   return {kind:'closure_read',orderId:Number(order.id),externalWorkOrderId:wo,externalOrderId:String(order.external_order_id||''),patch,expected:captureOrderExpectation(order),record};
  });
 }
 async function ingest({workOrderId,existing=null,actor={},technicianId=null,importSource='zamil',archive=null}={}) {
  if(existing?.provider_id&&String(existing.provider_id).trim().toLowerCase()!=='zamil')throw new Error('ZAMIL_SOURCE_IDENTITY_MISMATCH');
  if(!existing&&typeof database.serviceOrders.listByFieldValues==='function'){
   const {results}=await database.serviceOrders.listByFieldValues({field:'external_work_order_id',values:[String(workOrderId)],providerId:'zamil'});
   if(results?.length>1)throw new Error('ZAMIL_CAPTURE_AMBIGUOUS_IDENTITY');
   if(results?.[0])existing=await database.serviceOrders.getById(results[0].id);
  }
  return capture(workOrderId,({record,date,wo})=>{
   const engine=createZamilOrderSourceEngine({requestZamil:requestProvider});
   const mapped=engine.mapRecordToImportOrder(record,{});
   if(mapped?.error)throw new Error('ZAMIL_SOURCE_RECORD_INVALID');
   if(existing?.external_order_id&&String(existing.external_order_id)!==String(mapped.soId||''))throw new Error('ZAMIL_SOURCE_IDENTITY_MISMATCH');
   const rawStatus=String(record.statusText||record.status||'').trim();const text=rawStatus.toLowerCase();
   let status=isZamilOpenReturnStatus(text)||isZamilClosedReturnStatus(text)?'return_request':normalizeZamilOperationalStatus(text);
   if(terminal(existing?.status))status=existing.status;
   else if(existing?.status==='in_transit'&&['pending','scheduled'].includes(status))status='in_transit';
   const oldHistory=readZamilHistory(existing?.zamil_history_json);let history=mergeZamilHistory(oldHistory,mapped.zamilHistory,{ordered:true});
   const oldComparable=Object.fromEntries(Object.entries(oldHistory).filter(([k])=>k!=='syncedAt'));
   const newComparable=Object.fromEntries(Object.entries(history).filter(([k])=>k!=='syncedAt'));
   if(same(oldComparable,newComparable))history=oldHistory;
   const schedule=terminal(existing?.status)?normalizeClosureDate(existing.scheduled_date):date||normalizeClosureDate(existing?.scheduled_date)||null;
   const moved=Boolean(existing&&date&&date!==normalizeClosureDate(existing.scheduled_date));
   if(moved&&(terminal(existing.status)||existing.technician_id||String(existing.coordination_note||'').trim()))history={...history,review:{code:terminal(existing.status)?'SOURCE_SCHEDULE_DIFFERS':'SOURCE_SCHEDULE_CHANGED',proposedDate:date,localDate:normalizeClosureDate(existing.scheduled_date),...(!terminal(existing.status)?{assignmentReview:true}:{})}};
   const managed=/^(Task date|Task date basis|Zamil status|SO ID|WO ID)\s*:/i;
   const freshNotes=String(mapped.notes||'').split('\n').filter(line=>date||!/^Task date\s*:/i.test(line));
   const notes=[...new Set([...freshNotes,...String(existing?.notes||'').split('\n').filter(line=>!managed.test(line))])].filter(Boolean).join('\n');
   let patch={customer_name:mapped.customerName,phone:mapped.phone,secondary_phone:mapped.secondaryPhone||'',whatsapp_phone:mapped.whatsappPhone||mapped.phone,
    city:mapped.city,district:mapped.district,address:mapped.addressText,address_text:mapped.addressText,map_link:mapped.mapLink||'',ac_type:mapped.primaryAcType,ac_count:mapped.totalQuantity,work_type:mapped.workType,
    status,scheduled_date:schedule,preferred_date:terminal(existing?.status)?normalizeClosureDate(existing.preferred_date)||schedule:schedule,
    source:existing?.source||'zamil',provider_id:existing?.provider_id||'zamil',import_source:existing?.import_source||importSource,
    external_order_id:existing?.external_order_id||String(mapped.soId||''),external_work_order_id:wo,notes,zamil_status:rawStatus,zamil_history_json:history,service_items_json:mapped.acDetails,
    ...(existing?{}:{request_number:wo,closure_policy:'provider_otp',created_by_user_id:Number(actor.sub||actor.id)||null,...(technicianId?{technician_id:Number(technicianId)}:{})}),
   };
   if(!existing||existing.return_phase==='none'||!existing.return_phase){
    patch.return_phase=status==='return_request'?'open':'none';patch.return_started_at=status==='return_request'?existing?.return_started_at||now().toISOString():'';patch.return_deadline=existing?.return_deadline||'';patch.return_source=status==='return_request'?'zamil':'';
   }
   if(status==='completed'&&!existing?.completed_at)patch.completed_at=now().toISOString();
   if(status==='canceled'&&!existing?.canceled_at)patch.canceled_at=now().toISOString();
   if(terminal(existing?.status))patch={zamil_status:rawStatus,zamil_history_json:history};
   const changed=!existing||Object.entries(patch).some(([key,value])=>!same(existing[key]??null,value));
   if(changed)patch.audit_log_json=[...array(existing?.audit_log_json),{type:existing?'sync':'created',actor:String(actor.role||'system'),source:'zamil',message:'حُفظت قراءة حديثة من الزامل ضمن دورة التقاط معتمدة.',createdAt:now().toISOString()},
    ...(moved&&!terminal(existing.status)?[{type:'zamil_date_sync',actor:'system',source:'zamil',previousDate:normalizeClosureDate(existing.scheduled_date),scheduledDate:date,message:`تم تحديث تاريخ الطلب من موقع الزامل من ${normalizeClosureDate(existing.scheduled_date)||'بدون تاريخ'} إلى ${date}.`,createdAt:now().toISOString()}]:[])];
   // The restore itself is an operational fact even when the fresh source read changes
   // nothing; record it once (the SQL restore consumes the archive exactly once).
   if(archive)patch.audit_log_json=[...(patch.audit_log_json||array(existing?.audit_log_json)),{type:'archive_restored',actor:String(actor.role||'system'),source:'zamil',archiveId:Number(archive.id),message:'استُعيد الطلب من الأرشيف بهويته وتاريخه الأصليين بعد قراءة حديثة من الزامل.',createdAt:now().toISOString()}];
   if(archive)return {kind:'archive_restore',archiveId:Number(archive.id),archiveSnapshot:archive.snapshot_json,actorUserId:Number(actor.sub||actor.id),externalWorkOrderId:wo,externalOrderId:String(mapped.soId||''),patch,record};
   return {kind:'source_ingest',orderId:existing?Number(existing.id):null,externalWorkOrderId:wo,externalOrderId:String(mapped.soId||''),patch,expected:existing?captureOrderExpectation(existing):{},record};
  },archive?'restore_zamil_captured_archive':'apply_zamil_captured_write');
 }
 async function restoreArchive(archive,actor) {
  if(archive.snapshot_version!==1||!archive.snapshot_json)throw new Error('ZAMIL_SOURCE_ARCHIVE_SNAPSHOT_REQUIRED');
  return ingest({workOrderId:archive.snapshot_json.external_work_order_id,existing:archive.snapshot_json,actor,archive});
 }
 async function correctReferences(order,command) {
  const refs=command.payload;
  return capture(Object.hasOwn(refs,'woId')?refs.woId:order.external_work_order_id,({record,date,wo})=>{
   const sourceSo=String(record.salesOrder?.id||record.salesOrderId||'');
   if(String(Object.hasOwn(refs,'soId')?refs.soId:order.external_order_id)!==sourceSo)throw new Error('ZAMIL_SOURCE_IDENTITY_MISMATCH');
   return {kind:'owner_reference_correction',orderId:Number(order.id),expectedVersion:command.expectedVersion,actorUserId:command.actorUserId,
    reason:command.reason,confirmationReference:command.confirmationReference,references:refs,sourceDate:date,
    externalWorkOrderId:wo,externalOrderId:sourceSo,sourceHistory:mapZamilHistory(record),sourceStatus:String(record.statusText||record.status||''),actor:command.actor,requestMetadata:command.requestMetadata,record};
  },'apply_zamil_reference_correction',[{externalWorkOrderId:String(order.external_work_order_id||''),externalOrderId:String(order.external_order_id||'')}]);
 }
 return {observe,ingest,restoreArchive,correctReferences};
}
