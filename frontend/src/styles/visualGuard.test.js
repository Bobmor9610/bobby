// Visual system phase 5 guard (owner-approved RentIT visual system, 2026-12-01).
// Every colour in frontend/src comes from styles/tokens.css, and no text is smaller than 13px.
// The scan (styles/visualLiteralScan.js) reads every CSS and JS/JSX file under src, skipping tests.
//
// Allowlist (visualLiteralScan.js COLOUR_ALLOWLIST):
//   styles/tokens.css            the palette itself (light, dark, theme-fixed scrim)
//   print files (mode "print")   HTML / PDF / Excel output built without the app stylesheet:
//     utils/endOfDayPrintReport.js, utils/performancePeriodsExport.js, utils/endOfDayWorkbook.js,
//     utils/dailyMonitoringReport.js, utils/internalOrders.js, utils/schoolContactsPdfExport.js,
//     utils/technicianDispatchExport.js, utils/pdfExportDom.js
//     Their literals must be light-theme token values (#rrggbb), checked below.
// No file may hold a font size under 13px (print sizes in pt count at 4/3 px: 9.75pt = 13px).
//
// To fix a failure: use a token (var(--fg), var(--muted), var(--line), var(--brand-700),
// var(--ok-fg)/--ok-bg, --warn-*, --bad-*, --info-*, var(--surface), var(--bg), var(--scrim) ...)
// and var(--text-xs) (13px) for the smallest text. A translucent tint is
// color-mix(in srgb, var(--token) N%, transparent), preceded by a plain-token fallback declaration.
const fs = require('fs');
const path = require('path');
const { scan, scanCss, scanJs, scanIndexHtml, tokenBlockValues, lightTokenValues, format, COLOUR_ALLOWLIST, FONT_ALLOWLIST, SRC } = require('./visualLiteralScan');

describe('visual guard: frontend/src', () => {
  const result = scan();

  test('no colour literal outside tokens.css and the print allowlist', () => {
    if (result.colours.length) {
      throw new Error(`${result.colours.length} colour literal(s) outside the allowlist; use a token from styles/tokens.css:\n${format(result.colours)}`);
    }
  });

  test('no font size under 13px', () => {
    if (result.fonts.length) {
      throw new Error(`${result.fonts.length} font size(s) under 13px; use var(--text-xs) (13px) or larger:\n${format(result.fonts)}`);
    }
  });

  test('print files use only light-theme token values', () => {
    const tokens = lightTokenValues();
    const bad = result.printLiterals.filter((x) => !tokens.has(x.text.toLowerCase()));
    if (bad.length) {
      throw new Error(`${bad.length} print literal(s) that are not a light token value (#rrggbb from tokens.css :root):\n${format(bad)}`);
    }
    expect(result.printLiterals.length).toBeGreaterThan(50);
  });

  test('every allowlisted file exists and says why it is allowed', () => {
    for (const [rel, entry] of Object.entries({ ...COLOUR_ALLOWLIST, ...FONT_ALLOWLIST })) {
      expect([rel, fs.existsSync(path.join(SRC, rel))]).toEqual([rel, true]);
      expect([rel, Boolean(entry.why)]).toEqual([rel, true]);
    }
    expect(Object.keys(FONT_ALLOWLIST)).toEqual([]);
  });
});

