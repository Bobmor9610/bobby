import { useCallback, useRef, useState } from 'react';
import { newCommandKey } from '../../repositories/awV2Repository';
import { awV2ErrorKind, awV2Message } from '../../utils/awV2';

// One command = one frozen {key, body}. buildBody runs once, when the key is created; a retry after a network or busy
// failure reuses both, so the server never records the action twice. Any input change calls touch() and drops the pair.
export default function useAwCommand({ lang, onApplied, onCurrent, onReload }) {
  const command = useRef(null);
  const inFlight = useRef(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const touch = useCallback(() => { command.current = null; }, []);

  const run = useCallback(async (buildBody, send) => {
    if (inFlight.current) return;
    if (!command.current) command.current = { key: newCommandKey(), body: buildBody() };
    const sent = command.current;
    inFlight.current = true; setBusy(true); setError('');
    try {
      const result = await send(sent.body, sent.key);
      command.current = null;
      onApplied?.(result);
    } catch (e) {
      setError(awV2Message(e, lang));
      const kind = awV2ErrorKind(e);
      if (kind !== 'retry') command.current = null;
      const current = e?.response?.data?.current;
      if (e?.response?.status === 409 && current) onCurrent?.(current);
      else if (kind === 'reload') onReload?.();
    } finally {
      inFlight.current = false; setBusy(false);
    }
  }, [lang, onApplied, onCurrent, onReload]);

  return { busy, error, setError, run, touch };
}
