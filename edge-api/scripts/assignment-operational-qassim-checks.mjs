import assert from 'node:assert/strict';

// The parent owns a disposable local PostgreSQL database; no remote connection.
export function runOperationalQassimChecks({ sql, asService, value, migration }) {
 const literal=v=>"'"+String(v).replaceAll("'","''")+"'";
 let checks=0;const check=(name,fn)=>{fn();checks++;console.log('PASS '+name);};
 sql(`update public.assignment_policy_state set write_guard_enabled=false;
 update public.users set status='active' where id in(1,2);
 insert into public.operational_cities(code,is_active,name_ar,name_en) values('qassim',true,'القصيم','Qassim'),('buraidah',true,'بريدة','Buraidah');
 insert into public.service_orders(id,city,scheduled_date) values(220001,'QAS',(clock_timestamp() at time zone 'Asia/Riyadh')::date);`);
 check('reproduces the historical Qassim exclusion without guessing Buraidah',()=>assert.equal(asService("select public.resolve_order_city_code('Qassim') is null;"),'t'));
 const before=sql('select version||\':\'||write_guard_enabled from public.assignment_policy_state;');
 sql(migration);
 check('QAS Qassim and Buraidah resolve to distinct active catalog identities',()=>{
  for(const [label,code] of [['QAS','qassim'],[' qas ','qassim'],['Qassim','qassim'],['القصيم','qassim'],['بريدة','buraidah'],['Buraydah','buraidah']])assert.equal(asService(`select public.resolve_order_city_code(${literal(label)});`),code);
 });
 check('forward migration does not activate policies or repair existing orders',()=>{
  assert.equal(sql('select version||\':\'||write_guard_enabled from public.assignment_policy_state;'),before);
  assert.equal(sql('select city_code is null from public.service_orders where id=220001;'),'t');
 });
 check('explicit version-checked historical QAS repair succeeds with guard closed',()=>{
  const item=[{orderId:220001,expectedVersion:0,expectedCity:'QAS',expectedCityCode:null,targetCityCode:'qassim'}];
  assert.equal(value(`select public.repair_service_order_city_codes(1,'cccccccc-cccc-4ccc-8ccc-cccccccccccc','synthetic QAS repair',${literal(JSON.stringify(item))});`).repairedCount,1);
 });
 check('new source labels persist internal codes without an Excel or caller city code',()=>{
  assert.equal(asService("insert into public.service_orders(id,city,scheduled_date,ac_count) values(220002,'QAS',(clock_timestamp() at time zone 'Asia/Riyadh')::date,2) returning city_code;"),'qassim');
  assert.equal(asService("insert into public.service_orders(id,city,scheduled_date,ac_count) values(220003,'بريدة',(clock_timestamp() at time zone 'Asia/Riyadh')::date,1) returning city_code;"),'buraidah');
 });
 sql(`update public.service_orders set status='canceled' where id not in(220001,220002,220003);
 update public.assignment_area_policies set enabled=false;
 insert into public.assignment_area_policies(policy_key,city_code,valid_from,valid_to,enabled,strategy,excel_mode,unmatched_action)
 values('qassim-operational','qassim',(clock_timestamp() at time zone 'Asia/Riyadh')::date,(clock_timestamp() at time zone 'Asia/Riyadh')::date,true,'priority','disabled','review');
 update public.technicians set status='available',coverage_json='["qassim","buraidah"]',notes='' where id=10;
 update public.assignment_manager_limits set daily_orders=2,daily_devices=3 where manager_id=10;
 insert into public.assignment_area_managers values('qassim-operational',10,true,2,3,1);
 update public.assignment_settings set settings_json='{"enabled":true}';`);
 value("select public.set_assignment_write_guard(1,(select version from public.assignment_policy_state),true,'synthetic operational city readiness');");
 const preview=id=>{const fingerprint=value('select public.read_assignment_manager_facts();').find(x=>x.id===10).contextFingerprint;
  const assignment=[{orderId:id,managerId:10,policyKey:'qassim-operational',expectedOrderVersion:Number(sql(`select control_version from public.service_orders where id=${id};`)),expectedFactsFingerprint:fingerprint}];
  return value(`select public.create_assignment_policy_preview(1,(select version from public.assignment_policy_state),${literal(JSON.stringify(assignment))});`);};
 check('real atomic preview commit accepts configured operational Qassim',()=>{
  const p=preview(220002);assert.equal(value(`select public.commit_assignment_policy_preview(1,'${p.previewId}','qassim-test-commit');`).outcome,'committed');
  assert.equal(sql('select technician_id from public.service_orders where id=220002;'),'10');
 });
 check('normal statement-level guard accepts last Qassim device and preserves hard limits',()=>{
  asService('update public.service_orders set ac_count=1,technician_id=10 where id=220001;');
  assert.throws(()=>asService("insert into public.service_orders(id,city,scheduled_date,technician_id) values(220004,'QAS',(clock_timestamp() at time zone 'Asia/Riyadh')::date,10);"),e=>/DAILY_(ORDER|DEVICE)_LIMIT/.test(String(e.stderr||e.message)));
  assert.equal(sql('select count(*) from public.service_orders where id=220004;'),'0');
 });
 check('known Buraidah still requires its own enabled policy',()=>{
  assert.throws(()=>asService('update public.service_orders set technician_id=10 where id=220003;'),e=>/ASSIGNMENT_POLICY_REQUIRES_REVIEW/.test(String(e.stderr||e.message)));
 });
 check('new operational city logic remains backend-only and security invoker',()=>{
  for(const signature of ['resolve_order_city_code(text)','assignment_guard_check_changes(jsonb,jsonb)','commit_assignment_policy_preview_core(bigint,uuid,text,uuid,uuid)']){
   for(const role of ['anon','authenticated'])assert.equal(sql(`select has_function_privilege('${role}','public.${signature}','execute');`),'f');
   assert.equal(sql(`select prosecdef from pg_proc where oid='public.${signature}'::regprocedure;`),'f');
  }
 });
 sql('update public.assignment_policy_state set write_guard_enabled=false;update public.operational_cities set is_active=false where code=\'qassim\';');
 check('inactive Qassim is not implicitly activated by its QAS alias',()=>assert.equal(asService("select public.resolve_order_city_code('QAS') is null;"),'t'));
 console.log(JSON.stringify({operationalQassimChecks:checks,realPostgres:true,remote:false}));
}
