import { useCallback, useEffect, useRef, useState } from 'react';
import coreRepository from '../repositories/coreRepository';
import { subscribeToOperationsUpdates } from '../utils/operations/events';
import { DASHBOARD_EVENT_DEBOUNCE_MS, DASHBOARD_REFRESH_MS } from '../utils/operationsDashboard';

const readStatus = (error) => Number(error?.response?.status || error?.status || 0);
const readRequestId = (error) => String(error?.response?.data?.requestId || error?.response?.headers?.['x-request-id'] || '');
const isHidden = () => typeof document !== 'undefined' && document.visibilityState === 'hidden';
const emptyState = (loading) => ({ data: null, error: null, loading, refreshing: false, lastSuccessAt: 0, status: 0, requestId: '' });

// One read of GET /api/operations/dashboard?view=...&date=... (2026-12-01 design, section 6).
// - Skeleton only on the first load: later reads keep the shown data (no flash).
// - Refreshes every 60 s and on `operations-updated` (debounced); a read asked for while one of the
//   same view/date is in flight is coalesced into a single follow-up read.
// - While the tab is hidden nothing is read; on return it reads once if an update or a tick was
//   missed. A 403 stops polling (the role may not read this view).
// - A failed refresh keeps the last data and reports when it was read.
export default function useOperationsDashboardView({
  view = 'operations',
  date = '',
  enabled = true,
  intervalMs = DASHBOARD_REFRESH_MS,
  debounceMs = DASHBOARD_EVENT_DEBOUNCE_MS,
  fetcher = coreRepository.operations.getDashboardView,
} = {}) {
  const [state, setState] = useState(() => emptyState(Boolean(enabled)));
  // The generation whose read is in flight (null when none): a read of an older view/date never
  // clears or blocks the guard of the current one.
  const inFlightRef = useRef(null);
  const pendingRef = useRef(false);
  const missedRef = useRef(false);
  const forbiddenRef = useRef(false);
  const mountedRef = useRef(true);
  const paramsRef = useRef({ view, date, fetcher });
  paramsRef.current = { view, date, fetcher };
  const generationRef = useRef(0);

  const load = useCallback(async () => {
    const generation = generationRef.current;
    if (inFlightRef.current === generation) {
      pendingRef.current = true;
      return;
    }
    inFlightRef.current = generation;
    const { view: currentView, date: currentDate, fetcher: currentFetcher } = paramsRef.current;
    setState((current) => ({ ...current, refreshing: Boolean(current.data), loading: !current.data }));
    try {
      const params = { view: currentView };
      if (currentDate) params.date = currentDate;
      const data = await currentFetcher(params);
      if (!mountedRef.current || generation !== generationRef.current) return;
      forbiddenRef.current = false;
      setState({ data, error: null, loading: false, refreshing: false, lastSuccessAt: Date.now(), status: 200, requestId: String(data?.requestId || '') });
    } catch (error) {
      if (!mountedRef.current || generation !== generationRef.current) return;
      const status = readStatus(error);
      if (status === 403) forbiddenRef.current = true;
      setState((current) => ({
        ...current,
        error: error || new Error('Dashboard read failed'),
        loading: false,
        refreshing: false,
        status,
        requestId: readRequestId(error),
      }));
    } finally {
      if (inFlightRef.current === generation) inFlightRef.current = null;
      if (mountedRef.current && generation === generationRef.current && pendingRef.current) {
        pendingRef.current = false;
        load();
      }
    }
  }, []);

  useEffect(() => {
    mountedRef.current = true;
    return () => { mountedRef.current = false; };
  }, []);

  // A new view or date starts over (first-load skeleton again, older answers ignored).
  useEffect(() => {
    if (!enabled) return undefined;
    generationRef.current += 1;
    pendingRef.current = false;
    missedRef.current = false;
    forbiddenRef.current = false;
    setState(emptyState(true));
    load();
    return undefined;
  }, [enabled, view, date, load]);

  useEffect(() => {
    if (!enabled) return undefined;
    const background = () => {
      if (forbiddenRef.current) return;
      if (isHidden()) {
        missedRef.current = true;
        return;
      }
      load();
    };
    const timer = window.setInterval(background, intervalMs);
    const unsubscribe = subscribeToOperationsUpdates(background, { debounceMs, includeDate: true, includeStorage: true });
    const onVisibility = () => {
      if (isHidden() || !missedRef.current || forbiddenRef.current) return;
      missedRef.current = false;
      load();
    };
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      window.clearInterval(timer);
      unsubscribe();
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [debounceMs, enabled, intervalMs, load]);

  return { ...state, refresh: load };
}
