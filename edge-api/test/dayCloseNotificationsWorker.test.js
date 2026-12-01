import assert from 'node:assert/strict';
import { afterEach, mock, test } from 'node:test';
import { register } from 'node:module';
register('./fixtures/worker-runtime-loader.mjs', import.meta.url);
const { default: worker } = await import('../src/services/applicationService.js');
const originalFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = originalFetch; mock.timers.reset(); });
const env = (flag) => ({ SUPABASE_API_MODE: 'test', SUPABASE_URL: 'https://example.supabase.co', SUPABASE_SECRET_KEY: 'sb_secret_fixture', DAY_CLOSE_NOTIFICATIONS_ENABLED: flag });

function fakeSupabase() {
  const calls = [];
  globalThis.fetch = async (url, init = {}) => {
    const parsed = new URL(url);
    const path = parsed.pathname;
    const method = init.method || 'GET';
    calls.push({ method, path, search: parsed.search, body: init.body ? JSON.parse(init.body) : null });
    if (path.endsWith('/day_close_notifications') && method === 'POST') return Response.json([{ kind: 'day_close_reminder' }]);
    if (path.endsWith('/user_workspace_roles')) return Response.json([{ user_id: 11, role: 'operations_manager' }]);
    if (path.endsWith('/users')) return Response.json([{ id: 11, role: 'operations_manager', status: 'active' }]);
    if (path.endsWith('/rpc/create_operational_notification')) return Response.json({ notificationId: 5, outboxId: 9 });
    if (method === 'PATCH' || method === 'DELETE') return new Response(null, { status: 204 });
    return Response.json([]);
  };
  return calls;
}

// 21:32 Riyadh: the Staging alert cron's first firing after 21:30.
const event = { cron: '2-59/10 * * * *', scheduledTime: Date.parse('2026-12-01T18:32:00Z') };

test('the Staging alert cron sends the 21:30 reminder through the claim table and the notification RPC', async () => {
  mock.timers.enable({ apis: ['Date'], now: event.scheduledTime });
  const calls = fakeSupabase();
  const waits = [];
  await worker.scheduled(event, env('true'), { waitUntil: (promise) => waits.push(promise) });
  await Promise.all(waits);
  const claim = calls.find((call) => call.method === 'POST' && call.path.endsWith('/day_close_notifications'));
  assert.deepEqual(claim.body, { kind: 'day_close_reminder', operational_date: '2026-12-01', trigger_source: 'cron' });
  assert.match(claim.search, /on_conflict=kind%2Coperational_date/);
  const rpc = calls.filter((call) => call.path.endsWith('/rpc/create_operational_notification'));
  assert.equal(rpc.length, 1);
  assert.equal(rpc[0].body.p_user_id, 11);
  assert.equal(rpc[0].body.p_kind, 'day_close_reminder');
  assert.equal(rpc[0].body.p_target_role, 'operations_manager');
  assert.ok(calls.some((call) => call.method === 'PATCH' && call.path.endsWith('/day_close_notifications')));
});

test('with the flag off the cron touches no day-close data', async () => {
  mock.timers.enable({ apis: ['Date'], now: event.scheduledTime });
  const calls = fakeSupabase();
  const waits = [];
  await worker.scheduled(event, env('false'), { waitUntil: (promise) => waits.push(promise) });
  await Promise.all(waits);
  assert.equal(calls.some((call) => /day_close_notifications|operations_day_snapshots|create_operational_notification/.test(call.path)), false);
});
