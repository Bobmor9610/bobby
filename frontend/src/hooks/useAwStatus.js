import { useEffect, useState } from 'react';
import { useAuth } from '../context/AuthContext';
import repository from '../repositories/awV2Repository';

const OFF = Object.freeze({ awHttp: false, awWrites: false, financeHttp: false, financeWrites: false, isSystemOwner: false });
export const AW_STATUS_TIMEOUT_MS = 5000;

// One cached promise per page session and workspace role. It is cleared when the session is invalidated or the
// active workspace role changes, and it always settles: after 5 s or on any error every flag is off.
let cache = { role: null, promise: null };

const normalize = (flags) => Object.fromEntries(Object.keys(OFF).map((key) => [key, flags?.[key] === true]));

function loadStatus(role) {
  if (cache.promise && cache.role === role) return cache.promise;
  let timer;
  const timeout = new Promise((resolve) => { timer = setTimeout(() => resolve({ ...OFF }), AW_STATUS_TIMEOUT_MS); });
  const request = Promise.resolve().then(() => repository.status()).then(normalize, () => ({ ...OFF }));
  const promise = Promise.race([request, timeout]).finally(() => clearTimeout(timer));
  cache = { role, promise };
  return promise;
}

export const resetAwStatusCache = () => { cache = { role: null, promise: null }; };
if (typeof window !== 'undefined') window.addEventListener('auth-invalidated', resetAwStatusCache);

export default function useAwStatus() {
  const { user } = useAuth();
  const role = user?.role || '';
  const [state, setState] = useState({ loading: true, ...OFF });
  useEffect(() => {
    let active = true;
    setState({ loading: true, ...OFF });
    loadStatus(role).then((flags) => { if (active) setState({ loading: false, ...flags }); });
    return () => { active = false; };
  }, [role]);
  return state;
}
