// Disposable local replay only; metadata output goes to the ignored .superpowers directory.
import {execFileSync} from 'node:child_process';
import {readFileSync,writeFileSync,mkdirSync} from 'node:fs';
import {randomBytes} from 'node:crypto';
mkdirSync('.superpowers/assignment-history-rehearsal',{recursive:true});
const db='assignment_history_'+randomBytes(6).toString('hex');
const docker=(args,input)=>execFileSync('docker',['exec','-i','supabase_db_rentit',...args],{input,encoding:'utf8',stdio:['pipe','pipe','pipe']});
const sql=input=>docker(['psql','-X','-qAt','-U','postgres','-d',db,'-v','ON_ERROR_STOP=1'],input);
try {
 docker(['createdb','-U','postgres',db]);
// Base column types/nullability follow 20260527000000_core_schema_from_d1.sql.
 sql(`create table users(id bigint primary key,email text);
 create table user_workspace_roles(user_id bigint,role text);
 create table service_orders(id bigint primary key,source text,request_number text,status text,preferred_date date,scheduled_date date,address text not null,ac_type text not null);
 create table import_jobs(id text primary key);create table import_job_chunks(job_id text,chunk_index int,processed_at timestamptz);
 create table import_previews(id bigint);create table service_order_photos(id bigint);
 create table technicians(id bigint primary key,status text,coverage_json jsonb not null default '[]'::jsonb);
 create table notifications(id bigint primary key,user_id bigint,is_read boolean);
 create table order_source_connections(source_id text primary key);
 create table projects(id bigint primary key);create table project_sites(project_id bigint,id bigint,unique(project_id,id));
 create table complaint_cases(id bigint primary key);
 `);
 // Preserve the predecessor ACL established by 20260820074429; CREATE OR REPLACE retains it.
 sql(`create function public.assign_project_sites_to_team(bigint,bigint,jsonb,bigint,jsonb) returns jsonb language sql as 'select null::jsonb'; revoke all on function public.assign_project_sites_to_team(bigint,bigint,jsonb,bigint,jsonb) from public,anon,authenticated; grant execute on function public.assign_project_sites_to_team(bigint,bigint,jsonb,bigint,jsonb) to service_role;`);
 for (const name of ['20260704040610_align_legacy_service_orders_customer_service','20260704080000_harden_supabase_runtime_compat','20260715214748_zamil_sync_observability','20260919233514_school_customer_submissions_and_scheduled_tasks']) {
  sql('set check_function_bodies=false;\n'+readFileSync('supabase/migrations/'+name+'.sql','utf8'));
 }
 const contract=JSON.parse(sql(readFileSync('scripts/sql/inspect-legacy-migration-contract.sql','utf8')));
 writeFileSync('.superpowers/assignment-history-rehearsal/expected-contract.json',JSON.stringify(contract,null,2)+'\n');
 console.log('PASS: four complete historical migrations replayed locally; contract captured');
} finally {docker(['dropdb','-U','postgres','--if-exists','--force',db]);}
