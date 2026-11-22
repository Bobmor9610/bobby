import assert from 'node:assert/strict';

// Parent harness owns a random disposable database in supabase_db_rentit only.
export async function runAssignmentAutomationRunChecks({sql,asService,value,concurrent}) {
 const q=v=>"'"+String(v).replaceAll("'","''")+"'";
 const claim=()=>value("select public.claim_assignment_automation_run('interval');");
 const release=(r,reason='RETRY')=>value(`select public.release_assignment_automation_run('${r.runId}','${r.leaseToken}',${q(reason)});`);
 const policy=()=>value('select public.read_assignment_policy_snapshot();').version;
 const prepare=(r,ids,assignments=[],more=false)=>value(`select public.prepare_assignment_automation_run_page('${r.runId}','${r.leaseToken}',${policy()},${q(JSON.stringify(ids))},${q(JSON.stringify(assignments))},${q(JSON.stringify(ids.map(id=>({orderId:id,action:assignments.some(a=>a.orderId===id)?'assign':'review',managerId:assignments.find(a=>a.orderId===id)?.managerId??null,reasonCodes:['NEEDS_REVIEW'],rawNotes:'must not persist'}))))},${more});`);
 const commit=(r,p)=>value(`select public.commit_assignment_automation_run_page('${r.runId}','${r.leaseToken}','${p.pageId}');`);
 // Hold the first successful transaction open so the retry observes prepared state,
 // then waits for the same order lock before seeing the committed durable result.
 const duplicateCommit=async(r,p)=>{
   const command=`set role service_role;select public.commit_assignment_automation_run_page('${r.runId}','${r.leaseToken}','${p.pageId}');`;
   const pageCount=Number(sql(`select page_count from public.assignment_automation_runs where id='${r.runId}';`));
   const effects=()=>sql("select (select count(*) from public.audit_logs)||':'||(select count(*) from public.assignment_push_outbox);");
   const before=effects();
   let signal;const ready=new Promise(resolve=>{signal=resolve;});
   const first=concurrent(`begin;${command}select 'READY';select pg_sleep(0.4);commit;`,signal);
   await ready;
   const results=await Promise.all([first,concurrent(command)]);
   assert.equal(results[0].outcome,'committed');
   assert.deepEqual(results[1],results[0]);
   assert.equal(Number(sql(`select page_count from public.assignment_automation_runs where id='${r.runId}';`)),pageCount+1);
   assert.equal(Number(sql(`select after_order_id from public.assignment_automation_runs where id='${r.runId}';`)),results[0].nextAfterOrderId);
   const after=effects();assert.deepEqual(commit(r,p),results[0]);assert.equal(effects(),after);
   if(results[0].assignments.length===0)assert.equal(after,before);
   else {
     const [oldAudit,oldOutbox]=before.split(':').map(Number);const [newAudit,newOutbox]=after.split(':').map(Number);
     assert.equal(newAudit-oldAudit,results[0].assignments.length);assert.equal(newOutbox-oldOutbox,results[0].assignments.length);
   }
   return results[0];
 };
 const expire=r=>sql(`update public.assignment_automation_runs set lease_expires_at=clock_timestamp()-interval '1 second' where id='${r.runId}';`);
 const due=()=>sql("update public.assignment_automation_runs set completed_at=clock_timestamp()-interval '2 days' where status<>'active';");
 assert.equal(claim().reason,'AUTOMATION_DISABLED');
 value("select public.set_assignment_automation_identity(1,8,50,true,clock_timestamp()+interval '1 hour','scheduler synthetic delegation');");
 sql(`update public.assignment_settings set settings_json='{"enabled":true,"executionMode":"vps_automatic","runOnNewOrders":true,"dateRange":"today","automationIntervalMinutes":15}';
 update public.service_orders set status='canceled';
 update public.assignment_area_managers set daily_orders=2000,daily_devices=2000;
 update public.assignment_manager_limits set daily_orders=2000,daily_devices=2000;
 update public.assignment_area_policies set valid_from=(clock_timestamp() at time zone 'Asia/Riyadh')::date,valid_to=(clock_timestamp() at time zone 'Asia/Riyadh')::date+1;
 insert into public.service_orders(id,scheduled_date,city_code) select n,(clock_timestamp() at time zone 'Asia/Riyadh')::date,'dammam' from generate_series(10001,10501) n;`);
 const raced=await Promise.all([concurrent("set role service_role;select public.claim_assignment_automation_run('interval');"),concurrent("set role service_role;select public.claim_assignment_automation_run('interval');")]);
 assert.equal(raced.filter(x=>x.outcome==='claimed').length,1);
 let r=raced.find(x=>x.outcome==='claimed');
 assert.equal(r.actorUserId,50);assert.equal(r.identityVersion,9);assert.equal(r.afterOrderId,0);
 assert.equal(r.dateFrom,sql("select (clock_timestamp() at time zone 'Asia/Riyadh')::date;"));
 assert.equal(claim().reason,'RUN_BUSY');
 const ids=Array.from({length:500},(_,i)=>10001+i);
 assert.throws(()=>prepare(r,[10002,10001]),/ascending/);
 assert.throws(()=>prepare(r,[10001],[],true),/page size/);
 assert.equal(prepare(r,ids,[],false).reason,'RUN_HAS_MORE_STALE');
 const p=prepare(r,ids,[],true);assert.equal(p.outcome,'prepared');assert.equal(p.previewId,null);assert.notEqual(p.pageId,null);
 assert.equal(prepare(r,ids,[],true).reason,'RUN_PAGE_EXISTS');
 assert.equal(sql(`select decisions::text like '%rawNotes%' from public.assignment_automation_run_pages where id='${p.pageId}';`),'f');
 expire(r);assert.equal(commit(r,p).reason,'RUN_LEASE_STALE');const takeover=claim();assert.equal(takeover.runId,r.runId);assert.notEqual(takeover.leaseToken,r.leaseToken);assert.equal(takeover.page.pageId,p.pageId);
 assert.equal(commit(r,p).reason,'RUN_LEASE_STALE');assert.equal(release(r).reason,'RUN_LEASE_STALE');
 r=takeover;const first=await duplicateCommit(r,p);assert.equal(first.completionStatus,'partial');assert.equal(first.nextAfterOrderId,10500);assert.equal(first.reviewCount,500);
 assert.deepEqual(commit(r,p),first);
 r=claim();assert.equal(r.outcome,'claimed');assert.equal(r.afterOrderId,10500);
 const facts=value('select public.read_assignment_manager_facts();').find(m=>m.id===10).contextFingerprint;
 const proposal=[{orderId:10501,managerId:10,policyKey:'dammam',expectedOrderVersion:0,expectedFactsFingerprint:facts}];
 let assigned=prepare(r,[10501],proposal);assert.equal(assigned.outcome,'prepared');
 assert.equal(value(`select public.commit_assignment_policy_preview(50,'${assigned.previewId}','bypass');`).reason,'RUN_LEASE_REQUIRED');
 assert.equal(value(`select public.commit_assignment_automation_preview('${assigned.previewId}','bypass-identity');`).reason,'RUN_LEASE_REQUIRED');
 expire(r);const old=r;r=claim();assert.equal(r.page.previewId,assigned.previewId);assert.equal(commit(old,assigned).reason,'RUN_LEASE_STALE');
 const before=sql('select count(*) from public.audit_logs;');
 const beforeOutbox=sql('select count(*) from public.assignment_push_outbox;');
 const previewCount=sql('select count(*) from public.assignment_policy_previews;');
 assert.equal(prepare(old,[10501],proposal).reason,'RUN_LEASE_STALE');
 assert.equal(sql('select count(*) from public.assignment_policy_previews;'),previewCount);
 sql(`create function public.test_scheduler_failure() returns trigger language plpgsql as $$begin raise exception 'synthetic scheduler failure';end$$;
 create trigger test_scheduler_failure before update on public.assignment_automation_run_pages for each row execute function public.test_scheduler_failure();`);
 assert.throws(()=>commit(r,assigned),/synthetic scheduler failure/);
 assert.equal(sql('select technician_id is null from public.service_orders where id=10501;'),'t');
 assert.equal(sql('select count(*) from public.audit_logs;'),before);
 assert.equal(sql('select count(*) from public.assignment_push_outbox;'),beforeOutbox);
 sql('drop trigger test_scheduler_failure on public.assignment_automation_run_pages;drop function public.test_scheduler_failure();');
 const counts=()=>sql('select (select count(*) from public.audit_logs)||\':\'||(select count(*) from public.assignment_push_outbox);');
 const result=await duplicateCommit(r,assigned);assert.equal(result.outcome,'committed');assert.equal(result.assignments.length,1);assert.equal(result.completionStatus,'complete');assert.equal(result.nextAfterOrderId,10501);
 const count=counts();assert.deepEqual(commit(r,assigned),result);assert.equal(counts(),count);
 const audit=value("select metadata_json from public.audit_logs where target_id='10501' order by id desc limit 1;");assert.equal(audit.automationRunId,r.runId);assert.equal(audit.automationPageId,assigned.pageId);
 assert.equal(claim().reason,'CADENCE_NOT_DUE');assert.equal(value("select public.claim_assignment_automation_run('new_orders');").reason,'CADENCE_NOT_DUE');
 sql("update public.service_orders set status='canceled' where id between 10001 and 10500;");
 due();r=claim();const empty=prepare(r,[]);assert.equal((await duplicateCommit(r,empty)).scannedCount,0);
 // Expired preview and stale policy conflict never advance the cursor; replanning is allowed.
 sql("insert into public.service_orders(id,scheduled_date,city_code) values(11000,(clock_timestamp() at time zone 'Asia/Riyadh')::date,'dammam');");
 due();r=claim();assigned=prepare(r,[11000],[{...proposal[0],orderId:11000}]);
 sql(`update public.assignment_policy_previews set expires_at=clock_timestamp()-interval '1 second' where id='${assigned.previewId}';`);
 assert.equal(commit(r,assigned).reason,'PREVIEW_EXPIRED');assert.equal(sql(`select after_order_id from public.assignment_automation_runs where id='${r.runId}';`),'0');
 r=claim();assert.equal(r.page,null);assigned=prepare(r,[11000],[{...proposal[0],orderId:11000}]);
 sql('update public.assignment_policy_state set version=version+1;');assert.equal(commit(r,assigned).reason,'POLICY_STALE');
 r=claim();assigned=prepare(r,[11000],[]);sql("update public.assignment_settings set settings_json=jsonb_set(settings_json::jsonb,'{enabled}','false')::text;");
 assert.equal(commit(r,assigned).reason,'AUTOMATION_DISABLED');assert.equal(sql(`select after_order_id from public.assignment_automation_runs where id='${r.runId}';`),'0');
 sql("update public.assignment_settings set settings_json=jsonb_set(settings_json::jsonb,'{enabled}','true')::text;");
 r=claim();assigned=prepare(r,[11000],[]);
 value("select public.set_assignment_automation_identity(1,9,50,false,clock_timestamp()+interval '1 hour','scheduler revoke');");
 assert.equal(commit(r,assigned).reason,'AUTOMATION_IDENTITY_STALE');assert.equal(claim().reason,'AUTOMATION_IDENTITY_STALE');
 assert.equal(sql(`select status from public.assignment_automation_runs where id='${r.runId}';`),'failed');
 value("select public.set_assignment_automation_identity(1,10,50,true,clock_timestamp()+interval '1 hour','scheduler scope checks');");
 sql("update public.assignment_settings set settings_json=jsonb_set(settings_json::jsonb,'{dateRange}','\"custom\"')::text;");
 assert.equal(claim().reason,'UNSUPPORTED_DATE_SCOPE');
 sql("update public.assignment_settings set settings_json=jsonb_set(jsonb_set(settings_json::jsonb,'{dateRange}','\"today_tomorrow\"'),'{runOnNewOrders}','false')::text;");
 assert.equal(value("select public.claim_assignment_automation_run('new_orders');").reason,'NEW_ORDERS_DISABLED');
 due();const scoped=claim();assert.equal(scoped.outcome,'claimed');assert.equal(scoped.dateTo,sql("select (clock_timestamp() at time zone 'Asia/Riyadh')::date+1;"));
 assert.equal(release(scoped).outcome,'released');
 assert.equal(release(scoped).reason,'RUN_LEASE_STALE');
 for(const table of ['assignment_automation_runs','assignment_automation_run_state','assignment_automation_run_pages']) {
 assert.equal(sql(`select relrowsecurity from pg_class where oid='public.${table}'::regclass;`),'t');
 assert.equal(sql(`select has_table_privilege('authenticated','public.${table}','select');`),'f');
 }
 assert.equal(sql("select count(*) from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public' and p.proname in ('claim_assignment_automation_run','prepare_assignment_automation_run_page','commit_assignment_automation_run_page','release_assignment_automation_run','commit_assignment_policy_preview_core','assert_assignment_automation_run','assignment_automation_settings_ready') and (p.prosecdef or has_function_privilege('anon',p.oid,'execute') or has_function_privilege('authenticated',p.oid,'execute'));"),'0');
 assert.throws(()=>asService("select public.claim_assignment_automation_run('custom');"),/Invalid automation trigger/);
 assert.throws(()=>release(r,'raw error message'),/Invalid release reason/);
 console.log('PASS: durable scheduler leases, fencing, 500-row continuation, review journal, atomic cursor rollback and assignment replay, policy/identity/settings rejection, RLS and backend-only grants.');
}
