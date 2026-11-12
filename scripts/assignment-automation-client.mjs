import { randomUUID } from 'node:crypto';

export const ASSIGNMENT_PATH = '/api/internal/operations/orders/auto-assign';
const uuid = x => typeof x === 'string' && /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(x);
const count = x => Number.isSafeInteger(x) && x >= 0;
const positive = x => count(x) && x > 0;
const check = (ok, code) => { if (!ok) throw Error(code); };
export function assignmentEndpoint(origin) {
  let url; try { url = new URL(origin); } catch { throw Error('INVALID_ORIGIN'); }
  check(url.protocol === 'https:' && !url.username && !url.password && !url.search && !url.hash
    && url.pathname === '/' && url.port === '', 'INVALID_ORIGIN');
  return url.origin + ASSIGNMENT_PATH;
}

// Bound bytes while streaming, before decoding/JSON allocation. Never retain provider errors.
async function readBoundedJson(response) {
  const reader = response.body?.getReader();
  check(reader, 'RESPONSE_BODY_REQUIRED');
  const decoder = new TextDecoder('utf-8', {fatal:true});
  let size = 0, text = '';
  try {
    while (true) {
      const {done,value} = await reader.read();
      if (done) break;
      size += value.byteLength;
      check(size <= 262144, 'RESPONSE_TOO_LARGE');
      text += decoder.decode(value, {stream:true});
    }
    text += decoder.decode();
    return JSON.parse(text);
  } catch {
    try { await reader.cancel(); } catch { /* Never expose response/provider failures. */ }
    throw Error('RESPONSE_INVALID');
  } finally { reader.releaseLock(); }
}

