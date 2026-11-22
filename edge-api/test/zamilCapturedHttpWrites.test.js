import assert from 'node:assert/strict';
import {it} from 'node:test';
import {createServiceOrdersService} from '../src/services/ordersService.js';
import {buildSyntheticWorkOrder} from '../../scripts/zamil-staging-fixture-server.mjs';
const TODAY='2026-11-14';
function harness({conflict=false,missing=false,claimLost=false,liveStatus='Scheduled'}={}) {
 const events=[];let reads=0;
 const row={id:12,status:'in_transit',technician_user_id:42,technician_id:77,external_order_id:'990000000101',external_work_order_id:'990000000001',closure_policy:'provider_otp',provider_id:'zamil',source:'zamil',import_source:'zamil',zamil_closure_status:'idle',scheduled_date:TODAY,preferred_date:TODAY,control_version:1,audit_log_json:[]};
 const rpc=async(name,args)=>{
  events.push({kind:'rpc',name});
  if(missing)throw Object.assign(new Error('RPC missing'),{code:'PGRST202'});
  if(name==='begin_zamil_identity_capture')return {body:1};
  if(name==='abort_zamil_capture')return {body:null};
  if(name==='apply_zamil_captured_write'){
   if(conflict)throw Object.assign(new Error('ZAMIL_CAPTURE_ORDER_CONFLICT'),{code:'PT409'});
   Object.assign(row,args.p_payload.patch);return {body:{action:'updated',order:structuredClone(row)}};
  }
  throw new Error('Unexpected RPC '+name);
 };
 const database={provider:'supabase',requestRpc:rpc,serviceOrders:{
  getById:async()=>++reads%2?structuredClone(row):null,
  listByFieldValues:async()=>({results:[structuredClone(row)]}),
  updateById:async(_id,patch,options={})=>{events.push({kind:'local_write',options});if(claimLost&&options.expect)return null;Object.assign(row,patch);return row;},
 }};
 const service=createServiceOrdersService({getDatabase:()=>database,requireRoles:async()=>({role:'technician',sub:'42'}),readJson:async()=>({otpCode:'123456',providerId:'zamil',source:'synthetic',mode:'upsert',dryRun:false,orders:[{externalOrderId:row.external_order_id,externalWorkOrderId:row.external_work_order_id,customerName:'Old input',phone:'0500000000',city:'Riyadh',status:'scheduled',installationDate:'2026-11-01'}]}),
  readInternalAreaClusters:async()=>[],parseJsonArray:x=>Array.isArray(x)?x:JSON.parse(x||'[]'),normalizeAuditLogEntries:x=>x,json:(data,status)=>({data,status}),now:()=>new Date(TODAY+'T09:00:00Z'),
  requestProvider:async(_env,path,options)=>{events.push({kind:options.method==='GET'?'provider_get':'provider_post',path});return {body:{workOrder:{...buildSyntheticWorkOrder({today:TODAY}),statusText:liveStatus}}};},
 });
 const request=()=>new Request('https://example.test/api/technician/orders/12/close-request',{method:'POST',headers:{Authorization:'Bearer synthetic-sync-token'},body:'{}'});
 return {events,row,service,request};
}
it('registers and commits a captured closure observation before a provider mutation',async()=>{
 const h=harness();const result=await h.service.requestServiceOrderClosure(h.request(),'12',{});
 assert.equal(result.status,200);
 const begin=h.events.findIndex(x=>x.name==='begin_zamil_identity_capture'),get=h.events.findIndex(x=>x.kind==='provider_get'),apply=h.events.findIndex(x=>x.name==='apply_zamil_captured_write'),post=h.events.findIndex(x=>x.kind==='provider_post');
 assert.ok(begin>=0&&begin<get&&get<apply&&apply<post,JSON.stringify(h.events));
});
it('refuses a captured order conflict before any provider POST',async()=>{
 const h=harness({conflict:true});const result=await h.service.requestServiceOrderClosure(h.request(),'12',{});
 assert.equal(result.status,409);assert.equal(result.data.code,'ZAMIL_CAPTURE_ORDER_CONFLICT');assert.equal(h.events.filter(x=>x.kind==='provider_post').length,0);
});
it('fails closed when the capture RPC is unavailable, without fetching the provider',async()=>{
 const h=harness({missing:true});const result=await h.service.requestServiceOrderClosure(h.request(),'12',{});
 assert.equal(result.status,503);assert.equal(h.events.filter(x=>x.kind.startsWith('provider_')).length,0);
});
it('does not use an old provider-sync date as a new source observation',async()=>{
 const h=harness();h.row.status='scheduled';await h.service.providerSyncOrders(h.request(),{SYNC_TOKEN:'synthetic-sync-token'});
 assert.equal(h.row.scheduled_date,TODAY);assert.ok(h.events.some(x=>x.name==='begin_zamil_identity_capture'));
});
it('keeps an Installed provider order open while its customer OTP is pending',async()=>{
 const h=harness({liveStatus:'Installed'});h.row.status='scheduled';await h.service.providerSyncOrders(h.request(),{SYNC_TOKEN:'synthetic-sync-token'});
 assert.equal(h.row.status,'in_transit');assert.notEqual(h.row.status,'completed');
});
it('does not create an assignment review for a source date move on an unassigned order',async()=>{
 const h=harness();h.row.status='scheduled';h.row.technician_id=null;h.row.scheduled_date='2025-01-01';h.row.preferred_date='2025-01-01';
 await h.service.providerSyncOrders(h.request(),{SYNC_TOKEN:'synthetic-sync-token'});
 assert.notEqual(h.row.zamil_history_json?.review?.assignmentReview,true);
});
it('compares the closure snapshot again before sending installed',async()=>{
 const h=harness({claimLost:true});const result=await h.service.requestServiceOrderClosure(h.request(),'12',{});
 assert.equal(result.status,409);assert.equal(h.events.filter(x=>x.kind==='provider_post').length,0);
});
it('compares the OTP snapshot before sending the code to the provider',async()=>{
 const h=harness({claimLost:true,liveStatus:'Installed'});h.row.zamil_closure_status='requested';
 const result=await h.service.submitServiceOrderClosureOtp(h.request(),'12',{});
 assert.equal(result.status,409);assert.equal(h.events.filter(x=>x.kind==='provider_post').length,0);
});
