import { useEffect, useState } from 'react';
import { useAuth } from '../context/AuthContext';
import { workProjectsApi } from '../services/workProjectsApi';

// One cached answer per page session and signed-in user (id plus workspace role), as in useAwStatus.
// A failed request means "hidden" and is not cached (except 404, a Worker without the route).
let cache = { key: null, promise: null };

export const resetWorkProjectsStatusCache = () => { cache = { key: null, promise: null }; };
if (typeof window !== 'undefined') window.addEventListener('auth-invalidated', resetWorkProjectsStatusCache);

function loadEnabled(key) {
  if (cache.promise && cache.key === key) return cache.promise;
  const promise = Promise.resolve()
    .then(() => workProjectsApi.status())
    .then((status) => status?.enabled === true)
    .catch((error) => {
      if (error?.response?.status !== 404 && cache.key === key) resetWorkProjectsStatusCache();
      return false;
    });
  cache = { key, promise };
  return promise;
}

export default function useWorkProjectsStatus({ enabled = true } = {}) {
  const { user } = useAuth();
  const role = user?.role || '';
  const key = enabled && role ? `${user?.id ?? user?.email ?? ''}|${role}` : '';
  const [answer, setAnswer] = useState({ key: '', enabled: false });
  useEffect(() => {
    let active = true;
    if (!role) resetWorkProjectsStatusCache();
    if (key) loadEnabled(key).then((value) => { if (active) setAnswer({ key, enabled: value }); });
    return () => { active = false; };
  }, [key, role]);
  return Boolean(key) && answer.key === key && answer.enabled;
}
