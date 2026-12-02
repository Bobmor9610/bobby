// Colour theme preference (owner decision 2026-12-02: dark mode on, default = follow the device).
// "system" removes data-theme from <html> so tokens.css follows prefers-color-scheme; "light" and
// "dark" set data-theme. The choice is kept in localStorage (best effort: private windows and
// blocked storage fall back to "system"). public/theme-init.js applies the same rules before the
// first paint; keep the two in step (THEME_STORAGE_KEY, values, meta theme-color handling).
import { useCallback, useEffect, useState } from 'react';

export const THEME_STORAGE_KEY = 'rentit-theme';
export const THEME_PREFERENCES = ['system', 'light', 'dark'];
export const THEME_CHANGE_EVENT = 'rentit-theme-change';

const valid = (value) => (THEME_PREFERENCES.includes(value) ? value : 'system');

export function readThemePreference() {
  try {
    return valid(window.localStorage.getItem(THEME_STORAGE_KEY));
  } catch {
    return 'system';
  }
}

// The browser bar colour (<meta name="theme-color">): public/index.html carries one tag per OS
// scheme with its default in data-default; an explicit choice paints both with the page surface.
function syncThemeColor(preference) {
  const metas = document.querySelectorAll('meta[name="theme-color"]');
  if (!metas.length) return;
  let surface = '';
  if (preference !== 'system') {
    try {
      surface = getComputedStyle(document.documentElement).getPropertyValue('--surface').trim();
    } catch {
      surface = '';
    }
  }
  metas.forEach((meta) => {
    const fallback = meta.getAttribute('data-default') || meta.getAttribute('content') || '';
    meta.setAttribute('content', surface || fallback);
  });
}

export function applyThemePreference(preference) {
  const value = valid(preference);
  const root = document.documentElement;
  if (value === 'system') root.removeAttribute('data-theme');
  else root.setAttribute('data-theme', value);
  syncThemeColor(value);
  return value;
}

export function setThemePreference(preference) {
  const value = valid(preference);
  try {
    if (value === 'system') window.localStorage.removeItem(THEME_STORAGE_KEY);
    else window.localStorage.setItem(THEME_STORAGE_KEY, value);
  } catch {
    // Storage unavailable: the choice still applies to this page view.
  }
  applyThemePreference(value);
  try {
    window.dispatchEvent(new CustomEvent(THEME_CHANGE_EVENT, { detail: value }));
  } catch {
    // Older WebViews without CustomEvent: other open switches refresh on their next render.
  }
  return value;
}

export function useThemePreference() {
  const [preference, setPreference] = useState(readThemePreference);
  useEffect(() => {
    const onChange = (event) => setPreference(valid(event?.detail || readThemePreference()));
    const onStorage = (event) => {
      if (event.key !== THEME_STORAGE_KEY) return;
      setPreference(applyThemePreference(readThemePreference()));
    };
    window.addEventListener(THEME_CHANGE_EVENT, onChange);
    window.addEventListener('storage', onStorage);
    return () => {
      window.removeEventListener(THEME_CHANGE_EVENT, onChange);
      window.removeEventListener('storage', onStorage);
    };
  }, []);
  const choose = useCallback((value) => setPreference(setThemePreference(value)), []);
  return [preference, choose];
}
