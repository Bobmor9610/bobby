import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import coreRepository from '../repositories/coreRepository';
import { buildTechnicianOrderParams, getTechnicianOrderQueryKey } from '../utils/technicianOrderQuery';
import { subscribeToTechnicianWorkspaceUpdates } from '../utils/technicianWorkspaceUpdates';

const isAbort = (error) => error?.name === 'AbortError' || error?.code === 'ERR_CANCELED';

export default function useTechnicianOrderList(submittedQuery, { enabled = true } = {}) {
  const key = useMemo(() => getTechnicianOrderQueryKey(submittedQuery), [submittedQuery]);
  const params = useMemo(() => buildTechnicianOrderParams(submittedQuery), [key]); // eslint-disable-line react-hooks/exhaustive-deps
  const [state, setState] = useState({ queryKey: key, data: null, error: null, loading: enabled });
  const generation = useRef(0);

  const load = useCallback(async () => {
    if (!enabled) return null;
    const current = ++generation.current;
    const controller = new AbortController();
    setState((previous) => ({ queryKey: key, data: previous.queryKey === key ? previous.data : null, error: null, loading: true }));
    try {
      const data = await coreRepository.technicians.listOrders(params, { signal: controller.signal });
      if (generation.current === current) setState({ queryKey: key, data, error: null, loading: false });
      return data;
    } catch (error) {
      if (generation.current === current && !isAbort(error)) {
        setState((previous) => ({ ...previous, error, loading: false }));
      }
      return null;
    } finally {
      if (generation.current !== current) controller.abort();
    }
  }, [enabled, key, params]);

  useEffect(() => {
    if (!enabled) {
      generation.current += 1;
      setState((previous) => ({ ...previous, loading: false }));
      return undefined;
    }
    const current = ++generation.current;
    const controller = new AbortController();
    setState((previous) => ({ queryKey: key, data: previous.queryKey === key ? previous.data : null, error: null, loading: true }));
    coreRepository.technicians.listOrders(params, { signal: controller.signal }).then(
      (data) => { if (generation.current === current) setState({ queryKey: key, data, error: null, loading: false }); },
      (error) => { if (generation.current === current && !isAbort(error)) setState((previous) => ({ ...previous, error, loading: false })); }
    );
    return () => { generation.current += 1; controller.abort(); };
  }, [enabled, key, params]);

  useEffect(() => enabled ? subscribeToTechnicianWorkspaceUpdates(load) : undefined, [enabled, load]);

  const replaceOrder = useCallback((nextOrder) => {
    if (!nextOrder?.id) return;
    setState((previous) => previous.queryKey === key && previous.data ? ({ ...previous, data: {
      ...previous.data,
      orders: (previous.data.orders || []).map((order) => String(order.id) === String(nextOrder.id) ? nextOrder : order),
      completedOrders: (previous.data.completedOrders || []).map((order) => String(order.id) === String(nextOrder.id) ? nextOrder : order),
    } }) : previous);
  }, [key]);

  // A new query must never borrow rows or pagination from the previous scope,
  // including the render before its effect starts. Same-query retries retain data.
  const matchesQuery = state.queryKey === key;
  const data = matchesQuery ? state.data : null;

  return {
    ...state, queryKey: key, data,
    error: matchesQuery ? state.error : null,
    loading: enabled && (!matchesQuery || state.loading),
    orders: data?.orders || [], completedOrders: data?.completedOrders || [],
    pagination: data?.pagination || { page: params.page, pageSize: 50, hasMore: false },
    retry: load, replaceOrder,
    nextPage: () => ({ ...submittedQuery, page: Number(params.page) + 1 }),
    previousPage: () => ({ ...submittedQuery, page: Math.max(1, Number(params.page) - 1) }),
  };
}
