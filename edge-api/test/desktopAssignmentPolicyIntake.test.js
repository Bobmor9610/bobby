import assert from 'node:assert/strict';
import {it} from 'node:test';
import {createServiceOrdersService} from '../src/services/ordersService.js';
import {INPUT_METHODS} from '../src/constants/index.js';

function setup(action='review',existing=false) {
 const rows=existing?[{id:101,status:'scheduled',city:'Khobar',city_code:'khobar',technician_id:10,audit_log_json:'[]',ac_count:2,notes:''}]:[];const calls=[];const legacy=()=>{throw new Error('Legacy selector must not run');};
 const db={referenceCatalogs:{listActive:async()=>({cities:[{code:'dammam',nameEn:'Dammam'}]})},
 serviceOrders:{findByReference:async()=>existing?rows[0]:null,updateById:async(_id,patch)=>{Object.assign(rows[0],patch);return rows[0];},create:async(values)=>{const row={...values,id:101,control_version:0};rows.push(row);return {id:101};},getById:async id=>rows.find(r=>r.id===id)}};
 const service=createServiceOrdersService({
  requireRoles:async()=>({sub:'7',role:'operations_manager'}),readJson:r=>r.json(),json:(body,status)=>({body,status}),
  parseJsonArray:v=>Array.isArray(v)?v:JSON.parse(v||'[]'),normalizeAuditLogEntries:entries=>entries.filter(Boolean),
  readTechnicianExcelCodeLookup:legacy,readTechnicianAutoAssignmentContext:legacy,resolveImportedTechnicianTarget:legacy,
  mapOrderStatusLabel:v=>v,getDatabase:()=>db,maybeNotifyOperationsManagersAboutReturnOverdue:async()=>{},
  assignPersistedOrderByPolicy:async(_env,input)=>{calls.push(input);assert.equal(rows.length,1);assert.equal(rows[0].technician_id,null);
   if(action==='throw') throw new Error('audit unavailable');
   return {action,orderId:input.orderId,reasonCodes:action==='review'?['DAILY_ORDER_LIMIT']:[],sourceSaved:true};},
 });
 const request=new Request('https://example.test/batch',{method:'POST',body:JSON.stringify({source:INPUT_METHODS.DESKTOP_SYNC,
 orders:[{soId:'SO-101',woId:'52216241355',siteStatus:'scheduled',city:'Dammam',district:'A',installationDate:'2026-10-31',deviceCount:2,technicianId:999,techId:'E-A'}]})});
 return {service,request,rows,calls};
}
it('persists desktop intake unassigned with canonical city, then assigns only its saved id by policy',async()=>{
 const f=setup('assigned');const result=await f.service.updateServiceOrderStatusBatch(f.request,{ASSIGNMENT_POLICY_HTTP_ENABLED:'true'});
 assert.equal(result.status,200);assert.equal(result.body.created,1);assert.equal(result.body.assigned,1);
 assert.equal(f.rows[0].city_code,'dammam');assert.equal(f.rows[0].technician_id,null);
 assert.equal(f.calls[0].orderId,101);assert.equal(f.calls[0].actor.sub,'7');
});
it('does not count an assignment review as source failure or assigned work',async()=>{
 const f=setup();const result=await f.service.updateServiceOrderStatusBatch(f.request,{ASSIGNMENT_POLICY_HTTP_ENABLED:'true'});
 assert.equal(result.body.created,1);assert.equal(result.body.assigned,0);assert.deepEqual(result.body.notFound,[]);
 assert.equal(result.body.items[0].assignmentResult.action,'review');
 assert.deepEqual(result.body.items[0].assignmentResult.reasonCodes,['DAILY_ORDER_LIMIT']);
});

it('reports assignment infrastructure failure separately after source persistence',async()=>{
 const f=setup('throw');const result=await f.service.updateServiceOrderStatusBatch(f.request,{ASSIGNMENT_POLICY_HTTP_ENABLED:'true'});
 assert.equal(result.body.created,1);assert.deepEqual(result.body.notFound,[]);
 assert.equal(result.body.items[0].assignmentResult.action,'error');
 assert.equal(result.body.items[0].assignmentResult.sourceSaved,true);
 assert.equal(result.body.items[0].assignmentResult.evidenceSaved,false);
});

it('updates canonical city with an explicit source city change while retaining the assigned technician',async()=>{
 const f=setup('review',true);
 const result=await f.service.updateServiceOrderStatusBatch(f.request,{ASSIGNMENT_POLICY_HTTP_ENABLED:'true'});
 assert.equal(result.body.updated,1);assert.equal(f.rows[0].city,'Dammam');assert.equal(f.rows[0].city_code,'dammam');
 assert.equal(f.rows[0].technician_id,10);assert.equal(f.calls.length,0);
});
it('reports queued desktop intake as saved without claiming an assignment',async()=>{const f=setup('queued');const r=await f.service.updateServiceOrderStatusBatch(f.request,{ASSIGNMENT_POLICY_HTTP_ENABLED:'true'});assert.equal(r.status,200);assert.equal(r.body.created,1);assert.equal(r.body.assigned,0);assert.equal(r.body.items[0].assignmentResult.action,'queued');});
