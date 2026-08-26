import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

const isAbort = (error) => error?.name === 'AbortError' || error?.code === 'ERR_CANCELED';

export default function useProjectQuery(load, dependencies = []) {
  const dependencyKey = useMemo(() => JSON.stringify(dependencies), [dependencies]);
  const [state, setState] = useState({ data: null, error: null, loading: true });
  const generation = useRef(0);
  const controllerRef = useRef(null);

  const run = useCallback(async () => {
    const current = ++generation.current;
    controllerRef.current?.abort();
    const controller = new AbortController();
    controllerRef.current = controller;
    setState((previous) => ({ ...previous, error: null, loading: true }));
    try {
      const data = await load(controller.signal, ...JSON.parse(dependencyKey));
      if (generation.current === current && !controller.signal.aborted) {
        setState({ data, error: null, loading: false });
      }
      return data;
    } catch (error) {
      if (generation.current === current && !controller.signal.aborted && !isAbort(error)) {
        setState((previous) => ({ ...previous, error, loading: false }));
      }
      return null;
    }
  }, [dependencyKey, load]);

  useEffect(() => {
    void run();
    return () => {
      generation.current += 1;
      controllerRef.current?.abort();
    };
  }, [run]);

  const reload = useCallback(() => run(), [run]);

  return { ...state, reload };
}
