import { useCallback, useEffect, useRef, useState } from 'react';
import coreRepository from '../repositories/coreRepository';
import { subscribeToTechnicianWorkspaceUpdates } from '../utils/technicianWorkspaceUpdates';

const isAbort = (error) => error?.name === 'AbortError' || error?.code === 'ERR_CANCELED';

export default function useTechnicianWorkspaceSummary(operationalDate, { enabled = true } = {}) {
  const [state, setState] = useState({ data: null, error: null, loading: false });
  const generation = useRef(0);

  const load = useCallback(async () => {
    if (!enabled) return null;
    const current = ++generation.current;
    const controller = new AbortController();
    setState((previous) => ({ ...previous, error: null, loading: true }));
    try {
      const data = await coreRepository.technicians.getWorkspaceSummary(operationalDate, { signal: controller.signal });
      if (generation.current === current) setState({ data, error: null, loading: false });
      return data;
    } catch (error) {
      if (generation.current === current && !isAbort(error)) setState((previous) => ({ ...previous, error, loading: false }));
      return null;
    }
  }, [enabled, operationalDate]);

  useEffect(() => {
    const controller = new AbortController();
    if (!enabled) return () => controller.abort();
    const current = ++generation.current;
    setState((previous) => ({ ...previous, error: null, loading: true }));
    coreRepository.technicians.getWorkspaceSummary(operationalDate, { signal: controller.signal }).then(
      (data) => { if (generation.current === current) setState({ data, error: null, loading: false }); },
      (error) => { if (generation.current === current && !isAbort(error)) setState((previous) => ({ ...previous, error, loading: false })); }
    );
    return () => { generation.current += 1; controller.abort(); };
  }, [enabled, operationalDate]);

  useEffect(() => enabled ? subscribeToTechnicianWorkspaceUpdates(load) : undefined, [enabled, load]);

  return { ...state, retry: load };
}
