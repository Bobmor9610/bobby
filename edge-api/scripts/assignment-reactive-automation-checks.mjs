import assert from 'node:assert/strict';
// Called only by the parent-owned disposable PostgreSQL harness.
export function runReactiveAutomationChecks({sql,asService,value,migration,recoveryMigration}) {
 sql(migration);
 sql(recoveryMigration);
 sql(`update public.assignment_policy_state set write_guard_enabled=false;
 update public.users set status='active' where id in(1,2,50);
 update public.assignment_automation_runs set status='failed',lease_token=null,lease_expires_at=null where status='active';
 update public.assignment_automation_run_state set run_id=null;
 update public.service_orders set status='canceled';
 update public.assignment_policy_state set write_guard_enabled=true;
 update public.assignment_settings set settings_json='{"enabled":true,"executionMode":"vps_automatic","runOnNewOrders":true,"dateRange":"today","automationIntervalMinutes":5}';`);
 const version=value('select public.read_assignment_automation_identity();').version;
 const identity=value(`select public.set_assignment_automation_identity(1,${version},50,true,clock_timestamp()+interval '1 hour','reactive synthetic identity');`).version;
 const oldRunCount=sql('select count(*) from public.assignment_automation_runs;');
 assert.throws(()=>asService(`select public.claim_assignment_automation_wake('new_orders',${identity-1});`),e=>/AUTOMATION_IDENTITY_STALE/.test(String(e.stderr||e.message)));
 assert.equal(sql('select count(*) from public.assignment_automation_runs;'),oldRunCount,'stale wake rolls back a new claim');
 let r=value(`select public.claim_assignment_automation_wake('new_orders',${identity});`);assert.equal(r.outcome,'claimed');assert.equal(r.identityVersion,identity);
 let p=value(`select public.prepare_assignment_automation_run_page('${r.runId}','${r.leaseToken}',${value('select public.read_assignment_policy_snapshot();').version},'[]','[]','[]',false);`);assert.equal(p.outcome,'prepared');
 const effects=()=>sql('select (select count(*) from public.audit_logs)||\':\'||(select count(*) from public.assignment_push_outbox);');const before=effects();
 sql(`update public.assignment_settings set settings_json=(settings_json::jsonb||'{"runOnNewOrders":false}')::text;`);
 const denied=value(`select public.commit_assignment_automation_run_page('${r.runId}','${r.leaseToken}','${p.pageId}');`);assert.equal(denied.reason,'NEW_ORDERS_DISABLED');assert.equal(effects(),before);
 const stopped=value(`select public.claim_assignment_automation_wake('interval',${identity});`);assert.equal(stopped.reason,'NEW_ORDERS_DISABLED');
 assert.equal(sql(`select status from public.assignment_automation_runs where id='${r.runId}';`),'failed');
 sql(`update public.assignment_automation_runs set completed_at=clock_timestamp()-interval '6 minutes' where id='${r.runId}';`);
 r=value(`select public.claim_assignment_automation_wake('interval',${identity});`);assert.equal(r.outcome,'claimed','periodic recovery remains available while intake is disabled');
 p=value(`select public.prepare_assignment_automation_run_page('${r.runId}','${r.leaseToken}',${value('select public.read_assignment_policy_snapshot();').version},'[]','[]','[]',false);`);assert.equal(p.outcome,'prepared');
 assert.equal(value(`select public.commit_assignment_automation_run_page('${r.runId}','${r.leaseToken}','${p.pageId}');`).outcome,'committed');
 const [wake]=JSON.parse(sql(`select json_agg(json_build_object('definer',prosecdef,'anon',has_function_privilege('anon',oid,'execute'),'authenticated',has_function_privilege('authenticated',oid,'execute'))) from pg_proc where oid='public.claim_assignment_automation_wake(text,integer)'::regprocedure;`));assert.deepEqual(wake,{definer:false,anon:false,authenticated:false});
 console.log(JSON.stringify({reactiveAutomationChecks:7,realPostgres:true,remote:false}));
}
