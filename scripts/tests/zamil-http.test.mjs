import test from 'node:test';
import assert from 'node:assert/strict';
import { fetchZamilJson, requestWithFreshLogin } from '../zamil-http.mjs';
import { createZamilOrderSourceEngine } from '../../edge-api/src/sync/sources/zamil/zamilOrderSourceEngine.js';

test('full export cancellation aborts a stalled body without fetching another page', async () => {
  const controller = new AbortController();
  const deadline = new Error('full export deadline');
  let calls = 0;
  let requestSignal;
  const engine = createZamilOrderSourceEngine({
    requestZamil: (_, path, options) => fetchZamilJson(path, options, {
      timeoutMs: 500,
      fetchImpl: async (_, { signal }) => {
        calls += 1;
        requestSignal = signal;
        return { ok: true, json: () => {
          controller.abort(deadline);
          return new Promise(() => {});
        } };
      },
    }),
  });
  await assert.rejects(engine.fetchPreview({}, { scope: 'full', signal: controller.signal }), error => error === deadline);
  assert.equal(calls, 1);
  assert.equal(requestSignal.aborted, true);
});

test('aborts stalled login without retrying or exposing credentials', async () => {
  let calls = 0;
  let signal;
  await assert.rejects(fetchZamilJson('https://example.invalid', { method: 'POST' }, {
    timeoutMs: 5,
    fetchImpl: async (_, options) => { calls++; signal = options.signal; return new Promise(() => {}); },
  }), /timed out/);
  assert.equal(calls, 1);
  assert.equal(signal.aborted, true);
});
test('bounds stalled body and retries GET only once', async () => {
  let calls = 0;
  const result = await fetchZamilJson('https://example.invalid', {}, {
    timeoutMs: 5,
    fetchImpl: async () => (++calls === 1
      ? { ok: true, json: () => new Promise(() => {}) }
      : { ok: true, json: async () => ({ orders: [] }) }),
  });
  assert.equal(calls, 2);
  assert.deepEqual(result.body, { orders: [] });
});
test('does not retry authentication failure', async () => {
  let calls = 0;
  await assert.rejects(fetchZamilJson('https://example.invalid', {}, {
    fetchImpl: async () => { calls++; return { ok: false, status: 401, json: async () => ({ secret: 'private' }) }; },
  }), /Zamil request failed/);
  assert.equal(calls, 1);
});

test('keeps the HTTP status of an authentication failure without its body', async () => {
  await assert.rejects(fetchZamilJson('https://example.invalid', {}, {
    fetchImpl: async () => ({ ok: false, status: 401, json: async () => ({ secret: 'private' }) }),
  }), (error) => error.status === 401 && !String(error.message).includes('private'));
});

test('signs in again once after Zamil rejects a cached login', async () => {
  let calls = 0;
  let dropped = 0;
  const result = await requestWithFreshLogin(async () => {
    calls += 1;
    if (calls === 1) throw Object.assign(new Error('Zamil request failed'), { status: 401 });
    return 'ok';
  }, () => { dropped += 1; return true; });
  assert.equal(result, 'ok');
  assert.equal(calls, 2);
  assert.equal(dropped, 1);
});

test('does not retry a 401 when there is no cached login to drop, nor other failures', async () => {
  let calls = 0;
  await assert.rejects(requestWithFreshLogin(async () => { calls += 1; throw Object.assign(new Error('x'), { status: 401 }); }, () => false));
  await assert.rejects(requestWithFreshLogin(async () => { calls += 1; throw Object.assign(new Error('y'), { status: 500 }); }, () => true));
  assert.equal(calls, 2);
});

test('also signs in again after a 403 for a revoked session', async () => {
  let calls = 0;
  const result = await requestWithFreshLogin(async () => {
    calls += 1;
    if (calls === 1) throw Object.assign(new Error('Zamil request failed'), { status: 403 });
    return 'ok';
  }, () => true);
  assert.equal(result, 'ok');
  assert.equal(calls, 2);
});
