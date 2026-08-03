const SESSION_KEYS = new Set(['authToken', 'authUser']);

const getStorage = (key) => (SESSION_KEYS.has(key) ? window.sessionStorage : window.localStorage);

export const readStorage = (key) => {
  if (typeof window === 'undefined') return null;
  try {
    if (SESSION_KEYS.has(key)) {
      window.localStorage.removeItem(key);
    }
    return getStorage(key).getItem(key);
  } catch {
    return null;
  }
};

export const writeStorage = (key, value) => {
  if (typeof window === 'undefined') return;
  try {
    getStorage(key).setItem(key, value);
  } catch {
    return;
  }
};

export const removeStorage = (key) => {
  if (typeof window === 'undefined') return;
  try {
    window.sessionStorage.removeItem(key);
    window.localStorage.removeItem(key);
  } catch {
    return;
  }
};
