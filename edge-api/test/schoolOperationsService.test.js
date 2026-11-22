import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { createSchoolOperationsService, normalizeSchoolOperation, schoolOperationsFilters } from '../src/services/schoolOperationsService.js';
import { matchRoute } from '../src/routeMatcher.js';
import { createRouteHandlers } from '../src/routeHandlers.js';

function harness(role = 'operations_manager', overrides = {}) {
  const calls = [];
  const service = createSchoolOperationsService({
    requireRoles: async (_req, _env, roles) => roles.includes(role) ? { id: 9, role } : null,
    json: (data, status) => ({ data, status }),
    getDatabase: () => ({ schoolOperations: {
      read: async (args) => { calls.push(args); return { project: { id: 7 }, enabled: false, sites: [] }; },
      command: async (args) => { calls.push(args); return { ok: true }; }, ...overrides,
    } }),
  });
  return { calls, service };
}
const quantity = { type: 'set_quantity', siteId: 20, equipmentCode: 'split', expectedVersion: 3, total: 15, reason: 'Field quantity correction confirmed by operations' };
const request = (body, headers = {}) => new Request('https://example.test/api/projects/7/school-operations/commands', {
  method: 'POST', headers: { 'content-type': 'application/json', 'idempotency-key': 'test-key', ...headers }, body: JSON.stringify(body),
});

describe('school operations transport boundary', () => {
  it('routes all three endpoints through explicit handlers', async () => {
    const cases = [
      ['GET', '/api/projects/7/school-operations', 'schoolOperationsRead', 'readSchoolOperations'],
      ['POST', '/api/projects/7/school-operations/commands', 'schoolOperationsCommand', 'commandSchoolOperations'],
      ['GET', '/api/customer/projects/7/school-operations', 'customerSchoolOperationsRead', 'readCustomerSchoolOperations'],
    ];
    for (const [method, path, id, handler] of cases) {
      assert.equal(matchRoute(path, method).id, id);
      const handlers = createRouteHandlers({ [handler]: async (_request, projectId) => projectId });
      assert.equal(await handlers[id]({ request: new Request(`https://example.test${path}`), id: '7', env: {} }), '7');
    }
  });
  it('allows operations manager to correct quantities without stage changes', async () => {
    const { service, calls } = harness();
    const result = await service.command(request(quantity), '7', {});
    assert.equal(result.status, 200);
    assert.deepEqual(calls[0].p_command, quantity);
    assert.equal(calls[0].p_actor_user_id, 9);
    assert.equal(calls[0].p_actor_role, 'operations_manager');
    assert.equal(calls[0].p_project_id, 7);
  });
  it('accepts window equipment for the Eastern window execution project', () => {
    assert.equal(normalizeSchoolOperation({ ...quantity, equipmentCode: 'window' }).equipmentCode, 'window');
    const work = { type: 'record_work', visitId: 2, expectedVersion: 1, siteId: 20, equipmentCode: 'window', installed: 3, connected: 0, inspected: 0, actualDate: '2026-09-21', result: 'completed' };
    assert.equal(normalizeSchoolOperation(work).equipmentCode, 'window');
  });
  it('rejects actor injection and targetStage instead of silently modifying workflow', async () => {
    for (const field of ['actorId', 'targetStage', 'installed']) {
      const { service, calls } = harness();
      assert.equal((await service.command(request({ ...quantity, [field]: 'closed' }), 7, {})).status, 400);
      assert.equal(calls.length, 0);
    }
  });
  it('customer cannot call commands or the internal read endpoint', async () => {
    const { service, calls } = harness('customer');
    assert.equal((await service.command(request(quantity), 7, {})).status, 403);
    assert.equal((await service.read(new Request('https://example.test/api/projects/7/school-operations'), 7, {})).status, 403);
    assert.equal(calls.length, 0);
  });
  it('customer read sends server identity for database grant verification', async () => {
    const { service, calls } = harness('customer');
    assert.equal((await service.readCustomer(new Request('https://example.test/api/customer/projects/7/school-operations?siteId=20'), 7, {})).status, 200);
    assert.equal(calls[0].p_actor_role, 'customer');
    assert.equal(calls[0].p_actor_user_id, 9);
    assert.equal(calls[0].p_filters.siteId, 20);
  });
  it('forbids activation for operations managers and keeps admin cutover disabled by default', async () => {
    const manager = harness();
    assert.equal((await manager.service.command(request({ type: 'activate' }), 7, { SCHOOL_OPERATIONS_ACTIVATION_ENABLED: 'true' })).status, 403);
    const admin = harness('admin');
    assert.equal((await admin.service.command(request({ type: 'activate' }), 7, {})).status, 409);
    assert.equal(admin.calls.length, 0);
    assert.equal((await admin.service.command(request({ type: 'activate' }), 7, { SCHOOL_OPERATIONS_ACTIVATION_ENABLED: 'true' })).status, 200);
  });
  it('rejects malformed, oversized actual bytes and non-JSON requests before storage', async () => {
    const { service, calls } = harness();
    assert.equal((await service.command(request({ ...quantity, reason: 'ع'.repeat(20000) }), 7, {})).status, 413);
    assert.equal((await service.command(request(quantity, { 'content-type': 'text/plain' }), 7, {})).status, 415);
    const malformed = new Request('https://example.test/api', { method: 'POST', headers: { 'content-type': 'application/json', 'idempotency-key': 'key' }, body: '{broken' });
    assert.equal((await service.command(malformed, 7, {})).status, 400);
    assert.equal(calls.length, 0);
  });
  it('requires idempotency keys and accurate integer versions/counts', async () => {
    const { service, calls } = harness();
    assert.equal((await service.command(request(quantity, { 'idempotency-key': '' }), 7, {})).status, 400);
    for (const total of [-1, 1.5, '15', null]) assert.throws(() => normalizeSchoolOperation({ ...quantity, total }));
    assert.throws(() => normalizeSchoolOperation({ ...quantity, expectedVersion: 0 }));
    assert.equal(calls.length, 0);
  });
  it('preserves optimistic conflicts without leaking provider detail', async () => {
    const { service } = harness('operations_manager', { command: async () => { throw Error('DB SCHOOL_OPERATIONS_VERSION_CONFLICT secret'); } });
    const result = await service.command(request(quantity), 7, {});
    assert.equal(result.status, 409);
    assert.equal(result.data.message, 'SCHOOL_OPERATIONS_VERSION_CONFLICT');
    const broken = harness('operations_manager', { command: async () => { throw Error('credential secret'); } });
    const unavailable = await broken.service.command(request(quantity), 7, {});
    assert.equal(unavailable.status, 503);
    assert(!JSON.stringify(unavailable).includes('credential'));
  });
  it('validates dates, bounded filters and record-work identity', () => {
    assert.throws(() => schoolOperationsFilters(new URL('https://example.test?date=2026-02-30')));
    assert.throws(() => schoolOperationsFilters(new URL('https://example.test?limit=51')));
    assert.throws(() => schoolOperationsFilters(new URL('https://example.test?sort=sql')));
    const work = { type: 'record_work', visitId: 2, expectedVersion: 1, siteId: 20, equipmentCode: 'split', installed: 1, actualDate: '2026-09-21', result: 'completed' };
    assert.equal(normalizeSchoolOperation(work).installed, 1);
    assert.throws(() => normalizeSchoolOperation({ ...work, result: 'not_done' }));
  });
});
