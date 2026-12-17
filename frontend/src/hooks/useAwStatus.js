import { useEffect, useState } from 'react';
import { useAuth } from '../context/AuthContext';
import repository from '../repositories/awV2Repository';

const OFF = Object.freeze({ awHttp: false, awWrites: false, financeHttp: false, financeWrites: false, daftraSync: false, installationHttp: false, installationCopper: false, isSystemOwner: false });
export const AW_STATUS_TIMEOUT_MS = 5000;

// One cached promise per page session and signed-in user (id plus workspace role). It is cleared on auth-invalidated
// and when the user signs out. A 404 (route absent) is cached as all off. Other failures and timeouts are not cached: that render is all off, the next mount asks again.
let cache = { key: null, promise: null };

const normalize = (flags) => Object.fromEntries(Object.keys(OFF).map((key) => [key, flags?.[key] === true]));

function loadStatus(key) {
  if (cache.promise && cache.key === key) return cache.promise;
  let timer;
  const failed = () => { if (cache.key === key) cache = { key: null, promise: null }; return { ...OFF }; };
  // 404 means the Worker has no v2 routes (today's Production): all off for the session, asked once per user.
  const absent = (error) => (error?.response?.status === 404 ? { ...OFF } : failed());
  const timeout = new Promise((resolve) => { timer = setTimeout(() => resolve(failed()), AW_STATUS_TIMEOUT_MS); });
  const request = Promise.resolve().then(() => repository.status()).then(normalize, absent);
  const promise = Promise.race([request, timeout]).finally(() => clearTimeout(timer));
  cache = { key, promise };
  return promise;
}

export const resetAwStatusCache = () => { cache = { key: null, promise: null }; };
if (typeof window !== 'undefined') window.addEventListener('auth-invalidated', resetAwStatusCache);

export default function useAwStatus({ enabled = true } = {}) {
  const { user } = useAuth();
  const role = user?.role || '';
  const key = role ? `${user?.id ?? user?.email ?? ''}|${role}` : '';
  const isActive = enabled && Boolean(key);
  const [state, setState] = useState({ loading: isActive, ...OFF });
  useEffect(() => {
    let active = true;
    // Disabled: all off, no request, and the session cache is left alone.
    if (!enabled) {
      setState({ loading: false, ...OFF });
      return undefined;
    }
    if (!key) {
      resetAwStatusCache();
      setState({ loading: false, ...OFF });
      return undefined;
    }
    setState({ loading: true, ...OFF });
    loadStatus(key).then((flags) => { if (active) setState({ loading: false, ...flags }); });
    return () => { active = false; };
  }, [key, enabled]);
  return state;
}
