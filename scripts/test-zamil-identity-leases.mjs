import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';

// Called by the isolated real-Postgres fixture after the ordering and captured-API
// migrations. Proves single-order (HTTP) leases do not block each other or the bulk
// runner lease, and that overlapping capture windows never replace stored data.
export async function testZamilIdentityLeases(sql){
 await sql.unsafe(await readFile(new URL('../supabase/migrations/20261114105052_zamil_identity_capture_leases.sql',import.meta.url),'utf8'));
 const item=wo=>({externalWorkOrderId:wo,externalOrderId:'S'+wo,record:{id:wo}});
 const single=async(wos,ttl=60)=>(await sql`select public.begin_zamil_identity_capture(${sql.json(wos.map(w=>({externalWorkOrderId:w})))},${ttl}) as id`)[0].id;
 const bulk=async()=>(await sql`select public.begin_zamil_capture(300) as id`)[0].id;
 const seal=(id,items)=>sql`select public.seal_zamil_capture(${id},${sql.json(items)})`;
 const claim=async(id,it)=>(await sql.begin(tx=>tx`select public.claim_zamil_capture_item(${id},${tx.json(it)}) as d`))[0].d;
 const abort=id=>sql`select public.abort_zamil_capture(${id})`;
 const checks=[];const ok=name=>checks.push(name);

 // Different orders capture in parallel; the same order stays serialized.
 const a=await single(['L1']),b=await single(['L2']);ok('parallel-different-identities');
 await assert.rejects(single(['L1']),/ZAMIL_CAPTURE_BUSY/);ok('same-identity-busy');
 await assert.rejects(single(['L2','L7']),/ZAMIL_CAPTURE_BUSY/);ok('multi-identity-begin-is-all-or-nothing');
 assert.equal(Number((await sql`select count(*) as n from zamil_capture_identity_leases where identity_key='WO:L7'`)[0].n),0);
 // The runner's bulk lease and single leases do not block each other.
 const B=await bulk();ok('bulk-begins-while-singles-active');
 const c3=await single(['L3']);ok('single-begins-while-bulk-active');
 await assert.rejects(bulk(),/ZAMIL_CAPTURE_BUSY/);ok('bulk-vs-bulk-still-serialized');
 // A single capture may seal only identities it leased; direct item inserts obey the same window.
 await assert.rejects(seal(a,[item('L9')]),/ZAMIL_CAPTURE_EXPIRED/);ok('seal-rejects-unleased-identity');
 await assert.rejects(sql`insert into zamil_capture_items(capture_id,identity_key,payload) values(${b},'WO:L1','{}'::jsonb)`,/ZAMIL_CAPTURE_EXPIRED/);ok('item-guard-uses-identity-window');
 await seal(a,[item('L1')]);assert.equal(await claim(a,item('L1')),'apply');ok('single-seal-claim-apply');
 assert.equal(Number((await sql`select count(*) as n from zamil_capture_identity_leases where capture_id=${a}`)[0].n),0);ok('seal-releases-lease');
 // Overlap: bulk B started before single a sealed, so B's L1 observation is ambiguous -> keep a.
 await seal(B,[item('L1'),item('L4')]);
 assert.equal(await claim(B,item('L1')),'stale');ok('bulk-overlapping-newer-single-is-stale');
 assert.equal(Number((await sql`select capture_id from zamil_source_watermarks where identity_key='WO:L1'`)[0].capture_id),Number(a));
 assert.equal(await claim(B,item('L4')),'apply');ok('bulk-applies-untouched-identity');
 // Single c3 started before bulk B sealed; B already holds L4 -> c3 cannot replace it.
 await assert.rejects(seal(c3,[item('L4')]),/ZAMIL_CAPTURE_EXPIRED/);
 const h=await single(['L4']);const [{started}]=await sql`select started_at>(select sealed_at from zamil_capture_cycles where id=${B}) as started from zamil_capture_cycles where id=${h}`;
 assert.equal(started,true);await seal(h,[item('L4')]);assert.equal(await claim(h,item('L4')),'apply');ok('single-after-bulk-sealed-applies');
 const B2=await bulk();const h2=await single(['L5']);await seal(B2,[item('L5')]);assert.equal(await claim(B2,item('L5')),'apply');
 await seal(h2,[item('L5')]);assert.equal(await claim(h2,item('L5')),'stale');ok('single-overlapping-earlier-applied-bulk-is-stale');
 // Abort and expiry release the identity; an expired capture can no longer seal.
 const x=await single(['L6']);await abort(x);const x2=await single(['L6']);await abort(x2);ok('abort-releases-lease');
 const e=await single(['L8'],1);await new Promise(r=>setTimeout(r,1300));const e2=await single(['L8']);
 await assert.rejects(seal(e,[item('L8')]),/ZAMIL_CAPTURE_EXPIRED/);assert.equal((await sql`select state from zamil_capture_cycles where id=${e}`)[0].state,'expired');await abort(e2);ok('expired-lease-is-reclaimed');
 await abort(b);await abort(c3);
 // Privileges stay backend-only.
 for(const role of ['anon','authenticated'])assert.equal((await sql`select has_function_privilege(${role},'public.begin_zamil_identity_capture(jsonb,integer)','execute') as p`)[0].p,false);
 ok('backend-only-execute');
 return {ok:true,checks};
}
