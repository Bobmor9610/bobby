import assert from 'node:assert/strict';import {it} from 'node:test';
import {createOrderControlService} from '../src/services/orderControlService.js';
import {createZamilCaptureService} from '../src/services/zamilCaptureService.js';
import {buildSyntheticWorkOrder} from '../../scripts/zamil-staging-fixture-server.mjs';
it('routes owner reference correction through capture rather than bypassing the guard',async()=>{
 const calls=[];const order={id:4,status:'scheduled',request_number:'OLD-4',external_work_order_id:'990000004004',external_order_id:'990000004104',closure_policy:'provider_otp',provider_id:'zamil',control_version:2};
 const db={provider:'supabase',serviceOrders:{getById:async()=>order},orderControl:{applyCommand:async()=>{calls.push('legacy');return {outcome:'updated'};}},requestRpc:async(name)=>{calls.push(name);return {body:name==='begin_zamil_identity_capture'?1:{outcome:'updated',event_id:1,control_version:3}};}};
 const service=createOrderControlService({json:(data,status)=>({data,status}),readJson:r=>r.json(),requireRoles:async()=>({id:52,sub:'52',role:'admin'}),getDatabase:()=>db,systemAuthority:{listOrderCapabilities:async()=>['order.correct_references']},readServiceOrderById:async()=>order,
  requestProvider:async()=>{calls.push('provider_get');return {body:{workOrder:{id:'990000004005',salesOrder:{id:'990000004105'},selectedInstallationDate:'2026-11-15'}}};}});
 const response=await service.executeOrderControlCommand(new Request('https://example.test/control',{method:'POST',body:JSON.stringify({action:'order.correct_references',expectedVersion:2,confirmationReference:'OLD-4',reason:'Verified synthetic owner correction',payload:{woId:'990000004005',soId:'990000004105'}})}),'4',{});
 assert.equal(response.status,200);assert.deepEqual(calls,['begin_zamil_identity_capture','provider_get','apply_zamil_reference_correction']);
});
it('refuses a legacy archive before fetching a provider or inventing missing fields',async()=>{
 let calls=0;const service=createZamilCaptureService({database:{requestRpc:async()=>{calls++;}},env:{},requestProvider:async()=>{calls++;}});
 await assert.rejects(service.restoreArchive({id:3,snapshot_version:0,snapshot_json:null},{sub:'52',role:'admin'}),/ZAMIL_SOURCE_ARCHIVE_SNAPSHOT_REQUIRED/);assert.equal(calls,0);
});
it('refreshes source evidence without rewriting a closed order historical task notes',async()=>{
 const row={id:4,status:'completed',provider_id:'zamil',source:'zamil',external_work_order_id:'990000004004',external_order_id:'990000004104',scheduled_date:'2026-11-01',preferred_date:'2026-11-01',notes:'Task date: 2026-11-01\nOriginal local evidence',audit_log_json:[]};
 const service=createZamilCaptureService({database:{serviceOrders:{},requestRpc:async(name,args)=>{if(name==='begin_zamil_identity_capture')return {body:1};Object.assign(row,args.p_payload.patch);return {body:{action:'updated',order:row}};}},env:{},requestProvider:async()=>({body:{workOrder:{...buildSyntheticWorkOrder({today:'2026-11-20'}),id:row.external_work_order_id,salesOrder:{id:row.external_order_id}}}})});
 await service.ingest({workOrderId:row.external_work_order_id,existing:row,actor:{role:'admin'}});
 assert.equal(row.status,'completed');assert.equal(row.scheduled_date,'2026-11-01');assert.equal(row.notes,'Task date: 2026-11-01\nOriginal local evidence');
});
it('rejects a stale owner reference command before reading the provider',async()=>{
 const calls=[];const order={id:4,status:'scheduled',request_number:'OLD-4',external_work_order_id:'990000004004',external_order_id:'990000004104',closure_policy:'provider_otp',provider_id:'zamil',control_version:5};
 const db={provider:'supabase',serviceOrders:{getById:async()=>order},orderControl:{applyCommand:async()=>{calls.push('legacy');return {outcome:'updated'};}},requestRpc:async(name)=>{calls.push(name);return {body:1};}};
 const service=createOrderControlService({json:(data,status)=>({data,status}),readJson:r=>r.json(),requireRoles:async()=>({id:52,sub:'52',role:'admin'}),getDatabase:()=>db,systemAuthority:{listOrderCapabilities:async()=>['order.correct_references']},readServiceOrderById:async()=>order,
  requestProvider:async()=>{calls.push('provider_get');return {body:{}};}});
 const response=await service.executeOrderControlCommand(new Request('https://example.test/control',{method:'POST',body:JSON.stringify({action:'order.correct_references',expectedVersion:2,confirmationReference:'OLD-4',reason:'Verified synthetic owner correction',payload:{woId:'990000004005',soId:'990000004105'}})}),'4',{});
 assert.equal(response.status,409);assert.equal(response.data.code,'ORDER_CONTROL_VERSION_CONFLICT');assert.equal(response.data.controlVersion,5);assert.deepEqual(calls,[]);
});
it('records the archive restore once in the order audit even when source data is unchanged',async()=>{
 const wo='990000004009',so='990000004109';let payload;
 const record={...buildSyntheticWorkOrder({today:'2026-11-20'}),id:wo,salesOrder:{id:so}};
 const snapshot={id:9,status:'scheduled',request_number:wo,provider_id:'zamil',source:'zamil',external_work_order_id:wo,external_order_id:so,audit_log_json:[{type:'created',message:'original'}]};
 const service=createZamilCaptureService({database:{serviceOrders:{},requestRpc:async(name,args)=>{if(name==='begin_zamil_identity_capture')return {body:1};payload=args.p_payload;return {body:{action:'restored',order:{...snapshot,...payload.patch}}};}},env:{},requestProvider:async()=>({body:{workOrder:record}})});
 await service.restoreArchive({id:31,snapshot_version:1,snapshot_json:snapshot},{sub:'52',role:'admin'});
 assert.equal(payload.kind,'archive_restore');
 const entries=(payload.patch.audit_log_json||[]).filter(x=>x.type==='archive_restored');
 assert.equal(entries.length,1);assert.equal(entries[0].archiveId,31);assert.equal(payload.patch.audit_log_json[0].message,'original');
 // A terminal snapshot keeps its closed facts but still records the restore.
 const closed={...snapshot,status:'completed',completed_at:'2026-11-10T10:00:00Z'};
 await service.restoreArchive({id:32,snapshot_version:1,snapshot_json:closed},{sub:'52',role:'admin'});
 assert.equal(payload.patch.status,undefined);assert.equal(payload.patch.audit_log_json.filter(x=>x.type==='archive_restored').length,1);
});
it('leases only the observed identities, including the identity a correction detaches',async()=>{
 const begins=[];const order={id:4,status:'scheduled',request_number:'OLD-4',external_work_order_id:'990000004004',external_order_id:'990000004104',closure_policy:'provider_otp',provider_id:'zamil',control_version:2};
 const database={provider:'supabase',serviceOrders:{},requestRpc:async(name,args)=>{if(name==='begin_zamil_identity_capture'){begins.push(args);return {body:7};}return {body:{outcome:'updated',event_id:1}};}};
 const service=createZamilCaptureService({database,env:{},requestProvider:async()=>({body:{workOrder:{id:'990000004005',salesOrder:{id:'990000004105'},selectedInstallationDate:'2026-11-15'}}})});
 await service.correctReferences(order,{payload:{woId:'990000004005',soId:'990000004105'},expectedVersion:2,actorUserId:52,reason:'Verified synthetic owner correction',confirmationReference:'OLD-4',actor:{},requestMetadata:{}});
 assert.deepEqual(begins,[{p_identities:[{externalWorkOrderId:'990000004005'},{externalWorkOrderId:'990000004004',externalOrderId:'990000004104'}],p_ttl_seconds:120}]);
});
