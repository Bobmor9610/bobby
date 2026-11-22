import assert from 'node:assert/strict';
import {it} from 'node:test';
import {persistImportRow, retainImportedAssignment} from '../src/services/assignmentImportPersistence.js';

it('records a rejected row with safe source provenance and continues the next row', async()=>{
  const saved=[];const reports=[];
  for(const [index,id] of [101,102].entries()) {
    reports.push(await persistImportRow(async()=>{
      if(id===101) throw Object.assign(new Error('Supabase service_orders read failed: DAILY_DEVICE_LIMIT'),{code:'PT409',status:409});
      saved.push(id);return {orderId:id};
    },{requestNumber:`SO-${id}`,fileName:'source.csv',jobId:'job-1',chunkIndex:2,importOrderIndex:index+21,sheetName:'Orders',rowNumber:index+22}));
  }
  assert.deepEqual(saved,[102]);
  assert.equal(reports[0].outcome,'assignment_review');
  assert.deepEqual(reports[0].review,{requestNumber:'SO-101',reason:'Assignment requires review: DAILY_DEVICE_LIMIT',reasonCode:'DAILY_DEVICE_LIMIT',action:'assignment_review',source:{fileName:'source.csv',jobId:'job-1',chunkIndex:2,importOrderIndex:21,sheetName:'Orders',rowNumber:22}});
  assert.deepEqual(reports[1],{outcome:'saved',value:{orderId:102}});
});
it('only converts known terminal guard conflicts; contention, network and unknown errors still fail the chunk',async()=>{
  for(const error of [
    Object.assign(new Error('ASSIGNMENT_WRITE_BUSY'),{code:'PT409'}),
    Object.assign(new Error('ASSIGNMENT_SNAPSHOT_STALE'),{code:'PT409'}),
    Object.assign(new Error('DAILY_ORDER_LIMIT'),{code:'23505'}),
    Object.assign(new Error('unknown'),{code:'PT409'}),
    new Error('DAILY_ORDER_LIMIT'),
    Object.assign(new Error('DAILY_ORDER_LIMIT_SUFFIX'),{code:'PT409'}),
  ]) await assert.rejects(persistImportRow(async()=>{throw error;},{}),e=>e===error);
});
it('does not expose database messages or customer fields in review evidence',async()=>{
  const result=await persistImportRow(async()=>{throw Object.assign(new Error('Supabase service_orders read failed: MANAGER_OUTSIDE_POOL\nDETAIL: private phone/address'),{code:'PT409'});},
    {requestNumber:'SO-1',phone:'private',address:'private',rowNumber:0,chunkIndex:-1});
  assert.equal(result.review.reasonCode,'MANAGER_OUTSIDE_POOL');
  assert(!JSON.stringify(result).includes('private'));
  assert.equal(result.review.source.rowNumber,null);
  assert.equal(result.review.source.chunkIndex,null);
});
it('preserves existing assignments during import despite missing or different automatic matches',()=>{
  assert.equal(retainImportedAssignment(10,null),10);
  assert.equal(retainImportedAssignment(10,20),10);
  assert.equal(retainImportedAssignment(null,20),20);
  assert.equal(retainImportedAssignment(null,null),null);
});
it('does not mark multi-step archive restoration as rolled-back row review',async()=>{
  const error=Object.assign(new Error('DAILY_ORDER_LIMIT'),{code:'PT409'});
  await assert.rejects(persistImportRow(async()=>{throw error;},{},{reviewRejections:false}),e=>e===error);
});
