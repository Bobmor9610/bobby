import assert from 'node:assert/strict';
import {it} from 'node:test';
import {createServiceOrdersService} from '../src/services/ordersService.js';

function setup({existing=null,action='review',race=false}={}) {
 const rows=existing?[{...existing,id:101,status:'scheduled',notes:existing.notes||'',audit_log_json:'[]',service_items_json:[]}]:[];
 const writes=[];const assignments=[];let lookups=0;
 const db={referenceCatalogs:{listActive:async()=>({cities:[{code:'dammam',nameEn:'Dammam'},{code:'khobar',nameEn:'Khobar'}]})},serviceOrders:{
  findByReference:async()=>existing?structuredClone(rows[0]):null,
  findTechnician:async()=>{lookups++;return {id:999};},
  create:async values=>{rows.push({...values,id:101,control_version:0});writes.push(values);return {id:101};},
  updateById:async(_id,patch)=>{if(race)rows[0].technician_id=20;Object.assign(rows[0],patch);writes.push(patch);return rows[0];},
 }};
 const actor={sub:'7',role:'operations_manager'};
 const service=createServiceOrdersService({requireRoles:async()=>actor,readJson:r=>r.json(),json:(body,status)=>({body,status}),getDatabase:()=>db,
  parseJsonArray:v=>Array.isArray(v)?v:JSON.parse(v||'[]'),normalizeAuditLogEntries:items=>items.filter(Boolean),mapOrderStatusLabel:v=>v,
  assignPersistedOrderByPolicy:async(_env,input)=>{assignments.push(input);assert.equal(rows.length,1);
   if(action==='error')throw new Error('audit unavailable');
   return {action,orderId:input.orderId,reasonCodes:action==='review'?['DAILY_ORDER_LIMIT']:[],sourceSaved:true};},
 });
 const input={soId:'SO-101',woId:'52216241355',siteStatus:'scheduled',city:'Dammam',district:'A',taskDate:'2026-10-31',acCount:2,technician:'E-A',customerName:'Synthetic',phone:'0500000000'};
 const run=(override={},env={ASSIGNMENT_POLICY_HTTP_ENABLED:'true'})=>service.syncServiceOrdersFromAndroid(new Request('https://example.test/android',{method:'POST',body:JSON.stringify({orders:[{...input,...override}]})}),env);
 return {run,rows,writes,assignments,lookups:()=>lookups};
}
it('creates Android source unassigned with server-resolved city, then evaluates its saved id only',async()=>{
 const f=setup({action:'assigned'});const result=await f.run();
 assert.equal(result.status,200);assert.equal(result.body.created,1);assert.equal(result.body.assigned,1);
 assert.equal(f.lookups(),0);assert.equal(f.rows[0].technician_id,null);assert.equal(f.rows[0].city_code,'dammam');
 assert.equal(f.assignments[0].orderId,101);assert.equal(f.assignments[0].actor.sub,'7');
 assert(f.rows[0].notes.includes('Tech ID: E-A'));
});
it('preserves existing or concurrent assignments without writing the technician column',async()=>{
 for(const [technician_id,race] of [[10,false],[null,true]]) {
  const f=setup({existing:{technician_id,city:'Khobar',city_code:'khobar'},action:'skipped',race});
  const result=await f.run();assert.equal(result.body.updated,1);assert.equal(f.lookups(),0);
  assert(!Object.hasOwn(f.writes[0],'technician_id'));assert.equal(f.rows[0].technician_id,race?20:10);
  assert.equal(f.rows[0].city_code,'dammam');
 }
});
it('separates assignment review and infrastructure uncertainty from successful source persistence',async()=>{
 for(const action of ['review','error']) {
  const f=setup({action});const result=await f.run();
  assert.equal(result.body.created,1);assert.equal(result.body.skipped,0);assert.deepEqual(result.body.failed,[]);
  assert.equal(result.body.items[0].assignmentResult.action,action);
  assert.equal(result.body.items[0].assignmentResult.sourceSaved,true);
  assert.equal(result.body.assigned,0);
 }
});
it('does not invent the current date or one device in policy mode',async()=>{
 for(const override of [{taskDate:'',installationDate:'',deliveryDate:''},{taskDate:'2026-02-30'},
 {acCount:0},{acCount:-1},{acCount:1.5},{acCount:'invalid'},{acCount:null,devCount:null}]) {
  const f=setup();const result=await f.run(override);
  assert.equal(result.body.skipped,1);assert.equal(f.writes.length,0);assert.equal(f.assignments.length,0);
  assert(['INVALID_TASK_DATE','INVALID_DEVICE_COUNT'].includes(result.body.failed[0].reason));
 }
});
it('updates the structured Excel code instead of leaving an older code first in stored notes',async()=>{
 const f=setup({existing:{city:'Dammam',city_code:'dammam',technician_id:null,notes:'Tech ID: E-A\nKeep this operational note'},action:'review'});
 await f.run({technician:'E-B'});
 assert.equal(f.rows[0].notes.split('\n').filter(line=>line.startsWith('Tech ID:')).length,1);
 assert(f.rows[0].notes.includes('Tech ID: E-B'));assert(f.rows[0].notes.includes('Keep this operational note'));
});
it('preserves legacy technician linking while the policy flag is off',async()=>{
 const f=setup();const result=await f.run({},{});
 assert.equal(result.body.created,1);assert.equal(f.lookups(),1);assert.equal(f.rows[0].technician_id,999);
 assert.equal(f.assignments.length,0);
});
it('accepts Android date/count aliases and explicitly quantified device lists without synthetic units',async()=>{
 for(const [override,count] of [
  [{taskDate:'',instDs:'31/10/2026',acCount:null,devCount:'3'},3],
  [{acCount:null,devCount:null,serviceItems:[{name:'Split',quantity:2},{name:'Window',qty:1}]},3],
 ]) {
  const f=setup();const result=await f.run(override);
  assert.equal(result.body.created,1);assert.equal(f.rows[0].scheduled_date,'2026-10-31');assert.equal(f.rows[0].ac_count,count);
 }
 const f=setup();const result=await f.run({acCount:null,devCount:null,serviceItems:[{name:'Split',quantity:0}]});
 assert.equal(result.body.failed[0].reason,'INVALID_DEVICE_COUNT');assert.equal(f.writes.length,0);
});
it('reports queued Android intake as saved without claiming an assignment',async()=>{const f=setup({action:'queued'});const r=await f.run();assert.equal(r.status,200);assert.equal(r.body.created,1);assert.equal(r.body.assigned,0);assert.equal(r.body.items[0].assignmentResult.action,'queued');});
