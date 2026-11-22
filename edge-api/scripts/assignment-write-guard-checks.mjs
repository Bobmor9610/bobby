import assert from 'node:assert/strict';
import { persistImportRow } from '../src/services/assignmentImportPersistence.js';
import { createServiceOrdersService } from '../src/services/ordersService.js';

// Invoked only inside the disposable synthetic DB owned by test-assignment-atomic-commit.mjs.
export async function runAssignmentWriteGuardChecks({sql,asService,value,concurrent,commit,workflow,env,request}) {
  const rejected=(statement,reason)=>assert.throws(()=>asService(statement),new RegExp(reason));
  sql(`insert into public.users(id,role,status) values(3,'technician','active');
    insert into public.technicians(id,user_id,team_role,manager_technician_id) values(20,3,'member',10);
    insert into public.service_orders(id,scheduled_date,city_code) select n,'2026-11-01','dammam' from generate_series(201,240) n;
    update public.assignment_area_managers set daily_orders=2,daily_devices=3;
    update public.assignment_manager_limits set daily_orders=2,daily_devices=3;`);
  assert.equal(value('select public.read_assignment_policy_snapshot();').writeGuardEnabled,false);
  asService('update public.service_orders set technician_id=10 where id in(201,202,203);');
  asService('update public.service_orders set technician_id=null where id in(201,202,203);');
  const current=value('select public.read_assignment_policy_snapshot();').version;
  rejected(`select public.set_assignment_write_guard(2,${current},true,'denied');`,'Guard administration denied');
  assert.equal(value(`select public.set_assignment_write_guard(1,${current-1},true,'stale');`).outcome,'conflict');
  sql('update public.service_orders set technician_id=10,scheduled_date=null where id=201;');
  assert.equal(value(`select public.set_assignment_write_guard(1,${current},true,'invalid activation');`).reason,'CAPACITY_RECONCILIATION_REQUIRED');
  sql("update public.service_orders set technician_id=null,scheduled_date='2026-11-01' where id=201;");
  // A snapshot taken while disabled must not bypass activation committed before its write.
  let activationReady;const activationBarrier=new Promise((resolve)=>{activationReady=resolve;});
  const oldSnapshot=concurrent("begin isolation level repeatable read;set role service_role;select count(*) from public.assignment_policy_state;select 'READY';select pg_sleep(0.3);update public.service_orders set technician_id=10 where id=201;select '{\"outcome\":\"bypass\"}';commit;",activationReady);
  await activationBarrier;
  assert.equal(value(`select public.set_assignment_write_guard(1,${current},true,'synthetic guard activation');`).outcome,'saved');
  await assert.rejects(oldSnapshot,/ASSIGNMENT_SNAPSHOT_STALE/);
  assert.equal(sql('select technician_id is null from public.service_orders where id=201;'),'t');
  rejected("begin isolation level repeatable read;update public.service_orders set technician_id=10 where id=201;commit;",'ASSIGNMENT_GUARD_REQUIRES_READ_COMMITTED');
  assert.throws(()=>sql('truncate public.service_orders cascade;'),/ASSIGNMENT_BULK_RESET_REQUIRES_REVIEW/);
  assert.equal(value(`select public.apply_manual_order_assignment(201,null,10,'{}','{"id":1,"role":"admin"}','{}','[]');`).outcome,'updated');
  rejected('update public.service_orders set status=null where id=201;','INVALID_ASSIGNMENT_FACTS');
  asService('update public.service_orders set technician_id=20 where id=202;');
  rejected('update public.service_orders set technician_id=10 where id=203;','DAILY_ORDER_LIMIT');
  const priorAudit=sql('select count(*) from public.audit_logs;');
  rejected(`select public.apply_manual_order_assignment(203,null,10,'{}','{"id":1}','{}','[]');`,'DAILY_ORDER_LIMIT');
  rejected(`select public.apply_auto_assignment_batch('[{"orderId":203,"technicianId":10,"auditEntry":{"type":"assignment","source":"excel_code"},"notification":{"userId":2}}]','[]','{"id":1}','{}');`,'DAILY_ORDER_LIMIT');
  assert.equal(sql('select count(*) from public.audit_logs;'),priorAudit);
  assert.equal(sql('select technician_id is null from public.service_orders where id=203;'),'t');
  // Re-delegation within the same manager/day does not double-count the order.
  asService('update public.service_orders set technician_id=20 where id=201;');
  rejected('update public.service_orders set ac_count=3 where id=201;','DAILY_DEVICE_LIMIT');
  asService('update public.service_orders set ac_count=2 where id=201;');
  asService('update public.service_orders set status=\'completed\' where id=201;');
  rejected('update public.service_orders set technician_id=10 where id=203;','DAILY_ORDER_LIMIT');
  asService('update public.service_orders set status=\'canceled\' where id=202;');
  asService('update public.service_orders set technician_id=10 where id=203;');
  rejected("insert into public.service_orders(id,technician_id,scheduled_date,city_code) values(300,10,'2026-11-01','dammam');",'DAILY_ORDER_LIMIT');
  // Exercise row-review handling with a real rejected PostgreSQL INSERT, then a valid row.
  // psql is the transport here; reproduce the adapter's preserved SQLSTATE explicitly.
  const review = await persistImportRow(async () => {
    try {
      asService("insert into public.service_orders(id,technician_id,scheduled_date,city_code) values(399,10,'2026-11-01','dammam');");
    } catch (error) {
      assert.match(error.message, /DAILY_ORDER_LIMIT/);
      throw Object.assign(new Error('Supabase service_orders read failed: DAILY_ORDER_LIMIT'), {code:'PT409'});
    }
  }, {requestNumber:'SYNTHETIC-399',fileName:'synthetic.csv',importOrderIndex:1});
  assert.equal(review.outcome,'assignment_review');
  assert.equal(review.review.reasonCode,'DAILY_ORDER_LIMIT');
  assert.equal(sql('select count(*) from public.service_orders where id=399;'),'0');
  const following = await persistImportRow(async () => asService("insert into public.service_orders(id,scheduled_date,city_code) values(399,'2026-11-01','dammam');"));
  assert.equal(following.outcome,'saved');
  asService('delete from public.service_orders where id=399;');
  // A reschedule from the other day must respect target-day load.
  rejected("update public.service_orders set scheduled_date='2026-11-01' where id=113;",'DAILY_ORDER_LIMIT');
  // Actual service closure-date path -> real rejected UPDATE -> durable audit INSERT.
  const literal = input => "'" + String(input).replaceAll("'", "''") + "'";
  const providerCalls = [];
  const storedDate = sql('select scheduled_date from public.service_orders where id=113;');
  const closureService = createServiceOrdersService({
    requireRoles:async()=>({sub:'2',role:'technician'}),
    now:()=>new Date('2026-11-01T09:00:00Z'),
    parseJsonArray:input=>Array.isArray(input)?input:JSON.parse(input||'[]'),
    normalizeAuditLogEntries:entries=>entries.filter(Boolean),
    json:(body,status)=>({body,status}),
    requestProvider:async(_env,_path,options)=>{
      providerCalls.push(options.method);
      return {body:{workOrder:{selectedInstallationDate:'2026-11-01'}}};
    },
    getDatabase:()=>({serviceOrders:{
      getById:async()=>({...value('select to_jsonb(o) from public.service_orders o where id=113;'),
        technician_user_id:2,closure_policy:'provider_otp',external_work_order_id:'52216241355'}),
      updateById:async(id,patch)=>{
        try {
          sql(`\\set VERBOSITY verbose
set role service_role;
update public.service_orders set scheduled_date=${literal(patch.scheduled_date)},preferred_date=${literal(patch.preferred_date)},audit_log_json=${literal(JSON.stringify(patch.audit_log_json))} where id=${id};`);
        } catch(error) {
          const detail=String(error.stderr||'').match(/ERROR:\s+([A-Z0-9]{5}): ([A-Z_]+)/);
          if(!detail) throw error;
          throw Object.assign(new Error(`Supabase service_orders read failed: ${detail[2]}`),{code:detail[1]});
        }
      },
    }}),
    writeAuditLog:async(_env,_request,event)=>{
      assert.equal(event.required,true);
      asService(`insert into public.audit_logs(action,target_id,metadata_json) values(${literal(event.action)},${literal(event.targetId)},${literal(JSON.stringify(event.metadata))});`);
    },
  });
  const closureResult=await closureService.requestServiceOrderClosure(new Request('https://synthetic.invalid/closure',{method:'POST'}),'113',{});
  assert.equal(closureResult.status,409);
  assert.equal(closureResult.body.code,'ZAMIL_SCHEDULE_ASSIGNMENT_CONFLICT');
  assert.equal(closureResult.body.reasonCode,'DAILY_ORDER_LIMIT');
  assert.deepEqual(providerCalls,['GET']);
  assert.equal(sql('select scheduled_date from public.service_orders where id=113;'),storedDate);
  const evidence=value("select metadata_json from public.audit_logs where action='zamil_schedule_sync_conflict' and target_id='113' order by id desc limit 1;");
  assert.equal(evidence.proposedScheduledDate,'2026-11-01');
  assert.equal(evidence.localUpdateApplied,false);
  // Clearing all target-day work allows a multi-row operation only when its final load fits.
  asService("update public.service_orders set status='canceled' where id in(201,203);");
  rejected('update public.service_orders set technician_id=10 where id in(204,205,206);','DAILY_ORDER_LIMIT');
  assert.equal(sql('select count(*) from public.service_orders where id in(204,205,206) and technician_id is not null;'),'0');
  asService('update public.service_orders set technician_id=10 where id in(204,205);');
  // Lowered limits do not prevent harmless metadata updates or reductions of existing overload.
  sql('update public.assignment_area_managers set daily_orders=1,daily_devices=1;update public.assignment_manager_limits set daily_orders=1,daily_devices=1;');
  asService("update public.service_orders set request_number='UNCHANGED_LOAD' where id=204;");
  asService("update public.service_orders set technician_id=null where id=205;");
  rejected('update public.service_orders set ac_count=2 where id=204;','DAILY_DEVICE_LIMIT');
  // Hierarchy edits cannot move member work to a different capacity owner behind the guard.
  sql("update public.service_orders set status='pending',technician_id=20 where id=204;");
  rejected('update public.technicians set manager_technician_id=null,team_role=\'manager\' where id=20;','TEAM_REASSIGNMENT_REQUIRES_REVIEW');
  // Per-area limits cannot multiply the global manager limit across cities.
  sql(`insert into public.users(id,role,status) values(4,'technician','active');
    insert into public.technicians(id,user_id,team_role,coverage_json) values(11,4,'manager','["dammam","khobar"]');
    insert into public.operational_cities values('khobar',true);
    insert into public.assignment_manager_limits values(11,1,2);
    insert into public.assignment_area_managers values('dammam',11,true,10,20,2);
    insert into public.assignment_area_policies values('khobar','khobar','','2026-11-01','2026-11-01',true,'balanced','disabled','review');
    insert into public.assignment_area_managers values('khobar',11,true,10,20,0);`);
  asService("insert into public.service_orders(id,technician_id,scheduled_date,city_code) values(301,11,'2026-11-01','dammam');");
  rejected("insert into public.service_orders(id,technician_id,scheduled_date,city_code) values(302,11,'2026-11-01','khobar');",'DAILY_ORDER_LIMIT');
  sql('update public.assignment_manager_limits set daily_orders=10,daily_devices=1 where manager_id=11;');
  rejected("insert into public.service_orders(id,technician_id,scheduled_date,city_code) values(302,11,'2026-11-01','khobar');",'DAILY_DEVICE_LIMIT');
  sql("insert into public.assignment_area_policies values('paused-a','dammam','A','2026-11-01','2026-11-01',false,'balanced','disabled','review');");
  rejected("insert into public.service_orders(id,technician_id,scheduled_date,city_code) values(302,11,'2026-11-01','dammam');",'ASSIGNMENT_POLICY_REQUIRES_REVIEW');
  sql("delete from public.assignment_area_policies where policy_key='paused-a';");
  // Legacy mutation races with a real preview commit on the last remaining target-day slot.
  asService("update public.service_orders set status='canceled' where id=204;");
  const version=value('select public.read_assignment_policy_snapshot();').version;
  const fp=value('select public.read_assignment_manager_facts();')[0].contextFingerprint;
  const preview=value(`select public.create_assignment_policy_preview(1,${version},'[{"orderId":207,"managerId":10,"policyKey":"dammam","expectedOrderVersion":0,"expectedFactsFingerprint":"${fp}"}]');`);
  let readyResolve;const ready=new Promise((resolve)=>{readyResolve=resolve;});
  const first=concurrent(`begin;set role service_role;lock table public.service_orders in share row exclusive mode;select 'READY';select pg_sleep(0.3);select public.commit_assignment_policy_preview(1,'${preview.previewId}','guard-race');commit;`,readyResolve);
  await ready;
  const legacy=concurrent("set role service_role;update public.service_orders set technician_id=10 where id=208;select '{\"outcome\":\"legacy\"}';");
  const results=await Promise.allSettled([first,legacy]);
  assert.equal(results[0].status,'fulfilled');assert.equal(results[0].value.outcome,'committed');
  assert.equal(results[1].status,'rejected');assert.match(results[1].reason.message,/DAILY_ORDER_LIMIT/);
  assert.equal(sql("select count(*) from public.service_orders where id in(207,208) and technician_id is not null;"),'1');
  // Reverse ordering: a legacy writer takes the slot, and commit re-reads its load.
  asService("update public.service_orders set status='canceled' where id=207;");
  const reverse=value(`select public.create_assignment_policy_preview(1,${version},'[{"orderId":209,"managerId":10,"policyKey":"dammam","expectedOrderVersion":0,"expectedFactsFingerprint":"${fp}"}]');`);
  let reverseReady;const barrier=new Promise((resolve)=>{reverseReady=resolve;});
  const oldFirst=concurrent("begin;set role service_role;lock table public.service_orders in share row exclusive mode;select 'READY';select pg_sleep(0.3);update public.service_orders set technician_id=10 where id=208;select '{\"outcome\":\"legacy\"}';commit;",reverseReady);
  await barrier;
  const newSecond=concurrent(`set role service_role;select public.commit_assignment_policy_preview(1,'${reverse.previewId}','guard-reverse');`);
  const reversed=await Promise.all([oldFirst,newSecond]);
  assert.equal(reversed[0].outcome,'legacy');assert.equal(reversed[1].reason,'DAILY_ORDER_LIMIT');
  assert.equal(sql('select technician_id is null from public.service_orders where id=209;'),'t');
  // The real Worker orchestration remains compatible with the guard enabled.
  asService("update public.service_orders set status='canceled' where id=208;");
  const guardedPlan=await workflow.preview(request({dateFrom:'2026-11-01',dateTo:'2026-11-01',afterOrderId:209}),env);
  assert.equal(guardedPlan.status,200);assert.equal(guardedPlan.body.decisions[0].managerId,10);
  const guardedCommit=await workflow.commit(request({previewId:guardedPlan.body.previewId,idempotencyKey:'guarded-workflow'}),env);
  assert.equal(guardedCommit.body.outcome,'committed');
  assert.equal(sql('select technician_id from public.service_orders where id=210;'),'10');
  // Existing automatic action uses the same actual engine -> preview -> atomic commit.
  asService("update public.service_orders set status='canceled' where id=210;");
  const automatic=await workflow.autoAssign(request({dateFrom:'2026-11-01',dateTo:'2026-11-01',afterOrderId:210}),env);
  assert.equal(automatic.status,200);
  assert.equal(automatic.body.mode,'assignment_policy');
  assert.equal(automatic.body.assignedCount,1);
  assert.equal(automatic.body.outcome,'committed');
  assert.equal(sql('select technician_id from public.service_orders where id=211;'),'10');
  assert.equal(sql("select has_function_privilege('anon','public.set_assignment_write_guard(bigint,integer,boolean,text)','execute');"),'f');
  // A missing queue preserves intake unassigned and records recoverable review.
  asService("update public.service_orders set status='canceled' where id=211;");
  const intake=await workflow.assignPersistedOrder(env,{orderId:212,actor:{sub:'1',role:'admin'},source:{kind:'excel',fileName:'synthetic.csv',importOrderIndex:12}});
  assert.equal(intake.action,'review');assert(intake.reasonCodes.includes('AUTOMATION_QUEUE_UNAVAILABLE'));
  assert.equal(sql('select technician_id is null from public.service_orders where id=212;'),'t');
  const recovered=await workflow.autoAssign(request({dateFrom:'2026-11-01',dateTo:'2026-11-01',afterOrderId:211}),env);
  assert.equal(recovered.body.assignedCount,1);
  assert.equal(sql('select technician_id from public.service_orders where id=212;'),'10');
  assert.equal(sql('select technician_id is null from public.service_orders where id=213;'),'t');
  const intakeReview=await workflow.assignPersistedOrder(env,{orderId:213,actor:{sub:'1',role:'admin'},source:{kind:'desktop'}});
  assert.equal(intakeReview.action,'review');assert(intakeReview.reasonCodes.includes('AUTOMATION_QUEUE_UNAVAILABLE'));
  const reviewEvidence=value("select metadata_json from public.audit_logs where action='assignment_intake_review' and target_id='213' order by id desc limit 1;");
  assert.equal(reviewEvidence.sourceSaved,true);
  const unchanged=await workflow.assignPersistedOrder(env,{orderId:212,actor:{sub:'1',role:'admin'}});
  assert.equal(unchanged.action,'skipped');
  // Disabling the guard closes the new commit API at the database even if HTTP flags are mis-set.
  const v=value('select public.read_assignment_policy_snapshot();').version;
  value(`select public.set_assignment_write_guard(1,${v},false,'synthetic guard disable');`);
  assert.equal(commit(preview.previewId,'guard-disabled').reason,'ASSIGNMENT_WRITE_GUARD_DISABLED');
  const disabledHttp=await workflow.commit(request({previewId:reverse.previewId,idempotencyKey:'guard-disabled-http'}),env);
  assert.equal(disabledHttp.status,409);assert.equal(disabledHttp.body.reason,'ASSIGNMENT_WRITE_GUARD_DISABLED');
  const disabledAutomatic=await workflow.autoAssign(request({dateFrom:'2026-11-01',dateTo:'2026-11-01',afterOrderId:212}),env);
  // Release the synthetic occupied slot so the request reaches commit, not all-review.
  asService("update public.service_orders set status='canceled' where id=212;");
  const attemptedAutomatic=await workflow.autoAssign(request({dateFrom:'2026-11-01',dateTo:'2026-11-01',afterOrderId:212}),env);
  assert.equal(disabledAutomatic.status,200);
  assert.equal(attemptedAutomatic.status,409);
  assert.equal(attemptedAutomatic.body.reason,'ASSIGNMENT_WRITE_GUARD_DISABLED');
  assert.equal(sql('select technician_id is null from public.service_orders where id=213;'),'t');

}
