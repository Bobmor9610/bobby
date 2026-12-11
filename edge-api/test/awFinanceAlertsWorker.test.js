import assert from 'node:assert/strict';
import { afterEach, mock, test } from 'node:test';
import { register } from 'node:module';
register('./fixtures/worker-runtime-loader.mjs', import.meta.url);
const { default: worker } = await import('../src/services/applicationService.js');
const originalFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = originalFetch; mock.timers.reset(); });

const ALERT_CRON = '2-59/10 * * * *';
const FLAGS = ['AW_V2_HTTP_ENABLED', 'AW_V2_WRITES_ENABLED', 'FINANCE_HTTP_ENABLED'];

// Any access to the R2 binding counts as an R2 call.
function recordingBucket() {
  const touched = [];
  const bucket = new Proxy({}, { get: (_, key) => { touched.push(String(key)); return async () => null; } });
  return { bucket, touched };
}

function env(flags, extra = {}) {
  return {
    SUPABASE_API_MODE: 'test',
    SUPABASE_URL: 'https://example.supabase.co',
    SUPABASE_SECRET_KEY: 'sb_secret_fixture',
    ...Object.fromEntries(FLAGS.map((name, bit) => [name, flags & (1 << bit) ? 'true' : 'false'])),
    ...extra,
  };
}

function fakeSupabase({ claimFails = false } = {}) {
  const calls = [];
  globalThis.fetch = async (url, init = {}) => {
    const parsed = new URL(url);
    const method = init.method || 'GET';
    calls.push({ method, path: parsed.pathname, body: init.body ? JSON.parse(init.body) : null });
    if (parsed.pathname.endsWith('/rpc/fin_claim_accountant_alerts')) {
      if (claimFails) return Response.json({ code: 'XX000', message: 'internal error with detail' }, { status: 500 });
      return Response.json({ claimed: 1, notified: 2 });
    }
    if (parsed.pathname.endsWith('/rpc/fin_read_invariants')) return Response.json({ ok: true });
    if (method === 'PATCH' || method === 'DELETE') return new Response(null, { status: 204 });
    return Response.json([]);
  };
  return calls;
}

async function runScheduled(event, workerEnv) {
  const waits = [];
  await worker.scheduled(event, workerEnv, { waitUntil: (promise) => waits.push(promise) });
  const settled = await Promise.allSettled(waits);
  return { waits, settled };
}

const noon = { cron: ALERT_CRON, scheduledTime: Date.parse('2026-12-09T09:02:00Z') }; // 12:02 Riyadh
const night = { cron: ALERT_CRON, scheduledTime: Date.parse('2026-12-09T00:02:00Z') }; // 03:02 Riyadh

test('with any accounting flag off the alert cron makes no database or R2 call at all', async () => {
  for (let flags = 0; flags < 7; flags += 1) {
    for (const event of [noon, night]) {
      mock.timers.enable({ apis: ['Date'], now: event.scheduledTime });
      const calls = fakeSupabase();
      const { bucket, touched } = recordingBucket();
      await runScheduled(event, env(flags, { FILES_BUCKET: bucket, FINANCE_FILE_CLEANUP_ENABLED: 'true' }));
      assert.deepEqual(calls, [], `flags=${flags}`);
      assert.deepEqual(touched, [], `flags=${flags}`);
      mock.timers.reset();
    }
  }
});

test('with all flags on, the */5 cron never calls a finance RPC or R2 from the sweep', async (t) => {
  // The */5 cron runs the other scheduled jobs against the fake database; their own logs are not under test.
  t.mock.method(console, 'log', () => {});
  t.mock.method(console, 'error', () => {});
  t.mock.method(console, 'warn', () => {});
  t.mock.method(console, 'info', () => {});
  for (const scheduledTime of [noon.scheduledTime, night.scheduledTime]) {
    mock.timers.enable({ apis: ['Date'], now: scheduledTime });
    const calls = fakeSupabase();
    const { bucket, touched } = recordingBucket();
    await runScheduled({ cron: '*/5 * * * *', scheduledTime }, env(7, { FILES_BUCKET: bucket, FINANCE_FILE_CLEANUP_ENABLED: 'true' }));
    assert.equal(calls.some((call) => /\/rpc\/(fin|aw)_/.test(call.path)), false);
    assert.deepEqual(touched, []);
    mock.timers.reset();
  }
});

