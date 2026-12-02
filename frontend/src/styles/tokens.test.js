// frontend/src/styles/tokens.test.js
// Contrast contract for the global visual tokens (tokens.css): every declared text/background
// pair must reach WCAG AA (4.5:1) in light and in dark.
import fs from 'fs';
import path from 'path';

const css = fs.readFileSync(path.join(__dirname, 'tokens.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');

const blockAfter = (marker) => {
  const start = css.indexOf(marker);
  if (start < 0) throw new Error(`missing block ${marker}`);
  const open = css.indexOf('{', start + marker.length - 1);
  return css.slice(open + 1, css.indexOf('}', open));
};
const declarations = (block) => Object.fromEntries(
  Array.from(block.matchAll(/(--[a-z0-9-]+)\s*:\s*([^;]+);/g)).map(([, name, value]) => [name, value.trim()])
);

const light = declarations(blockAfter(':root {'));
const darkExplicit = declarations(blockAfter(':root[data-theme="dark"] {'));
const darkMedia = declarations(blockAfter(':root:not([data-theme="light"]) {'));
const dark = { ...light, ...darkExplicit };

const resolve = (scope, name, seen = []) => {
  if (seen.includes(name)) throw new Error(`cycle at ${name}`);
  const raw = scope[name];
  if (!raw) throw new Error(`undeclared token ${name}`);
  const ref = raw.match(/^var\((--[a-z0-9-]+)\)$/);
  return ref ? resolve(scope, ref[1], [...seen, name]) : raw;
};
const luminance = (hex) => {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255)
    .map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const contrast = (a, b) => {
  const [x, y] = [luminance(a), luminance(b)].sort((m, n) => n - m);
  return (x + 0.05) / (y + 0.05);
};

// [foreground, background, what it is]
const PAIRS = [
  ['--fg', '--bg', 'body text on page background'],
  ['--fg', '--surface', 'body text on cards'],
  ['--text-secondary', '--surface', 'secondary text on cards'],
  ['--text-secondary', '--bg', 'secondary text on page background'],
  ['--muted', '--surface', 'muted text on cards'],
  ['--muted', '--bg', 'muted text on page background'],
  ['--muted', '--n-100', 'muted text on table header / subtle fill'],
  ['--ok-fg', '--ok-bg', 'success chip'],
  ['--warn-fg', '--warn-bg', 'warning chip'],
  ['--bad-fg', '--bad-bg', 'error chip'],
  ['--info-fg', '--info-bg', 'info chip'],
  ['--ok-fg', '--surface', 'success text on cards'],
  ['--warn-fg', '--surface', 'warning text on cards'],
  ['--bad-fg', '--surface', 'error text on cards'],
  ['--info-fg', '--surface', 'info text on cards'],
  ['--brand-700', '--surface', 'brand text and links on cards'],
  ['--brand-700', '--bg', 'brand text on page background'],
  ['--brand-800', '--brand-100', 'secondary button / active navigation'],
  ['--brand-800', '--brand-50', 'navigation hover'],
  ['--on-brand', '--brand-700', 'primary button label'],
  ['--on-brand', '--brand-800', 'primary button label (hover)'],
  ['--on-brand', '--bad-fg', 'danger button label'],
  ['--toast-fg', '--toast-bg', 'toast'],
  ['--sec-ops', '--surface', 'operations accent'],
  ['--sec-reports', '--surface', 'reports accent'],
  ['--sec-orders', '--surface', 'orders accent'],
  ['--sec-projects', '--surface', 'projects accent'],
  ['--sec-finance', '--surface', 'finance accent'],
  ['--sec-cs', '--surface', 'customer service accent'],
  ['--sec-projects', '--bg', 'projects accent on page background'],
  // Theme-fixed scrim (public heroes, text over photographs).
  ['--on-scrim', '--scrim', 'text on the scrim'],
  ['--scrim-accent', '--scrim', 'brand accent on the scrim'],
  // Active tabs filled with the section accent carry on-brand text.
  ['--on-brand', '--sec-projects', 'active project tab label'],
  ['--on-brand', '--sec-finance', 'active finance tab label'],
  ['--on-brand', '--sec-cs', 'active customer service tab label'],
];

describe.each([['light', light], ['dark', dark]])('%s tokens', (_, scope) => {
  test.each(PAIRS)('%s on %s (%s) is at least 4.5:1', (fg, bg) => {
    const fgHex = resolve(scope, fg);
    const bgHex = resolve(scope, bg);
    expect(fgHex).toMatch(/^#[0-9a-f]{6}$/i);
    expect(bgHex).toMatch(/^#[0-9a-f]{6}$/i);
    expect(contrast(fgHex, bgHex)).toBeGreaterThanOrEqual(4.5);
  });
});

test('primary button label is white in light', () => {
  expect(resolve(light, '--on-brand').toLowerCase()).toBe('#ffffff');
});

test('the OS-dark block and the explicit data-theme="dark" block declare identical values', () => {
  expect(darkMedia).toEqual(darkExplicit);
});

test('the type scale never goes below 13px', () => {
  for (const name of ['--text-xs', '--text-sm', '--text-md', '--text-lg', '--text-xl', '--text-2xl']) {
    expect(parseInt(light[name], 10)).toBeGreaterThanOrEqual(13);
  }
  expect(light['--text-xs']).toBe('13px');
});

test('approved palette values are kept exactly', () => {
  expect(light).toMatchObject({
    '--brand-800': '#0f4d34', '--brand-700': '#14643d', '--brand-600': '#1d7a4d', '--brand-100': '#e3f1e9', '--brand-50': '#f2f8f4',
    '--n-900': '#17251f', '--n-700': '#36463f', '--n-600': '#4f5f58', '--n-400': '#8b9893', '--n-200': '#d6dfdb', '--n-100': '#e9efec', '--n-50': '#f6f9f7', '--surface': '#ffffff',
    '--sec-ops': '#14643d', '--sec-reports': '#1f5f8b', '--sec-orders': '#5b4b8a', '--sec-projects': '#475b6e', '--sec-finance': '#0e6e6e', '--sec-cs': '#9c3d5a',
  });
  expect(darkExplicit).toMatchObject({ '--brand-700': '#6cc596', '--n-900': '#e8efeb', '--surface': '#18221d', '--sec-cs': '#ee9ab3', '--sec-projects': '#a9bccd' });
});

test('the scrim stays dark in both themes (never redefined in a dark block)', () => {
  for (const name of ['--scrim', '--on-scrim', '--scrim-accent']) {
    expect(light[name]).toMatch(/^#[0-9a-f]{6}$/i);
    expect(darkExplicit[name]).toBeUndefined();
    expect(darkMedia[name]).toBeUndefined();
  }
  expect(luminance(light['--scrim'])).toBeLessThan(0.02);
});

test('print is always light: the @media print block repeats the light values of every themed token', () => {
  const printBlock = declarations(blockAfter('html:root:is([data-theme], :not([data-theme])) {'));
  const themed = Object.keys(darkExplicit).filter((name) => name.startsWith('--'));
  expect(themed.length).toBeGreaterThan(30);
  for (const name of themed) expect([name, printBlock[name]]).toEqual([name, light[name]]);
});
