import assert from 'node:assert/strict';
import { it } from 'node:test';
import { buildOrderAttentionQueue, classifyOrderAttention, createOrderAttentionService, isOrderAttentionDigestDue } from '../src/services/orderAttentionQueue.js';

const today = '2026-11-08';
const policy = (over = {}) => ({ city_code: 'dammam', district_key: '', enabled: true, valid_from: '2026-11-01', valid_to: '2026-11-14', ...over });
const ready = { outcome: 'ready', enabled: true, expiresAt: '2026-11-14T21:00:00+00:00' };
const context = (over = {}) => ({ today, nowMs: Date.parse('2026-11-08T09:00:00Z'), policies: [policy()], identity: ready, settings: { enabled: true }, ...over });
const order = (over = {}) => ({ id: 7, status: 'scheduled', technician_id: null, city_code: 'dammam', district: 'A', scheduled_date: today, ac_count: 2, ...over });
const reason = (row, ctx = context()) => classifyOrderAttention(row, ctx).reason;

it('flags a past date first, because it needs a date decision whatever the policy says', () => {
  assert.equal(reason(order({ scheduled_date: '2026-03-31T00:00:00.000Z' })), 'OVERDUE_DATE');
  assert.equal(classifyOrderAttention(order({ scheduled_date: '2026-11-05' }), context()).daysOverdue, 3);
  assert.equal(classifyOrderAttention(order({ scheduled_date: '2026-11-05' }), context()).needsAction, true);
});

it('falls back from scheduled to preferred date and flags orders with neither', () => {
  assert.equal(reason(order({ scheduled_date: null, preferred_date: '2026-11-01' })), 'OVERDUE_DATE');
  assert.equal(reason(order({ scheduled_date: null, preferred_date: null })), 'MISSING_DATE');
});

it('flags facts the engine can never assign', () => {
  assert.equal(reason(order({ ac_count: 0 })), 'MISSING_DEVICE_COUNT');
  assert.equal(reason(order({ city_code: null })), 'CITY_UNKNOWN');
});

it('explains a city with no policy, a disabled policy and an expired policy', () => {
  assert.equal(reason(order({ city_code: 'khobar' })), 'NO_AREA_POLICY');
  assert.equal(reason(order(), context({ policies: [policy({ enabled: false })] })), 'AREA_POLICY_DISABLED');
  assert.equal(reason(order(), context({ policies: [policy({ valid_to: '2026-11-07' })] })), 'NO_AREA_POLICY');
});

it('reports paused automation for an order the engine would otherwise take', () => {
  for (const ctx of [
    context({ identity: { outcome: 'unavailable' } }),
    context({ identity: { ...ready, expiresAt: '2026-11-08T08:00:00Z' } }),
    context({ settings: { enabled: false } }),
  ]) assert.equal(reason(order(), ctx), 'AUTOMATION_PAUSED');
});

it('does not ask for action on work the engine still owns or has not reached', () => {
  const pending = classifyOrderAttention(order(), context());
  assert.equal(pending.reason, 'AUTOMATION_PENDING');
  assert.equal(pending.needsAction, false);
  const later = classifyOrderAttention(order({ scheduled_date: '2026-11-12' }), context());
  assert.equal(later.reason, 'SCHEDULED_LATER');
  assert.equal(later.needsAction, false);
});

it('leaves a later order in a city without policy out of the action count until it is close', () => {
  assert.equal(classifyOrderAttention(order({ city_code: 'khobar', scheduled_date: '2026-11-12' }), context()).needsAction, false);
  assert.equal(classifyOrderAttention(order({ city_code: 'khobar', scheduled_date: '2026-11-09' }), context()).needsAction, true);
});

it('a district policy overrides the city policy', () => {
  const policies = [policy(), policy({ district_key: 'A', enabled: false })];
  assert.equal(reason(order(), context({ policies })), 'AREA_POLICY_DISABLED');
  assert.equal(reason(order({ district: 'B' }), context({ policies })), 'AUTOMATION_PENDING');
});

it('never lists assigned or closed orders, and sorts action items oldest first with counts', () => {
  const queue = buildOrderAttentionQueue([
    order({ id: 1, scheduled_date: '2026-11-07' }),
    order({ id: 2, scheduled_date: '2026-03-31' }),
    order({ id: 3 }),
    order({ id: 4, technician_id: 5 }),
    order({ id: 5, status: 'completed' }),
    order({ id: 6, city_code: 'khobar' }),
  ], context());
  assert.deepEqual(queue.items.map((item) => item.id), [2, 1, 6, 3]);
  assert.equal(queue.needsActionCount, 3);
  assert.deepEqual(queue.counts, { OVERDUE_DATE: 2, NO_AREA_POLICY: 1, AUTOMATION_PENDING: 1 });
});

it('surfaces the engine refusal instead of claiming the order is merely waiting', () => {
  const decisions = new Map([[7, { action: 'review', reasonCodes: ['DAILY_ORDER_LIMIT'] }]]);
  const verdict = classifyOrderAttention(order(), context({ decisions }));
  assert.equal(verdict.reason, 'ENGINE_REVIEW');
  assert.equal(verdict.needsAction, true);
  assert.deepEqual(verdict.engineReasons, ['DAILY_ORDER_LIMIT']);
  assert.equal(reason(order(), context({ decisions: new Map([[7, { action: 'assign', reasonCodes: [] }]]) })), 'AUTOMATION_PENDING');
});