describe('visual guard: public/index.html boot screen', () => {
  const html = scanIndexHtml();
  const light = tokenBlockValues(':root {');
  const dark = tokenBlockValues(':root[data-theme="dark"] {');
  const lightValues = new Set(Object.values(light));
  const darkValues = new Set(Object.values(dark));

  test('boot colours are token values of the scheme they are drawn in', () => {
    expect(html.light.length).toBeGreaterThanOrEqual(4);
    expect(html.dark.length).toBeGreaterThanOrEqual(4);
    const badLight = html.light.filter((x) => !lightValues.has(x.text.toLowerCase()));
    const badDark = html.dark.filter((x) => !darkValues.has(x.text.toLowerCase()));
    if (badLight.length || badDark.length || html.other.length) {
      throw new Error(`public/index.html colours that are not token values:\n${format([...badLight, ...badDark, ...html.other])}`);
    }
  });

  test('the boot screen uses --bg, --fg, --line and --brand-700 of each theme', () => {
    const texts = (list) => list.map((x) => x.text.toLowerCase());
    for (const name of ['--n-50', '--n-900', '--n-200', '--brand-700']) {
      expect([name, texts(html.light).includes(light[name])]).toEqual([name, true]);
      expect([name, texts(html.dark).includes(dark[name])]).toEqual([name, true]);
    }
  });

  test('theme-color metas are the page surface of each theme', () => {
    expect(html.metas.light).toEqual([light['--surface'], light['--surface']]);
    expect(html.metas.dark).toEqual([dark['--surface'], dark['--surface']]);
  });
});

describe('visual guard: the scanner finds what it must', () => {
  const css = [
    '.a { color: #b42318; }',
    '.b { background: rgba(17, 24, 39, 0.08); }',
    '.c { border-color: white; }',
    '.d { color: var(--undefined, #fff); }',
    '.e { --local-ink: #10211c; }',
    '.f { @apply border border-slate-200 bg-white; }',
    '.g { font-size: 0.72rem; }',
    '.h { font-size: 12px; }',
    '.i { font: 700 11px/1.2 var(--font-body); }',
    '.j { font-size: 9pt; }',
  ].join('\n');
  const found = scanCss('fixture.css', css);

  test('CSS colour literals: hex, rgba, named, var() fallback, custom property, @apply utilities', () => {
    expect(found.colours.map((x) => x.line)).toEqual([1, 2, 3, 4, 5, 6, 6]);
  });

  test('CSS sizes: rem, px, font shorthand and pt under 13px', () => {
    expect(found.fonts.map((x) => x.line)).toEqual([7, 8, 9, 10]);
  });

  test('CSS that passes: tokens, color-mix of tokens, 13px, 9.75pt, white-space, transparent', () => {
    const ok = scanCss('ok.css', [
      '.a { color: var(--fg); background: color-mix(in srgb, var(--brand-700) 12%, transparent); }',
      '.b { font-size: var(--text-xs); white-space: nowrap; }',
      '.c { font-size: 13px; }',
      '.d { font-size: 9.75pt; }',
      '.e { font-size: clamp(2rem, 4vw, 3rem); border-color: transparent; color: currentColor; }',
      '.f { @apply border font-sans antialiased; }',
    ].join('\n'));
    expect(ok.colours).toEqual([]);
    expect(ok.fonts).toEqual([]);
  });

  test('JSX: inline colours, named style colours, Tailwind utilities and small fontSize', () => {
    const jsx = [
      "const a = <div style={{ color: '#b42318' }} />;",
      "const b = <div style={{ background: 'rgba(0, 0, 0, 0.4)' }} />;",
      "const c = <div style={{ color: 'white' }} />;",
      'const d = <div className="bg-red-500 text-white" />;',
      'const e = <div style={{ fontSize: 11 }} />;',
      "const f = `<td style=\"font-size:12px\">x</td>`;",
    ].join('\n');
    const res = scanJs('fixture.jsx', jsx);
    expect(res.colours.map((x) => x.line).sort()).toEqual([1, 2, 3, 4, 4]);
    expect(res.fonts.map((x) => x.line).sort()).toEqual([5, 6]);
  });

  test('JSX that passes: anchors, routes, entities, ids, tokens', () => {
    const jsx = [
      "const a = <a href='#method'>x</a>;",
      "const b = '/orders/#123';",
      "const c = '&#039;';",
      "const d = <div style={{ color: 'var(--fg)', fontSize: 14 }} />;",
      "const e = 'item #12 of 30';",
    ].join('\n');
    const res = scanJs('ok.jsx', jsx);
    expect(res.colours).toEqual([]);
    expect(res.fonts).toEqual([]);
  });
});
