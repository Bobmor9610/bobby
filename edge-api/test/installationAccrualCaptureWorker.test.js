import assert from 'node:assert/strict';
import { afterEach, mock, test } from 'node:test';
import { register } from 'node:module';
register('./fixtures/worker-runtime-loader.mjs', import.meta.url);
const { default: worker } = await import('../src/services/applicationService.js');
const { runInstallationCapture, isInstallationCaptureEnabled } = await import('../src/services/installationAccrualCapture.js');
const originalFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = originalFetch; mock.timers.reset(); });

const ALERT_CRON = '2-59/10 * * * *';
const noon = { cron: ALERT_CRON, scheduledTime: Date.parse('2026-12-12T09:02:00Z') };

function env(extra = {}) {
  return { SUPABASE_API_MODE: 'test', SUPABASE_URL: 'https://example.supabase.co', SUPABASE_SECRET_KEY: 'sb_secret_fixture', ...extra };
}

function fakeSupabase({ captureStatus = 200 } = {}) {
  const calls = [];
  globalThis.fetch = async (url, init = {}) => {
    const parsed = new URL(url);
    calls.push({ method: init.method || 'GET', path: parsed.pathname.replace(/^.*\/rest\/v1\//, ''), body: init.body ? JSON.parse(init.body) : null });
    if (parsed.pathname.endsWith('/rpc/inst_capture_accruals')) {
      if (captureStatus !== 200) return Response.json({ code: 'XX000', message: 'detail with stored values' }, { status: captureStatus });
      return Response.json({ created: 2, repriced: 0, reversed: 0, requalified: 0, autoApproved: 0 });
    }
    if (parsed.pathname.endsWith('/rpc/inst_prepare_claim_drafts')) return Response.json({ drafted: 1 });
    if (parsed.pathname.endsWith('/rpc/inst_auto_match_collections')) return Response.json({ matched: 0, enabled: false });
    if (parsed.pathname.endsWith('/rpc/inst_prepare_settlement_drafts')) return Response.json({ drafted: 1, suggested: 0 });
    if ((init.method || 'GET') !== 'GET') return new Response(null, { status: 204 });
    return Response.json([]);
  };
  return calls;
}

async function runScheduled(event, workerEnv) {
  const waits = [];
  await worker.scheduled(event, workerEnv, { waitUntil: (promise) => waits.push(promise) });
  return Promise.allSettled(waits);
}

const quiet = (t) => { for (const name of ['log', 'error', 'warn', 'info']) t.mock.method(console, name, () => {}); };

test('the switch is on only for exactly "true"', () => {
  for (const value of [undefined, '', 'false', 'TRUE', '1', 'yes']) assert.equal(isInstallationCaptureEnabled({ INSTALLATION_ACCRUALS_ENABLED: value }), false);
  assert.equal(isInstallationCaptureEnabled({ INSTALLATION_ACCRUALS_ENABLED: 'true' }), true);
});

test('with the switch off the alert cron never calls the capture', async (t) => {
  quiet(t);
  mock.timers.enable({ apis: ['Date'], now: noon.scheduledTime });
  const calls = fakeSupabase();
  await runScheduled(noon, env());
  assert.equal(calls.some((call) => call.path.startsWith('rpc/inst_')), false);
});

test('with the switch on the alert cron captures once with limit 500, prepares claim drafts, auto-matches, then prepares settlements', async (t) => {
  quiet(t);
  mock.timers.enable({ apis: ['Date'], now: noon.scheduledTime });
  const calls = fakeSupabase();
  await runScheduled(noon, env({ INSTALLATION_ACCRUALS_ENABLED: 'true' }));
  assert.deepEqual(calls.filter((call) => call.path.startsWith('rpc/inst_')), [
    { method: 'POST', path: 'rpc/inst_capture_accruals', body: { p_limit: 500 } },
    { method: 'POST', path: 'rpc/inst_prepare_claim_drafts', body: {} },
    { method: 'POST', path: 'rpc/inst_auto_match_collections', body: { p_limit: 200 } },
    { method: 'POST', path: 'rpc/inst_prepare_settlement_drafts', body: {} },
  ]);
});

test('a failed capture does not prepare drafts', async (t) => {
  quiet(t);
  mock.timers.enable({ apis: ['Date'], now: noon.scheduledTime });
  const calls = fakeSupabase({ captureStatus: 500 });
  await runScheduled(noon, env({ INSTALLATION_ACCRUALS_ENABLED: 'true' }));
  assert.equal(calls.some((call) => call.path === 'rpc/inst_prepare_claim_drafts'), false);
  assert.equal(calls.some((call) => call.path === 'rpc/inst_auto_match_collections'), false);
  assert.equal(calls.some((call) => call.path === 'rpc/inst_prepare_settlement_drafts'), false);
});

test('a failed auto-match keeps the capture and draft counts', async () => {
  const logs = [];
  const logger = { info: (...a) => logs.push(['info', ...a]), warn: (...a) => logs.push(['warn', ...a]), error: (...a) => logs.push(['error', ...a]) };
  const db = { installation: { captureAccruals: async () => ({ created: 3 }), prepareClaimDrafts: async () => ({ drafted: 1 }),
    autoMatchCollections: async () => { throw Object.assign(new Error('detail'), { code: 'PT409' }); } } };
  const result = await runInstallationCapture({}, { getDatabase: () => db, logger });
  assert.equal(result.failed, true);
  assert.equal(result.created, 3);
  assert.equal(result.drafted, 1);
  assert.equal(result.matched, 0);
  assert.deepEqual(logs[0], ['error', 'Installation accrual capture failed', { code: 'PT409', status: 0, error: '' }]);
  assert.equal(logs[1][0], 'info');
});

test('with the switch on the */5 cron never calls the capture', async (t) => {
  quiet(t);
  mock.timers.enable({ apis: ['Date'], now: noon.scheduledTime });
  const calls = fakeSupabase();
  await runScheduled({ cron: '*/5 * * * *', scheduledTime: noon.scheduledTime }, env({ INSTALLATION_ACCRUALS_ENABLED: 'true' }));
  assert.equal(calls.some((call) => call.path.startsWith('rpc/inst_')), false);
});

test('a failing capture is logged by code only and never rejects', async () => {
  const logs = [];
  const logger = { info: (...a) => logs.push(['info', ...a]), warn: (...a) => logs.push(['warn', ...a]), error: (...a) => logs.push(['error', ...a]) };
  const failing = (code) => ({ installation: { captureAccruals: async () => { throw Object.assign(new Error('detail with stored values'), { code }); },
    prepareClaimDrafts: async () => assert.fail('drafts after a failed capture') } });
  let result = await runInstallationCapture({}, { getDatabase: () => failing('XX000'), logger });
  assert.equal(result.failed, true);
  assert.deepEqual(logs, [['error', 'Installation accrual capture failed', { code: 'XX000', status: 0, error: '' }]]);
  logs.length = 0;
  result = await runInstallationCapture({}, { getDatabase: () => failing('55P03'), logger });
  assert.equal(result.skipped, '55P03');
  assert.equal(result.failed, false);
  assert.deepEqual(logs, [['warn', 'Installation accrual capture skipped', { code: '55P03' }]]);
});

test('counts are logged without ids, and a quiet sweep logs nothing', async () => {
  const logs = [];
  const logger = { info: (...a) => logs.push(a), warn: () => {}, error: () => {} };
  const db = (counts, drafts = { drafted: 0 }, matches = { matched: 0 }, settlements = { drafted: 0, suggested: 0 }) => ({ installation: {
    captureAccruals: async () => counts, prepareClaimDrafts: async () => drafts, autoMatchCollections: async () => matches,
    prepareSettlementDrafts: async () => settlements } });
  await runInstallationCapture({}, { getDatabase: () => db({ created: 0, repriced: 0, reversed: 0, requalified: 0, autoApproved: 0 }), logger });
  assert.deepEqual(logs, []);
  const result = await runInstallationCapture({}, { getDatabase: () => db({ created: 4, reversed: 1 }, { drafted: 2 }, { matched: 5 },
    { drafted: 3, suggested: 1 }), logger });
  assert.equal(result.created, 4);
  assert.equal(result.drafted, 2);
  assert.equal(result.matched, 5);
  assert.equal(result.settlementsDrafted, 3);
  assert.equal(result.deductionsSuggested, 1);
  assert.deepEqual(Object.keys(logs[0][1]).sort(), ['autoApproved', 'created', 'deductionsSuggested', 'drafted', 'failed', 'matched', 'repriced',
    'requalified', 'reversed', 'settlementsDrafted', 'skipped']);
});
