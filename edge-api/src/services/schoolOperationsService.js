const MANAGERS = ['admin', 'operations_manager'];
const MAX_BYTES = 32 * 1024;
const VIEWS = ['schools', 'visits', 'activity'];

class ContractError extends Error {
  constructor(code, status = 400) { super(code); this.code = code; this.status = status; }
}
const invalid = () => { throw new ContractError('SCHOOL_OPERATIONS_PAYLOAD_INVALID'); };
const object = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
function integer(value, minimum = 0, maximum = 2147483647) {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < minimum || value > maximum) invalid();
  return value;
}
function text(value, maximum, minimum = 0) {
  if (typeof value !== 'string' || value.trim().length < minimum || value.trim().length > maximum) invalid();
  return value.trim();
}
function oneOf(value, allowed) { if (!allowed.includes(value)) invalid(); return value; }
function date(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) invalid();
  const parsed = new Date(`${value}T00:00:00Z`);
  if (!Number.isFinite(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== value) invalid();
  return value;
}
function only(body, fields) {
  if (Object.keys(body).some((key) => !fields.includes(key))) invalid();
}

export function normalizeSchoolOperation(body) {
  if (!object(body)) invalid();
  switch (body.type) {
    case 'activate':
      only(body, ['type']);
      return { type: 'activate' };
    case 'set_quantity':
      only(body, ['type', 'siteId', 'equipmentCode', 'expectedVersion', 'total', 'reason']);
      return { type: body.type, siteId: integer(body.siteId, 1), equipmentCode: oneOf(body.equipmentCode, ['split', 'window']),
        expectedVersion: integer(body.expectedVersion, 1), total: integer(body.total), reason: text(body.reason, 2000, 20) };
    case 'save_visit':
      only(body, ['type', 'visitId', 'expectedVersion', 'siteId', 'teamId', 'date', 'sequence', 'workType', 'quantity', 'reason']);
      return { type: body.type, ...(body.visitId == null ? {} : { visitId: integer(body.visitId, 1) }),
        expectedVersion: integer(body.expectedVersion, body.visitId == null ? 0 : 1), siteId: integer(body.siteId, 1),
        teamId: integer(body.teamId, 1), date: date(body.date), sequence: integer(body.sequence, 1, 10000),
        workType: oneOf(body.workType, ['installation', 'connection', 'inspection', 'maintenance']),
        quantity: integer(body.quantity), reason: text(body.reason ?? '', 2000, body.visitId == null ? 0 : 20) };
    case 'record_work':
      only(body, ['type', 'visitId', 'expectedVersion', 'siteId', 'equipmentCode', 'installed', 'connected', 'inspected', 'actualDate', 'note', 'result', 'reason']);
      return { type: body.type, visitId: integer(body.visitId, 1), expectedVersion: integer(body.expectedVersion, 1),
        siteId: integer(body.siteId, 1), equipmentCode: oneOf(body.equipmentCode, ['split', 'window']),
        installed: integer(body.installed ?? 0), connected: integer(body.connected ?? 0), inspected: integer(body.inspected ?? 0),
        actualDate: date(body.actualDate), note: text(body.note ?? '', 2000), result: oneOf(body.result, ['completed', 'not_done']),
        reason: text(body.reason ?? '', 2000, body.result === 'not_done' ? 20 : 0) };
    default: return invalid();
  }
}

export function schoolOperationsFilters(url) {
  const params = url.searchParams;
  const result = { view: oneOf(params.get('view') || 'schools', VIEWS),
    limit: integer(Number(params.get('limit') || 25), 1, 50), offset: integer(Number(params.get('offset') || 0), 0, 100000),
    sort: oneOf(params.get('sort') || 'name', ['name', 'updated']) };
  for (const key of ['search', 'city']) if (params.has(key)) result[key] = text(params.get(key), 160);
  for (const key of ['teamId', 'siteId']) if (params.get(key)) result[key] = integer(Number(params.get(key)), 1);
  if (params.get('date')) result.date = date(params.get('date'));
  if (params.get('installationStatus')) result.installationStatus = oneOf(params.get('installationStatus'), ['not_started', 'partial', 'installed', 'unknown']);
  return result;
}

