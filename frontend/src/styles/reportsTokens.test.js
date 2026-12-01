// frontend/src/styles/reportsTokens.test.js
import fs from 'fs';
import path from 'path';

const css = fs.readFileSync(path.join(__dirname, 'reports-tokens.css'), 'utf8');
const block = (selector) => {
  const start = css.indexOf(selector);
  return css.slice(start, css.indexOf('}', start));
};
// Light report tokens alias the global tokens (tokens.css :root); resolve var() through them.
const tokens = fs.readFileSync(path.join(__dirname, 'tokens.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
const tokenRoot = tokens.slice(tokens.indexOf(':root {'), tokens.indexOf('}', tokens.indexOf(':root {')));
const value = (scope, name) => {
  const raw = (scope.match(new RegExp(`${name}:\\s*([^;]+);`)) || [])[1];
  const ref = raw && raw.trim().match(/^var\((--[a-z0-9-]+)\)$/);
  return ref ? value(tokenRoot, ref[1]) : raw && raw.trim();
};
const luminance = (hex) => {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const contrast = (a, b) => { const [x, y] = [luminance(a), luminance(b)].sort((m, n) => n - m); return (x + 0.05) / (y + 0.05); };
const pairs = [['--r-text', '--r-surface-1'], ['--r-text-muted', '--r-surface-1'], ['--r-ok', '--r-ok-soft'], ['--r-watch', '--r-watch-soft'], ['--r-risk', '--r-risk-soft'], ['--r-neutral', '--r-neutral-soft'], ['--r-accent', '--r-surface-1']];

test.each([['light', '.reports-ui {'], ['dark', '.reports-ui[data-theme="dark"] {']])('%s tokens meet WCAG AA text contrast', (_, selector) => {
  const scope = block(selector);
  for (const [fg, bg] of pairs) {
    expect([fg, value(scope, fg)]).toEqual([fg, expect.stringMatching(/^#/)]);
    expect(contrast(value(scope, fg), value(scope, bg))).toBeGreaterThanOrEqual(4.5);
  }
});
