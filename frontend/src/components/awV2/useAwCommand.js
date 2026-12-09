import { useCallback, useEffect, useRef, useState } from 'react';
import { newCommandKey } from '../../repositories/awV2Repository';
import { awV2ErrorKind, awV2Message } from '../../utils/awV2';

// One command = one frozen {key, body}. buildBody runs once, when the key is created; a retry after a network or busy
// failure reuses both, so the server never records the action twice. Any input change calls touch() and drops the pair.
// Optional: guard (a shared in-flight ref so two commands never overlap), onBusy, and onMessage (the screen owns the text,
// so it survives a remount of the card).
export default function useAwCommand({ lang, onApplied, onCurrent, onReload, onMessage, onBusy, guard }) {
  const command = useRef(null);
  const ownGuard = useRef(false);
  const inFlight = guard || ownGuard;
  const mounted = useRef(true);
  const [busy, setBusy] = useState(false);
  const [local, setLocal] = useState('');
  const live = useRef({});
  live.current = { onMessage, onBusy };
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);

  const setError = useCallback((text) => {
    if (live.current.onMessage) live.current.onMessage(text); else if (mounted.current) setLocal(text);
  }, []);
  const reset = useCallback(() => { command.current = null; }, []);
  const touch = useCallback(() => { command.current = null; setError(''); }, [setError]);

  const run = useCallback(async (buildBody, send) => {
    if (inFlight.current) return;
    if (!command.current) command.current = { key: newCommandKey(), body: buildBody() };
    const sent = command.current;
    inFlight.current = true; setBusy(true); live.current.onBusy?.(true); setError('');
    try {
      const result = await send(sent.body, sent.key);
      command.current = null;
      if (mounted.current) onApplied?.(result);
    } catch (e) {
      const kind = awV2ErrorKind(e);
      if (kind !== 'retry') command.current = null;
      if (mounted.current) {
        setError(awV2Message(e, lang));
        const current = e?.response?.data?.current;
        if (e?.response?.status === 409 && current) onCurrent?.(current);
        else if (kind === 'reload') onReload?.();
      }
    } finally {
      inFlight.current = false;
      if (mounted.current) setBusy(false);
      live.current.onBusy?.(false);
    }
  }, [lang, onApplied, onCurrent, onReload, setError, inFlight]);

  return { busy, error: onMessage ? '' : local, setError, run, touch, reset };
}
