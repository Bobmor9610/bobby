import { useCallback, useEffect, useRef, useState } from 'react';
import coreRepository from '../repositories/coreRepository';
import {
  REFERENCE_STALE_MS,
  attachOperationsQueryLifecycle,
  createMemoryQueryCache,
  createOperationsQueryController,
} from './useOperationsTaskList';

const referenceCache = createMemoryQueryCache(2);
const REFERENCE_KEY = 'operations-reference-data';
const REFERENCE_INPUT = Object.freeze({});
const referenceFetcher = (input, { signal }) => coreRepository.operations.getReferenceData({ signal });
export const createOperationsReferenceController = (options = {}) => createOperationsQueryController({
  cache: options.cache || referenceCache,
  fetcher: options.fetcher || referenceFetcher,
  now: options.now,
  staleMs: REFERENCE_STALE_MS,
});

export default function useOperationsReferenceData(options = {}) {
  const enabled = options.enabled ?? true;
  const controllerRef = useRef(null);
  if (enabled && !controllerRef.current) {
    controllerRef.current = createOperationsReferenceController();
  }
  const [queryState, setQueryState] = useState({ data: null, error: null, loading: false });

  useEffect(() => {
    if (!enabled || !controllerRef.current) return undefined;
    const controller = controllerRef.current;
    const unsubscribe = controller.subscribe(setQueryState);
    controller.load(REFERENCE_KEY, REFERENCE_INPUT);
    const detach = attachOperationsQueryLifecycle({
      controller,
      getQuery: () => ({ input: REFERENCE_INPUT, key: REFERENCE_KEY }),
      staleMs: REFERENCE_STALE_MS,
    });
    return () => { detach(); unsubscribe(); };
  }, [enabled]);

  useEffect(() => () => { controllerRef.current?.dispose(); controllerRef.current = null; }, []);
  useEffect(() => {
    if (!enabled && controllerRef.current) {
      controllerRef.current.dispose();
      controllerRef.current = null;
      setQueryState({ data: null, error: null, loading: false });
    }
  }, [enabled]);
  const retry = useCallback(() => controllerRef.current?.load(REFERENCE_KEY, REFERENCE_INPUT, { force: true }), []);
  const invalidate = useCallback(() => controllerRef.current?.invalidate(REFERENCE_KEY), []);
  return {
    areas: queryState.data?.areas || [],
    cities: queryState.data?.cities || [],
    error: queryState.error,
    invalidate,
    loading: enabled ? queryState.loading : false,
    retry,
    orderSources: queryState.data?.orderSources || [],
    intakeChannels: queryState.data?.intakeChannels || [],
    importMethods: queryState.data?.importMethods || [],
    deviceTypes: queryState.data?.deviceTypes || [],
    technicians: queryState.data?.technicians || [],
  };
}
