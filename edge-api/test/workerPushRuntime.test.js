import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';
import { register } from 'node:module';
register('./fixtures/worker-runtime-loader.mjs', import.meta.url);
const { default: worker } = await import('../src/services/applicationService.js');
const originalFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = originalFetch; });
const env = () => ({ SUPABASE_API_MODE: 'test', SUPABASE_URL: 'https://example.supabase.co', SUPABASE_SECRET_KEY: 'sb_secret_fixture' });

test('Worker consumes an outbox ID, claims its lease and records no recipients before acknowledging', async () => {
  const calls = []; let acked = false; let retried = false;
  globalThis.fetch = async (url, init = {}) => {
    const path = new URL(url).pathname; calls.push({ path, body: init.body ? JSON.parse(init.body) : null });
    if (path.endsWith('/claim_assignment_push_outbox')) return Response.json({ claimed: true, outboxId: 19, userId: 51, leaseToken: '60a29002-e89e-41d3-a456-426614174000', payload: { title: 'New task', body: 'SO ID 987654' } });
    if (path.endsWith('/finish_assignment_push_outbox')) return Response.json({ status: 'no_recipients' });
    if (path.includes('/push_subscriptions') || path.includes('/fcm_device_tokens')) return Response.json([]);
    throw new Error(`Unexpected database call: ${path}`);
  };
  await worker.queue({ messages: [{ body: { type: 'assignmentPushOutbox', outboxId: 19 }, ack() { acked = true; }, retry() { retried = true; } }] }, env());
  assert.equal(calls.some(x => x.path.endsWith('/claim_assignment_push_outbox')), true);
  assert.equal(calls.find(x => x.path.endsWith('/finish_assignment_push_outbox'))?.body.p_outcome, 'no_recipients');
  assert.equal(acked, true); assert.equal(retried, false);
});

test('scheduled Worker recovers pending outbox records even without an open browser', async () => {
  const batches = []; const calls = []; const waits = [];
  globalThis.fetch = async (url) => {
    const path = new URL(url).pathname; calls.push(path);
    if (path.endsWith('/list_pending_assignment_push_outbox')) return Response.json([{ outboxId: 33 }]);
    if (path.endsWith('/record_assignment_push_enqueued')) return Response.json({ recordedCount: 1 });
    return Response.json([]);
  };
  await worker.scheduled({}, { ...env(), IMPORT_JOBS_QUEUE: { sendBatch: async messages => batches.push(messages) } }, { waitUntil: p => waits.push(p) });
  await Promise.all(waits);
  assert.equal(calls.some(x => x.endsWith('/list_pending_assignment_push_outbox')), true);
  assert.deepEqual(batches.flat().map(x => x.body), [{ type: 'assignmentPushOutbox', outboxId: 33, requestId: '' }]);
});
