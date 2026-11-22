import { readAssignmentGeographyContext } from './assignmentGeographyService.js';
import { isAssignmentDate } from './assignmentCapacityService.js';
import { previewAssignmentBatch } from './assignmentPolicyEngine.js';
import { buildTechnicianExcelCodeLookup, resolveTechnicianByExcelCode } from './techniciansService.js';

const ROLES = ['admin', 'operations_manager'];
const enabled = (value) => value === 'true';
const result = (body,status) => ({body,status});
function validObject(body, keys) {
  return body && typeof body === 'object' && !Array.isArray(body) && Object.keys(body).every((key) => keys.includes(key));
}

export function createAssignmentPolicyWorkflowService(deps) {
  const { getDatabase, requireRoles, readJson, json, dispatchAssignmentPushOutbox, readImportedTechnicianAssignment, readAssignmentSettings, writeAuditLog, enqueueAssignmentAutomation } = deps;
  async function access(request, env) {
    const actor = await requireRoles(request, env, ROLES);
    const actorId = Number(actor?.sub ?? actor?.id);
    if (!actor || !ROLES.includes(actor.role) || !Number.isSafeInteger(actorId) || actorId <= 0
      || (actor.sub !== undefined && actor.id !== undefined && Number(actor.sub) !== Number(actor.id))) return { response: json({ code: 'ASSIGNMENT_ACCESS_DENIED' },403,request,env) };
    if (!enabled(env.ASSIGNMENT_POLICY_HTTP_ENABLED)) return { response: json({ code: 'ASSIGNMENT_POLICY_HTTP_DISABLED' },503,request,env) };
    const db = getDatabase(env);
    if (!db?.assignmentPolicies) return { response: json({ code: 'ASSIGNMENT_POLICY_STORE_REQUIRED' },503,request,env) };
    return { actorUserId: actorId, db };
  }
  async function planPage(auth, body, persistedRows = null) {
    if (!validObject(body,['dateFrom','dateTo','afterOrderId','cityCode']) || !isAssignmentDate(body.dateFrom)
      || !isAssignmentDate(body.dateTo) || body.dateTo < body.dateFrom
      || (Date.parse(body.dateTo)-Date.parse(body.dateFrom))/86400000 > 30
      || (body.afterOrderId !== undefined && (!Number.isSafeInteger(body.afterOrderId) || body.afterOrderId < 0))
      || (body.cityCode !== undefined && (typeof body.cityCode !== 'string' || !/^[a-z0-9][a-z0-9_:-]{0,63}$/.test(body.cityCode)))) {
      return result({ code: 'INVALID_ASSIGNMENT_SCOPE' },400);
    }
    const store = auth.db.assignmentPolicies;
    const scope = { dateFrom: body.dateFrom, dateTo: body.dateTo, afterOrderId: body.afterOrderId ?? 0, cityCode: body.cityCode || '' };
    const [geography, managers, capacitySnapshot, page] = await Promise.all([
      readAssignmentGeographyContext(auth.db),store.readManagerFacts(),store.readCapacitySnapshot(scope),persistedRows ? {results:persistedRows} : store.listCandidates(scope),
    ]);
    if (!Array.isArray(managers) || !Array.isArray(page?.results)) throw new Error('Assignment policy context is incomplete');
    if (body.cityCode && geography.cityResolver.resolveOrder({cityCode:body.cityCode}).action !== 'resolved') {
      return result({code:'CITY_REQUIRES_REVIEW'},400);
    }
    if (!geography.policySnapshot || !Number.isSafeInteger(geography.policySnapshot.version) || !capacitySnapshot
      || !Array.isArray(capacitySnapshot.loads) || page.results.length > 501
      || page.results.some((row,index)=>!row || !Number.isSafeInteger(Number(row.id)) || Number(row.id)<=scope.afterOrderId
        || (index>0 && Number(row.id)<=Number(page.results[index-1].id)))) throw new Error('Assignment policy context is incomplete');
    const hasMoreCandidates = page.results.length > 500;
    const rows = page.results.slice(0,500);
    const lookup = buildTechnicianExcelCodeLookup(managers.map((m) => ({id:m.id,user_id:m.userId,team_role:m.teamRole,
      manager_technician_id:m.managerTechnicianId,excel_technician_code:m.excelTechnicianCode})));
    const review = (row,reason) => ({orderId:Number(row.id),action:'review',managerId:null,policyVersion:geography.policySnapshot.version,
      reasonCodes:[reason],capacityBefore:null,capacityAfter:null,rejectedCandidates:[]});
    const validRows = rows.filter((row) => row.city_code && Number.isSafeInteger(row.control_version) && row.control_version >= 0);
    const decisions = previewAssignmentBatch({
      orders:validRows.map((row) => {
        const assignment = readImportedTechnicianAssignment?.(row) || {};
        const excel = resolveTechnicianByExcelCode(lookup,assignment.techId);
        return {...row,excelManagerId:excel?.id || null};
      }),
      policySnapshot:geography.policySnapshot,cityResolver:geography.cityResolver,managers,capacitySnapshot,
    });
    const byId = new Map(decisions.map((d) => [d.orderId,d]));
    const ordered = rows.map((row) => ({
      ...(byId.get(Number(row.id)) || review(row,!row.city_code?'CITY_CODE_RECONCILIATION_REQUIRED':'ORDER_VERSION_MISSING')),
      soId:String(row.request_number || ''),
      managerName:managers.find((m)=>Number(m.id)===byId.get(Number(row.id))?.managerId)?.name || '',
    }));
    for (const d of ordered) {
      const fingerprint=managers.find((m)=>Number(m.id)===d.managerId)?.contextFingerprint;
      if (d.action==='assign' && (typeof fingerprint!=='string' || !/^[0-9a-f]{32}$/.test(fingerprint))) Object.assign(d,review({id:d.orderId},'MANAGER_FACTS_VERSION_MISSING'));
    }
    const proposals = ordered.filter((d) => d.action === 'assign').map((d) => ({
      orderId:d.orderId,managerId:d.managerId,policyKey:d.policyKey,expectedOrderVersion:rows.find((r)=>Number(r.id)===d.orderId).control_version,
      expectedFactsFingerprint:managers.find((m)=>Number(m.id)===d.managerId).contextFingerprint,
    }));
    return {policyVersion:geography.policySnapshot.version,candidateIds:rows.map(row=>Number(row.id)),assignments:proposals,decisions:ordered,hasMoreCandidates};
  }
  async function previewResult(auth, body, persistedRows = null) {
    const planned = await planPage(auth,body,persistedRows);
    if (planned.status) return planned;
    const {assignments,decisions,policyVersion,hasMoreCandidates,candidateIds}=planned;
    let saved = {outcome:'preview_only',previewId:null};
    if (assignments.length) saved = await auth.db.assignmentPolicies.createPreview({actorUserId:auth.actorUserId,expectedPolicyVersion:policyVersion,assignments});
    if (assignments.length && !['created','conflict'].includes(saved?.outcome)) return result({code:'ASSIGNMENT_PREVIEW_UNAVAILABLE'},503);
    return result({...saved,decisions,policyVersion,hasMoreCandidates,
      completionStatus:hasMoreCandidates?'partial':'complete',nextAfterOrderId:hasMoreCandidates?candidateIds.at(-1):null},saved.outcome==='conflict'?409:200);
  }
  async function planAutomationPage(env,scope) {
    if (!validObject(scope,['dateFrom','dateTo','afterOrderId'])) throw new TypeError('Invalid automation scope');
    const db=getDatabase(env);
    if (!db?.assignmentPolicies) throw new Error('Assignment automation store required');
    const planned=await planPage({db},scope);
    if (planned.status) throw new TypeError('Invalid automation scope');
    return {...planned,decisions:planned.decisions.map(({orderId,soId,action,managerId,reasonCodes})=>({orderId,soId,action,managerId,reasonCodes}))};
  }
  async function commitResult(auth, body, env) {
    if (!validObject(body,['previewId','idempotencyKey']) || typeof body.previewId !== 'string'
      || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(body.previewId)
      || typeof body.idempotencyKey !== 'string' || !/^[a-zA-Z0-9:_-]{1,100}$/.test(body.idempotencyKey)) {
      return result({code:'INVALID_ASSIGNMENT_COMMIT'},400);
    }
    const committed = await auth.db.assignmentPolicies.commitPreview({actorUserId:auth.actorUserId,...body});
    if (committed?.outcome !== 'committed') return result(committed || {code:'ASSIGNMENT_COMMIT_UNAVAILABLE'},committed?.outcome==='conflict'?409:503);
    let pushDispatch;
    try {
      pushDispatch = await dispatchAssignmentPushOutbox(env,{outboxIds:(committed.assignments || []).map((a)=>a.outboxId),
        requestId:body.previewId},auth.db);
    } catch {
      pushDispatch = {status:'pending',enqueuedCount:0};
    }
    return result({...committed,pushDispatch},200);
  }
  async function preview(request,env) {
    const auth = await access(request,env);
    if (auth.response) return auth.response;
    const response = await previewResult(auth,await readJson(request));
    return json(response.body,response.status,request,env);
  }
  async function commit(request,env) {
    const auth = await access(request,env);
    if (auth.response) return auth.response;
    if (!enabled(env.ASSIGNMENT_POLICY_WRITES_ENABLED)) return json({code:'ASSIGNMENT_POLICY_WRITES_DISABLED'},503,request,env);
    const response = await commitResult(auth,await readJson(request),env);
    return json(response.body,response.status,request,env);
  }
  async function autoAssign(request,env) {
    const auth = await access(request,env);
    if (auth.response) return auth.response;
    const body = await readJson(request);
    if (!validObject(body,['dateFrom','dateTo','cityCode','afterOrderId','previewOnly','dryRun'])
      || ['previewOnly','dryRun'].some((key)=>body[key]!==undefined && typeof body[key]!=='boolean')) {
      return json({code:'INVALID_ASSIGNMENT_SCOPE'},400,request,env);
    }
    const previewOnly = body.previewOnly===true || body.dryRun===true;
    if (!previewOnly && !enabled(env.ASSIGNMENT_POLICY_WRITES_ENABLED)) return json({code:'ASSIGNMENT_POLICY_WRITES_DISABLED'},503,request,env);
    const scope = Object.fromEntries(Object.entries(body).filter(([key])=>!['previewOnly','dryRun'].includes(key)));
    const planned = await previewResult(auth,scope);
    if (planned.status!==200) return json(planned.body,planned.status,request,env);
    let committed = {outcome:'no_assignments',assignments:[]};
    if (!previewOnly && planned.body.previewId) {
      const response = await commitResult(auth,{previewId:planned.body.previewId,idempotencyKey:`auto:${planned.body.previewId}`},env);
      if (response.status!==200) return json(response.body,response.status,request,env);
      committed = response.body;
    }
    const decisions = planned.body.decisions;
    return json({...planned.body,...(!previewOnly ? committed : {}),
      mode:'assignment_policy',previewOnly,dateFrom:scope.dateFrom,dateTo:scope.dateTo,
      assignedCount:previewOnly ? decisions.filter((d)=>d.action==='assign').length : committed.assignments.length,
      scannedCount:decisions.length,reviewCount:decisions.filter((d)=>d.action==='review').length,
      unassignedCount:decisions.filter((d)=>!['assign','review'].includes(d.action)).length,failedCount:0,
      previewItems:decisions.map((d)=>({orderId:d.orderId,requestNumber:d.soId,
        outcome:d.action==='assign'?'assignable':d.action==='review'?'review':'unassigned_no_match',
        source:'سياسة المنطقة',technician:d.managerId?{id:d.managerId,name:d.managerName || String(d.managerId)}:null,
        reasonCodes:d.reasonCodes})),
    },200,request,env);
  }
  // Internal intake seam: orderId and actor come from server persistence/session or
  // the server-owned import job. Incoming row candidates are never accepted here.
  async function assignPersistedOrder(env,{orderId,actor={},source={}}) {
    if (!enabled(env.ASSIGNMENT_POLICY_HTTP_ENABLED)) return {action:'skipped',reasonCodes:['ASSIGNMENT_POLICY_HTTP_DISABLED']};
    if (!Number.isSafeInteger(orderId) || orderId<=0) throw new TypeError('Persisted intake order id required');
    const db = getDatabase(env);
    if (!db?.assignmentPolicies || !db?.serviceOrders) throw new Error('Assignment policy intake store required');
    const row = await db.serviceOrders.getById(orderId);
    if (!row) throw new Error('Persisted intake order not found');
    if (Number(row.technician_id || 0)>0 || ['completed','canceled'].includes(row.status)) {
      return {action:'skipped',reasonCodes:['ORDER_ALREADY_ASSIGNED_OR_TERMINAL']};
    }
    async function review(reasonCodes,retryable=false) {
      if (typeof writeAuditLog!=='function') throw new Error('Assignment intake review persistence required');
      const safeText=value=>typeof value==='string'?value.slice(0,255):'';
      await writeAuditLog(env,null,{
        required:true,eventType:'technician_assignment',actor,action:'assignment_intake_review',
        targetType:'service_order',targetId:String(orderId),targetLabel:String(row.request_number || orderId),
        metadata:{sourceSaved:true,source:safeText(source.kind),fileName:safeText(source.fileName),
          jobId:safeText(source.jobId),importOrderIndex:Number.isSafeInteger(source.importOrderIndex)?source.importOrderIndex:null,
          reasonCodes,retryable},
      });
      return {action:'review',orderId,reasonCodes,retryable,sourceSaved:true};
    }
    if (!enabled(env.ASSIGNMENT_POLICY_WRITES_ENABLED)) return review(['ASSIGNMENT_POLICY_WRITES_DISABLED']);
    if (typeof readAssignmentSettings!=='function') throw new Error('Assignment intake settings required');
    const settings=await readAssignmentSettings(env);
    if (settings.enabled!==true || settings.runOnNewOrders!==true) return review(['ASSIGNMENT_POLICY_NEW_ORDERS_DISABLED']);
    const day=row.scheduled_date || row.preferred_date;
    if (!isAssignmentDate(day)) return review(['INVALID_TASK_DATE']);
    if (!row.city_code) return review(['CITY_CODE_RECONCILIATION_REQUIRED']);
    if (!Number.isSafeInteger(row.control_version) || row.control_version < 0) return review(['ORDER_VERSION_MISSING']);
    if (typeof enqueueAssignmentAutomation !== 'function') return review(['AUTOMATION_QUEUE_UNAVAILABLE'],true);
    const wake = await enqueueAssignmentAutomation(env,{trigger:'new_orders'});
    if (wake?.outcome === 'queued') return {action:'queued',orderId,sourceSaved:true,reasonCodes:['ASSIGNMENT_AUTOMATION_QUEUED']};
    return review([wake?.reason || 'AUTOMATION_QUEUE_UNAVAILABLE'],wake?.outcome === 'deferred');
  }
  return {preview,commit,autoAssign,assignPersistedOrder,planAutomationPage};
}
