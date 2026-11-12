import { isAssignmentDate } from './assignmentCapacityService.js';

const uuid = value => typeof value === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);
const positive = value => Number.isSafeInteger(value) && value > 0;
const count = value => Number.isSafeInteger(value) && value >= 0;
const reasons = new Set(['AUTOMATION_DISABLED','NEW_ORDERS_DISABLED','RUN_BUSY','AUTOMATION_IDENTITY_UNAVAILABLE',
  'UNSUPPORTED_DATE_SCOPE','CADENCE_NOT_DUE','AUTOMATION_IDENTITY_STALE','AUTOMATION_SETTINGS_DISABLED',
  'RUN_NOT_FOUND','RUN_LEASE_STALE','RUN_PAGE_EXISTS','RUN_PAGE_NOT_FOUND','RUN_PAGE_STALE',
  'RUN_CANDIDATES_STALE','RUN_HAS_MORE_STALE','POLICY_STALE','PREVIEW_STALE','PREVIEW_EXPIRED',
  'ORDER_STALE','MANAGER_STALE','DAILY_ORDER_LIMIT','DAILY_DEVICE_LIMIT','MANAGER_FACTS_STALE','CAPACITY_INCOMPLETE',
  'MANAGER_INELIGIBLE','MANAGER_OUTSIDE_POOL','MANAGER_COVERAGE_UNVERIFIED','POLICY_CONFLICT',
  'ASSIGNMENT_DISABLED','ASSIGNMENT_WRITE_GUARD_DISABLED','CITY_REQUIRES_REVIEW','INVALID_MANAGER_LIMITS',
  'INVALID_ORDER_FACTS','PREVIEW_CONSUMED','PREVIEW_NOT_FOUND','RUN_LEASE_REQUIRED','RUN_PREVIEW_REQUIRED','IDEMPOTENCY_CONFLICT','ASSIGNMENT_WRITE_BUSY','ASSIGNMENT_SNAPSHOT_STALE']);
const safeReason = value => reasons.has(value) ? value : 'ASSIGNMENT_AUTOMATION_CONFLICT';
const scopeValid = run => isAssignmentDate(run.dateFrom) && isAssignmentDate(run.dateTo)
  && run.dateTo >= run.dateFrom && (Date.parse(run.dateTo)-Date.parse(run.dateFrom))/86400000 <= 1
  && count(run.afterOrderId);
const cleanDecisions = decisions => decisions.map(({orderId,soId,action,managerId,reasonCodes}) => ({
  orderId,soId:typeof soId==='string'?soId:'',action,managerId,
  reasonCodes:Array.isArray(reasonCodes)?reasonCodes.filter(code=>typeof code==='string' && /^[A-Z][A-Z0-9_]{0,79}$/.test(code)):[],
}));

