import assert from 'node:assert/strict';
import {test} from 'node:test';
import {readFileSync} from 'node:fs';
import {gzipSync,gunzipSync} from 'node:zlib';

// Exercise private production handlers with the PostgREST jsonb return shape.
// Application runtime contains Cloudflare-only bindings, so use the established isolated-function harness.
const source=readFileSync(new URL('../src/services/applicationService.js',import.meta.url),'utf8');
function load(name,next,deps={}){
 const start=source.indexOf(`async function ${name}(`)>=0?source.indexOf(`async function ${name}(`):source.indexOf(`function ${name}(`);
 const end=source.indexOf(next,start);assert(start>=0&&end>start);
 return Function(...Object.keys(deps),`return (${source.slice(start,end).trim()});`)(...Object.values(deps));
}
const json=(body,status)=>Response.json(body,{status});
const quiet={info(){},error(){},warn(){}};
const parseJsonArray=load('parseJsonArray','const COMPRESSED_JSON_PREFIX');
const parseStoredJsonArray=load('parseStoredJsonArray','async function compressText',{
 parseJsonArray,COMPRESSED_JSON_PREFIX:'__gzip_base64__:',
 decodeBase64Bytes:v=>new Uint8Array(Buffer.from(v,'base64')),
 decompressText:async bytes=>gunzipSync(bytes).toString(),console:quiet,
});
const rows=[1,2,3].map(i=>({requestNumber:`SO-${i}`,soId:`SO-${i}`,woId:`WO-${i}`,importStatus:'scheduled',preferredDate:'2026-11-03',acCount:1}));
function handlers(stored){
 let preview={id:'preview1',file_name:'fixture.xlsx',orders_json:stored,created_by_user_id:'7',created_by_role:'admin'};
 const writes=[],queue=[];
 const db={imports:{getPreviewById:async id=>id===preview?.id?preview:null,createJob:async input=>{writes.push(input);assert.equal(input.previewId,'preview1');preview=null;return input.job;}}};
 const getDatabase=()=>db;
 const readImportPreviewById=load('readImportPreviewById','async function enqueueImportJobIfSupported',{getDatabase,parseStoredJsonArray});
 const applyExcelImportSource=load('applyExcelImportSource','function mapImportJobRow');
 const mapImportJobRow=load('mapImportJobRow','async function readImportJobById',{parseJsonArray});
 const createPersistentImportJob=load('createPersistentImportJob','async function tryLogExcelImportAudit',{
  buildImportJobId:()=> 'job1',getDatabase,mapImportJobRow,
  readImportJobById:async()=>{throw Error('Unexpected fallback');},
  enqueueImportJobIfSupported:async(_env,id)=>{queue.push(id);return true;},tryLogExcelImportAudit:async()=>{},AUDIT_ACTIONS:{EXCEL_IMPORT_STARTED:'excel_import_started'},console:quiet,
 });
 const createImportJob=load('createImportJob','async function getImportJob',{
  requireRoles:async()=>({sub:'7',role:'admin'}),ORDER_ARCHIVE_MANAGEMENT_ROLES:['admin'],canManageOrderArchive:()=>true,readJson:r=>r.json(),
  readImportPreviewById,resolveImportActorRole:a=>a.role,normalizeImportChunkSize:()=>25,
  normalizeExcelImportSourceInput:body=>({sourceChannel:body.sourceChannel,importSource:body.importSource,providerId:body.providerId}),
  isImportedOrderActionable:status=>status==='scheduled',applyExcelImportSource,assertExcelImportRowLimit:()=>{},createPersistentImportJob,json,console:quiet,
 });
 return {createImportJob,readImportPreviewById,writes,queue};
}
for(const [representation,stored] of [['PostgREST jsonb array',rows],['legacy JSON text',JSON.stringify(rows)],['legacy compressed JSON text','__gzip_base64__:'+gzipSync(JSON.stringify(rows)).toString('base64')]]){
 test(`preview token confirms three orders from ${representation}`,async()=>{
  const f=handlers(stored);const loaded=await f.readImportPreviewById({},'preview1');assert.deepEqual(loaded.orders,rows);
  const request=new Request('https://staging.trkeebpro.app/api/operations/orders/import-jobs',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({previewToken:'preview1',fileName:'fixture.xlsx',chunkSize:25,processMode:'background',sourceChannel:'other_company:stage6-synthetic',importSource:'other_company:stage6-synthetic',providerId:'other_company'})});
  const response=await f.createImportJob(request,{});assert.equal(response.status,201);const body=await response.json();assert.equal(body.job.totalRows,3);assert.equal(body.backgroundQueued,true);assert.deepEqual(f.queue,['job1']);assert.equal(f.writes.length,1);
  const saved=f.writes[0];assert.equal(saved.chunks.length,1);assert.equal(saved.chunks[0].row_count,3);saved.chunks[0].orders_json.forEach((o,i)=>{assert.equal(o.soId,rows[i].soId);assert.equal(o.woId,rows[i].woId);assert.equal(o.importMeta.importOrderIndex,i+1);assert.equal(o.importSource,'other_company:stage6-synthetic');});assert.equal(await f.readImportPreviewById({},'preview1'),null);
 });
}
test('invalid stored payload still yields no job rather than inventing orders',async()=>{const f=handlers({unexpected:true});const response=await f.createImportJob(new Request('https://staging.trkeebpro.app/api/operations/orders/import-jobs',{method:'POST',body:JSON.stringify({previewToken:'preview1'})}),{});assert.equal(response.status,400);assert.equal(f.writes.length,0);});
