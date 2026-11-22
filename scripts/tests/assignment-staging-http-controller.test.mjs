import test from 'node:test';
import assert from 'node:assert/strict';
import {assertExact,verifyPages} from '../assignment-staging-http-controller.mjs';
const orders=Array.from({length:501},(_,i)=>i+1),managers=[71,72];
function fixture(){return [orders.slice(0,500),orders.slice(500)].map((ids,i)=>({id:`page${i}`,run_id:'run',status:'committed',candidate_ids:ids,start_cursor:i?500:0,next_cursor:ids.at(-1),decisions:ids.map(orderId=>({orderId,action:'assign',managerId:managers[orderId%2]})),result:{outcome:'committed',assignments:ids.map(orderId=>({orderId,technicianId:managers[orderId%2],outboxId:orderId+1000}))}}));}
test('authoritative complete pages and duplicate HTTP replay reconcile once',()=>{const p=fixture(),r={kind:'committed',body:{pageId:'page0',runId:'run',assignments:p[0].result.assignments.map(a=>({orderId:a.orderId,managerId:a.technicianId,outboxId:a.outboxId})),scannedCount:500}};assert.deepEqual(verifyPages(p,orders,managers,[r,r]).pageScans,[500,1]);});
test('partial first page preserves continuation cursor',()=>{const v=verifyPages(fixture().slice(0,1),orders,managers);assert.equal(v.complete,false);assert.equal(v.cursor,500);});
test('ownership rejects substitution, duplicate IDs and omission',()=>{for(const ids of [[1,3],[1,1],[1]])assert.throws(()=>assertExact(ids,[1,2]));});
test('cursor gap or overlapping persisted decisions rejected',()=>{const p=fixture();p[1].start_cursor=499;assert.throws(()=>verifyPages(p,orders,managers));p[1].start_cursor=500;p[1].candidate_ids=[500];p[1].decisions[0].orderId=500;assert.throws(()=>verifyPages(p,orders,managers));});
test('foreign receipt/outbox mutation rejected',()=>{const p=fixture();assert.throws(()=>verifyPages(p,orders,managers,[{kind:'committed',body:{pageId:'other',runId:'run'}}]));const assignments=structuredClone(p[0].result.assignments);assignments[0].outboxId=9999;assert.throws(()=>verifyPages(p,orders,managers,[{kind:'committed',body:{pageId:'page0',runId:'run',assignments}}]));});
test('prepared foreign candidate and unassigned decision fail closed',()=>{const p=fixture();p[1].status='prepared';p[1].candidate_ids=[9999];p[1].decisions[0].orderId=9999;assert.throws(()=>verifyPages(p,orders,managers));const q=fixture();q[1].decisions[0].action='review';assert.throws(()=>verifyPages(q,orders,managers));});

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {createHttpPilotController,resolveSettingsIntent,REF} from '../assignment-staging-http-controller.mjs';
const proof=()=>({verified:true,databaseRef:REF,worker:'tarkeeb-pro-edge-api-staging',queueConsumersPaused:true,otherWritersStopped:true,cronsDisabled:true,exclusiveWindowApproved:true,triggerInventoryReviewed:true,verifiedAt:new Date().toISOString(),expiresAt:new Date(Date.now()+60000).toISOString(),inflightEmpty:true,appEnabled:false,policyHttpEnabled:false,policyWritesEnabled:false});
function temporary(t){const dir=fs.mkdtempSync(path.join(os.tmpdir(),'http-controller-test-'));t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));return dir;}
test('settings ambiguity resolves rollback, lost acknowledgment and rejects foreign values',()=>{const intent={before:'old',after:'new'};assert.equal(resolveSettingsIntent('old',intent).committed,false);assert.equal(resolveSettingsIntent('new',intent).committed,true);assert.throws(()=>resolveSettingsIntent('foreign',intent));});
for(const failure of ['rollback','lost-ack'])test(`drain recovers ${failure} without corrupting settings CAS`,async t=>{
 const before=JSON.stringify({enabled:true,runOnNewOrders:false});let current=before,fail=true;
 const sql=async(strings,values)=>{const q=strings.join('?');if(q.includes('select id from public.users'))return [{id:99}];if(q.includes('select settings_json'))return [{settings_json:current}];if(q.includes('update public.assignment_settings')){current=values;return [];}if(q.includes('select id from public.assignment_automation_runs'))return [];throw Error(q);};
 sql.begin=async fn=>{const previous=current;await fn(sql);if(fail){fail=false;if(failure==='rollback')current=previous;throw Error('connection interrupted');}};
 const ledger={tag:'hp_test',actor:99,orders:[1],settingsWritten:before};const c=createHttpPilotController(sql,{ledger,evidenceDir:temporary(t),providerSafety:async()=>proof()});
 if(failure==='rollback'){await assert.rejects(c.drain());assert.equal(current,before);assert.equal(ledger.settingsWritten,before);assert.equal(ledger.settingsIntent.before,before);}
 await c.drain();assert.equal(JSON.parse(current).enabled,false);assert.equal(ledger.settingsWritten,current);assert.equal(ledger.settingsIntent,null);assert.equal(ledger.drained,true);
});
test('cleanup recognizes committed restore after lost acknowledgment and rejects later version drift',async t=>{
 const timestamp='2026-11-02T00:00:00.000Z';let drift=false;
 const ledger={tag:'hp_restore',actor:99,orders:[1],users:[99,100],managers:[8],policies:['hp_restore'],cities:['hp_restore'],runs:['owned-run'],drained:true,queueSafe:true,restoreIntent:{policyVersion:12,identityVersion:4},baseline:{settings:{settings_json:'{"enabled":false}',updated_at:timestamp},state:{write_guard_enabled:false},identity:{enabled:false,user_id:null,expires_at:null},coordinator:{run_id:null}}};
 const sql=async strings=>{const q=strings.join('?');if(q.includes('select * from public.assignment_policy_state'))return [{version:drift?13:12,write_guard_enabled:false}];if(q.includes('select * from public.assignment_automation_identity'))return [{version:4,enabled:false,user_id:null,expires_at:null}];if(q.includes('select * from public.assignment_settings'))return [{settings_json:'{"enabled":false}',updated_at:timestamp}];if(q.includes('select * from public.assignment_automation_run_state'))return [{run_id:null}];if(q.includes('select status from public.users'))return [{status:'inactive'}];if(q.includes('(select count(*)'))return [{orders:0,ledgers:0,notifications:0,runs:0,pages:0,previews:0,policies:0,memberships:0,limits:0,managers:0,users:0,cities:0}];if(q.includes('public.assignment_policy_events'))return [{actor_user_id:99,reason:'hp_restore restored owned fixtures/settings'}];if(q.includes('public.assignment_automation_identity_events'))return [{actor_user_id:99,reason:'hp_restore restore'}];throw Error('Unexpected SQL mutation or query: '+q);};
 sql.array=x=>x;sql.begin=async(_mode,fn)=>fn(sql);
 const c=createHttpPilotController(sql,{ledger,evidenceDir:temporary(t),providerSafety:async()=>proof()});assert.equal((await c.cleanup()).recoveredCommit,true);drift=true;await assert.rejects(c.cleanup());
});
import {verifyOwnedOutboxes} from '../assignment-staging-http-controller.mjs';
test('Queue proof rejects missing, foreign, delivered and permanently failed rows',()=>{
 const assignments=[{orderId:1,outboxId:10,notificationId:20}];const row={id:10,related_order_id:1,notification_id:20,user_id:30,notification_user_id:30,status:'no_recipients'};
 assert(verifyOwnedOutboxes([row],assignments,{requireConsumed:true}));
 for(const rows of [[],[{...row,id:11}],[{...row,related_order_id:2}],[{...row,user_id:31}],[{...row,status:'pending'}],[{...row,status:'delivered'}],[{...row,status:'failed_permanent'}]])assert.throws(()=>verifyOwnedOutboxes(rows,assignments,{requireConsumed:true}));
 assert(verifyOwnedOutboxes([],[],{requireConsumed:true}));
});
import {verifyLiveCapacity} from '../assignment-staging-http-controller.mjs';
test('capacity uses live snapshot and actual area/global caps with frozen shadow ledger',()=>{
 const context={managers:[71,72],day:'2026-11-02',city:'synthetic'};
 const groups=[250,251].map((used_orders,i)=>({manager_id:context.managers[i],used_orders,used_devices:used_orders,area_orders:251,area_devices:251,global_orders:251,global_devices:251}));
 const snapshot={ledgerReady:false,incompleteCount:0,loads:groups.map(g=>({manager_id:g.manager_id,task_date:context.day,city_code:context.city,district_key:'',used_orders:g.used_orders,used_devices:g.used_devices}))};
 assert(verifyLiveCapacity(snapshot,groups,context));
 for(const mutate of [s=>{s.ledgerReady=true;},s=>{s.incompleteCount=1;},s=>{s.loads[0].used_devices=252;},s=>{s.loads[0].manager_id=999;},s=>{s.loads[0].city_code='foreign';}]){const changed=structuredClone(snapshot);mutate(changed);assert.throws(()=>verifyLiveCapacity(changed,groups,context));}
 const changed=structuredClone(groups);changed[0].global_devices=249;assert.throws(()=>verifyLiveCapacity(snapshot,changed,context));
});
