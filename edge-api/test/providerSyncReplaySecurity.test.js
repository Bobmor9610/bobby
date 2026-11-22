import assert from 'node:assert/strict';
import { it } from 'node:test';
import { createServiceOrdersService } from '../src/services/ordersService.js';
import { json, readJson } from '../src/modules/responseHelpers.js';
function harness() {
  let row;const writes=[];let loseRace=false;
  const service=createServiceOrdersService({json,readJson,
    parseJsonArray:v=>Array.isArray(v)?v:JSON.parse(v||'[]'),normalizeAuditLogEntries:entries=>entries,
    getDatabase:()=>({serviceOrders:{
      listByFieldValues:async({field,values})=>({results:row&&values.includes(row[field])?[structuredClone(row)]:[]}),
      create:async value=>{row={...value,id:1,updated_at:'2026-11-13T08:00:00Z',control_version:0};return {id:1};},
      getById:async()=>row,
      updateById:async(_id,patch,options)=>{writes.push({patch,options});if(loseRace)return null;Object.assign(row,patch);return row;},
    }})});
  const input={externalOrderId:'SO-1',externalWorkOrderId:'52216000100',customerName:'Synthetic source',phone:'0500000000',city:'Dammam',status:'scheduled',installationDate:'2026-11-13',deviceCount:2,devices:[{type:'split',quantity:2}]};
  const call=async(item=input,extra={})=>{const response=await service.providerSyncOrders(new Request('https://example.test/api/provider-sync/orders',{method:'POST',headers:{Authorization:'Bearer synthetic-sync-token','Content-Type':'application/json'},body:JSON.stringify({providerId:'zamil',source:'synthetic',mode:'upsert',dryRun:false,orders:[item],...extra})}),{SYNC_TOKEN:'synthetic-sync-token'});return response.json();};
  return {call,input,writes,get row(){return row;},race(){loseRace=true;}};
}
it('replays identical provider data without writing another audit or dropping JSONB items',async()=>{
 const h=harness();assert.equal((await h.call()).summary.inserted,1);const before=structuredClone(h.row);
 const replay=await h.call();assert.equal(replay.summary.skipped,1);assert.equal(h.writes.length,0);assert.deepEqual(h.row,before);
});
it('retains a terminal order when an older open provider snapshot arrives',async()=>{
 for(const status of ['completed','canceled','cancelled']){
  const h=harness();await h.call();h.row.status=status;const before=structuredClone(h.row);
  const result=await h.call({...h.input,installationDate:'2026-11-14'});
  assert.equal(result.summary.skipped,1);assert.equal(result.items[0].action,'skipped_closed');assert.equal(h.writes.length,0);assert.deepEqual(h.row,before);
 }
});
it('does not advertise a terminal record as an update in dry-run mode',async()=>{
 const h=harness();await h.call();h.row.status='completed';const result=await h.call(h.input,{dryRun:true});assert.equal(result.items[0].action,'would_skip_closed');assert.equal(result.summary.updated,0);
});
it('reports a lost concurrent provider write as a failed item instead of success',async()=>{
 const h=harness();await h.call();const before=structuredClone(h.row);h.race();const result=await h.call({...h.input,installationDate:'2026-11-14'});
 assert.equal(result.summary.failed,1);assert.equal(result.summary.updated,0);assert.equal(result.success,false);assert.equal(h.writes[0].options.expect.status,'scheduled');assert.deepEqual(h.row,before);
});
