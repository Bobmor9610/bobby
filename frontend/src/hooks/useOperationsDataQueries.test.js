import {
  ANALYTICS_STALE_MS,
  REFERENCE_STALE_MS,
  TASK_CACHE_MAX_KEYS,
  TASK_STALE_MS,
  attachOperationsQueryLifecycle,
  createMemoryQueryCache,
  createOperationsQueryController,
  parseRetryAfter,
  selectQueryStateForKey,
} from './useOperationsTaskList';
import { createOperationsAnalyticsController } from './useOperationsAnalyticsData';
import { createOperationsReferenceController } from './useOperationsReferenceData';
import {
  createOperationsEventOrigin,
  createOperationsEventOriginGuard,
  dispatchOperationsUpdate,
} from '../utils/operations/events';

const deferred = () => {
  let resolve;
  let reject;
  const promise = new Promise((resolvePromise, rejectPromise) => {
    resolve = resolvePromise;
    reject = rejectPromise;
  });
  return { promise, reject, resolve };
};

const flushMicrotasks = async () => {
  for (let turn = 0; turn < 8; turn += 1) await Promise.resolve();
};

describe('operations data query controllers', () => {
  afterEach(() => {
    jest.useRealTimers();
    jest.restoreAllMocks();
  });

  test('deduplicates an identical in-flight query key', async () => {
    const pending = deferred();
    const fetcher = jest.fn(() => pending.promise);
    const controller = createOperationsQueryController({
      cache: createMemoryQueryCache(10),
      fetcher,
      staleMs: TASK_STALE_MS,
    });

    const first = controller.load('tasks:a', { page: 1 });
    const second = controller.load('tasks:a', { page: 1 });

    expect(second).toBe(first);
    expect(fetcher).toHaveBeenCalledTimes(1);
    pending.resolve({ orders: [{ id: 1 }] });
    await first;
    expect(controller.getState().data.orders).toEqual([{ id: 1 }]);
  });

  test('aborts the obsolete request when its active key changes', async () => {
    const requests = new Map();
    const fetcher = jest.fn((input, { signal, key }) => {
      const pending = deferred();
      requests.set(key, { ...pending, signal });
      signal.addEventListener('abort', () => {
        const error = new Error('aborted');
        error.name = 'AbortError';
        pending.reject(error);
      }, { once: true });
      return pending.promise;
    });
    const controller = createOperationsQueryController({
      cache: createMemoryQueryCache(10),
      fetcher,
      staleMs: TASK_STALE_MS,
    });

    const obsolete = controller.load('tasks:a', { page: 1 });
    const current = controller.load('tasks:b', { page: 2 });

    expect(requests.get('tasks:a').signal.aborted).toBe(true);
    await expect(obsolete).rejects.toMatchObject({ name: 'AbortError' });
    expect(controller.getState().error).toBeNull();
    requests.get('tasks:b').resolve({ orders: [{ id: 2 }] });
    await current;
    expect(controller.getState()).toMatchObject({ key: 'tasks:b', error: null });
  });

  test('starts a fresh request when navigation returns to an aborted in-flight key', async () => {
    const requests = [];
    const fetcher = jest.fn((input, { signal, key }) => {
      const pending = deferred();
      const request = { ...pending, input, key, signal };
      requests.push(request);
      signal.addEventListener('abort', () => {
        const error = new Error(`aborted ${key}`);
        error.name = 'AbortError';
        pending.reject(error);
      }, { once: true });
      return pending.promise;
    });
    const controller = createOperationsQueryController({
      cache: createMemoryQueryCache(10),
      fetcher,
      staleMs: TASK_STALE_MS,
    });

    const firstA = controller.load('tasks:a', { version: 1 });
    const requestB = controller.load('tasks:b', { version: 1 });
    const secondA = controller.load('tasks:a', { version: 2 });

    expect(secondA).not.toBe(firstA);
    expect(fetcher).toHaveBeenCalledTimes(3);
    expect(requests[0].signal.aborted).toBe(true);
    expect(requests[1].signal.aborted).toBe(true);
    expect(requests[2]).toMatchObject({ input: { version: 2 }, key: 'tasks:a' });
    expect(requests[2].signal.aborted).toBe(false);

    requests[2].resolve({ orders: [{ id: 'fresh-a' }] });
    await expect(secondA).resolves.toEqual({ orders: [{ id: 'fresh-a' }] });
    const settled = await Promise.allSettled([firstA, requestB]);
    expect(settled.map((result) => result.status)).toEqual(['rejected', 'rejected']);
    expect(controller.getState()).toMatchObject({
      data: { orders: [{ id: 'fresh-a' }] },
      error: null,
      key: 'tasks:a',
    });
  });

  test('clears old data as soon as a different query key starts loading', async () => {
    const next = deferred();
    const controller = createOperationsQueryController({
      cache: createMemoryQueryCache(10),
      fetcher: jest.fn((input) => input.key === 'a'
        ? Promise.resolve({ orders: [{ id: 'a-only' }] })
        : next.promise),
      staleMs: TASK_STALE_MS,
    });
    await controller.load('tasks:a', { key: 'a' });
    expect(controller.getState().data).toEqual({ orders: [{ id: 'a-only' }] });

    const loadingB = controller.load('tasks:b', { key: 'b' });
    expect(controller.getState()).toMatchObject({ key: 'tasks:b', loading: true });
    expect(controller.getState().data).toBeNull();

    next.resolve({ orders: [{ id: 'b-only' }] });
    await loadingB;
    expect(controller.getState().data).toEqual({ orders: [{ id: 'b-only' }] });
  });

  test('does not select a previous key result during the render before the next load effect', () => {
    const selected = selectQueryStateForKey({
      data: { orders: [{ id: 'a-only' }] },
      error: new Error('old error'),
      key: 'tasks:a',
      loading: false,
      updatedAt: 123,
    }, 'tasks:b');

    expect(selected).toMatchObject({
      data: null,
      error: null,
      key: 'tasks:b',
      loading: true,
      updatedAt: 0,
    });
  });

  test('does not surface an abort-like failure as an error', async () => {
    const controller = createOperationsQueryController({
      cache: createMemoryQueryCache(10),
      fetcher: async () => {
        const error = new Error('canceled');
        error.code = 'ERR_CANCELED';
        throw error;
      },
      staleMs: TASK_STALE_MS,
    });

    await expect(controller.load('tasks:a', {})).rejects.toMatchObject({ code: 'ERR_CANCELED' });
    expect(controller.getState().error).toBeNull();
  });

  test.each([
    ['ordinary failure', Object.assign(new Error('old failure'), { code: 'OLD_FAILURE' })],
    ['429 failure', Object.assign(new Error('old rate limit'), {
      response: { status: 429, headers: { 'retry-after': '60' } },
    })],
  ])('does not publish a retired generation %s', async (label, oldError) => {
    const pending = deferred();
    const fetcher = jest.fn()
      .mockImplementationOnce(() => pending.promise)
      .mockResolvedValueOnce({ orders: [{ id: 'fresh' }] });
    const controller = createOperationsQueryController({
      cache: createMemoryQueryCache(10),
      fetcher,
      staleMs: TASK_STALE_MS,
    });

    const oldRequest = controller.load('tasks:a', { generation: 'old' });
    controller.invalidate('tasks:a');
    const stateAfterInvalidation = controller.getState();
    pending.reject(oldError);
    await expect(oldRequest).rejects.toBe(oldError);
    await flushMicrotasks();

    expect(controller.getState()).toBe(stateAfterInvalidation);
    expect(controller.getState()).toMatchObject({
      data: null,
      error: null,
      key: 'tasks:a',
      loading: true,
      rateLimitedUntil: 0,
      updatedAt: 0,
    });
    await expect(controller.load('tasks:a', { generation: 'fresh' }, { force: true }))
      .resolves.toEqual({ orders: [{ id: 'fresh' }] });
    expect(fetcher).toHaveBeenCalledTimes(2);
  });

  test('publishes an ordinary error from the current generation', async () => {
    const currentError = new Error('current failure');
    const controller = createOperationsQueryController({
      cache: createMemoryQueryCache(10),
      fetcher: jest.fn(async () => { throw currentError; }),
      staleMs: TASK_STALE_MS,
    });

    await expect(controller.load('tasks:a', {})).rejects.toBe(currentError);
    expect(controller.getState()).toMatchObject({
      error: currentError,
      key: 'tasks:a',
      loading: false,
      rateLimitedUntil: 0,
    });
  });

  test('uses the configured 5 and 10 minute freshness windows while visible', async () => {
    jest.useFakeTimers();
    let now = Date.parse('2026-08-09T08:00:00.000Z');
    jest.setSystemTime(now);
    const fetcher = jest.fn(async () => ({ ok: true }));
    const controller = createOperationsQueryController({
      cache: createMemoryQueryCache(10),
      fetcher,
      staleMs: TASK_STALE_MS,
      now: () => now,
    });
    await controller.load('tasks:a', {});
    const visibility = jest.spyOn(document, 'visibilityState', 'get').mockReturnValue('visible');
    const cleanup = attachOperationsQueryLifecycle({
      controller,
      documentObject: document,
      getQuery: () => ({ input: {}, key: 'tasks:a' }),
      staleMs: TASK_STALE_MS,
      windowObject: window,
    });

    now += TASK_STALE_MS - 1;
    jest.setSystemTime(now);
    document.dispatchEvent(new Event('visibilitychange'));
    await flushMicrotasks();
    expect(fetcher).toHaveBeenCalledTimes(1);

    now += 1;
    jest.setSystemTime(now);
    document.dispatchEvent(new Event('visibilitychange'));
    await flushMicrotasks();
    expect(fetcher).toHaveBeenCalledTimes(2);
    expect(TASK_STALE_MS).toBe(5 * 60 * 1000);
    expect(ANALYTICS_STALE_MS).toBe(10 * 60 * 1000);
    expect(REFERENCE_STALE_MS).toBe(10 * 60 * 1000);

    visibility.mockReturnValue('hidden');
    document.dispatchEvent(new Event('visibilitychange'));
    now += TASK_STALE_MS;
    jest.setSystemTime(now);
    jest.advanceTimersByTime(TASK_STALE_MS * 2);
    await flushMicrotasks();
    expect(fetcher).toHaveBeenCalledTimes(2);

    visibility.mockReturnValue('visible');
    document.dispatchEvent(new Event('visibilitychange'));
    await flushMicrotasks();
    expect(fetcher).toHaveBeenCalledTimes(3);

    cleanup();
    now += TASK_STALE_MS;
    jest.setSystemTime(now);
    document.dispatchEvent(new Event('visibilitychange'));
    jest.advanceTimersByTime(TASK_STALE_MS);
    await flushMicrotasks();
    expect(fetcher).toHaveBeenCalledTimes(3);
  });

  test('invalidates hidden updates without fetching and refreshes immediately when visible', () => {
    jest.useFakeTimers();
    const visibility = jest.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden');
    const controller = {
      invalidate: jest.fn(),
      load: jest.fn(),
      refreshIfStale: jest.fn(),
    };
    const cleanup = attachOperationsQueryLifecycle({
      controller,
      documentObject: document,
      getQuery: () => ({ input: { page: 1 }, key: 'tasks:a' }),
      staleMs: TASK_STALE_MS,
      windowObject: window,
    });

    window.dispatchEvent(new Event('operations-updated'));
    window.dispatchEvent(new Event('operations-updated'));
    jest.advanceTimersByTime(600);
    expect(controller.invalidate).toHaveBeenCalledTimes(1);
    expect(controller.load).not.toHaveBeenCalled();

    visibility.mockReturnValue('visible');
    document.dispatchEvent(new Event('visibilitychange'));
    expect(controller.refreshIfStale).toHaveBeenCalledTimes(1);
    expect(controller.refreshIfStale).toHaveBeenCalledWith('tasks:a', { page: 1 });

    window.dispatchEvent(new Event('operations-updated'));
    window.dispatchEvent(new Event('operations-updated'));
    jest.advanceTimersByTime(600);
    expect(controller.invalidate).toHaveBeenCalledTimes(2);
    expect(controller.load).toHaveBeenCalledTimes(1);

    cleanup();
    window.dispatchEvent(new Event('operations-updated'));
    jest.advanceTimersByTime(600);
    expect(controller.invalidate).toHaveBeenCalledTimes(2);
  });

  test('service-origin event is suppressed only for its owning lifecycle while external events still refetch', async () => {
    jest.useFakeTimers();
    const fetcher = jest.fn(async () => ({ orders: [{ id: 41, status: 'scheduled' }] }));
    const controller = createOperationsQueryController({
      cache: createMemoryQueryCache(10),
      fetcher,
      staleMs: TASK_STALE_MS,
    });
    const query = { input: { pageSize: 50 }, key: 'tasks:dashboard' };
    await controller.load(query.key, query.input);
    const originGuard = createOperationsEventOriginGuard();
    const originToken = createOperationsEventOrigin();
    originGuard.remember(originToken);
    const cleanup = attachOperationsQueryLifecycle({
      controller,
      documentObject: document,
      getQuery: () => query,
      shouldIgnoreEvent: originGuard.shouldIgnore,
      staleMs: TASK_STALE_MS,
      windowObject: window,
    });

    dispatchOperationsUpdate('technician-status-updated', { originToken });
    jest.advanceTimersByTime(600);
    await flushMicrotasks();
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(controller.getState().data.orders[0]).toMatchObject({ id: 41, status: 'scheduled' });

    dispatchOperationsUpdate('external-sync');
    jest.advanceTimersByTime(600);
    await flushMicrotasks();
    expect(fetcher).toHaveBeenCalledTimes(2);

    const secondOrigin = createOperationsEventOrigin();
    originGuard.remember(secondOrigin);
    dispatchOperationsUpdate('external-sync-while-mutating');
    dispatchOperationsUpdate('technician-status-updated', { originToken: secondOrigin });
    jest.advanceTimersByTime(600);
    await flushMicrotasks();
    expect(fetcher).toHaveBeenCalledTimes(3);

    cleanup();
  });

  test('keeps a hidden invalidation stale when the pre-invalidation request completes', async () => {
    jest.useFakeTimers();
    const requests = [];
    const fetcher = jest.fn((input, { signal }) => {
      const pending = deferred();
      requests.push({ ...pending, input, signal });
      return pending.promise;
    });
    const controller = createOperationsQueryController({
      cache: createMemoryQueryCache(10),
      fetcher,
      staleMs: TASK_STALE_MS,
    });
    const visibility = jest.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden');
    const query = { input: { version: 'current' }, key: 'tasks:a' };
    const oldRequest = controller.load(query.key, { version: 'old' });
    const cleanup = attachOperationsQueryLifecycle({
      controller,
      documentObject: document,
      getQuery: () => query,
      staleMs: TASK_STALE_MS,
      windowObject: window,
    });

    window.dispatchEvent(new Event('operations-updated'));
    jest.advanceTimersByTime(600);
    expect(fetcher).toHaveBeenCalledTimes(1);

    requests[0].resolve({ orders: [{ id: 'old' }] });
    await oldRequest;
    await flushMicrotasks();
    expect(controller.getState()).toMatchObject({ data: null, updatedAt: 0 });

    visibility.mockReturnValue('visible');
    document.dispatchEvent(new Event('visibilitychange'));
    expect(fetcher).toHaveBeenCalledTimes(2);
    expect(requests[1].input).toEqual({ version: 'current' });
    requests[1].resolve({ orders: [{ id: 'fresh' }] });
    await flushMicrotasks();
    expect(controller.getState().data).toEqual({ orders: [{ id: 'fresh' }] });

    cleanup();
  });

  test('visible invalidation replaces a pending generation and old finally preserves the new entry', async () => {
    jest.useFakeTimers();
    const requests = [];
    const fetcher = jest.fn((input, { signal }) => {
      const pending = deferred();
      requests.push({ ...pending, input, signal });
      return pending.promise;
    });
    const controller = createOperationsQueryController({
      cache: createMemoryQueryCache(10),
      fetcher,
      staleMs: TASK_STALE_MS,
    });
    jest.spyOn(document, 'visibilityState', 'get').mockReturnValue('visible');
    const query = { input: { version: 'fresh' }, key: 'tasks:a' };
    const oldRequest = controller.load(query.key, { version: 'old' });
    const cleanup = attachOperationsQueryLifecycle({
      controller,
      documentObject: document,
      getQuery: () => query,
      staleMs: TASK_STALE_MS,
      windowObject: window,
    });

    window.dispatchEvent(new Event('operations-updated'));
    jest.advanceTimersByTime(600);
    expect(fetcher).toHaveBeenCalledTimes(2);
    expect(requests[0].signal.aborted).toBe(true);
    expect(requests[1].input).toEqual({ version: 'fresh' });

    requests[0].resolve({ orders: [{ id: 'old' }] });
    await oldRequest;
    await flushMicrotasks();
    const freshRequest = controller.load(query.key, query.input, { force: true });
    const sameFreshRequest = controller.load(query.key, query.input, { force: true });
    expect(sameFreshRequest).toBe(freshRequest);
    expect(fetcher).toHaveBeenCalledTimes(2);

    requests[1].resolve({ orders: [{ id: 'fresh' }] });
    await freshRequest;
    expect(controller.getState()).toMatchObject({
      data: { orders: [{ id: 'fresh' }] },
      key: 'tasks:a',
    });

    cleanup();
  });

  test.each([
    ['analytics', createOperationsAnalyticsController],
    ['reference data', createOperationsReferenceController],
  ])('does not refresh fresh %s data before ten minutes', async (label, createController) => {
    let now = Date.parse('2026-08-09T08:00:00.000Z');
    const fetcher = jest.fn(async () => ({ label }));
    const controller = createController({
      cache: createMemoryQueryCache(2),
      fetcher,
      now: () => now,
    });
    await controller.load(label, {});

    now += (10 * 60 * 1000) - 1;
    await controller.refreshIfStale(label, {});
    expect(fetcher).toHaveBeenCalledTimes(1);

    now += 1;
    await controller.refreshIfStale(label, {});
    expect(fetcher).toHaveBeenCalledTimes(2);
  });

  test('parses delta-seconds and HTTP-date Retry-After values', () => {
    const now = Date.parse('2026-08-09T08:00:00.000Z');
    expect(parseRetryAfter('15', now)).toBe(now + 15_000);
    expect(parseRetryAfter('Sun, 09 Aug 2026 08:01:00 GMT', now)).toBe(now + 60_000);
    expect(parseRetryAfter('invalid', now)).toBe(now);
  });

  test('blocks only the rate-limited key without scheduling an automatic retry', async () => {
    jest.useFakeTimers();
    let now = Date.parse('2026-08-09T08:00:00.000Z');
    jest.setSystemTime(now);
    const fetcher = jest.fn(async (input) => {
      if (input.id === 'limited') {
        const error = new Error('rate limited');
        error.response = { status: 429, headers: { 'retry-after': '15' } };
        throw error;
      }
      return { id: input.id };
    });
    const controller = createOperationsQueryController({
      cache: createMemoryQueryCache(10),
      fetcher,
      now: () => now,
      staleMs: TASK_STALE_MS,
    });

    await expect(controller.load('tasks:limited', { id: 'limited' })).rejects.toMatchObject({ response: { status: 429 } });
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(controller.getState().error).toMatchObject({ response: { status: 429 } });
    expect(controller.getState().rateLimitedUntil).toBe(now + 15_000);
    await expect(controller.load('tasks:limited', { id: 'limited' }, { force: true })).resolves.toBeNull();
    expect(fetcher).toHaveBeenCalledTimes(1);
    jest.advanceTimersByTime(30_000);
    await Promise.resolve();
    expect(fetcher).toHaveBeenCalledTimes(1);

    await expect(controller.load('tasks:other', { id: 'other' })).resolves.toEqual({ id: 'other' });
    expect(fetcher).toHaveBeenCalledTimes(2);

    now += 15_000;
    jest.setSystemTime(now);
    await expect(controller.load('tasks:limited', { id: 'limited' }, { force: true })).rejects.toMatchObject({ response: { status: 429 } });
    expect(fetcher).toHaveBeenCalledTimes(3);
  });

  test('keeps at most ten task results in memory and never writes order rows to storage', () => {
    const write = jest.spyOn(Storage.prototype, 'setItem');
    const cache = createMemoryQueryCache(TASK_CACHE_MAX_KEYS);
    for (let index = 1; index <= 11; index += 1) {
      cache.set(`tasks:${index}`, { data: { orders: [{ id: index }] }, updatedAt: index });
    }

    expect(cache.size).toBe(10);
    expect(cache.get('tasks:1')).toBeUndefined();
    expect(cache.get('tasks:2').data.orders).toEqual([{ id: 2 }]);
    expect(write).not.toHaveBeenCalled();
  });

  test('generation tracking preserves the ten-key task LRU behavior', async () => {
    const fetcher = jest.fn(async (input) => ({ orders: [{ id: input.id }] }));
    const controller = createOperationsQueryController({
      cache: createMemoryQueryCache(TASK_CACHE_MAX_KEYS),
      fetcher,
      staleMs: TASK_STALE_MS,
    });
    for (let id = 1; id <= 11; id += 1) {
      await controller.load(`tasks:${id}`, { id });
    }
    expect(fetcher).toHaveBeenCalledTimes(11);

    await controller.load('tasks:11', { id: 11 });
    expect(fetcher).toHaveBeenCalledTimes(11);

    await controller.load('tasks:1', { id: 1 });
    expect(fetcher).toHaveBeenCalledTimes(12);
  });
});
