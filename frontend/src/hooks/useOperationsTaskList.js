import { useCallback, useEffect, useRef, useState } from 'react';
import coreRepository from '../repositories/coreRepository';
import { createOperationsEventOriginGuard, subscribeToOperationsUpdates } from '../utils/operations/events';
import {
  buildTaskListParams,
  classifyTaskMutation,
  getTaskQueryKey,
} from '../utils/operations/taskQuery';

export const TASK_STALE_MS = 5 * 60 * 1000;
export const ANALYTICS_STALE_MS = 10 * 60 * 1000;
export const REFERENCE_STALE_MS = 10 * 60 * 1000;
export const TASK_CACHE_MAX_KEYS = 10;

const isAbortError = (error) => error?.name === 'AbortError' || error?.code === 'ERR_CANCELED';

const readHeader = (headers, name) => {
  if (typeof headers?.get === 'function') return headers.get(name);
  const wanted = String(name).toLowerCase();
  const match = Object.entries(headers || {}).find(([key]) => String(key).toLowerCase() === wanted);
  return match?.[1];
};

export const parseRetryAfter = (value, now = Date.now()) => {
  const text = String(value ?? '').trim();
  if (/^\d+(?:\.\d+)?$/.test(text)) return now + Math.max(0, Number(text) * 1000);
  const parsed = Date.parse(text);
  return Number.isFinite(parsed) ? Math.max(now, parsed) : now;
};

export function createMemoryQueryCache(maxEntries = 10) {
  const limit = Math.max(1, Number(maxEntries) || 1);
  const results = new Map();
  const inFlight = new Map();
  const rateLimits = new Map();
  const generations = new Map();

  const pruneGenerations = (protectedKey) => {
    while (generations.size > limit) {
      const removableKey = Array.from(generations.keys()).find((key) => key !== protectedKey && !inFlight.has(key));
      if (removableKey === undefined) return;
      results.delete(removableKey);
      generations.get(removableKey).valid = false;
      generations.delete(removableKey);
    }
  };

  const touchGeneration = (key, generation) => {
    generations.delete(key);
    generations.set(key, generation);
    pruneGenerations(key);
    return generation;
  };

  const getGeneration = (key) => {
    const current = generations.get(key);
    return touchGeneration(key, current || { valid: true });
  };

  const touch = (key, value) => {
    results.delete(key);
    results.set(key, value);
  };

  return {
    get size() {
      return results.size;
    },
    delete(key) {
      results.delete(key);
      pruneGenerations();
    },
    get(key) {
      if (!results.has(key)) return undefined;
      const value = results.get(key);
      touch(key, value);
      return value;
    },
    peek(key) {
      return results.get(key);
    },
    set(key, value, generation) {
      if (generation && !(generation.valid && generations.get(key) === generation)) return false;
      touch(key, value);
      while (results.size > limit) results.delete(results.keys().next().value);
      pruneGenerations(key);
      return true;
    },
    getGeneration,
    invalidate(key) {
      results.delete(key);
      const previous = generations.get(key);
      if (previous) previous.valid = false;
      return touchGeneration(key, { valid: true });
    },
    isGenerationCurrent(key, generation) {
      return Boolean(generation?.valid && generations.get(key) === generation);
    },
    getInFlight(key) {
      return inFlight.get(key);
    },
    setInFlight(key, value) {
      inFlight.set(key, value);
      pruneGenerations(key);
    },
    deleteInFlight(key, value) {
      if (inFlight.get(key) === value) inFlight.delete(key);
      pruneGenerations();
    },
    getRateLimitedUntil(key, now) {
      const deadline = Number(rateLimits.get(key) || 0);
      if (deadline <= now) {
        rateLimits.delete(key);
        return 0;
      }
      return deadline;
    },
    setRateLimitedUntil(key, deadline) {
      if (deadline > 0) {
        rateLimits.delete(key);
        rateLimits.set(key, deadline);
        while (rateLimits.size > limit) rateLimits.delete(rateLimits.keys().next().value);
      }
    },
  };
}

