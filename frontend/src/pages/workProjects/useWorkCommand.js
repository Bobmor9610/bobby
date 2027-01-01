import { useRef, useState } from 'react';
import { newRequestId, workProjectsErrorMessage } from '../../services/workProjectsApi';

// Runs one write at a time. A retry of a failed command (same key and intent) repeats the first
// body and its request id, so a value taken from the clock does not make it a new command.
// A conflict means the screen is stale: it is reported and the caller reloads.
export default function useWorkCommand(onChanged) {
  const sent = useRef(new Map());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  // Resolves to { result } on success, { conflict: true } or null.
  const run = async ({ key, intent, body, call }) => {
    const serialized = JSON.stringify(intent);
    let command = sent.current.get(key);
    if (command?.serialized !== serialized) {
      command = { serialized, body: body(), options: { clientRequestId: newRequestId() } };
      sent.current.set(key, command);
    }
    setBusy(true);
    setError('');
    try {
      const result = await call(command.body, command.options);
      sent.current.delete(key);
      await onChanged();
      setBusy(false);
      return { result };
    } catch (failure) {
      setError(workProjectsErrorMessage(failure));
      const conflict = failure?.response?.data?.code === 'WORK_REQUEST_CONFLICT';
      if (conflict) {
        sent.current.delete(key);
        await onChanged();
      }
      setBusy(false);
      return conflict ? { conflict } : null;
    }
  };

  return { busy, error, run, clearError: () => setError('') };
}
