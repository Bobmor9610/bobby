import { subscribeToOperationsUpdates } from './operations/events';

// Notifications invalidate both the task list and the authoritative summary.
// Keep this event driven; returning to the workspace also checks fresh data.
export function subscribeToTechnicianWorkspaceUpdates(refresh) {
  let timer = null;
  const schedule = () => {
    if (document.visibilityState === 'hidden') return;
    if (timer !== null) window.clearTimeout(timer);
    timer = window.setTimeout(() => { timer = null; refresh(); }, 400);
  };
  const unsubscribe = subscribeToOperationsUpdates(schedule, { includeStorage: true });
  window.addEventListener('focus', schedule);
  document.addEventListener('visibilitychange', schedule);
  return () => {
    unsubscribe();
    window.removeEventListener('focus', schedule);
    document.removeEventListener('visibilitychange', schedule);
    if (timer !== null) window.clearTimeout(timer);
  };
}
