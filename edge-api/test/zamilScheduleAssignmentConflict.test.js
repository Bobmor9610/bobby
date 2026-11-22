import assert from 'node:assert/strict';
import {it} from 'node:test';
import {createServiceOrdersService} from '../src/services/ordersService.js';
import {writeAuditLog} from '../src/services/auditService.js';

const day='2026-10-31';
const conflict=reason=>Object.assign(new Error(`Supabase service_orders read failed: ${reason}`),{code:'PT409',status:409});
function harness({error=conflict('DAILY_ORDER_LIMIT'),auditError=null,providerDate=day}={}) {
  const order={id:12,technician_id:10,technician_user_id:42,status:'in_transit',closure_policy:'provider_otp',
    scheduled_date:'2026-10-30',preferred_date:'2026-10-30',external_work_order_id:'52216241355',
    zamil_closure_status:'otp_submitted',audit_log_json:'[]'};
  const original=structuredClone(order);const calls=[];const audits=[];
  const actor={sub:'42',role:'technician'};
  const service=createServiceOrdersService({
    requireRoles:async()=>actor,requireAdmin:async()=>({sub:'1',role:'admin'}),isSystemOwner:async()=>true,
    now:()=>new Date(`${day}T09:00:00Z`),readJson:r=>r.json(),json:(body,status)=>({body,status}),
    parseJsonArray:v=>JSON.parse(v||'[]'),normalizeAuditLogEntries:entries=>entries.filter(Boolean),
    requestProvider:async(_env,path,options)=>{calls.push({path,method:options.method});return {body:{workOrder:{selectedInstallationDate:providerDate}}};},
    writeAuditLog:async(_env,_request,event)=>{if(auditError) throw auditError;audits.push(event);},
    getDatabase:()=>({serviceOrders:{getById:async()=>order,updateById:async(_id,values)=>{
      calls.push({values});if(error) throw error;Object.assign(order,values);return order;
    }}}),
  });
  const request=()=>new Request('https://example.test/orders/12/close',{method:'POST',body:JSON.stringify({otpCode:'123456'})});
  return {service,request,order,original,calls,audits};
}
for(const method of ['requestServiceOrderClosure','submitServiceOrderClosureOtp','approveServiceOrderClosure']) {
  it(`${method}: retains the local date, records proposed date and blocks provider closure on assignment conflict`,async()=>{
    const h=harness();const result=await h.service[method](h.request(),'12',{});
    assert.equal(result.status,409);assert.equal(result.body.code,'ZAMIL_SCHEDULE_ASSIGNMENT_CONFLICT');
    assert.equal(result.body.reasonCode,'DAILY_ORDER_LIMIT');assert.equal(result.body.localScheduledDate,'2026-10-30');
    assert.equal(result.body.proposedScheduledDate,day);assert.equal(result.body.retryable,false);
    assert.deepEqual(h.order,h.original);assert.deepEqual(h.calls.filter(c=>c.method).map(c=>c.method),['GET']);
    assert.equal(h.audits.length,1);const event=h.audits[0];assert.equal(event.required,true);
    assert.equal(event.action,'zamil_schedule_sync_conflict');assert.equal(event.metadata.source,'zamil');
    assert.equal(event.metadata.workOrderId,'52216241355');assert.equal(event.metadata.proposedScheduledDate,day);
    assert.equal(event.metadata.localUpdateApplied,false);assert(!JSON.stringify(event).includes('123456'));
  });
}
it('marks contention and stale snapshots retryable, without retrying or changing provider state',async()=>{
  for(const reason of ['ASSIGNMENT_WRITE_BUSY','ASSIGNMENT_SNAPSHOT_STALE']) {
    const h=harness({error:conflict(reason)});const result=await h.service.requestServiceOrderClosure(h.request(),'12',{});
    assert.equal(result.status,409);assert.equal(result.body.reasonCode,reason);assert.equal(result.body.retryable,true);
    assert.deepEqual(h.order,h.original);assert.equal(h.calls.filter(c=>c.values).length,1);
  }
});
it('does not turn unknown or network errors into recorded assignment reviews',async()=>{
  for(const error of [new Error('network'),conflict('UNKNOWN_FAILURE')]) {
    const h=harness({error});await assert.rejects(h.service.requestServiceOrderClosure(h.request(),'12',{}),e=>e===error);
    assert.equal(h.audits.length,0);assert.equal(h.calls.filter(c=>c.method==='POST').length,0);
  }
});
it('fails closed if required conflict evidence cannot be persisted',async()=>{
  const error=new Error('audit unavailable');const h=harness({auditError:error});
  await assert.rejects(h.service.requestServiceOrderClosure(h.request(),'12',{}),e=>e===error);
  assert.deepEqual(h.order,h.original);assert.equal(h.calls.filter(c=>c.method==='POST').length,0);
});
it('keeps successful date synchronization and the existing closure-date rule',async()=>{
  const h=harness({error:null,providerDate:'2026-11-01'});
  const result=await h.service.requestServiceOrderClosure(h.request(),'12',{});
  assert.equal(result.status,409);assert.equal(result.body.code,'ORDER_SCHEDULE_DATE_NOT_TODAY');
  assert.equal(h.order.scheduled_date,'2026-11-01');assert.equal(h.audits.length,0);
  assert.equal(h.calls.filter(c=>c.method==='POST').length,0);
});
it('required audit writes propagate persistence failures',async()=>{
  const error=new Error('write failed');
  const env={DB_PROVIDER:'d1',DB:{prepare:()=>({bind(){return this;},run:async()=>{throw error;}})}};
  await assert.rejects(writeAuditLog(env,new Request('https://example.test'),{required:true,action:'zamil_schedule_sync_conflict'}),e=>e===error);
});
