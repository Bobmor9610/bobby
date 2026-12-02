// Visual system phase 3, orders: order status chips (.status-badge / .status-pill) take their
// colours from ONE map in index.css, with semantic tokens only, and every chip passes 4.5:1 in
// light and dark (values resolved through tokens.css).
import fs from 'fs';
import path from 'path';

const indexCss = fs.readFileSync(path.join(__dirname, '../index.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, ' ');
const tokensCss = fs.readFileSync(path.join(__dirname, 'tokens.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');

const rules = Array.from(indexCss.matchAll(/([^{}]+)\{([^{}]*)\}/g))
  .map(([, selector, body]) => ({ selectors: selector.split(',').map((s) => s.trim().replace(/\s+/g, ' ')), body }))
  .filter(({ selectors }) => !selectors[0].startsWith('@'));
const colourOf = (body, prop) => (body.match(new RegExp(`(?:^|;)\\s*${prop}\\s*:\\s*([^;]+)`)) || [])[1]?.trim();

// Expected tone per status chip selector.
const EXPECTED = {
  neutral: ['.status-pill.status-pending', '.status-badge.pending'],
  info: ['.status-pill.status-scheduled', '.status-pill.status-en_route', '.status-pill.status-in_progress', '.status-pill.status-in_transit',
    '.status-pill.status-info', '.status-badge.scheduled', '.status-badge.en_route', '.status-badge.in_progress', '.status-badge.in_transit', '.status-badge.info'],
  warn: ['.status-pill.status-waiting', '.status-pill.status-rescheduled', '.status-pill.status-suspended', '.status-pill.status-return_request',
    '.status-pill.status-warning', '.status-badge.rescheduled', '.status-badge.suspended', '.status-badge.return_request', '.status-badge.busy', '.status-badge.warning'],
  ok: ['.status-pill.status-completed', '.status-pill.status-success', '.status-badge.completed', '.status-badge.available', '.status-badge.success'],
  bad: ['.status-pill.status-delayed', '.status-pill.status-canceled', '.status-pill.status-danger', '.status-badge.delayed', '.status-badge.canceled', '.status-badge.danger'],
};
const TONE_TOKENS = {
  neutral: { bg: 'var(--n-100)', fg: 'var(--text-secondary)' },
  info: { bg: 'var(--info-bg)', fg: 'var(--info-fg)' },
  warn: { bg: 'var(--warn-bg)', fg: 'var(--warn-fg)' },
  ok: { bg: 'var(--ok-bg)', fg: 'var(--ok-fg)' },
  bad: { bg: 'var(--bad-bg)', fg: 'var(--bad-fg)' },
};

describe('order status map', () => {
  test.each(Object.entries(EXPECTED).flatMap(([tone, sels]) => sels.map((sel) => [sel, tone])))('%s is %s, coloured in exactly one rule', (sel, tone) => {
    const colouring = rules.filter(({ selectors, body }) => selectors.includes(sel) && (colourOf(body, 'color') || colourOf(body, 'background')));
    expect(colouring).toHaveLength(1);
    expect(colourOf(colouring[0].body, 'background')).toBe(TONE_TOKENS[tone].bg);
    expect(colourOf(colouring[0].body, 'color')).toBe(TONE_TOKENS[tone].fg);
  });

  test('stronger states come later in the map (a chip with a status and a tone class shows the stronger one)', () => {
    const at = (sel) => rules.findIndex(({ selectors, body }) => selectors.includes(sel) && colourOf(body, 'color'));
    const order = ['.status-badge.pending', '.status-badge.scheduled', '.status-badge.rescheduled', '.status-badge.completed', '.status-badge.canceled'];
    const positions = order.map(at);
    expect([...positions].sort((a, b) => a - b)).toEqual(positions);
    // TechnicianWorkspace renders "canceled warning": canceled (bad) must win over the warning tone.
    expect(at('.status-badge.canceled')).toBeGreaterThan(at('.status-badge.warning'));
  });

  test.each(Object.entries(TONE_TOKENS))('data-tone="%s" (displayed status) uses the same tokens and comes after every status class rule', (tone, t) => {
    const selectors = [`.status-badge[data-tone="${tone}"]`, `.status-pill[data-tone="${tone}"]`];
    const idx = rules.findIndex(({ selectors: sels }) => selectors.every((sel) => sels.includes(sel)));
    expect(idx).toBeGreaterThan(-1);
    expect(colourOf(rules[idx].body, 'background')).toBe(t.bg);
    expect(colourOf(rules[idx].body, 'color')).toBe(t.fg);
    const lastStatusRule = Math.max(...Object.values(EXPECTED).flat().map((sel) => rules.findIndex(({ selectors: sels, body }) => sels.includes(sel) && colourOf(body, 'color'))));
    expect(idx).toBeGreaterThan(lastStatusRule);
  });

  test('shared-components.css no longer colours status pills (the map is the one place)', () => {
    const shared = fs.readFileSync(path.join(__dirname, 'shared-components.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, ' ');
    expect(shared).not.toMatch(/\.status-pill\.status-[\w-]+\s*[,{]/);
  });

  test('no status chip rule anywhere in index.css holds a colour literal', () => {
    const literal = /#[0-9a-fA-F]{3,8}\b|rgba?\(|hsla?\(/;
    const offenders = rules
      .filter(({ selectors }) => selectors.some((s) => /\.status-(badge|pill)\b/.test(s)))
      .filter(({ body }) => literal.test(body.replace(/var\([^()]*\)/g, '')))
      .map(({ selectors }) => selectors.join(', '));
    expect(offenders).toEqual([]);
  });

  // Contrast of each tone in light and dark.
  const blockAfter = (marker) => {
    const open = tokensCss.indexOf('{', tokensCss.indexOf(marker) + marker.length - 1);
    return tokensCss.slice(open + 1, tokensCss.indexOf('}', open));
  };
  const decls = (block) => Object.fromEntries(Array.from(block.matchAll(/(--[a-z0-9-]+)\s*:\s*([^;]+);/g)).map(([, n, v]) => [n, v.trim()]));
  const light = decls(blockAfter(':root {'));
  const dark = { ...light, ...decls(blockAfter(':root[data-theme="dark"] {')) };
  const resolve = (scope, name) => {
    const raw = scope[name];
    const ref = raw && raw.match(/^var\((--[a-z0-9-]+)\)$/);
    return ref ? resolve(scope, ref[1]) : raw;
  };
  const lum = (hex) => {
    const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255)
      .map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };
  const ratio = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((m, n) => n - m); return (x + 0.05) / (y + 0.05); };
  test.each(Object.entries(TONE_TOKENS).flatMap(([tone, t]) => [[tone, 'light', t, light], [tone, 'dark', t, dark]]))('%s chip passes 4.5:1 in %s', (tone, theme, t, scope) => {
    const name = (v) => v.match(/var\((--[\w-]+)\)/)[1];
    expect(ratio(resolve(scope, name(t.fg)), resolve(scope, name(t.bg)))).toBeGreaterThanOrEqual(4.5);
  });
});
