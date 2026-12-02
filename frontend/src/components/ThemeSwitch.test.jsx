import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import ThemeSwitch from './ThemeSwitch';
import { THEME_STORAGE_KEY, applySavedTheme, applyThemePreference, readThemeCookie, readThemePreference, setThemePreference } from '../utils/theme';

global.IS_REACT_ACT_ENVIRONMENT = true;

const render = async (ui) => {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  await act(async () => root.render(ui));
  return { container, cleanup: async () => { await act(async () => root.unmount()); container.remove(); } };
};
const button = (container, label) => [...container.querySelectorAll('button')].find((b) => b.textContent.includes(label));

const clearCookie = () => { document.cookie = `${THEME_STORAGE_KEY}=; Path=/; Max-Age=0`; };

beforeEach(() => {
  clearCookie();
  window.localStorage.clear();
  document.documentElement.removeAttribute('data-theme');
  document.head.innerHTML = '<meta name="theme-color" content="#ffffff" data-default="#ffffff" data-scheme="light" media="(prefers-color-scheme: light)">'
    + '<meta name="theme-color" content="#18221d" data-default="#18221d" data-scheme="dark" media="(prefers-color-scheme: dark)">';
});

describe('ThemeSwitch', () => {
  test('defaults to System (follows the device): no data-theme, System pressed', async () => {
    const { container, cleanup } = await render(<ThemeSwitch lang="en" />);
    expect(button(container, 'System').getAttribute('aria-pressed')).toBe('true');
    expect(button(container, 'Dark').getAttribute('aria-pressed')).toBe('false');
    expect(document.documentElement.hasAttribute('data-theme')).toBe(false);
    await cleanup();
  });

  test('Dark sets data-theme="dark" on <html> and is saved; System removes both', async () => {
    const { container, cleanup } = await render(<ThemeSwitch lang="en" />);
    await act(async () => button(container, 'Dark').click());
    expect(document.documentElement.getAttribute('data-theme')).toBe('dark');
    expect(window.localStorage.getItem(THEME_STORAGE_KEY)).toBe('dark');
    expect(button(container, 'Dark').getAttribute('aria-pressed')).toBe('true');
    await act(async () => button(container, 'Light').click());
    expect(document.documentElement.getAttribute('data-theme')).toBe('light');
    expect(window.localStorage.getItem(THEME_STORAGE_KEY)).toBe('light');
    await act(async () => button(container, 'System').click());
    expect(document.documentElement.hasAttribute('data-theme')).toBe(false);
    expect(window.localStorage.getItem(THEME_STORAGE_KEY)).toBeNull();
    await cleanup();
  });

  test('a saved choice is read back on the next mount (persistence)', async () => {
    window.localStorage.setItem(THEME_STORAGE_KEY, 'dark');
    const { container, cleanup } = await render(<ThemeSwitch lang="ar" />);
    expect(button(container, 'داكن').getAttribute('aria-pressed')).toBe('true');
    await cleanup();
  });

  test('two switches stay in step (account menu and sidebar)', async () => {
    const a = await render(<ThemeSwitch lang="en" />);
    const b = await render(<ThemeSwitch lang="en" />);
    await act(async () => button(a.container, 'Light').click());
    expect(button(b.container, 'Light').getAttribute('aria-pressed')).toBe('true');
    await a.cleanup(); await b.cleanup();
  });
});

describe('theme preference storage', () => {
  test('an unknown or missing value means System', () => {
    expect(readThemePreference()).toBe('system');
    window.localStorage.setItem(THEME_STORAGE_KEY, 'sepia');
    expect(readThemePreference()).toBe('system');
  });

  test('blocked storage does not throw: the choice still applies to the page', () => {
    const get = jest.spyOn(Storage.prototype, 'getItem').mockImplementation(() => { throw new Error('blocked'); });
    const set = jest.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('blocked'); });
    expect(readThemePreference()).toBe('system');
    expect(() => setThemePreference('dark')).not.toThrow();
    expect(document.documentElement.getAttribute('data-theme')).toBe('dark');
    get.mockRestore(); set.mockRestore();
  });

  test('System restores each theme-color tag to its own default', () => {
    const metas = document.querySelectorAll('meta[name="theme-color"]');
    metas.forEach((m) => m.setAttribute('content', '#000000'));
    applyThemePreference('system');
    expect([...metas].map((m) => m.getAttribute('content'))).toEqual(['#ffffff', '#18221d']);
  });
});

