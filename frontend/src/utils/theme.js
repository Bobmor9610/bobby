// Colour theme preference (owner decision 2026-12-02: dark mode on, default = follow the device).
// "system" removes data-theme from <html> so tokens.css follows prefers-color-scheme; "light" and
// "dark" set data-theme. The source of truth is a first-party cookie (rentit-theme=...; one year):
// the Worker sends Clear-Site-Data: "cache", "storage" on /login, which wipes localStorage but not
// cookies. localStorage keeps a copy and is read only when the cookie is missing (migration from
// the first dark-mode build). Every access is best effort (blocked cookies or storage fall back to
// "system"). public/theme-init.js applies the same rules before the first paint and src/index.js
// re-applies them at start; keep the three in step (key, values, meta theme-color handling).
import { useCallback, useEffect, useState } from 'react';

export const THEME_STORAGE_KEY = 'rentit-theme';
export const THEME_PREFERENCES = ['system', 'light', 'dark'];
export const THEME_CHANGE_EVENT = 'rentit-theme-change';

const THEME_COOKIE_MAX_AGE = 31536000;
const valid = (value) => (THEME_PREFERENCES.includes(value) ? value : 'system');

export function readThemeCookie() {
  try {
    const match = String(document.cookie || '').match(/(?:^|;\s*)rentit-theme=([^;]*)/);
    const value = match ? decodeURIComponent(match[1]) : null;
    return THEME_PREFERENCES.includes(value) ? value : null;
  } catch {
    return null;
  }
}

export function writeThemeCookie(value) {
  try {
    // Secure only over HTTPS (Staging, Production); plain-http local runs would drop the cookie.
    const secure = window.location?.protocol === 'https:' ? '; Secure' : '';
    document.cookie = `${THEME_STORAGE_KEY}=${encodeURIComponent(valid(value))}; Path=/; Max-Age=${THEME_COOKIE_MAX_AGE}; SameSite=Lax${secure}`;
  } catch {
    // Cookies blocked: localStorage (if any) still holds the choice for this browser session.
  }
}

export function readThemePreference() {
  const fromCookie = readThemeCookie();
  if (fromCookie) return fromCookie;
  try {
    const stored = window.localStorage.getItem(THEME_STORAGE_KEY);
    if (THEME_PREFERENCES.includes(stored)) {
      writeThemeCookie(stored);
      return stored;
    }
  } catch {
    // Storage blocked.
  }
  return 'system';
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
  writeThemeCookie(value);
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

// App start (src/index.js): re-apply the saved choice, so a missing or blocked theme-init.js still
// ends in the right theme.
export function applySavedTheme() {
  return applyThemePreference(readThemePreference());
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
