import assert from 'node:assert/strict';

// Runs only in the disposable synthetic PostgreSQL database owned by the parent harness.
export async function runAssignmentAutomationIdentityChecks({sql,asService,value,concurrent}) {
  const identity=()=>value('select public.read_assignment_automation_identity();');
  const configure=(version,userId,enabled=true)=>value(`select public.set_assignment_automation_identity(1,${version},${userId},${enabled},clock_timestamp()+interval '1 hour','synthetic delegation');`);
  const makePreview=(orderId,version)=>{
    const policy=value('select public.read_assignment_policy_snapshot();').version;
    const facts=value('select public.read_assignment_manager_facts();').find(m=>m.id===10).contextFingerprint;
    return value(`select public.create_assignment_automation_preview(${version},${policy},'[{"orderId":${orderId},"managerId":10,"policyKey":"dammam","expectedOrderVersion":0,"expectedFactsFingerprint":"${facts}"}]');`);
  };
  const commit=(id,key)=>value(`select public.commit_assignment_automation_preview('${id}','${key}');`);
  assert.equal(identity().outcome,'unconfigured');
  sql("insert into public.users(id,role,status) values(50,'operations_manager','active'),(51,'operations_manager','active');");
  assert.throws(()=>asService("select public.set_assignment_automation_identity(50,0,50,true,clock_timestamp()+interval '1 hour','denied');"),/Automation administration denied/);
  assert.throws(()=>asService("select public.set_assignment_automation_identity(1,0,2,true,clock_timestamp()+interval '1 hour','invalid role');"),/Automation principal unavailable/);
  assert.throws(()=>asService("select public.set_assignment_automation_identity(1,0,50,true,clock_timestamp()-interval '1 hour','expired');"),/Invalid automation expiry/);
  assert.equal(sql('select count(*) from public.assignment_automation_identity_events;'),'0');
  assert.equal(configure(0,50).version,1);
  assert.equal(configure(0,51).outcome,'conflict');
  assert.equal(sql('select count(*) from public.assignment_automation_identity_events;'),'1');
  assert.equal(sql("select bool_and(relrowsecurity) from pg_class where oid in('public.assignment_automation_identity'::regclass,'public.assignment_automation_identity_events'::regclass);"),'t');
  assert.equal(identity().userId,50);assert.equal(identity().role,'operations_manager');
  assert.equal(sql("select has_function_privilege('authenticated','public.create_assignment_automation_preview(integer,integer,jsonb)','execute');"),'f');
  assert.equal(sql("select has_table_privilege('anon','public.assignment_automation_identity','select');"),'f');
  assert.throws(()=>sql('update public.assignment_automation_identity_events set reason=reason;'),/Automation history is immutable/);
  sql("update public.assignment_area_managers set daily_orders=100,daily_devices=100 where manager_id=10;update public.assignment_manager_limits set daily_orders=100,daily_devices=100 where manager_id=10;");
  asService("insert into public.service_orders(id,scheduled_date,city_code) values(501,'2026-11-01','dammam'),(502,'2026-11-01','dammam');");
  const guardVersion=value('select public.read_assignment_policy_snapshot();').version;
  assert.equal(value(`select public.set_assignment_write_guard(1,${guardVersion},true,'synthetic automation guard');`).outcome,'saved');
  const plan=makePreview(501,1);assert.equal(plan.outcome,'created');
  assert.equal(sql(`select automation_identity_version from public.assignment_policy_previews where id='${plan.previewId}';`),'1');
  assert.equal(sql(`select actor_user_id from public.assignment_policy_previews where id='${plan.previewId}';`),'50');
  assert.equal(configure(1,50,false).version,2);
  // Standard/manual commit cannot bypass revocation on an automation-owned preview.
  const revoked=value(`select public.commit_assignment_policy_preview(50,'${plan.previewId}','revoked-generic');`);
  assert.equal(revoked.reason,'AUTOMATION_IDENTITY_STALE');
  assert.equal(commit(plan.previewId,'revoked-wrapper').reason,'AUTOMATION_IDENTITY_STALE');
  assert.equal(sql('select technician_id is null from public.service_orders where id=501;'),'t');
  assert.equal(makePreview(502,1).reason,'AUTOMATION_IDENTITY_STALE');
  assert.equal(configure(2,50).version,3);
  const inactive=makePreview(501,3);sql("update public.users set status='inactive' where id=50;");
  assert.equal(identity().outcome,'unavailable');
  assert.throws(()=>commit(inactive.previewId,'inactive'),/Assignment access denied/);
  sql("update public.users set status='active' where id=50;update public.assignment_automation_identity set expires_at=clock_timestamp()-interval '1 second';");
  assert.equal(commit(inactive.previewId,'expired').reason,'AUTOMATION_IDENTITY_UNAVAILABLE');
  assert.equal(configure(3,50).version,4);
  const accepted=makePreview(501,4);assert.equal(commit(accepted.previewId,'accepted').outcome,'committed');
  assert.equal(sql("select actor_user_id from public.audit_logs where target_id='501' order by id desc limit 1;"),'50');
  const execution=value("select metadata_json from public.audit_logs where target_id='501' order by id desc limit 1;");
  assert.equal(execution.executionSource,'scheduled_automation');assert.equal(execution.automationIdentityVersion,4);

  const count=sql('select count(*) from public.audit_logs;');
  assert.equal(configure(4,50,false).version,5);
  assert.equal(commit(accepted.previewId,'accepted').outcome,'committed');
  assert.equal(sql('select count(*) from public.audit_logs;'),count);
  assert.equal(configure(5,50).version,6);
  const changed=makePreview(502,6);assert.equal(configure(6,51).version,7);
  assert.equal(commit(changed.previewId,'changed-principal').reason,'AUTOMATION_IDENTITY_STALE');
  // A normal human preview is not an automation authorization token.
  const policy=value('select public.read_assignment_policy_snapshot();').version;
  const facts=value('select public.read_assignment_manager_facts();').find(m=>m.id===10).contextFingerprint;
  const human=value(`select public.create_assignment_policy_preview(51,${policy},'[{"orderId":502,"managerId":10,"policyKey":"dammam","expectedOrderVersion":0,"expectedFactsFingerprint":"${facts}"}]');`);
  assert.equal(commit(human.previewId,'human-rejected').reason,'AUTOMATION_PREVIEW_REQUIRED');
  const beforeRace=sql('select count(*) from public.assignment_policy_previews;');
  let signal;const ready=new Promise(resolve=>{signal=resolve;});
  const revocation=concurrent("begin;set role service_role;select public.set_assignment_automation_identity(1,7,51,false,clock_timestamp()+interval '1 hour','concurrent revoke');select 'READY';select pg_sleep(0.3);commit;",signal);
  await ready;
  const raced=makePreview(502,7);
  await revocation;
  assert.equal(raced.reason,'AUTOMATION_IDENTITY_STALE');
  assert.equal(sql('select count(*) from public.assignment_policy_previews;'),beforeRace);
  assert.equal(sql('select count(*) from public.assignment_automation_identity_events;'),'8');

}