const initialQueryState = {
  data: null,
  error: null,
  key: '',
  loading: false,
  rateLimitedUntil: 0,
  updatedAt: 0,
};

export const selectQueryStateForKey = (queryState, key) => queryState?.key === String(key)
  ? queryState
  : {
      ...(queryState || initialQueryState),
      data: null,
      error: null,
      key: String(key),
      loading: true,
      updatedAt: 0,
    };

export function createOperationsQueryController({ cache, fetcher, now = Date.now, staleMs }) {
  let state = { ...initialQueryState };
  let active = null;
  let disposed = false;
  const listeners = new Set();
  const consumer = Symbol('operations-query-consumer');

  const publish = (patch) => {
    if (disposed) return;
    state = { ...state, ...patch };
    listeners.forEach((listener) => listener(state));
  };

  const releaseActive = () => {
    if (!active) return;
    active.entry.consumers.delete(consumer);
    if (active.entry.consumers.size === 0) active.entry.abortController.abort();
    active = null;
  };

  const observe = (key, entry) => {
    entry.promise.then(
      (data) => {
        if (active?.key === key && active.entry === entry) {
          active = null;
          if (cache.isGenerationCurrent(key, entry.generation)) {
            publish({ data, error: null, key, loading: false, rateLimitedUntil: 0, updatedAt: Number(now()) });
          } else {
            publish({ error: null, key, loading: false, updatedAt: 0 });
          }
        }
      },
      (error) => {
        if (active?.key === key && active.entry === entry) {
          active = null;
          if (!cache.isGenerationCurrent(key, entry.generation)) return;
          publish({
            error: isAbortError(error) ? null : error,
            key,
            loading: false,
            rateLimitedUntil: cache.getRateLimitedUntil(key, Number(now())),
          });
        }
      }
    );
  };

  const load = (key, input, options = {}) => {
    if (disposed || !key) return Promise.resolve(null);
    const queryKey = String(key);
    const currentTime = Number(now());
    if (active && active.key !== queryKey) releaseActive();
    const generation = cache.getGeneration(queryKey);
    if (active?.key === queryKey && cache.isGenerationCurrent(queryKey, active.entry.generation)) {
      return active.entry.promise;
    }
    if (active?.key === queryKey) releaseActive();
    const keyChanged = Boolean(state.key && state.key !== queryKey);
    const changedKeyState = keyChanged ? { data: null, error: null, updatedAt: 0 } : {};

    const rateLimitedUntil = cache.getRateLimitedUntil(queryKey, currentTime);
    if (rateLimitedUntil > currentTime) {
      publish({ ...changedKeyState, key: queryKey, loading: false, rateLimitedUntil });
      return Promise.resolve(null);
    }

    const cached = cache.get(queryKey);
    if (!options.force && cached && currentTime - cached.updatedAt < staleMs) {
      publish({ data: cached.data, error: null, key: queryKey, loading: false, rateLimitedUntil: 0, updatedAt: cached.updatedAt });
      return Promise.resolve(cached.data);
    }

    let entry = cache.getInFlight(queryKey);
    if (entry && (entry.abortController.signal.aborted || !cache.isGenerationCurrent(queryKey, entry.generation))) {
      cache.deleteInFlight(queryKey, entry);
      entry = null;
    }
    if (!entry) {
      const abortController = new AbortController();
      entry = { abortController, consumers: new Set(), generation, promise: null };
      let request;
      try {
        request = fetcher(input, { key: queryKey, signal: abortController.signal });
      } catch (error) {
        request = Promise.reject(error);
      }
      entry.promise = Promise.resolve(request)
        .then((data) => {
          cache.set(queryKey, { data, updatedAt: Number(now()) }, entry.generation);
          return data;
        })
        .catch((error) => {
          if (cache.isGenerationCurrent(queryKey, entry.generation) && Number(error?.response?.status || 0) === 429) {
            const deadline = parseRetryAfter(readHeader(error?.response?.headers, 'retry-after'), Number(now()));
            if (deadline > Number(now())) cache.setRateLimitedUntil(queryKey, deadline);
          }
          throw error;
        })
        .finally(() => cache.deleteInFlight(queryKey, entry));
      cache.setInFlight(queryKey, entry);
    }
    entry.consumers.add(consumer);
    active = { entry, input, key: queryKey };
    publish({ ...changedKeyState, error: null, key: queryKey, loading: true, rateLimitedUntil: 0 });
    observe(queryKey, entry);
    return entry.promise;
  };

  return {
    dispose() {
      disposed = true;
      releaseActive();
      listeners.clear();
    },
    getState: () => state,
    invalidate(key = state.key) {
      if (key) cache.invalidate(String(key));
      if (String(key) === state.key) publish({ updatedAt: 0 });
    },
    load,
    refreshIfStale(key, input) {
      const cached = cache.peek(String(key));
      const updatedAt = cached?.updatedAt || (state.key === String(key) ? state.updatedAt : 0);
      if (Number(now()) - Number(updatedAt || 0) < staleMs) return Promise.resolve(null);
      return load(key, input, { force: true });
    },
    setData(key, updater) {
      const queryKey = String(key);
      const current = cache.peek(queryKey)?.data ?? (state.key === queryKey ? state.data : null);
      const data = typeof updater === 'function' ? updater(current) : updater;
      const updatedAt = Number(now());
      cache.set(queryKey, { data, updatedAt });
      if (state.key === queryKey) publish({ data, error: null, updatedAt });
      return data;
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}

export function attachOperationsQueryLifecycle({
  controller,
  documentObject = document,
  getQuery,
  shouldIgnoreEvent,
  staleMs,
  windowObject = window,
}) {
  let intervalId = null;
  const refreshIfStale = () => {
    const query = getQuery();
    if (query?.key) controller.refreshIfStale(query.key, query.input);
  };
  const startInterval = () => {
    if (intervalId === null) intervalId = windowObject.setInterval(refreshIfStale, staleMs);
  };
  const stopInterval = () => {
    if (intervalId !== null) windowObject.clearInterval(intervalId);
    intervalId = null;
  };
  const onVisibilityChange = () => {
    if (documentObject.visibilityState === 'hidden') {
      stopInterval();
      return;
    }
    startInterval();
    refreshIfStale();
  };
  const invalidate = () => {
    const query = getQuery();
    if (!query?.key) return;
    controller.invalidate(query.key);
    if (documentObject.visibilityState === 'hidden') return;
    controller.load(query.key, query.input, { force: true });
  };
  const unsubscribeEvents = subscribeToOperationsUpdates(invalidate, {
    debounceMs: 600,
    includeDate: true,
    includeStorage: true,
    shouldIgnoreEvent,
  });

  documentObject.addEventListener('visibilitychange', onVisibilityChange);
  if (documentObject.visibilityState !== 'hidden') startInterval();

  return () => {
    stopInterval();
    unsubscribeEvents();
    documentObject.removeEventListener('visibilitychange', onVisibilityChange);
  };
}

const taskCache = createMemoryQueryCache(TASK_CACHE_MAX_KEYS);

const taskFetcher = (params, { signal }) => coreRepository.operations.listTaskPage(params, { signal });

export default function useOperationsTaskList(state = {}, options = {}) {
  const enabled = options.enabled ?? state.enabled ?? true;
  const baseKey = getTaskQueryKey({ ...state, cursor: '' });
  const [cursorNavigation, setCursorNavigation] = useState(() => ({
    baseKey,
    current: state.cursor || '',
    previous: [],
  }));
  const activeCursor = cursorNavigation.baseKey === baseKey ? cursorNavigation.current : state.cursor || '';
  const activeState = { ...state, cursor: activeCursor };
  const params = buildTaskListParams(activeState);
  const key = getTaskQueryKey(activeState);
  const queryRef = useRef({ input: params, key });
  queryRef.current = { input: params, key };
  const controllerRef = useRef(null);
  const eventOriginGuardRef = useRef(null);
  if (enabled && !controllerRef.current) {
    controllerRef.current = createOperationsQueryController({ cache: taskCache, fetcher: taskFetcher, staleMs: TASK_STALE_MS });
    eventOriginGuardRef.current = createOperationsEventOriginGuard();
  }
  const [queryState, setQueryState] = useState(initialQueryState);

  useEffect(() => {
    setCursorNavigation((current) => current.baseKey === baseKey
      ? current
      : { baseKey, current: state.cursor || '', previous: [] });
  }, [baseKey, state.cursor]);

  useEffect(() => {
    if (!enabled || !controllerRef.current) return undefined;
    const controller = controllerRef.current;
    const unsubscribe = controller.subscribe(setQueryState);
    controller.load(key, queryRef.current.input);
    const detachLifecycle = attachOperationsQueryLifecycle({
      controller,
      getQuery: () => queryRef.current,
      shouldIgnoreEvent: eventOriginGuardRef.current?.shouldIgnore,
      staleMs: TASK_STALE_MS,
    });
    return () => {
      detachLifecycle();
      unsubscribe();
    };
  }, [enabled, key]);

  useEffect(() => () => {
    controllerRef.current?.dispose();
    controllerRef.current = null;
    eventOriginGuardRef.current = null;
  }, []);

  useEffect(() => {
    if (!enabled && controllerRef.current) {
      controllerRef.current.dispose();
      controllerRef.current = null;
      eventOriginGuardRef.current = null;
      setQueryState(initialQueryState);
    }
  }, [enabled]);

  const retry = useCallback(() => controllerRef.current?.load(key, queryRef.current.input, { force: true }), [key]);
  const suppressUpdateOrigin = useCallback((token) => eventOriginGuardRef.current?.remember(token) || false, []);
  const nextPage = useCallback(() => {
    const nextCursor = queryState.data?.nextCursor;
    if (!nextCursor) return false;
    setCursorNavigation((current) => ({
      baseKey,
      current: nextCursor,
      previous: [...current.previous, activeCursor],
    }));
    return true;
  }, [activeCursor, baseKey, queryState.data?.nextCursor]);
  const previousPage = useCallback(() => {
    if (cursorNavigation.previous.length === 0) return false;
    setCursorNavigation((current) => ({
      baseKey,
      current: current.previous[current.previous.length - 1] || '',
      previous: current.previous.slice(0, -1),
    }));
    return true;
  }, [baseKey, cursorNavigation.previous.length]);
  const applyMutation = useCallback((before, after) => {
    const controller = controllerRef.current;
    if (!controller) return 'uncertain';
    const action = classifyTaskMutation(before, after, state);
    if (action === 'replace') {
      controller.setData(key, (current) => ({
        ...(current || {}),
        items: (current?.items || current?.orders || []).map((order) => String(order.id) === String(after.id) ? after : order),
        orders: (current?.orders || current?.items || []).map((order) => String(order.id) === String(after.id) ? after : order),
      }));
    } else if (action === 'refetch') {
      const firstPageState = { ...state, cursor: '' };
      const firstPageKey = getTaskQueryKey(firstPageState);
      const firstPageParams = buildTaskListParams(firstPageState);
      setCursorNavigation({ baseKey, current: '', previous: [] });
      controller.invalidate(firstPageKey);
      controller.load(firstPageKey, firstPageParams, { force: true });
    }
    return action;
  }, [baseKey, key, state]);
  const visibleQueryState = enabled ? selectQueryStateForKey(queryState, key) : initialQueryState;

  return {
    applyMutation,
    error: visibleQueryState.error,
    hasMore: Boolean(visibleQueryState.data?.hasMore),
    loading: visibleQueryState.loading,
    nextPage,
    orders: visibleQueryState.data?.orders || visibleQueryState.data?.items || [],
    previousPage,
    previousAvailable: cursorNavigation.previous.length > 0,
    retry,
    suppressUpdateOrigin,
  };
}
