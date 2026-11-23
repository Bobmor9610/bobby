import {execFileSync} from 'node:child_process';
import {mkdtempSync,mkdirSync,rmSync} from 'node:fs';
import os from 'node:os';import path from 'node:path';import assert from 'node:assert/strict';import postgres from 'postgres';
import {createZamilOrderWriter} from './zamil-import-persistence.mjs';import {createZamilBatchProcessor} from './zamil-import-batch.mjs';
import {mapZamilHistory} from '../edge-api/src/sync/sources/zamil/zamilHistory.js';
import {testZamilCapturedApi} from './test-zamil-captured-api.mjs';
import {testZamilCaptureOrdering} from './test-zamil-capture-ordering.mjs';
import {testZamilIdentityLeases} from './test-zamil-identity-leases.mjs';
import {testZamilFastUnchanged} from './test-zamil-fast-unchanged.mjs';
import {testZamilClosureLock} from './test-zamil-closure-lock.mjs';
const dir=mkdtempSync(path.join(os.tmpdir(),'rentit-zamil-pg-'));const bin='/usr/lib/postgresql/18/bin/';
const run=(name,args)=>execFileSync(bin+name,args,{stdio:['ignore','pipe','pipe']});let sql;let started=false;
try {
 mkdirSync(path.join(dir,'socket'));
 run('initdb',['-D',path.join(dir,'data'),'--auth=trust','--no-locale']);
 run('pg_ctl',['-D',path.join(dir,'data'),'-l',path.join(dir,'server.log'),'-o',`-k ${dir}/socket -p 65439 -h ''`,'-w','start']);started=true;
 sql=postgres({host:path.join(dir,'socket'),port:65439,username:os.userInfo().username,database:'postgres',max:3,onnotice:()=>{}});
 const textColumns=['customer_name','request_number','phone','secondary_phone','whatsapp_phone','district','city','address','address_text','landmark','map_link','ac_type','service_category','work_type','status','priority','delivery_type','preferred_time','scheduled_time','coordination_note','source','notes','customer_action','reschedule_reason','cancellation_reason','provider_id','import_source','external_order_id','external_work_order_id','zamil_status','return_phase','return_source'];
 await sql.unsafe(`create table service_orders(id bigint generated always as identity primary key,closure_policy text default 'internal_direct',zamil_closure_status text default 'idle',zamil_close_requested_at timestamptz,zamil_otp_submitted_at timestamptz,${textColumns.map(c=>c+" text default ''").join(',')},ac_count integer default 1,standard_duration_minutes integer,preferred_date date,scheduled_date date,technician_id bigint,copper_meters integer,base_included boolean,extras_total numeric,service_items_json jsonb default '[]',audit_log_json jsonb default '[]',zamil_history_json jsonb default '{}',created_by_user_id bigint,updated_at timestamptz default now(),completed_at text,canceled_at text,return_started_at text,return_deadline text);
 create function guard_test_row() returns trigger language plpgsql as $$begin if new.ac_count>100 then raise exception 'DAILY_DEVICE_LIMIT' using errcode='PT409';end if;return new;end$$;
 create trigger guard_test before insert or update on service_orders for each row execute function guard_test_row();
 create table import_jobs(id text primary key,total_rows integer,status text,processed_rows integer default 0,imported_count integer default 0,created_count integer default 0,updated_count integer default 0,unchanged_count integer default 0,skipped_count integer default 0,skipped_orders_json jsonb default '[]',completed_at timestamptz,last_error text default '',updated_at timestamptz default now());
 create table import_job_chunks(job_id text,chunk_index integer,orders_json jsonb,row_count integer,attempt_count integer default 1,processing_at timestamptz,processed_at timestamptz,last_error text default '',primary key(job_id,chunk_index));
 create table order_source_connections(source_id text primary key,status text,last_sync_at timestamptz,last_sync_message text,updated_at timestamptz);insert into order_source_connections(source_id,status) values('zamil','ready');`);
 const order=(i)=>({customerName:'Synthetic customer',requestNumber:String(900000+i),externalOrderId:String(800000+i),externalWorkOrderId:String(900000+i),phone:'0500000000',secondaryPhone:'',whatsappPhone:'0500000000',district:'District',city:'Dammam',address:'Synthetic',addressText:'Synthetic',landmark:'',mapLink:'',acType:'split',workType:'Installation',acCount:1,status:'scheduled',priority:'normal',deliveryType:'none',preferredDate:'2026-10-09',preferredTime:'09:00',scheduledDate:'2026-10-09',scheduledTime:'09:00',source:'zamil',notes:'Synthetic note',providerId:'zamil',importSource:'zamil',zamilStatus:'Scheduled',serviceItems:[{type:'split',name:'AC',quantity:1}],zamilHistory:mapZamilHistory({id:900000+i,statuses:[{id:'e1',status:'scheduled',createdAt:'2026-11-07T01:00:00Z'}],chatMessages:[{id:'m1',message:'Synthetic provider message',createdBy:{name:'Operator'}}]})});
 // Unknown source appointments are stored as NULL, never today or a created date.
 const missing={...order(999),scheduledDate:'',preferredDate:''};
 await sql.begin(tx=>createZamilOrderWriter(sql)(tx,missing));
 const [missingStored]=await sql`select scheduled_date,preferred_date from service_orders where external_work_order_id=${missing.externalWorkOrderId}`;
 assert.equal(missingStored.scheduled_date,null);assert.equal(missingStored.preferred_date,null);
 await sql`delete from service_orders where external_work_order_id=${missing.externalWorkOrderId}`;
 const rows=Array.from({length:60},(_,i)=>order(i));rows[0].acCount=500;
 await sql`insert into service_orders(external_work_order_id,external_order_id,request_number,technician_id,scheduled_date,preferred_date,status,ac_count,completed_at) values('900000','800000','900000',10,'2026-11-08','2026-11-08','scheduled',1,null),('900002','800002','900002',10,'2026-11-08','2026-11-08','completed',1,'2026-11-07T01:00:00Z')`;
 await sql`update service_orders set return_phase='collected',return_started_at='2026-11-06',return_source='local' where external_work_order_id='900002'`;
 await sql`insert into import_jobs(id,total_rows,status) values('synthetic',60,'processing')`;
 await sql`insert into import_job_chunks(job_id,chunk_index,orders_json,row_count,processing_at) values('synthetic',0,${sql.json(rows)},60,now())`;
 const processBatch=createZamilBatchProcessor({sql,normalizeOrder:raw=>raw,upsertOrder:createZamilOrderWriter(sql),rowLimit:25,dryRun:false});
 for(let i=0;i<3;i++) {
  const [job]=await sql`select * from import_jobs where id='synthetic'`;const [chunk]=await sql`select * from import_job_chunks where job_id='synthetic'`;
  await processBatch(job,chunk);
 }
 const [job]=await sql`select * from import_jobs where id='synthetic'`;
 assert.equal(job.processed_rows,60);assert.equal(job.skipped_count,1);assert.equal(job.status,'completed');
 const [sample]=await sql`select * from service_orders where external_work_order_id='900001'`;
 assert.equal(sample.zamil_history_json.messages.length,1);assert.equal(sample.zamil_history_json.statuses.length,1);
 const [closed]=await sql`select * from service_orders where external_work_order_id='900002'`;
 assert.equal(closed.return_phase,'collected');assert.equal(closed.return_source,'local');
 assert.equal(closed.status,'completed');assert.equal(closed.scheduled_date.toISOString().slice(0,10),'2026-11-08');
 assert.equal(closed.zamil_history_json.review.code,'SOURCE_SCHEDULE_DIFFERS');
 const count=await sql`select count(*)::int n from service_orders`;assert.equal(count[0].n,60);
 const auditCount=sample.audit_log_json.length;
 await sql.begin(tx=>createZamilOrderWriter(sql)(tx,rows[1]));
 const [replayed]=await sql`select * from service_orders where external_work_order_id='900001'`;
 assert.equal(replayed.audit_log_json.length,auditCount);assert.equal(replayed.zamil_history_json.messages.length,1);
 // A stale consumer cannot clear a newer attempt or advance progress.
 const stale={job_id:'synthetic',chunk_index:0,attempt_count:0,orders_json:[rows[1]]};
 assert.equal((await processBatch(job,stale)).staleClaim,true);
 assert.equal((await sql`select processed_rows from import_jobs where id='synthetic'`)[0].processed_rows,60);
 // Transient contention rolls back only the current row; prior rows and their cursor are durable.
 await sql`insert into import_jobs(id,total_rows,status) values('retry',2,'processing')`;
 await sql`insert into import_job_chunks(job_id,chunk_index,orders_json,row_count,processing_at) values('retry',0,${sql.json([order(100),order(101)])},2,now())`;
 const [retryJob]=await sql`select * from import_jobs where id='retry'`;const [retryChunk]=await sql`select * from import_job_chunks where job_id='retry'`;
 let writes=0;const retryBatch=createZamilBatchProcessor({sql,normalizeOrder:raw=>raw,rowLimit:25,dryRun:false,upsertOrder:async(tx,row)=>{
   if(++writes===2) throw Object.assign(new Error('ASSIGNMENT_WRITE_BUSY'),{code:'PT409'});
   return createZamilOrderWriter(sql)(tx,row);
 }});
 await assert.rejects(()=>retryBatch(retryJob,retryChunk),/ASSIGNMENT_WRITE_BUSY/);
 assert.equal((await sql`select processed_rows from import_jobs where id='retry'`)[0].processed_rows,1);
 assert.equal((await sql`select count(*)::int n from service_orders where external_work_order_id='900100'`)[0].n,1);
 // Two consumers reading the same initial progress must not overwrite one another.
 await sql`insert into import_jobs(id,total_rows,status) values('parallel',2,'processing')`;
 for(let index=0;index<2;index++)await sql`insert into import_job_chunks(job_id,chunk_index,orders_json,row_count,processing_at) values('parallel',${index},${sql.json([rows[1]])},1,now())`;
 const [parallelJob]=await sql`select * from import_jobs where id='parallel'`;const parallelChunks=await sql`select * from import_job_chunks where job_id='parallel'`;
 await Promise.all(parallelChunks.map(chunk=>processBatch(parallelJob,chunk)));
 assert.equal((await sql`select processed_rows from import_jobs where id='parallel'`)[0].processed_rows,2);
 // A full source audit of unchanged rows must not touch the table lock used by every order write.
 const DAY=Date.parse('2026-11-08T08:00:00Z'),NIGHT=Date.parse('2026-11-08T00:00:00Z');
 const writer=createZamilOrderWriter(sql,{now:()=>DAY});
 const resynced=(row,at)=>({...row,zamilHistory:{...row.zamilHistory,syncedAt:at}});
 const rowsToReplay=[rows[3],rows[4],rows[5]];
 await sql`insert into import_jobs(id,total_rows,status) values('noop',3,'processing')`;
 await sql`insert into import_job_chunks(job_id,chunk_index,orders_json,row_count,processing_at) values('noop',0,${sql.json(rowsToReplay.map(r=>resynced(r,'2030-01-01T00:00:00.000Z')))},3,now())`;
 const before=await sql`select id,updated_at,zamil_history_json from service_orders where external_work_order_id in ('900003','900004','900005') order by id`;
 const lockHolder=await sql.reserve();
 await lockHolder`begin`;await lockHolder.unsafe('lock table service_orders in share row exclusive mode');
 const [noopJob]=await sql`select * from import_jobs where id='noop'`;const [noopChunk]=await sql`select * from import_job_chunks where job_id='noop'`;
 let noopSummary;
 try {noopSummary=await createZamilBatchProcessor({sql,normalizeOrder:raw=>raw,upsertOrder:writer,rowLimit:25,dryRun:false})(noopJob,noopChunk);}
 finally {await lockHolder`rollback`;lockHolder.release();}
 assert.equal(noopSummary.unchanged,3);
 assert.equal((await sql`select status from import_jobs where id='noop'`)[0].status,'completed');
 assert.deepEqual(await sql`select id,updated_at,zamil_history_json from service_orders where external_work_order_id in ('900003','900004','900005') order by id`,before);
 // A new provider message still reaches an active order, once.
 const withMessage=order(6);withMessage.zamilHistory=mapZamilHistory({id:900006,statuses:[{id:'e1',status:'scheduled',createdAt:'2026-11-07T01:00:00Z'}],chatMessages:[{id:'m1',message:'Synthetic provider message',createdBy:{name:'Operator'}},{id:'m2',message:'Second synthetic message',createdBy:{name:'Operator'}}]},'2030-01-02T00:00:00.000Z');
 await sql.begin(tx=>writer(tx,withMessage));
 assert.equal((await sql`select jsonb_array_length(zamil_history_json->'messages') n from service_orders where external_work_order_id='900006'`)[0].n,2);
 // Old closed work is not rewritten for history alone; recently closed work is.
 await sql`update service_orders set status='completed',zamil_history_json='{}'::jsonb,completed_at='2020-01-01T00:00:00Z',scheduled_date='2020-01-01',preferred_date='2020-01-01' where external_work_order_id='900007'`;
 await sql`update service_orders set status='completed',zamil_history_json='{}'::jsonb,completed_at=now(),scheduled_date='2026-10-09',preferred_date='2026-10-09' where external_work_order_id='900008'`;
 const sameFacts=(row,date)=>({...row,status:'completed',scheduledDate:date,preferredDate:date});
 assert.equal((await sql.begin(tx=>writer(tx,sameFacts(rows[7],'2020-01-01')))).action,'unchanged');
 assert.equal((await sql.begin(tx=>writer(tx,sameFacts(rows[8],'2026-10-09')))).action,'unchanged');
 assert.deepEqual((await sql`select zamil_history_json from service_orders where external_work_order_id='900007'`)[0].zamil_history_json,{});
 // Old closed work ignores source field noise, but a real provider status change still lands.
 assert.equal((await sql.begin(tx=>writer(tx,{...sameFacts(rows[7],'2020-01-01'),notes:'Different source note'}))).action,'unchanged');
 assert.equal((await sql`select notes from service_orders where external_work_order_id='900007'`)[0].notes,'Synthetic note');
 assert.equal((await sql.begin(tx=>writer(tx,{...sameFacts(rows[7],'2020-01-01'),zamilStatus:'Returned'}))).action,'updated');
 assert.equal((await sql`select zamil_status from service_orders where external_work_order_id='900007'`)[0].zamil_status,'Returned');
 assert.equal((await sql`select zamil_history_json->>'version' v from service_orders where external_work_order_id='900008'`)[0].v,'1');
 // At night an old closed order receives its history once, and nothing else.
 await sql`update service_orders set zamil_history_json='{}'::jsonb,notes='Local note',zamil_status='Scheduled' where external_work_order_id='900007'`;
 const nightWriter=createZamilOrderWriter(sql,{now:()=>NIGHT});
 const oldRow={...sameFacts(rows[7],'2020-01-01'),zamilStatus:'Scheduled',notes:'Noisy source note'};
 await sql.begin(tx=>nightWriter(tx,oldRow));
 const [night]=await sql`select notes,zamil_history_json,updated_at from service_orders where external_work_order_id='900007'`;
 assert.equal(night.zamil_history_json.messages.length,1);assert.equal(night.notes,'Local note');
 const lockHolder2=await sql.reserve();await lockHolder2`begin`;await lockHolder2.unsafe('lock table service_orders in share row exclusive mode');
 try {assert.equal((await sql.begin(tx=>nightWriter(tx,oldRow))).action,'unchanged');} finally {await lockHolder2`rollback`;lockHolder2.release();}
 // Owner decision 2026-11-12: Zamil's date is authoritative for an assigned open order; the
 // assignment stays and the change is recorded for review. A replay changes nothing further.
 await sql`update service_orders set technician_id=10,scheduled_date='2026-11-08',preferred_date='2026-11-08',coordination_note='Called customer' where external_work_order_id='900050'`;
 const moved={...rows[50],scheduledDate:'2026-11-12',preferredDate:'2026-11-12'};
 assert.equal((await sql.begin(tx=>writer(tx,moved))).action,'updated');
 const [assigned]=await sql`select scheduled_date,preferred_date,technician_id,status,coordination_note,zamil_history_json from service_orders where external_work_order_id='900050'`;
 assert.equal(assigned.scheduled_date.toISOString().slice(0,10),'2026-11-12');assert.equal(assigned.preferred_date.toISOString().slice(0,10),'2026-11-12');
 assert.equal(Number(assigned.technician_id),10);assert.equal(assigned.status,'scheduled');assert.equal(assigned.coordination_note,'Called customer');
 assert.deepEqual(assigned.zamil_history_json.review,{code:'SOURCE_SCHEDULE_CHANGED',proposedDate:'2026-11-12',localDate:'2026-11-08',assignmentReview:true});
 assert.equal((await sql.begin(tx=>writer(tx,moved))).action,'unchanged');
 const closureLock=process.argv.includes('--closure-lock');
 const fast=closureLock||process.argv.includes('--fast-unchanged');
 const leases=fast||process.argv.includes('--identity-leases');
 if(process.argv.includes('--capture-ordering')||process.argv.includes('--captured-api')||leases) {
  await sql.unsafe('create role anon;create role authenticated;create role service_role bypassrls;');
  console.log(JSON.stringify({captureOrdering:await testZamilCaptureOrdering({sql,order,writer})}));
  if(process.argv.includes('--captured-api')||leases)console.log(JSON.stringify({capturedApi:await testZamilCapturedApi(sql)}));
  if(leases)console.log(JSON.stringify({identityLeases:await testZamilIdentityLeases(sql)}));
  if(fast)console.log(JSON.stringify({fastUnchanged:await testZamilFastUnchanged({sql,order,writer})}));
  if(closureLock)console.log(JSON.stringify({closureLock:await testZamilClosureLock(sql)}));
 }
 console.log(JSON.stringify({ok:true,realPostgres:true,rows:60,failedFirstRowIsolated:true,laterHistorySaved:true,terminalAndPlanningPreserved:true,replayIdempotent:true,staleConsumerFenced:true,noopRowsTakeNoTableLock:true,newMessageStillWritten:true,oldClosedHistoryNotRewritten:true}));
} finally {
 if(sql)await sql.end({timeout:5});
 if(started)run('pg_ctl',['-D',path.join(dir,'data'),'-m','immediate','-w','stop']);
 rmSync(dir,{recursive:true,force:true});
}
