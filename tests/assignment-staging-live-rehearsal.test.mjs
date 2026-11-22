import test from 'node:test';
import assert from 'node:assert/strict';
import {parseArgs,validatePooler,validateFence,assertOwned,summarize,main,STAGING_REF} from '../scripts/run-assignment-staging-rehearsal.mjs';
const now=Date.now();
const fence=()=>({target:STAGING_REF,worker:'tarkeeb-pro-edge-api-staging',workerDatabaseTarget:STAGING_REF,appEnabled:false,policyHttpEnabled:false,policyWritesEnabled:false,queueConsumersPaused:true,otherWritersStopped:true,cronsDisabled:true,exclusiveWindowApproved:true,triggerInventoryReviewed:true,pausedQueueIds:['exact-staging-queue'],verifiedAt:new Date(now-1000).toISOString(),expiresAt:new Date(now+600000).toISOString()});
test('default is offline and cannot acquire a connection',async()=>{const r=await main([]);assert.equal(r.remoteContacted,false);assert.equal(r.writesPerformed,false);});
test('target and unknown argument rejection precede credentials',()=>{
 for(const target of ['ebpdlfweiojtqwrragzc','dfxm','unknown',''])assert.throws(()=>parseArgs(['--target',target]),/TARGET_DENIED/);
 assert.throws(()=>parseArgs(['--database-url','postgres://secret']),/UNKNOWN/);
});
test('pooler accepts only exact target principal with no embedded password or options',()=>{
 const valid=`postgresql://postgres.${STAGING_REF}@aws-0-eu-central-1.pooler.supabase.com:5432/postgres`;
 assert.equal(validatePooler(valid).username,`postgres.${STAGING_REF}`);
 for(const bad of [valid.replace(STAGING_REF,'ebpdlfweiojtqwrragzc'),valid.replace('@',':password@'),valid+'?host=evil',valid.replace('/postgres','/other'),valid.replace('pooler.supabase.com','pooler.supabase.com.evil'),valid.replace(`postgres.${STAGING_REF}`,'postgres')])assert.throws(()=>validatePooler(bad),/DENIED/);
});
test('APP false alone is insufficient; every fence fails closed',()=>{
 validateFence(fence(),now);
 for(const key of Object.keys(fence())){const f=fence();delete f[key];assert.throws(()=>validateFence(f,now),/FENCE_DENIED/,key);}
 for(const key of ['queueConsumersPaused','otherWritersStopped','cronsDisabled','triggerInventoryReviewed'])assert.throws(()=>validateFence({...fence(),[key]:false},now),/DENIED/);
 assert.throws(()=>validateFence({...fence(),verifiedAt:new Date(now-16*60000).toISOString()},now),/DENIED/);
 assert.throws(()=>validateFence({...fence(),expiresAt:new Date(now).toISOString()},now),/DENIED/);
});
test('foreign IDs abort regardless of candidate ordering',()=>{assertOwned([{id:1},{id:'2'}],[1,2]);assert.throws(()=>assertOwned([{id:1},{id:3}],[1,2]),/FOREIGN/);});
test('metrics carry sample counts and nearest-rank percentiles',()=>{assert.deepEqual(summarize([{operation:'x',ms:2},{operation:'x',ms:10},{operation:'single',ms:4}]),{x:{n:2,p50Ms:2,p95Ms:10,p99Ms:10},single:{n:1,p50Ms:4,p95Ms:4,p99Ms:4}});});
