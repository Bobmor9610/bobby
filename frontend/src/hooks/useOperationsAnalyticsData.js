import { useCallback, useEffect, useRef, useState } from 'react';
import coreRepository from '../repositories/coreRepository';
import {
  ANALYTICS_STALE_MS,
  attachOperationsQueryLifecycle,
  createMemoryQueryCache,
  createOperationsQueryController,
  selectQueryStateForKey,
} from './useOperationsTaskList';
import { createOperationsEventOriginGuard } from '../utils/operations/events';

const analyticsCache = createMemoryQueryCache(10);
const emptyState = { data: null, error: null, loading: false };
const analyticsFetcher = (params, { signal }) => coreRepository.operations.getAnalytics(params, { signal });
export const createOperationsAnalyticsController = (options = {}) => createOperationsQueryController({
  cache: options.cache || analyticsCache,
  fetcher: options.fetcher || analyticsFetcher,
  now: options.now,
  staleMs: ANALYTICS_STALE_MS,
});
const stableKey = (prefix, value) => {
  const params = new URLSearchParams();
  Object.entries(value || {}).sort(([left], [right]) => left.localeCompare(right)).forEach(([key, item]) => {
    if (item !== undefined && item !== null && item !== '') params.set(key, String(item));
  });
  return `${prefix}?${params.toString()}`;
};

export default function useOperationsAnalyticsData(range = {}, options = {}) {
  const enabled = options.enabled ?? range.enabled ?? true;
  const params = Object.fromEntries(Object.entries(range || {}).filter(([name]) => name !== 'enabled'));
  const key = stableKey('operations-analytics', params);
  const queryRef = useRef({ input: params, key });
  queryRef.current = { input: params, key };
  const controllerRef = useRef(null);
  const eventOriginGuardRef = useRef(null);
  if (enabled && !controllerRef.current) {
    controllerRef.current = createOperationsAnalyticsController();
    eventOriginGuardRef.current = createOperationsEventOriginGuard();
  }
  const [queryState, setQueryState] = useState(emptyState);

  useEffect(() => {
    if (!enabled || !controllerRef.current) return undefined;
    const controller = controllerRef.current;
    const unsubscribe = controller.subscribe(setQueryState);
    controller.load(key, queryRef.current.input);
    const detach = attachOperationsQueryLifecycle({
      controller,
      getQuery: () => queryRef.current,
      shouldIgnoreEvent: eventOriginGuardRef.current?.shouldIgnore,
      staleMs: ANALYTICS_STALE_MS,
    });
    return () => { detach(); unsubscribe(); };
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
      setQueryState(emptyState);
    }
  }, [enabled]);
  const retry = useCallback(() => controllerRef.current?.load(key, queryRef.current.input, { force: true }), [key]);
  const invalidate = useCallback(() => controllerRef.current?.invalidate(key), [key]);
  const suppressUpdateOrigin = useCallback((token) => eventOriginGuardRef.current?.remember(token) || false, []);
  const visibleQueryState = enabled ? selectQueryStateForKey(queryState, key) : emptyState;
  return {
    analytics: visibleQueryState.data,
    error: visibleQueryState.error,
    invalidate,
    loading: visibleQueryState.loading,
    retry,
    suppressUpdateOrigin,
  };
}
