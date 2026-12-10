import { useCallback, useEffect, useRef, useState } from 'react';

// After a save fails in an uncertain way (network, 503, 429) the first attempt may still have landed. An edit then starts a new key,
// so the screen re-reads the record first: `recheck` is '' | 'pending' | 'failed' and the submit stays blocked until the read succeeds.
// `warned` stays on until clear() (a success), so the person sees the warning after the read as well.
// reread must resolve once the fresh data is applied and reject when it cannot be read.
export default function useUncertainEdit(reread) {
  const pending = useRef(false);
  const mounted = useRef(true);
  const seq = useRef(0);
  const live = useRef(reread);
  live.current = reread;
  const [state, setState] = useState({ recheck: '', warned: false });
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);

  const run = useCallback(() => {
    seq.current += 1;
    const n = seq.current;
    setState({ recheck: 'pending', warned: true });
    let read;
    try { read = Promise.resolve(live.current()); } catch (error) { read = Promise.reject(error); }
    read.then(() => { if (mounted.current && n === seq.current) setState({ recheck: '', warned: true }); })
      .catch(() => { if (mounted.current && n === seq.current) setState({ recheck: 'failed', warned: true }); });
  }, []);
  const mark = useCallback((uncertain) => { pending.current = uncertain; }, []);
  const onEdit = useCallback(() => { if (pending.current) { pending.current = false; run(); } }, [run]);
  const clear = useCallback(() => { pending.current = false; seq.current += 1; setState({ recheck: '', warned: false }); }, []);
  return { recheck: state.recheck, warned: state.warned, mark, onEdit, recheckNow: run, clear };
}
