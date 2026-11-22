import assert from 'node:assert/strict';
import {it} from 'node:test';
import {readFileSync} from 'node:fs';
import {persistImportRow} from '../src/services/assignmentImportPersistence.js';
import {createAssignmentCityResolver,readAssignmentGeographyContext} from '../src/services/assignmentGeographyService.js';
import {createEmptyAutoAssignmentContext,buildImportedAssignmentAuditEntry} from '../src/modules/autoAssignment.js';

// Exercise the actual private functions without importing the Cloudflare-only application runtime.
const source=readFileSync(new URL('../src/services/applicationService.js',import.meta.url),'utf8');
function load(name,next,deps={}) {
 const start=source.indexOf(`async function ${name}(`)>=0?source.indexOf(`async function ${name}(`):source.indexOf(`function ${name}(`);
 const end=source.indexOf(next,start);
 assert(start>=0 && end>start);
 return Function(...Object.keys(deps),`return (${source.slice(start,end).trim()});`)(...Object.values(deps));
}
const legacy=()=>{throw new Error('legacy assignment must not run');};
function setup({existing=false,assignmentError=null}={}) {
 let saved=0;const calls=[];
 const db={referenceCatalogs:{listActive:async()=>({cities:[{code:'dammam',nameEn:'Dammam'}]})},assignmentPolicies:{readSnapshot:async()=>({version:1})}};
 const run=load('processImportedServiceOrders','function doesImportedOrderNeedAssignmentReview',{
  console:{info:()=>{}},readServiceOrderReferenceRegistry:async()=>({requestNumbers:[],soIds:[],woIds:[]}),
  getDatabase:()=>db,readAssignmentGeographyContext,readTechnicianExcelCodeLookup:legacy,readInternalAreaClusters:legacy,
  readTechnicianAutoAssignmentContext:legacy,createEmptyAutoAssignmentContext,
  readAssignmentSettings:async()=>({enabled:true,runOnNewOrders:true}),resolveImportActorRole:a=>a.role,
  normalizeServiceOrderInput:item=>item,doesImportedOrderNeedAssignmentReview:legacy,
  findDuplicateOrderReference:()=>existing?{scope:'active',orderId:91}:null,
  syncExistingServiceOrderFromIncomingData:async(_env,id,_row,_actor,options)=>{assert(options.assignmentPolicyMode);return {action:'unchanged_existing',order:{numericId:id}};},
  insertServiceOrderRecord:async(_env,_row,_id,_audit,options)=>{assert(options.assignmentPolicyMode);return ++saved;},
  persistImportRow,registerOrderReferenceIds:()=>{},
  assignPersistedOrderByPolicy:async(_env,input)=>{calls.push(input);if(assignmentError)throw assignmentError;
   return {action:input.orderId===1?'assigned':'review',reasonCodes:['DAILY_ORDER_LIMIT'],sourceSaved:true};},
 });
 return {run,calls};
}
it('keeps source success counts separate from assignment review for new Excel rows',async()=>{
 const f=setup();const result=await f.run({ASSIGNMENT_POLICY_HTTP_ENABLED:'true'},[{requestNumber:'SO-1'},{requestNumber:'SO-2'}],{sub:'7',role:'admin'},{notify:false,fileName:'source.csv'});
 assert.equal(result.createdCount,2);assert.equal(result.importedCount,2);assert.equal(result.skippedCount,0);
 assert.equal(result.assignmentReviewCount,1);assert.equal(result.assignmentResults.length,2);
 assert.deepEqual(f.calls.map(c=>c.orderId),[1,2]);assert.equal(f.calls[1].source.importOrderIndex,2);
});
it('evaluates an existing saved order without counting it as newly created',async()=>{
 const f=setup({existing:true});const result=await f.run({ASSIGNMENT_POLICY_HTTP_ENABLED:'true'},[{requestNumber:'SO-91'}],{sub:'7',role:'admin'},{notify:false});
 assert.equal(result.createdCount,0);assert.equal(result.unchangedCount,1);assert.equal(f.calls[0].orderId,91);
});
it('does not misclassify post-persistence assignment infrastructure failure as rejected source data',async()=>{
 const error=Object.assign(new Error('DAILY_ORDER_LIMIT'),{code:'PT409'});const f=setup({assignmentError:error});
 await assert.rejects(f.run({ASSIGNMENT_POLICY_HTTP_ENABLED:'true'},[{requestNumber:'SO-1'}],{sub:'7',role:'admin'},{notify:false}),e=>e===error);
});
it('binds canonical city and null technician in the actual INSERT even when incoming technician id is explicit',async()=>{
 let captured;
 const resolver=load('resolveImportedTechnicianTarget','function extractLatestAssignmentMetadata',{resolveLinkedTechnicianFromImportedAssignment:()=>({technician:null})});
 const insert=load('insertServiceOrderRecord','async function readArchivedServiceOrderRowById',{
  getDatabase:()=>({provider:'legacy'}),isZamilSourceInput:()=>false,
  normalizeImportedOrderStatus:()=> 'pending',resolveImportedTechnicianTarget:resolver,buildImportedAssignmentAuditEntry,
  normalizeSaudiPhoneNumber:value=>String(value||''),returnDeadlineValue:()=>null,registerAutoAssignedOrderLoad:legacy,
 });
 const env={DB:{prepare:sql=>({bind:(...values)=>({run:async()=>{captured={sql,values};return {meta:{last_row_id:101}};}})})}};
 const id=await insert(env,{requestNumber:'SO-101',city:'Dammam',technicianId:999,acDetails:[],notes:'Tech ID: E-A'},7,{},
  {assignmentPolicyMode:true,assignmentCityResolver:createAssignmentCityResolver([{code:'dammam',nameEn:'Dammam'}])});
 assert.equal(id,101);assert.equal((captured.sql.match(/\?/g)||[]).length,captured.values.length);
 const columns=captured.sql.slice(captured.sql.indexOf('(')+1,captured.sql.indexOf(')')).split(',').map(c=>c.trim());
 assert.equal(captured.values[columns.indexOf('city_code')],'dammam');
 assert.equal(captured.values[columns.indexOf('technician_id')],null);
 assert(!captured.values[columns.indexOf('audit_log_json')].includes('"type":"assignment"'));
});

it('keeps legacy INSERT binding counts valid without adding a city-code column',async()=>{
 let captured;
 const insert=load('insertServiceOrderRecord','async function readArchivedServiceOrderRowById',{
  getDatabase:()=>({provider:'legacy'}),isZamilSourceInput:()=>false,
  normalizeImportedOrderStatus:()=> 'pending',resolveImportedTechnicianTarget:()=>({technician:null,source:''}),buildImportedAssignmentAuditEntry,
  normalizeSaudiPhoneNumber:value=>String(value||''),returnDeadlineValue:()=>null,registerAutoAssignedOrderLoad:legacy,
 });
 const env={DB:{prepare:sql=>({bind:(...values)=>({run:async()=>{captured={sql,values};return {meta:{last_row_id:101}};}})})}};
 await insert(env,{requestNumber:'SO-101',city:'Dammam',acDetails:[]},7,{});
 assert.equal((captured.sql.match(/\?/g)||[]).length,captured.values.length);
 assert(!captured.sql.includes('city_code'));
});
