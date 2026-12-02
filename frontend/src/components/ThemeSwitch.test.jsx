import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import ThemeSwitch from './ThemeSwitch';
import { THEME_STORAGE_KEY, applyThemePreference, readThemePreference, setThemePreference } from '../utils/theme';

global.IS_REACT_ACT_ENVIRONMENT = true;

const render = async (ui) => {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  await act(async () => root.render(ui));
  return { container, cleanup: async () => { await act(async () => root.unmount()); container.remove(); } };
};
const button = (container, label) => [...container.querySelectorAll('button')].find((b) => b.textContent.includes(label));

beforeEach(() => {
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