// SQL owns run/lease/cursor/idempotency. Request IDs are correlation only: never sent as invented SQL keys.
export async function runAssignmentAutomation({ origin, token, fetchImpl = globalThis.fetch,
  sleep = ms => new Promise(resolve => setTimeout(resolve, ms)), now = Date.now,
  requestId = randomUUID, onReceipt, beforeRequest = async () => {}, trigger = 'interval',
  maxPages = 4, maxAttempts = 3, deadlineMs = 90000, timeoutMs = 30000 } = {}) {
  const endpoint = assignmentEndpoint(origin);
  check(typeof token === 'string' && token.trim() && !/[\r\n]/.test(token), 'TOKEN_REQUIRED');
  check(typeof onReceipt === 'function', 'RECEIPT_PERSISTENCE_REQUIRED');
  check(['interval','new_orders'].includes(trigger), 'INVALID_TRIGGER');
  check(Number.isInteger(maxPages) && maxPages > 0 && maxPages <= 4 && Number.isInteger(maxAttempts)
    && maxAttempts > 0 && maxAttempts <= 3 && Number.isFinite(deadlineMs) && deadlineMs > 0 && deadlineMs <= 120000
    && Number.isFinite(timeoutMs) && timeoutMs > 0 && timeoutMs <= 30000, 'INVALID_BUDGET');
  const started = now(), pages = [], seen = new Map(); let runId, cursor = 0, attempts = 0;
  const result = (status, code) => ({status, code, runId, pages, attempts});
  while (pages.length < maxPages) {
    let response, body;
    for (let attempt = 0; attempt < maxAttempts; attempt++) {
      if (now() - started >= deadlineMs) return result('incomplete', 'DEADLINE_EXHAUSTED');
      await beforeRequest({runId,cursor,pages:[...pages]});
      if (now() - started >= deadlineMs) return result('incomplete', 'DEADLINE_EXHAUSTED');
      const id = requestId(); check(uuid(id), 'INVALID_REQUEST_ID');
      await onReceipt({requestId:id,state:'outgoing',attempt:attempt+1});
      if (now() - started >= deadlineMs) return result('incomplete', 'DEADLINE_EXHAUSTED');
      // Persistence can be slow: revalidate the controller fence immediately before dispatch.
      await beforeRequest({runId,cursor,pages:[...pages]});
      if (now() - started >= deadlineMs) return result('incomplete', 'DEADLINE_EXHAUSTED');
      attempts++;
      const abort = new AbortController();
      const timer = setTimeout(() => abort.abort(), Math.min(timeoutMs, deadlineMs - (now()-started)));
      try {
        response = await fetchImpl(endpoint, {method:'POST',redirect:'error',signal:abort.signal,
          headers:{'content-type':'application/json','x-vps-automation-token':token,'x-request-id':id},body:JSON.stringify({trigger})});
        body = await readBoundedJson(response);
      } catch {
        await onReceipt({requestId:id,state:'unresolved',code:'TRANSPORT_OR_RESPONSE_UNRESOLVED'});
        clearTimeout(timer); return result('unresolved','TRANSPORT_OR_RESPONSE_UNRESOLVED');
      } finally { clearTimeout(timer); }
      const status = response.status;
      await onReceipt({requestId:id,state:'received',httpStatus:status});
      if (status >= 500) return result('unresolved','SERVER_OUTCOME_UNRESOLVED');
      if (status === 429 || (status === 409 && body?.automatic === true && body?.outcome === 'conflict'
        && body?.code === 'ASSIGNMENT_AUTOMATION_CONFLICT' && body?.retryable === true)) {
        if (attempt + 1 === maxAttempts) return result('deferred', 'RETRY_BUDGET_EXHAUSTED');
        await sleep(Math.min(2000, 500 * (attempt+1))); continue;
      }
      if (status !== 200) return result('failed','HTTP_REJECTED');
      check(body?.automatic === true,'INVALID_POLICY_RESPONSE');
      if (body.skipped === true) {
        check(['AUTOMATION_DISABLED','NEW_ORDERS_DISABLED','RUN_BUSY','AUTOMATION_IDENTITY_UNAVAILABLE',
          'UNSUPPORTED_DATE_SCOPE','CADENCE_NOT_DUE','AUTOMATION_IDENTITY_STALE','AUTOMATION_SETTINGS_DISABLED'].includes(body.reason),'INVALID_SKIP');
        if (body.reason === 'RUN_BUSY' && attempt + 1 < maxAttempts) { await sleep(1000); continue; }
        return result(body.reason === 'RUN_BUSY' ? 'deferred' : 'skipped',body.reason);
      }
      break;
    }
    check(body?.outcome === 'committed' && body.skipped === false && uuid(body.runId) && uuid(body.pageId)
      && (body.previewId === null || uuid(body.previewId)) && (!runId || runId === body.runId)
      && count(body.scannedCount) && body.scannedCount <= 500 && count(body.reviewCount)
      && count(body.assignedCount) && Array.isArray(body.assignments) && body.assignments.length === body.assignedCount
      && body.assignedCount + body.reviewCount <= body.scannedCount && count(body.nextAfterOrderId)
      && typeof body.hasMoreCandidates === 'boolean' && (!body.hasMoreCandidates || body.scannedCount === 500)
      && body.completionStatus === (body.hasMoreCandidates ? 'partial' : 'complete')
      && body.assignments.every(a => positive(a.orderId) && positive(a.managerId) && positive(a.outboxId)
        && (a.auditId === undefined || positive(a.auditId))), 'INVALID_POLICY_RESPONSE');
    const page = {runId:body.runId,pageId:body.pageId,scannedCount:body.scannedCount,assignedCount:body.assignedCount,
      reviewCount:body.reviewCount,nextAfterOrderId:body.nextAfterOrderId,hasMoreCandidates:body.hasMoreCandidates,
      assignments:body.assignments.map(a=>({orderId:a.orderId,managerId:a.managerId,outboxId:a.outboxId,...(a.auditId===undefined?{}:{auditId:a.auditId})}))};
    const prior = seen.get(page.pageId);
    if (prior) {
      check(JSON.stringify(prior) === JSON.stringify(page), 'REPLAY_MISMATCH');
      return result('deferred','PAGE_REPLAY_REQUIRES_RECONCILIATION');
    }
    check(page.nextAfterOrderId >= cursor && (page.scannedCount === 0 || page.nextAfterOrderId > cursor),'CURSOR_NOT_ADVANCING');
    runId = page.runId; cursor = page.nextAfterOrderId; seen.set(page.pageId,page); pages.push(page);
    await onReceipt({state:'committed',page});
    if (!page.hasMoreCandidates) return result('complete','RUN_COMPLETE');
  }
  return result('incomplete','PAGE_BUDGET_EXHAUSTED');
}