async function boundedJson(request) {
  if (!/^application\/json(?:\s*;|$)/i.test(request.headers.get('content-type') || '')) {
    throw new ContractError('SCHOOL_OPERATIONS_CONTENT_TYPE_REQUIRED', 415);
  }
  if (Number(request.headers.get('content-length')) > MAX_BYTES) throw new ContractError('SCHOOL_OPERATIONS_PAYLOAD_TOO_LARGE', 413);
  const reader = request.body?.getReader();
  if (!reader) invalid();
  const chunks = [];
  let length = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      length += value.byteLength;
      if (length > MAX_BYTES) {
        await reader.cancel();
        throw new ContractError('SCHOOL_OPERATIONS_PAYLOAD_TOO_LARGE', 413);
      }
      chunks.push(value);
    }
  } finally { reader.releaseLock(); }
  const bytes = new Uint8Array(length);
  let offset = 0;
  for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
  try { return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes)); } catch { return invalid(); }
}

export function createSchoolOperationsService({ getDatabase, requireRoles, json }) {
  function failure(error, request, env) {
    if (error instanceof ContractError) return json({ code: error.code, message: error.code }, error.status, request, env);
    const code = String(error?.message || '').match(/\bSCHOOL_OPERATIONS_[A-Z_]+\b/)?.[0];
    if (code) {
      const status = /DENIED|FORBIDDEN/.test(code) ? 403 : /NOT_FOUND/.test(code) ? 404
        : /CONFLICT|DISABLED|NOT_ENABLED|ALREADY|REUSED|LEGACY|BASELINE|EXCEED|COMPLETED/.test(code) ? 409 : 400;
      return json({ code, message: code }, status, request, env);
    }
    return json({ code: 'SCHOOL_OPERATIONS_UNAVAILABLE', message: 'School operations are unavailable' }, 503, request, env);
  }
  async function access(request, projectId, env, customer) {
    const actor = await requireRoles(request, env, customer ? ['customer'] : MANAGERS);
    if (!actor || !(customer ? ['customer'] : MANAGERS).includes(actor.role)) throw new ContractError('SCHOOL_OPERATIONS_ACCESS_DENIED', 403);
    const id = integer(Number(projectId), 1);
    const userId = integer(Number(actor.sub || actor.id), 1);
    const store = getDatabase(env)?.schoolOperations;
    if (!store) throw new ContractError('SCHOOL_OPERATIONS_UNAVAILABLE', 503);
    return { actor, store, args: { p_project_id: id, p_actor_user_id: userId, p_actor_role: actor.role } };
  }
  async function read(request, projectId, env, customer = false) {
    try {
      const { store, args } = await access(request, projectId, env, customer);
      const result = await store.read({ ...args, p_filters: schoolOperationsFilters(new URL(request.url)) });
      if (!result?.project) throw new ContractError('SCHOOL_OPERATIONS_NOT_FOUND', 404);
      return json(result, 200, request, env);
    } catch (error) { return failure(error, request, env); }
  }
  async function command(request, projectId, env) {
    try {
      const { store, args, actor } = await access(request, projectId, env, false);
      const key = text(request.headers.get('idempotency-key'), 200, 1);
      const body = normalizeSchoolOperation(await boundedJson(request));
      if (body.type === 'activate') {
        if (actor.role !== 'admin') throw new ContractError('SCHOOL_OPERATIONS_ACCESS_DENIED', 403);
        // Cutover must remain closed until migration, consumer and release verification is complete.
        if (env.SCHOOL_OPERATIONS_ACTIVATION_ENABLED !== 'true') throw new ContractError('SCHOOL_OPERATIONS_ACTIVATION_DISABLED', 409);
      }
      const result = await store.command({ ...args, p_idempotency_key: key, p_command: body,
        p_request_id: String(request.headers.get('x-request-id') || '').slice(0, 120) });
      return json(result, 200, request, env);
    } catch (error) { return failure(error, request, env); }
  }
  return { read, readCustomer: (request, projectId, env) => read(request, projectId, env, true), command };
}
