import {it} from 'node:test';
import assert from 'node:assert/strict';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
const run=promisify(execFile);
it('fences real SQL source writes and capture retries in isolated PostgreSQL',async()=>{
 const {stdout}=await run(process.execPath,['scripts/test-zamil-import-persistence.mjs','--capture-ordering'],{cwd:new URL('..',import.meta.url),timeout:120000});
 const result=stdout.split('\n').filter(Boolean).map(line=>JSON.parse(line)).find(row=>row.captureOrdering);
 assert.equal(result.captureOrdering.ok,true);
});
it('seals API observations with CAS and protects provider-call date leases',async()=>{
 const {stdout}=await run(process.execPath,['scripts/test-zamil-import-persistence.mjs','--captured-api'],{cwd:new URL('..',import.meta.url),timeout:120000});
 const result=stdout.split('\n').filter(Boolean).map(line=>JSON.parse(line)).find(row=>row.capturedApi);
 assert.equal(result.capturedApi.ok,true);
});
it('leases single-order captures per identity without replacing newer data',async()=>{
 const {stdout}=await run(process.execPath,['scripts/test-zamil-import-persistence.mjs','--identity-leases'],{cwd:new URL('..',import.meta.url),timeout:120000});
 const result=stdout.split('\n').filter(Boolean).map(line=>JSON.parse(line)).find(row=>row.identityLeases);
 assert.equal(result.identityLeases.ok,true);
});
it('batches captured unchanged rows without the table lock and keeps the locked path for writes',async()=>{
 const {stdout}=await run(process.execPath,['scripts/test-zamil-import-persistence.mjs','--fast-unchanged'],{cwd:new URL('..',import.meta.url),timeout:180000});
 const result=stdout.split('\n').filter(Boolean).map(line=>JSON.parse(line)).find(row=>row.fastUnchanged);
 assert.equal(result.fastUnchanged.ok,true);
});