it('sends the digest twice a day inside one cron slot, in Riyadh time', () => {
  const at = (iso) => isOrderAttentionDigestDue(Date.parse(iso));
  assert.equal(at('2026-11-08T06:00:00Z'), true); // 09:00 Riyadh
  assert.equal(at('2026-11-08T06:04:59Z'), true);
  assert.equal(at('2026-11-08T06:05:00Z'), false);
  assert.equal(at('2026-11-08T12:00:00Z'), true); // 15:00 Riyadh
  assert.equal(at('2026-11-08T09:00:00Z'), false);
  assert.equal(at('2026-11-08T00:00:00Z'), false);
});

function service({ rows = [], actor = { id: 1 }, snapshot = { policies: [policy()] }, fail } = {}) {
  const calls = [];
  const db = {
    operations: { listAssignmentCandidateRows: async (args) => { calls.push(args); return { results: rows }; } },
    assignmentPolicies: {
      readSnapshot: async () => { if (fail) throw new Error('down'); return snapshot; },
      readAutomationIdentity: async () => ready,
      listRecentAutomationDecisions: async () => [
        { created_at: '2026-11-08T08:50:00Z', decisions: [{ orderId: 7, action: 'review', reasonCodes: ['DAILY_ORDER_LIMIT'] }] },
        { created_at: '2026-11-08T08:00:00Z', decisions: [{ orderId: 7, action: 'review', reasonCodes: ['OLDER'] }] },
      ],
    },
  };
  const notifications = [];
  return { calls, notifications, ...createOrderAttentionService({
    getDatabase: () => db,
    json: (body, status) => ({ body, status }),
    requireRoles: async (_request, _env, roles) => { calls.push(roles); return actor; },
    readAssignmentSettings: async () => ({ enabled: true }),
    notifyUsersByRoles: async (...args) => { notifications.push(args); },
    getToday: () => today,
    shiftDate: () => '2026-12-08',
    now: () => Date.parse('2026-11-08T09:00:00Z'),
  }) };
}

it('limits the endpoint to operations roles', async () => {
  const { list, calls } = service({ actor: null });
  const response = await list({}, {});
  assert.equal(response.status, 403);
  assert.deepEqual(calls[0], ['admin', 'operations_manager']);
});

it('scans from long before today so old orders cannot escape, and reports truncation', async () => {
  const { list, calls } = service({ rows: Array.from({ length: 501 }, (_, i) => order({ id: i + 1 })) });
  const response = await list({}, {});
  assert.equal(response.status, 200);
  assert.equal(calls[1].assignmentState, 'unassigned');
  assert.ok(calls[1].dateFrom <= '2020-01-01');
  assert.equal(calls[1].limit, 501);
  assert.equal(response.body.truncated, true);
  assert.equal(response.body.items.length, 500);
});

it('still returns the orders when policy data cannot be read', async () => {
  const { list } = service({ rows: [order()], fail: true });
  const response = await list({}, {});
  assert.equal(response.status, 200);
  assert.equal(response.body.items[0].reason, 'AUTOMATION_PAUSED');
  assert.equal(response.body.policyDataAvailable, false);
});

it('uses the newest engine decision for each order', async () => {
  const { list } = service({ rows: [order()] });
  const response = await list({}, {});
  assert.equal(response.body.items[0].reason, 'ENGINE_REVIEW');
  assert.deepEqual(response.body.items[0].engineReasons, ['DAILY_ORDER_LIMIT']);
  assert.equal(response.body.automationRunning, true);
});

it('notifies operations managers with counts only, and stays quiet when nothing needs action', async () => {
  const busy = service({ rows: [order({ scheduled_date: '2026-11-01' })] });
  assert.equal((await busy.digest({})).needsActionCount, 1);
  const [[, roles, title, body]] = busy.notifications;
  assert.deepEqual(roles, ['operations_manager']);
  assert.match(title, /طلبات تحتاج إجراء/);
  assert.match(body, /1/);
  assert.doesNotMatch(body, /Synthetic|05\d{8}/);
  const quiet = service({ rows: [] });
  await quiet.digest({});
  assert.equal(quiet.notifications.length, 0);
});

it('alerts that automation is off even when no order is affected yet', async () => {
  const off = service({ rows: [] });
  off.notifications.length = 0;
  const paused = createOrderAttentionService({
    getDatabase: () => ({ operations: { listAssignmentCandidateRows: async () => ({ results: [] }) }, assignmentPolicies: {
      readSnapshot: async () => ({ policies: [] }), readAutomationIdentity: async () => ({ outcome: 'unavailable' }),
      listRecentAutomationDecisions: async () => [] } }),
    json: (body, status) => ({ body, status }), requireRoles: async () => ({ id: 1 }),
    readAssignmentSettings: async () => ({ enabled: true }),
    notifyUsersByRoles: async (...args) => { off.notifications.push(args); },
    getToday: () => today, shiftDate: () => '2026-12-08', now: () => Date.parse('2026-11-08T09:00:00Z'),
  });
  await paused.digest({});
  assert.equal(off.notifications.length, 1);
  assert.match(off.notifications[0][3], /متوقف/);
});
