// frontend/src/styles/reportsTokens.test.js
// Visual system phase 3 (reports): every --r-* colour is a pure alias of a global token, and the
// report text pairs meet WCAG AA (4.5:1) in the light AND dark global palettes.
import fs from 'fs';
import path from 'path';

const strip = (text) => text.replace(/\/\*[\s\S]*?\*\//g, '');
const css = strip(fs.readFileSync(path.join(__dirname, 'reports-tokens.css'), 'utf8'));
const tokens = strip(fs.readFileSync(path.join(__dirname, 'tokens.css'), 'utf8'));
const blockAt = (text, selector) => {
  const start = text.indexOf(selector);
  if (start < 0) throw new Error(`missing ${selector}`);
  return text.slice(start, text.indexOf('}', start));
};
const reports = blockAt(css, '.reports-ui {');
const lightRoot = blockAt(tokens, ':root {');
const darkRoot = blockAt(tokens, ':root[data-theme="dark"] {');
const declared = (scope, name) => {
  const raw = (scope.match(new RegExp(`(?:^|[\\s;{])${name}:\\s*([^;]+);`)) || [])[1];
  return raw && raw.trim();
};
// Resolve a token in one theme: the dark block overrides the light :root, var() refs are followed.
const resolve = (name, theme) => {
  const raw = (theme === 'dark' && declared(darkRoot, name)) || declared(lightRoot, name) || declared(reports, name);
  const ref = raw && raw.match(/^var\((--[a-z0-9-]+)\)$/);
  return ref ? resolve(ref[1], theme) : raw;
};
const luminance = (hex) => {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const contrast = (a, b) => { const [x, y] = [luminance(a), luminance(b)].sort((m, n) => n - m); return (x + 0.05) / (y + 0.05); };
const pairs = [
  ['--r-text', '--r-surface-1'], ['--r-text', '--r-surface-0'], ['--r-text-muted', '--r-surface-1'], ['--r-text-muted', '--r-surface-0'],
  ['--r-text-muted', '--r-surface-2'], ['--r-text-muted', '--r-neutral-soft'],
  ['--r-ok', '--r-ok-soft'], ['--r-watch', '--r-watch-soft'], ['--r-risk', '--r-risk-soft'], ['--r-neutral', '--r-neutral-soft'],
  ['--r-accent', '--r-surface-1'], ['--r-surface-1', '--r-accent'], ['--on-brand', '--sec-reports'],
];

test('every --r-* colour, shadow and type size is a var() alias of a global token (no literal colours)', () => {
  const names = [...reports.matchAll(/(--r-[a-z0-9-]+):\s*([^;]+);/g)];
  expect(names.length).toBeGreaterThan(20);
  for (const [, name, value] of names) {
    if (/^--r-(space|radius|motion)/.test(name)) continue;
    expect([name, value.trim()]).toEqual([name, expect.stringMatching(/^var\(--[a-z0-9-]+\)$/)]);
  }
  expect(css).not.toMatch(/#[0-9a-fA-F]{3,8}\b|rgba?\(/);
  // No palette of its own: no dark block inside the report tokens.
  expect(css).not.toMatch(/prefers-color-scheme|data-theme/);
});

test.each(['light', 'dark'])('%s report tokens meet WCAG AA text contrast', (theme) => {
  for (const [fg, bg] of pairs) {
    const [f, b] = [resolve(fg, theme), resolve(bg, theme)];
    expect([fg, f]).toEqual([fg, expect.stringMatching(/^#[0-9a-f]{6}$/i)]);
    expect([fg, bg, contrast(f, b) >= 4.5]).toEqual([fg, bg, true]);
  }
});

test('report type sizes are 13px or more', () => {
  for (const name of ['--r-text-caption', '--r-text-label', '--r-text-body', '--r-text-title', '--r-text-kpi']) {
    expect(parseFloat(resolve(name, 'light'))).toBeGreaterThanOrEqual(13);
  }
});