test('with all flags on, the alert cron claims once with limit 50 and reads invariants only at 03:02 Riyadh', async () => {
  mock.timers.enable({ apis: ['Date'], now: noon.scheduledTime });
  let calls = fakeSupabase();
  const first = recordingBucket();
  await runScheduled(noon, env(7, { FILES_BUCKET: first.bucket }));
  assert.deepEqual(calls.map((call) => [call.method, call.path.replace(/^.*\/rest\/v1\//, ''), call.body]), [['POST', 'rpc/fin_claim_accountant_alerts', { p_limit: 50 }]]);
  assert.deepEqual(first.touched, []);
  mock.timers.reset();

  mock.timers.enable({ apis: ['Date'], now: night.scheduledTime });
  calls = fakeSupabase();
  await runScheduled(night, env(7));
  assert.deepEqual(calls.map((call) => call.path.replace(/^.*\/rest\/v1\//, '')), ['rpc/fin_claim_accountant_alerts', 'rpc/fin_read_invariants']);
});

test('a failing claim does not break the monitoring alert job on the same cron', async () => {
  mock.timers.enable({ apis: ['Date'], now: noon.scheduledTime });
  fakeSupabase({ claimFails: true });
  const kvReads = [];
  const kv = { get: async (key) => { kvReads.push(key); return null; }, put: async () => {} };
  const errors = [];
  const originalError = console.error;
  console.error = (...args) => errors.push(args);
  try {
    const { waits, settled } = await runScheduled(noon, env(7, { MONITORING_KV: kv }));
    assert.equal(waits.length, 2);
    assert.deepEqual(settled.map((entry) => entry.status), ['fulfilled', 'fulfilled']);
  } finally {
    console.error = originalError;
  }
  assert.ok(kvReads.length > 0, 'the monitoring alert read its state');
  assert.deepEqual(errors, [['AW finance alert claim failed', { code: 'XX000', status: 500, error: '' }]]);
});

// Orphan finance-file cleanup (Task 39c): a bucket double with cursor paging, head and delete.
const DAY_MS = 24 * 60 * 60 * 1000;
const orphanKey = (n) => `finance/bank_proof/12/00000000-0000-4000-8000-${String(n).padStart(12, '0')}/${n.toString(16).padStart(64, '0')}.pdf`;
function pagedBucket(objects, { pageSize = 2, failList = false } = {}) {
  const store = new Map(objects.map((o) => [o.key, { key: o.key, etag: `etag-${o.key.slice(-12)}`, uploaded: new Date(o.uploaded) }]));
  const calls = [];
  const bucket = {
    async list({ prefix = '', cursor, limit = 1000 } = {}) {
      calls.push(['list', cursor ?? null]);
      if (failList) throw new Error('R2 list failed');
      const keys = [...store.keys()].filter((k) => k.startsWith(prefix)).sort();
      const start = Number(cursor || 0);
      const end = start + Math.min(limit, pageSize);
      return { objects: keys.slice(start, end).map((k) => ({ ...store.get(k) })), truncated: end < keys.length, cursor: end < keys.length ? String(end) : undefined };
    },
    async head(key) { calls.push(['head', key]); return store.has(key) ? { ...store.get(key) } : null; },
    async delete(key) { calls.push(['delete', key]); store.delete(key); },
    async put() { throw new Error('the cleanup never writes'); },
    async get() { throw new Error('the cleanup never reads bodies'); },
  };
  return { bucket, calls, store };
}

test('with all flags on, the 03:02 alert cron deletes only old orphan finance files, after asking SQL', async (t) => {
  t.mock.method(console, 'info', () => {});
  mock.timers.enable({ apis: ['Date'], now: night.scheduledTime });
  const old = night.scheduledTime - 2 * DAY_MS;
  const keys = [1, 2, 3].map(orphanKey);
  const { bucket, calls, store } = pagedBucket([
    { key: keys[0], uploaded: old }, // has a finance_files row
    { key: keys[1], uploaded: old }, // orphan
    { key: keys[2], uploaded: night.scheduledTime - 60 * 1000 }, // younger than 24 h
    { key: 'finance/notes.txt', uploaded: old },
    { key: 'orders/1/photo.jpg', uploaded: old },
  ]);
  const sql = fakeSupabase();
  const original = globalThis.fetch;
  globalThis.fetch = async (url, init = {}) => {
    if (new URL(url).pathname.endsWith('/rpc/fin_read_known_file_keys')) {
      const { p_keys: asked } = JSON.parse(init.body);
      sql.push({ method: 'POST', path: '/rest/v1/rpc/fin_read_known_file_keys', body: { p_keys: asked } });
      return Response.json({ keys: asked.filter((key) => key === keys[0]) });
    }
    return original(url, init);
  };
  await runScheduled(night, env(7, { FILES_BUCKET: bucket, FINANCE_FILE_CLEANUP_ENABLED: 'true' }));
  assert.deepEqual(sql.map((call) => call.path.replace(/^.*\/rest\/v1\//, '')), ['rpc/fin_claim_accountant_alerts', 'rpc/fin_read_invariants', 'rpc/fin_read_known_file_keys']);
  assert.deepEqual(sql[2].body, { p_keys: [keys[0], keys[1]] });
  assert.deepEqual(calls, [['list', null], ['list', '2'], ['head', keys[1]], ['delete', keys[1]]]); // orders/ is outside the listed prefix
  assert.deepEqual([...store.keys()].sort(), ['finance/notes.txt', keys[0], keys[2], 'orders/1/photo.jpg'].sort());
});

test('an R2 failure in the cleanup does not break the monitoring alert job on the same cron', async (t) => {
  mock.timers.enable({ apis: ['Date'], now: night.scheduledTime });
  fakeSupabase();
  const kvReads = [];
  const kv = { get: async (key) => { kvReads.push(key); return null; }, put: async () => {} };
  const errors = [];
  t.mock.method(console, 'error', (...args) => errors.push(args));
  t.mock.method(console, 'info', () => {});
  const { bucket, calls } = pagedBucket([{ key: orphanKey(1), uploaded: 0 }], { failList: true });
  const { waits, settled } = await runScheduled(night, env(7, { MONITORING_KV: kv, FILES_BUCKET: bucket, FINANCE_FILE_CLEANUP_ENABLED: 'true' }));
  assert.equal(waits.length, 2);
  assert.deepEqual(settled.map((entry) => entry.status), ['fulfilled', 'fulfilled']);
  assert.ok(kvReads.length > 0, 'the monitoring alert read its state');
  assert.deepEqual(calls, [['list', null]]);
  assert.deepEqual(errors, [['AW finance file cleanup R2 error', { stage: 'list', name: 'Error' }]]);
});

test('with the three flags on but FINANCE_FILE_CLEANUP_ENABLED off, the 03:02 alert cron never touches R2', async () => {
  mock.timers.enable({ apis: ['Date'], now: night.scheduledTime });
  const calls = fakeSupabase();
  const { bucket, touched } = recordingBucket();
  await runScheduled(night, env(7, { FILES_BUCKET: bucket }));
  assert.deepEqual(touched, []);
  assert.deepEqual(calls.map((call) => call.path.replace(/^.*\/rest\/v1\//, '')), ['rpc/fin_claim_accountant_alerts', 'rpc/fin_read_invariants']);
});