export function createAssignmentAutomationService({getDatabase,hasValidVpsAutomationToken,json,planAutomationPage,dispatchAssignmentPushOutbox,logFailure=details=>console.error(details)}) {
  async function run(request,env) {
    const respond=(body,status=200)=>json({automatic:true,...body},status,request,env);
    if (!hasValidVpsAutomationToken(request,env)) return respond({code:'ASSIGNMENT_AUTOMATION_ACCESS_DENIED'},403);
    if (env.ASSIGNMENT_POLICY_HTTP_ENABLED!=='true' || env.ASSIGNMENT_POLICY_WRITES_ENABLED!=='true') {
      return respond({code:'ASSIGNMENT_AUTOMATION_DISABLED'},503);
    }
    let body;
    try { body=await request.json(); } catch { return respond({code:'INVALID_ASSIGNMENT_AUTOMATION_REQUEST'},400); }
    if (!body || typeof body!=='object' || Array.isArray(body) || Object.keys(body).some(key=>key!=='trigger')
      || (body.trigger!==undefined && !['interval','new_orders'].includes(body.trigger))) {
      return respond({code:'INVALID_ASSIGNMENT_AUTOMATION_REQUEST'},400);
    }
    return execute(env, { trigger: body.trigger ?? 'interval' }, request);
  }
  // Trusted Worker queue/cron seam; never exposed as a route or supplied actor.
  // SQL independently checks delegation, expiry, flags/settings and the lease.
  async function execute(env, {trigger = 'interval', expectedIdentityVersion} = {}, request = null) {
    const respond=(body,status=200)=>request ? json({automatic:true,...body},status,request,env) : {body:{automatic:true,...body},status};
    if (env.APP_ENABLED === 'false' || env.ASSIGNMENT_POLICY_HTTP_ENABLED !== 'true' || env.ASSIGNMENT_POLICY_WRITES_ENABLED !== 'true') return respond({code:'ASSIGNMENT_AUTOMATION_DISABLED'},503);
    if (!['interval','new_orders'].includes(trigger) || (expectedIdentityVersion !== undefined && !positive(expectedIdentityVersion))) return respond({code:'INVALID_ASSIGNMENT_AUTOMATION_REQUEST'},400);
    let store,db,claim,phase='claim';
    const release=async reason=>{
      if (store && uuid(claim?.runId) && uuid(claim?.leaseToken)) {
        try { await store.releaseAutomationRun({runId:claim.runId,leaseToken:claim.leaseToken,reason}); } catch { /* Lease expiry preserves recovery when storage is unavailable. */ }
      }
    };
    const conflict=async value=>{
      await release('RETRY');
      return respond({outcome:'conflict',code:'ASSIGNMENT_AUTOMATION_CONFLICT',reason:safeReason(value?.reason),retryable:true,
        ...(uuid(claim?.runId)?{runId:claim.runId}:{})},409);
    };
    try {
      db=getDatabase(env);store=db?.assignmentPolicies;
      if (!store || ['claimAutomationRun','prepareAutomationRunPage','commitAutomationRunPage','releaseAutomationRun'].some(key=>typeof store[key]!=='function')) {
        return respond({code:'ASSIGNMENT_AUTOMATION_STORE_REQUIRED'},503);
      }
      claim=await store.claimAutomationRun({trigger,...(expectedIdentityVersion !== undefined ? {expectedIdentityVersion} : {})});
      if (claim?.outcome==='skipped') return respond({skipped:true,reason:safeReason(claim.reason),...(uuid(claim.runId)?{runId:claim.runId}:{})});
      if (claim?.outcome==='conflict') return conflict(claim);
      if (claim?.outcome!=='claimed') throw new Error('Invalid claim');
      if (!uuid(claim.runId) || !uuid(claim.leaseToken) || !scopeValid(claim)
        || !positive(claim.identityVersion) || !positive(claim.actorUserId)
        || (claim.page!==null && (!claim.page || !uuid(claim.page.pageId)
          || (claim.page.previewId!==null && !uuid(claim.page.previewId))))) throw new Error('Invalid claimed context');
      let page=claim.page;
      if (!page) {
        phase='planning';
        const planned=await planAutomationPage(env,{dateFrom:claim.dateFrom,dateTo:claim.dateTo,afterOrderId:claim.afterOrderId});
        phase='prepare';
        page=await store.prepareAutomationRunPage({runId:claim.runId,leaseToken:claim.leaseToken,
          expectedPolicyVersion:planned.policyVersion,candidateIds:planned.candidateIds,assignments:planned.assignments,
          decisions:cleanDecisions(planned.decisions),hasMore:planned.hasMoreCandidates});
        if (page?.outcome==='conflict') return conflict(page);
        if (page?.outcome!=='prepared' || !uuid(page.pageId) || (page.previewId!==null && !uuid(page.previewId))) throw new Error('Invalid prepared context');
      }
      phase='commit';
      const committed=await store.commitAutomationRunPage({runId:claim.runId,leaseToken:claim.leaseToken,pageId:page.pageId});
      if (committed?.outcome==='conflict') return conflict(committed);
      if (committed?.outcome!=='committed' || committed.runId!==claim.runId || committed.pageId!==page.pageId
        || committed.previewId!==page.previewId || (committed.previewId!==null && !uuid(committed.previewId)) || !Array.isArray(committed.assignments)
        || !count(committed.scannedCount) || committed.scannedCount>500 || !count(committed.reviewCount)
        || committed.reviewCount>committed.scannedCount || committed.assignments.length+committed.reviewCount>committed.scannedCount
        || !count(committed.nextAfterOrderId) || committed.nextAfterOrderId<claim.afterOrderId
        || (committed.scannedCount>0 && committed.nextAfterOrderId<=claim.afterOrderId)
        || (committed.hasMoreCandidates && committed.scannedCount!==500)
        || typeof committed.hasMoreCandidates!=='boolean' || committed.completionStatus!==(committed.hasMoreCandidates?'partial':'complete')
        || committed.assignments.some(a=>!positive(a.orderId) || !positive(a.technicianId) || !positive(a.notificationId) || !positive(a.outboxId) || (a.auditId!==undefined && !positive(a.auditId)))) throw new Error('Invalid committed context');
      const assignments=committed.assignments.map(a=>({orderId:a.orderId,managerId:a.technicianId,outboxId:a.outboxId,...(a.auditId!==undefined?{auditId:a.auditId}:{})}));
      let pushDispatch={status:'complete',enqueuedCount:0};
      if (assignments.length) {
        try {
          const dispatched=await dispatchAssignmentPushOutbox(env,{outboxIds:assignments.map(a=>a.outboxId),requestId:page.pageId},db);
          pushDispatch={status:['complete','pending'].includes(dispatched?.status)?dispatched.status:'pending',
            enqueuedCount:count(dispatched?.enqueuedCount)?dispatched.enqueuedCount:0};
        } catch { pushDispatch={status:'pending',enqueuedCount:0}; }
      }
      return respond({outcome:'committed',skipped:false,runId:claim.runId,pageId:page.pageId,previewId:committed.previewId,
        dateFrom:claim.dateFrom,dateTo:claim.dateTo,assignments,assignedCount:assignments.length,
        scannedCount:committed.scannedCount,reviewCount:committed.reviewCount,
        hasMoreCandidates:committed.hasMoreCandidates,nextAfterOrderId:committed.nextAfterOrderId,
        completionStatus:committed.completionStatus,pushDispatch});
    } catch (error) {
      // A claim RPC lock timeout rolls its transaction back before a lease is
      // returned. Contending schedulers should defer, not report an outage.
      // Errors after claiming may have a different outcome and stay unavailable.
      if (phase==='claim' && error?.code==='55P03') {
        return respond({skipped:true,reason:'RUN_BUSY'});
      }
      const safeCodes=new Set(['55P03','40P01','40001','57014','08006','53300','23502','23503','23505','PGRST000','PGRST001','PGRST002','PGRST003','PGRST200','PGRST202','PGRST204','PGRST301','PGRST302','PGRST303','22023','42501','P0002']);
      const failureKinds=new Map([['Invalid claim','INVALID_CLAIM'],['Invalid claimed context','INVALID_CLAIM_CONTEXT'],['Invalid prepared context','INVALID_PREPARED_CONTEXT'],['Invalid committed context','INVALID_COMMITTED_CONTEXT']]);
      const upstreamStatus=Number.isInteger(error?.status)&&error.status>=100&&error.status<=599?error.status:undefined;
      const kind=failureKinds.get(error?.message) ?? (upstreamStatus!==undefined?'UPSTREAM_HTTP_ERROR':error?.name==='TypeError'?'TYPE_ERROR':error?.name==='AbortError'?'ABORT_ERROR':'ERROR');
      const jwtLabels=new Map([['JWT issued at future','ISSUED_IN_FUTURE'],['JWT expired','EXPIRED'],['JWT not yet valid','NOT_YET_VALID'],['JWT not in audience','AUDIENCE_INVALID']]);
      const jwtFailureKind=error?.code==='PGRST303'
        ? [...jwtLabels].find(([message])=>typeof error?.message==='string' && (error.message===message || error.message.endsWith(`: ${message}`)))?.[1] ?? 'UNCLASSIFIED'
        : undefined;
      try { logFailure({event:'assignment_automation_failed',phase,code:safeCodes.has(error?.code)?error.code:'UNKNOWN',kind,...(upstreamStatus!==undefined?{upstreamStatus}:{}),...(jwtFailureKind!==undefined?{jwtFailureKind}:{})}); } catch { /* Logging must not change recovery. */ }
      await release(phase==='planning'?'PLANNING_FAILED':'INFRASTRUCTURE_ERROR');
      return respond({code:'ASSIGNMENT_AUTOMATION_UNAVAILABLE',retryable:true},503);
    }
  }
  return {run,execute};
}
