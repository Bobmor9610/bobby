// public/theme-init.js runs in <head> before the first paint; it must apply the same rules as
// src/utils/theme.js (storage key, values) and never throw when storage is blocked.
const fs = require('fs');
const path = require('path');
const { THEME_STORAGE_KEY } = require('./theme');

const source = fs.readFileSync(path.join(__dirname, '../../public/theme-init.js'), 'utf8');
const run = () => new Function(source)(); // eslint-disable-line no-new-func

beforeEach(() => {
  document.cookie = `${THEME_STORAGE_KEY}=; Path=/; Max-Age=0`;
  window.localStorage.clear();
  document.documentElement.removeAttribute('data-theme');
  document.head.innerHTML = '<meta name="theme-color" content="#ffffff" data-default="#ffffff" data-scheme="light">'
    + '<meta name="theme-color" content="#18221d" data-default="#18221d" data-scheme="dark">';
});

test('uses the same storage key as the app', () => {
  expect(source).toContain(`'${THEME_STORAGE_KEY}'`);
});

test('no saved choice: follows the device (no data-theme)', () => {
  run();
  expect(document.documentElement.hasAttribute('data-theme')).toBe(false);
});

test('saved dark: data-theme="dark" and both theme-color tags take the dark colour', () => {
  window.localStorage.setItem(THEME_STORAGE_KEY, 'dark');
  run();
  expect(document.documentElement.getAttribute('data-theme')).toBe('dark');
  expect([...document.querySelectorAll('meta[name="theme-color"]')].map((m) => m.getAttribute('content'))).toEqual(['#18221d', '#18221d']);
});

test('saved light wins over a dark device', () => {
  window.localStorage.setItem(THEME_STORAGE_KEY, 'light');
  run();
  expect(document.documentElement.getAttribute('data-theme')).toBe('light');
});

test('the cookie is read first and survives a localStorage wipe', () => {
  document.cookie = 'rentit-theme=dark; Path=/';
  run();
  expect(document.documentElement.getAttribute('data-theme')).toBe('dark');
});

test('cookie System wins over an old localStorage value', () => {
  document.cookie = 'rentit-theme=system; Path=/';
  window.localStorage.setItem(THEME_STORAGE_KEY, 'dark');
  run();
  expect(document.documentElement.hasAttribute('data-theme')).toBe(false);
});

test('an invalid cookie value is ignored and localStorage is the fallback', () => {
  document.cookie = 'rentit-theme=sepia; Path=/';
  window.localStorage.setItem(THEME_STORAGE_KEY, 'light');
  run();
  expect(document.documentElement.getAttribute('data-theme')).toBe('light');
});

test('blocked storage does not throw', () => {
  const spy = jest.spyOn(Storage.prototype, 'getItem').mockImplementation(() => { throw new Error('blocked'); });
  expect(run).not.toThrow();
  expect(document.documentElement.hasAttribute('data-theme')).toBe(false);
  spy.mockRestore();
});

test('public/index.html loads theme-init.js in <head> and no longer pins the light theme', () => {
  const html = fs.readFileSync(path.join(__dirname, '../../public/index.html'), 'utf8');
  const head = html.slice(0, html.indexOf('</head>'));
  expect(head).toMatch(/<script src="%PUBLIC_URL%\/theme-init\.js"><\/script>/);
  expect(html).not.toMatch(/<html[^>]*data-theme=/);
  expect(head).toMatch(/name="theme-color"[^>]*prefers-color-scheme: light/);
  expect(head).toMatch(/name="theme-color"[^>]*prefers-color-scheme: dark/);
});
