// Disposable local PostgreSQL only. No remote URL, credentials or production rows.
import {execFileSync,execFile} from 'node:child_process';
import {readFileSync} from 'node:fs';
import {randomBytes,randomUUID} from 'node:crypto';
import assert from 'node:assert/strict';
import {createAssignmentCityResolver,COMPATIBILITY_ALIASES} from '../src/services/assignmentGeographyService.js';
const container='supabase_db_rentit',database=`order_city_test_${randomBytes(6).toString('hex')}`;
const prefix=['exec','-i',container],args=['psql','-X','-qAt','-U','postgres','-d',database,'-v','ON_ERROR_STOP=1'];
const sql=input=>execFileSync('docker',[...prefix,...args],{input,encoding:'utf8',stdio:['pipe','pipe','pipe']}).trim();
const lit=s=>"'"+String(s).replaceAll("'","''")+"'";
const service=input=>sql('set role service_role;'+input);
const value=input=>JSON.parse(service(input));
let passed=0;
function check(name,fn){fn();passed++;console.log('PASS '+name);}
const item=(id,expectedVersion=0)=>({orderId:id,expectedVersion,expectedCity:({1:'Jeddah',2:'Makkah',3:'Riyadh'})[id]||'Jeddah',expectedCityCode:null,targetCityCode:({1:'jeddah',2:'makkah',3:'riyadh'})[id]||'jeddah'});
const command=(items,op=randomUUID(),actor=1)=>`select public.repair_service_order_city_codes(${actor},${lit(op)},'verified synthetic city repair',${lit(JSON.stringify(items))}::jsonb);`;
const fail=(query,pattern)=>{assert.throws(()=>service(query),e=>pattern.test(String(e.stderr||e.message)));};
const parallel=query=>new Promise((resolve,reject)=>{const child=execFile('docker',[...prefix,...args],{encoding:'utf8'},(e,out,err)=>e?reject(Error(err)):resolve(out.trim()));child.stdin.end('set role service_role;'+query);});
try{
 execFileSync('docker',[...prefix,'createdb','-U','postgres',database]);
 sql(`create table public.users(id bigint primary key,role text,status text);
 create table public.operational_cities(code text primary key,name_ar text,name_en text,aliases text[] default '{}',is_active boolean default true);
 create table public.assignment_policy_state(id integer primary key,write_guard_enabled boolean);insert into public.assignment_policy_state values(1,false);
 create table public.service_orders(id bigint primary key,city text,city_code text references public.operational_cities(code),technician_id bigint default 10,scheduled_date date default '2026-11-04',status text default 'assigned',ac_count integer default 2,control_version bigint default 0);
 create function public.test_version() returns trigger language plpgsql as $$begin new.control_version:=old.control_version+1;return new;end$$;
 create trigger trg_bump_service_order_control_version before update on public.service_orders for each row execute function public.test_version();
 create table public.audit_logs(id bigint generated always as identity primary key,event_type text,actor_user_id bigint,actor_role text,target_type text,target_id text,action text,before_json jsonb,after_json jsonb,metadata_json jsonb);
 insert into public.users values(1,'admin','active'),(2,'technician','active'),(3,'admin','inactive'),(4,null,null);
 insert into public.operational_cities(code,name_ar,name_en,aliases) values ('jeddah','جدة','Jeddah','{JED,Shared}'),('makkah','مكة المكرمة','Makkah','{Mecca,Shared}'),('riyadh','الرياض','Riyadh','{}'),('qassim','القصيم','Qassim','{}');
 insert into public.operational_cities values('inactive','مدينة غير نشطة','Inactive','{}',false);
 insert into public.service_orders(id,city) values(1,'Jeddah'),(2,'Makkah'),(3,'Riyadh');
 insert into public.service_orders(id,city) select n,case when n=7 then 'Al-hassa' else 'Jeddah' end from generate_series(4,20) n;
 grant select on public.users,public.operational_cities to service_role;
 grant update on public.users,public.operational_cities to service_role; -- Mirrors backend catalog grants; row/table locks require UPDATE.
 grant select,update on public.assignment_policy_state to service_role;
 grant select,insert,update on public.service_orders to service_role;
 grant select,insert on public.audit_logs to service_role;grant usage,select on sequence public.audit_logs_id_seq to service_role;`);
 check('reproduces legacy missing code',()=>assert.equal(sql('select city_code is null from public.service_orders where id=1;'),'t'));
 sql(readFileSync(new URL('../../supabase/migrations/20261104000100_service_order_canonical_city.sql',import.meta.url),'utf8'));
 const compatibility = COMPATIBILITY_ALIASES;
 for(const code of Object.keys(compatibility)) sql(`insert into public.operational_cities(code,name_en) values(${lit(code)},${lit(code)}) on conflict(code) do nothing;`);
 check('reproduces SQL/JavaScript Al-hassa mismatch before forward fix',()=>{
  assert.equal(value("select jsonb_build_object('code',public.resolve_order_city_code('Al-hassa'));").code,null);
  assert.equal(createAssignmentCityResolver([{code:'ahsa'}]).resolveOrder({city:'Al-hassa'}).cityCode,'ahsa');
 });
 const priorForward=readFileSync(new URL('../../supabase/migrations/20261104000200_assignment_city_resolver_compatibility.sql',import.meta.url),'utf8');
 sql(priorForward);
 const forward=readFileSync(new URL('../../supabase/migrations/20261105210334_assignment_operational_qassim_city.sql',import.meta.url),'utf8');
 // This minimal repair fixture owns no policy-commit tables; the full atomic harness applies the entire migration.
 const resolver=forward.match(/create or replace function public\.resolve_order_city_code[\s\S]*?\$\$;/)?.[0];
 assert(resolver);sql(resolver);
 check('complete compatibility vocabulary cannot drift between SQL and JavaScript',()=>{
  const values=forward.match(/with compatibility\(code,label\) as \(values([\s\S]*?)\n \), labels as \(/)?.[1];
  assert(values,'SQL compatibility vocabulary must be inspectable');
  const sqlAliases=value(`select jsonb_agg(jsonb_build_array(code,label)) from (values ${values}) v(code,label);`);
  const jsAliases=Object.entries(compatibility).flatMap(([code,aliases])=>aliases.map(alias=>[code,alias]));
  const ordered=rows=>rows.map(row=>JSON.stringify(row)).sort();
  assert.deepEqual(ordered(sqlAliases),ordered(jsAliases));
 });
 const compatibilityCatalog=Object.keys(compatibility).map(code=>({code,nameEn:code}));
 for(const [code,aliases] of Object.entries(compatibility)) for(const alias of aliases) {
  check(`SQL/JavaScript alias parity ${alias}`,()=>{
   const spelling='  '+alias.toUpperCase().replaceAll(' ','-')+'  ';
   assert.equal(value(`select to_jsonb(public.resolve_order_city_code(${lit(spelling)}));`),code);
   assert.equal(createAssignmentCityResolver(compatibilityCatalog).resolveOrder({city:spelling}).cityCode,code);
  });
 }
 check('compatibility does not activate inactive cities',()=>{
  sql("update public.operational_cities set is_active=false where code='ahsa';");
  assert.equal(value("select jsonb_build_object('code',public.resolve_order_city_code('Al-hassa'));").code,null);
  assert.equal(createAssignmentCityResolver([{code:'ahsa',isActive:false}]).resolveOrder({city:'Al-hassa'}).action,'review');
  sql("update public.operational_cities set is_active=true where code='ahsa';");
 });
 check('catalog alias conflict stays ambiguous in both resolvers',()=>{
  sql("insert into public.operational_cities(code,name_en,aliases) values('alias_conflict','Other','{al hassa}');");
  assert.equal(value("select jsonb_build_object('code',public.resolve_order_city_code('Al-hassa'));").code,null);
  assert.equal(createAssignmentCityResolver([...compatibilityCatalog,{code:'alias_conflict',aliases:['al hassa']}]).resolveOrder({city:'Al-hassa'}).reasonCode,'CITY_AMBIGUOUS');
  sql("delete from public.operational_cities where code='alias_conflict';");
 });
 check('migration does not backfill live rows',()=>assert.equal(sql('select count(*) from public.service_orders where city_code is null;'),'20'));
 for(const [id,city,code] of [[101,'Jeddah','jeddah'],[102,'مكة المكرمة','makkah'],[103,'Ｒｉｙａｄｈ','riyadh'],[104,'  JED  ','jeddah'],[105,'Shared',null],[106,'Unknown',null],[107,'Inactive',null],[108,'Qassim','qassim'],[109,'',null]]){
  check(`persist city ${id}`,()=>{const row=value(`insert into public.service_orders(id,city) values(${id},${lit(city)}) returning jsonb_build_object('city',city,'code',city_code);`);assert.equal(row.code,code);assert.equal(row.city,city);});
 }
 check('updates derived code with changed label',()=>assert.equal(value("update public.service_orders set city='Makkah' where id=101 returning to_jsonb(city_code);"),'makkah'));
 check('clears stale derived code for unknown label',()=>assert.equal(value("update public.service_orders set city='Unknown' where id=101 returning jsonb_build_object('code',city_code);").code,null));
 check('explicit different code is not silently rewritten',()=>assert.equal(value("insert into public.service_orders(id,city,city_code) values(110,'Jeddah','riyadh') returning to_jsonb(city_code);"),'riyadh'));
 check('explicit conflict remains an assignment review',()=>{const row=value('select to_jsonb(o) from public.service_orders o where id=110;');const resolver=createAssignmentCityResolver([{code:'jeddah',nameEn:'Jeddah'},{code:'riyadh',nameEn:'Riyadh'}]);assert.equal(resolver.resolveOrder(row).reasonCode,'CITY_CODE_CONFLICT');});
 check('status-only update leaves legacy missing code for explicit repair',()=>assert.equal(value("update public.service_orders set status='in_transit' where id=20 returning jsonb_build_object('code',city_code);").code,null));
 const before=value('select jsonb_agg(to_jsonb(o) order by id) from public.service_orders o where id<=3;'),op=randomUUID();
 check('bounded repair succeeds',()=>assert.deepEqual(value(command([item(1),item(2),item(3)],op)),{outcome:'repaired',repairedCount:3}));
 check('only city code/version changed; assignment date/status preserved',()=>{const after=value('select jsonb_agg(to_jsonb(o) order by id) from public.service_orders o where id<=3;');for(let i=0;i<3;i++){const expected={...before[i],city_code:['jeddah','makkah','riyadh'][i],control_version:1};assert.deepEqual(after[i],expected);}});
 check('audit records precise changes and reason',()=>{const a=value("select to_jsonb(a) from public.audit_logs a;");assert.equal(a.actor_user_id,1);assert.equal(a.after_json.orders.length,3);assert.equal(a.before_json.orders[0].cityCode,null);assert.equal(a.metadata_json.reason,'verified synthetic city repair');});
 check('same intent replay does not write twice',()=>{assert.equal(value(command([item(1),item(2),item(3)],op)).outcome,'replayed');assert.equal(service('select count(*) from public.audit_logs;'),'1');assert.equal(service('select control_version from public.service_orders where id=1;'),'1');});
 check('intent collision rejected',()=>fail(command([item(1)],op),/operation conflict/));
 check('stale item rolls back entire batch',()=>{fail(command([item(4),item(5,99)]),/snapshot stale/);assert.equal(service('select city_code is null from public.service_orders where id=4;'),'t');});
 check('mismatched city snapshot rejected',()=>fail(command([{...item(4),expectedCity:'Riyadh'}]),/snapshot stale/));
 check('wrong destination rejected',()=>fail(command([{...item(4),targetCityCode:'makkah'}]),/unique active city/));
 check('nonmissing codes never overwritten',()=>fail(command([{...item(1,1),expectedCityCode:'jeddah'}]),/only fills missing/));
 check('unauthorized/inactive/null-role actors rejected',()=>{for(const actor of [2,3,4])fail(command([item(4)],randomUUID(),actor),/actor forbidden/);});
 check('duplicate and unknown fields rejected',()=>{fail(command([item(4),item(4)]),/Duplicate/);fail(command([{...item(4),technicianId:99}]),/Invalid city repair item/);fail(command([]),/1\.\.500/);fail(command(Array.from({length:501},()=>item(4))),/1\.\.500/);});
 check('guard must be closed',()=>{sql('update public.assignment_policy_state set write_guard_enabled=true;');fail(command([item(4)]),/guard closed/);sql('update public.assignment_policy_state set write_guard_enabled=false;');});
 check('audit failure rolls back city repair',()=>{sql("create function public.test_audit_fail() returns trigger language plpgsql as $$begin raise exception 'synthetic audit failure';end$$;create trigger test_audit_fail before insert on public.audit_logs for each row execute function public.test_audit_fail();");fail(command([item(4)]),/synthetic audit failure/);assert.equal(service('select city_code is null from public.service_orders where id=4;'),'t');sql('drop trigger test_audit_fail on public.audit_logs;drop function public.test_audit_fail();');});
 check('no public RPC execution',()=>{for(const role of ['anon','authenticated'])assert.equal(sql(`select has_function_privilege('${role}','public.repair_service_order_city_codes(bigint,uuid,text,jsonb)','execute');`),'f');});
 const race=await Promise.allSettled([parallel('begin;'+command([item(6)])+'select pg_sleep(0.1);commit;'),parallel('begin;'+command([item(6)])+'commit;')]);
 check('concurrent repair has one winner and one stale reject',()=>{assert.equal(race.filter(r=>r.status==='fulfilled').length,1);assert.equal(service('select control_version from public.service_orders where id=6;'),'1');});
 check('historical Al-hassa is explicitly repairable without changing its label',()=>{
  assert.equal(value(command([{...item(7),expectedCity:'Al-hassa',targetCityCode:'ahsa'}])).outcome,'repaired');
  assert.deepEqual(value('select jsonb_build_object(\'city\',city,\'code\',city_code) from public.service_orders where id=7;'),{city:'Al-hassa',code:'ahsa'});
 });
 console.log(JSON.stringify({passed,realPostgres:true,remote:false}));
}catch(error){console.error(String(error.stderr||error.stack||error));process.exitCode=1;}
finally{execFileSync('docker',[...prefix,'dropdb','-U','postgres','--if-exists','--force',database]);}
