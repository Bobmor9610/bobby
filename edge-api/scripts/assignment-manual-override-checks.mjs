import assert from 'node:assert/strict';

export async function runManualOverrideChecks({sql, asService, value, concurrent}) {
  sql(`create table if not exists public.user_workspace_roles(user_id bigint,role text); grant select on public.user_workspace_roles to service_role; update public.assignment_policy_state set write_guard_enabled=false;
    update public.technicians set status='available',coverage_json='["dammam"]',notes='' where id=10;
    insert into public.users(id,role,status) values(901,'operations_manager','active'),(902,'customer_service','active');
    insert into public.service_orders(id,city,city_code,scheduled_date,ac_count) values(99001,'Dammam','dammam','2030-01-01',500);
    update public.assignment_policy_state set write_guard_enabled=true;`);
  const assign = (actor, reason, expected='null', target='10') => asService(`select public.apply_manual_order_assignment(99001,${expected},${target},'${JSON.stringify({reason,source:'manual'})}'::jsonb,'{"id":${actor},"role":"operations_manager"}');`);
  assert.throws(() => assign(901,''), /MANUAL_ASSIGNMENT_REASON_REQUIRED/);
  assert.throws(() => assign(902,'An authorized operational exception'), /MANUAL_ASSIGNMENT_ACTOR_FORBIDDEN/);
  const result=JSON.parse(assign(901,'An authorized operational exception'));
  assert.equal(result.outcome,'updated');
  assert.equal(sql('select technician_id from public.service_orders where id=99001;'),'10');
  assert.equal(sql("select audit_log_json->-1->>'reason' from public.service_orders where id=99001;"),'An authorized operational exception');
  assert.equal(JSON.parse(assign(901,'Stale request must not overwrite')).outcome,'state_changed');
  assert.equal(JSON.parse(assign(901,'Return this order to the queue','10','null')).outcome,'updated');
  assert.throws(() => asService('update public.service_orders set technician_id=10 where id=99001;'), /ASSIGNMENT_POLICY_REQUIRES_REVIEW/);
  // People move existing work freely: the guard governs who receives work, not when it happens.
  assert.equal(JSON.parse(assign(901,'Assigned before the policy lapsed')).outcome,'updated');
  asService("update public.service_orders set scheduled_date='2031-02-02' where id=99001;");
  assert.equal(sql("select scheduled_date from public.service_orders where id=99001;"),'2031-02-02');
  // The move still may not leave facts that block capacity checks for the whole team.
  assert.throws(() => asService('update public.service_orders set ac_count=0 where id=99001;'), /INVALID_ASSIGNMENT_FACTS/);
  asService("update public.service_orders set scheduled_date='2030-01-01' where id=99001;");
  assert.equal(JSON.parse(assign(901,'Return this order to the queue again','10','null')).outcome,'updated');
  // Manual load remains charged: an automatic/legacy writer cannot use a full manager.
  sql(`insert into public.assignment_area_policies(policy_key,city_code,valid_from,valid_to,enabled,strategy)
    values('manual-check','dammam','2030-01-01','2030-01-01',true,'priority');
    insert into public.assignment_area_managers(policy_key,manager_id,enabled,daily_orders,daily_devices,priority)
    values('manual-check',10,true,1,1,0);
    update public.assignment_manager_limits set daily_orders=1,daily_devices=1 where manager_id=10;`);
  assert.equal(JSON.parse(assign(901,'Intentional manual capacity exception')).outcome,'updated');
  asService("insert into public.service_orders(id,city,scheduled_date) values(99002,'Dammam','2030-01-01');");
  assert.throws(()=>asService('update public.service_orders set technician_id=10 where id=99002;'), /DAILY_(ORDER|DEVICE)_LIMIT/);
  // The owner control command keeps its authority/version/confirmation contract while allowing manual exceptions.
  sql(`create table public.system_authority_grants(user_id bigint,authority text,revoked_at timestamptz);
    insert into public.system_authority_grants values(1,'system_owner',null);
    grant select on public.system_authority_grants to service_role;
    alter table public.service_orders add column order_source_code text default '',add column source text default '',
      add column closure_policy text default 'manual',add column external_order_id text default '';
    create table public.service_order_control_events(id bigint generated always as identity primary key,order_id bigint,order_reference text,
      actor_user_id bigint,action text,order_domain text,reason text,expected_version bigint,resulting_version bigint,before_json jsonb,after_json jsonb,request_metadata jsonb);
    grant insert,select on public.service_order_control_events to service_role;
    grant usage,select on sequence public.service_order_control_events_id_seq to service_role;`);
  const ownerCommand=(version)=>value(`select public.apply_system_owner_order_command(99002,'order.assign',${version},1,'Owner manual capacity exception','TEST','{"technicianId":10}');`);
  const ownerVersion=sql('select control_version from public.service_orders where id=99002;');
  assert.equal(ownerCommand(ownerVersion).outcome,'updated');
  assert.equal(ownerCommand(ownerVersion).outcome,'version_conflict');
  assert.equal(sql("select count(*) from public.service_order_control_events where order_id=99002 and reason='Owner manual capacity exception';"),'1');
  asService("update public.technicians set status='inactive' where id=10;");
  assert.throws(()=>assign(901,'Inactive managers remain forbidden','10'),/MANAGER_INELIGIBLE/);
  asService("update public.technicians set status='available' where id=10;");
  // Holding an ordinary import lock must yield a prompt retryable conflict, not a statement timeout.
  let ready;const barrier=new Promise(resolve=>{ready=resolve;});
  const held=concurrent("begin;lock table public.service_orders in row exclusive mode;select 'READY';select pg_sleep(0.5);select '{}';commit;",ready);
  await barrier;
  assert.throws(()=>assign(901,'Retry after the competing writer','10','null'),/ASSIGNMENT_WRITE_BUSY/);
  await held;
  assert.equal(JSON.parse(assign(901,'Retry after the competing writer','10','null')).outcome,'updated');
  // Empty review pages commit while an importer holds its order-table lock.
  sql("update public.assignment_settings set settings_json=(settings_json::jsonb||'{\"enabled\":true,\"runOnNewOrders\":true,\"automationIntervalMinutes\":5}')::text;update public.assignment_automation_runs set completed_at=clock_timestamp()-interval '10 minutes' where status='completed';");
  const identity=value('select public.read_assignment_automation_identity();').version;
  const run=value(`select public.claim_assignment_automation_wake('interval',${identity});`);
  assert.equal(run.outcome,'claimed');
  const policy=value('select public.read_assignment_policy_snapshot();').version;
  const page=value(`select public.prepare_assignment_automation_run_page('${run.runId}','${run.leaseToken}',${policy},'[]','[]','[]',false);`);
  let reviewReady;const reviewBarrier=new Promise(resolve=>{reviewReady=resolve;});
  const importLock=concurrent("begin;lock table public.service_orders in row exclusive mode;select 'READY';select pg_sleep(1);select '{}';commit;",reviewReady);
  await reviewBarrier;
  const resultPage=value(`set lock_timeout='200ms';select public.commit_assignment_automation_run_page('${run.runId}','${run.leaseToken}','${page.pageId}');`);
  assert.equal(resultPage.outcome,'committed');
  await importLock;
  assert.deepEqual(value(`select public.commit_assignment_automation_run_page('${run.runId}','${run.leaseToken}','${page.pageId}');`),resultPage);
  // Turning automatic enforcement off must not remove manual target validation.
  sql("update public.assignment_policy_state set write_guard_enabled=false;update public.assignment_settings set settings_json=(settings_json::jsonb||'{\"enabled\":false}')::text;update public.technicians set status='inactive' where id=10;");
  assert.throws(()=>assign(901,'Inactive target with automation off'),/MANAGER_INELIGIBLE/);
  sql("update public.technicians set status='available' where id=10;");
  assert.equal(JSON.parse(assign(901,'Manual assignment with automation off')).outcome,'updated');
  console.log('PASS: reasoned manual assignment outside automatic scope, actor validation, audit, stale write, unassignment and unchanged legacy guard.');
}