describe('theme cookie (survives Clear-Site-Data "storage" on /login)', () => {
  test('a choice writes the rentit-theme cookie with Path, one-year Max-Age and SameSite=Lax', () => {
    const writes = [];
    const spy = jest.spyOn(Document.prototype, 'cookie', 'set').mockImplementation((v) => writes.push(v));
    setThemePreference('dark');
    spy.mockRestore();
    expect(writes).toHaveLength(1);
    expect(writes[0]).toMatch(/^rentit-theme=dark; Path=\/; Max-Age=31536000; SameSite=Lax/);
    // Secure is added over HTTPS only; jsdom runs on http://localhost.
    expect(writes[0]).not.toMatch(/Secure/);
  });

  test('the cookie is read back and wins over localStorage', () => {
    setThemePreference('dark');
    expect(readThemeCookie()).toBe('dark');
    window.localStorage.setItem(THEME_STORAGE_KEY, 'light');
    expect(readThemePreference()).toBe('dark');
  });

  test('System is stored as a cookie too, so an old localStorage value cannot come back', () => {
    window.localStorage.setItem(THEME_STORAGE_KEY, 'dark');
    setThemePreference('system');
    expect(readThemeCookie()).toBe('system');
    window.localStorage.setItem(THEME_STORAGE_KEY, 'dark');
    expect(readThemePreference()).toBe('system');
  });

  test('the choice survives localStorage being cleared (as Clear-Site-Data does)', async () => {
    setThemePreference('dark');
    window.localStorage.clear();
    document.documentElement.removeAttribute('data-theme');
    expect(readThemePreference()).toBe('dark');
    const { container, cleanup } = await render(<ThemeSwitch lang="en" />);
    expect(button(container, 'Dark').getAttribute('aria-pressed')).toBe('true');
    await cleanup();
  });

  test('an invalid cookie value is ignored (falls back to localStorage, then System)', () => {
    document.cookie = 'rentit-theme=sepia; Path=/';
    expect(readThemeCookie()).toBeNull();
    expect(readThemePreference()).toBe('system');
    window.localStorage.setItem(THEME_STORAGE_KEY, 'light');
    expect(readThemePreference()).toBe('light');
  });

  test('a localStorage-only choice (first dark-mode build) migrates into the cookie', () => {
    window.localStorage.setItem(THEME_STORAGE_KEY, 'dark');
    expect(readThemePreference()).toBe('dark');
    expect(readThemeCookie()).toBe('dark');
  });

  test('blocked cookies do not throw', () => {
    const get = jest.spyOn(Document.prototype, 'cookie', 'get').mockImplementation(() => { throw new Error('blocked'); });
    const set = jest.spyOn(Document.prototype, 'cookie', 'set').mockImplementation(() => { throw new Error('blocked'); });
    expect(readThemeCookie()).toBeNull();
    expect(() => setThemePreference('light')).not.toThrow();
    expect(document.documentElement.getAttribute('data-theme')).toBe('light');
    // Restore in reverse order: both spies replace the same accessor descriptor.
    set.mockRestore(); get.mockRestore();
  });

  test('app start re-applies the saved theme (theme-init.js missing or blocked)', () => {
    document.cookie = 'rentit-theme=dark; Path=/';
    expect(document.documentElement.hasAttribute('data-theme')).toBe(false);
    expect(applySavedTheme()).toBe('dark');
    expect(document.documentElement.getAttribute('data-theme')).toBe('dark');
  });
});

describe('PDF exports render light', () => {
  test('the html2canvas clone gets data-theme="light" while the page keeps its theme', () => {
    // eslint-disable-next-line global-require
    const { preparePdfClone } = require('../utils/pdfExportDom');
    document.documentElement.setAttribute('data-theme', 'dark');
    const clone = document.implementation.createHTMLDocument('clone');
    clone.documentElement.setAttribute('data-theme', 'dark');
    preparePdfClone(clone);
    expect(clone.documentElement.getAttribute('data-theme')).toBe('light');
    expect(document.documentElement.getAttribute('data-theme')).toBe('dark');
  });
});
