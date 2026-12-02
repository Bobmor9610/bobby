// Visual system phase 5 guard: finds colour literals and font sizes under 13px in frontend/src.
// visualGuard.test.js runs it with the frontend test suite; scripts/visual-tokenize.mjs --count-all
// prints the same counts. CommonJS, so Jest and Node can both load it.
//
// What counts as a colour literal:
//   - CSS (*.css): a hex colour (#rgb, #rgba, #rrggbb, #rrggbbaa), rgb()/rgba()/hsl()/hsla() or a CSS
//     named colour in any declaration value, including custom properties and var() fallbacks; and
//     Tailwind colour utilities in @apply (bg-white, text-slate-700, border-brand-100,
//     shadow-soft), which compile to literal colours.
//   - JS/JSX: a hex colour or rgb()/hsl() inside a string or template literal (inline style
//     colours, chart colours, SVG fills, HTML built for print or PDF); a named colour in an inline
//     style object (color: 'white'); and Tailwind colour utilities in class strings.
// What counts as a small font size: any font-size (CSS, the `font:` shorthand, JSX fontSize, or
// font-size inside an HTML string) under 13px. rem/em count as 16px, pt as 4/3 px (so print sizes
// of 9.75pt and up pass), and clamp()/min()/max() count by their smallest literal size. Tailwind
// text-xs (12px) and text-[11px] count too.
const fs = require('fs');
const path = require('path');

const SRC = path.resolve(__dirname, '..');

// Files allowed to hold colour literals, relative to frontend/src.
//   tokens: may hold any value (the palette itself).
//   print:  HTML or Excel built without the app stylesheet (opened in its own window, rendered to
//           PDF, or written to .xlsx cells), so it cannot read CSS variables. Every literal must
//           be a light-theme token value from tokens.css; visualGuard.test.js checks this, and
//           utils/printPalette.test.js checks contrast and sizes of the report documents.
const COLOUR_ALLOWLIST = {
  'styles/tokens.css': { mode: 'tokens', why: 'token definitions (light, dark and the theme-fixed scrim)' },
  'utils/endOfDayPrintReport.js': { mode: 'print', why: 'end-of-day report print HTML' },
  'utils/performancePeriodsExport.js': { mode: 'print', why: 'weekly/monthly report print HTML and Excel fills' },
  'utils/endOfDayWorkbook.js': { mode: 'print', why: 'end-of-day Excel cell fills' },
  'utils/dailyMonitoringReport.js': { mode: 'print', why: 'daily monitoring report PDF markup (html2pdf)' },
  'utils/internalOrders.js': { mode: 'print', why: 'orders report and installation order PDF / print HTML' },
  'utils/schoolContactsPdfExport.js': { mode: 'print', why: 'school contacts PDF markup' },
  'utils/technicianDispatchExport.js': { mode: 'print', why: 'technician dispatch sheet PDF markup' },
  'utils/pdfExportDom.js': { mode: 'print', why: 'off-screen PDF export root (page colours)' },
};

// Files allowed to hold sizes under 13px. None.
const FONT_ALLOWLIST = {};

// Tests, mocks and fixtures are never scanned: they hold literals on purpose.
const SKIP = /(\.test\.|__tests__|__mocks__|setupTests|\/fixtures\/)/;

const NAMED = [
  'white', 'black', 'red', 'green', 'blue', 'gray', 'grey', 'orange', 'yellow', 'purple', 'pink', 'brown',
  'silver', 'navy', 'teal', 'maroon', 'olive', 'lime', 'aqua', 'fuchsia', 'gold', 'crimson', 'tomato',
  'whitesmoke', 'gainsboro', 'lightgray', 'lightgrey', 'darkgray', 'darkgrey', 'dimgray', 'slategray',
];
const NAMED_RE = new RegExp(`(?<![-\\w.#$@])(?:${NAMED.join('|')})(?![-\\w(])`, 'gi');
const NAMED_ONLY_RE = new RegExp(`^(?:${NAMED.join('|')})$`, 'i');
const FUNC_RE = /#[0-9a-fA-F]{8}\b|#[0-9a-fA-F]{6}\b|#[0-9a-fA-F]{3,4}\b|\b(?:rgba?|hsla?)\([^()]*\)/g;
const TW_PALETTE = 'slate|gray|zinc|neutral|stone|red|orange|amber|yellow|lime|green|emerald|teal|cyan|sky|blue|indigo|violet|purple|fuchsia|pink|rose|brand|bronze';
const TW_RE = new RegExp(`(?<![-\\w:\\[])(?:[a-z0-9-]+:)*(?:(?:bg|text|border|ring|from|to|via|divide|outline|fill|stroke|placeholder|accent|caret|decoration|shadow)-(?:white|black|(?:${TW_PALETTE})-\\d{2,3})(?:\\/\\d+)?|shadow-(?:soft|panel))(?![-\\w])`, 'g');
const TW_SMALL_RE = /(?<![-\w:[])(?:[a-z0-9-]+:)*text-(?:xs|\[[0-9.]+(?:px|rem)\])(?![-\w])/g;
const PROP_SKIP = new Set(['src', 'content', 'font-family', 'grid-template-areas', 'animation', 'animation-name', 'transition', 'will-change', 'counter-reset', 'counter-increment', 'quotes']);

function walk(dir, out = []) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) { if (e.name !== 'node_modules') walk(p, out); } else out.push(p);
  }
  return out;
}

const lineOf = (text, index) => text.slice(0, index).split('\n').length;
const blank = (text, re) => text.replace(re, (m) => m.replace(/[^\n]/g, ' '));

// Smallest px size in a font-size value.
function sizePx(value) {
  let min = null;
  for (const m of String(value).matchAll(/(?<![\w.-])([\d.]+)(px|rem|em|pt)\b/g)) {
    const n = parseFloat(m[1]);
    const px = m[2] === 'pt' ? (n * 4) / 3 : m[2] === 'px' ? n : n * 16;
    if (min === null || px < min) min = px;
  }
  return min;
}
// The size part of a `font:` shorthand: the length just before an optional /line-height and the family.
const shorthandSize = (value) => (String(value).match(/(?:^|\s)([\d.]+(?:px|rem|em|pt))(?=\s*\/|\s+["'\w])/) || [])[1] || '';
const tooSmall = (px) => px !== null && px < 13 - 1e-9;

function scanCss(rel, css) {
  const colours = []; const fonts = [];
  const clean = blank(css, /\/\*[\s\S]*?\*\//g);
  for (const m of clean.matchAll(/(^|[{;\s])(--[\w-]+|[a-zA-Z-]+)\s*:\s*([^;{}]*)(?=[;}])/g)) {
    const prop = m[2].toLowerCase();
    const value = m[3];
    const at = m.index + m[1].length;
    if (PROP_SKIP.has(prop)) continue;
    const plain = value.replace(/url\([^)]*\)/g, '');
    for (const c of plain.matchAll(FUNC_RE)) colours.push({ file: rel, line: lineOf(css, at), text: c[0] });
    for (const c of plain.matchAll(NAMED_RE)) colours.push({ file: rel, line: lineOf(css, at), text: c[0] });
    if (prop === 'font-size' && tooSmall(sizePx(value))) fonts.push({ file: rel, line: lineOf(css, at), text: `font-size: ${value.trim()}` });
    if (prop === 'font' && tooSmall(sizePx(shorthandSize(value)))) fonts.push({ file: rel, line: lineOf(css, at), text: `font: ${value.trim()}` });
  }
  for (const m of clean.matchAll(/@apply\s+([^;{}]+)/g)) {
    for (const c of m[1].matchAll(TW_RE)) colours.push({ file: rel, line: lineOf(css, m.index), text: `@apply ${c[0]}` });
    for (const c of m[1].matchAll(TW_SMALL_RE)) fonts.push({ file: rel, line: lineOf(css, m.index), text: `@apply ${c[0]}` });
  }
  return { colours, fonts };
}

function scanJs(rel, src) {
  const colours = []; const fonts = [];
  // Comments out; a // right after ':' or a quote is part of a URL or a string, not a comment.
  const clean = blank(src, /\/\*[\s\S]*?\*\/|(?<![:'"`\\])\/\/[^\n]*/g);
  for (const s of clean.matchAll(/'(?:[^'\\\n]|\\.)*'|"(?:[^"\\\n]|\\.)*"|`(?:[^`\\]|\\.)*`/g)) {
    const str = s[0];
    for (const c of str.matchAll(FUNC_RE)) {
      if (c[0].startsWith('#')) {
        // A hex colour stands alone or inside CSS text, never inside an id, a path or an entity.
        const before = str[c.index - 1] || '';
        if (before === '&' || /[\w/]/.test(before)) continue;
        if (/^[\w-]/.test(str.slice(c.index + c[0].length))) continue;
      }
      colours.push({ file: rel, line: lineOf(src, s.index + c.index), text: c[0] });
    }
    for (const c of str.matchAll(TW_RE)) colours.push({ file: rel, line: lineOf(src, s.index + c.index), text: c[0] });
    for (const c of str.matchAll(TW_SMALL_RE)) {
      const px = c[0].endsWith(']') ? sizePx(c[0].slice(c[0].indexOf('[') + 1, -1)) : 12;
      if (tooSmall(px)) fonts.push({ file: rel, line: lineOf(src, s.index + c.index), text: c[0] });
    }
    for (const c of str.matchAll(/font-size\s*:\s*([^;'"`}\n]+)/g)) {
      if (tooSmall(sizePx(c[1]))) fonts.push({ file: rel, line: lineOf(src, s.index + c.index), text: c[0].trim() });
    }
  }
  // Inline style objects: color: 'white', background: "black".
  for (const m of clean.matchAll(/\b(color|background(?:Color)?|border(?:Top|Bottom|Left|Right)?Color|fill|stroke|outlineColor)\s*:\s*(['"])([a-zA-Z]+)\2/g)) {
    if (NAMED_ONLY_RE.test(m[3])) colours.push({ file: rel, line: lineOf(src, m.index), text: `${m[1]}: ${m[3]}` });
  }
  // fontSize: 11 / fontSize: '0.7rem'.
  for (const m of clean.matchAll(/\bfontSize\s*:\s*(?:(\d+(?:\.\d+)?)(?![\w.])|(['"`])([^'"`]*)\2)/g)) {
    const px = m[1] !== undefined ? parseFloat(m[1]) : sizePx(m[3]);
    if (tooSmall(px)) fonts.push({ file: rel, line: lineOf(src, m.index), text: m[0] });
  }
  return { colours, fonts };
}

function scanFile(rel, text) {
  if (rel.endsWith('.css')) return scanCss(rel, text);
  if (/\.(jsx?|tsx?)$/.test(rel)) return scanJs(rel, text);
  return { colours: [], fonts: [] };
}

// Whole-tree scan. Returns the findings outside the allowlists, plus the literals found in the
// print-allowlisted files (checked against the light token values by the guard test).
function scan({ root = SRC } = {}) {
  const colours = []; const fonts = []; const printLiterals = [];
  for (const file of walk(root)) {
    const rel = path.relative(root, file).split(path.sep).join('/');
    if (SKIP.test(`/${rel}`) || !/\.(css|jsx?|tsx?)$/.test(rel)) continue;
    const res = scanFile(rel, fs.readFileSync(file, 'utf8'));
    const allowed = COLOUR_ALLOWLIST[rel];
    if (!allowed) colours.push(...res.colours);
    else if (allowed.mode === 'print') printLiterals.push(...res.colours);
    if (!FONT_ALLOWLIST[rel]) fonts.push(...res.fonts);
  }
  return { colours, fonts, printLiterals };
}

// Light-theme hex values declared in tokens.css :root.
function lightTokenValues(root = SRC) {
  const css = fs.readFileSync(path.join(root, 'styles/tokens.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
  const start = css.indexOf(':root {');
  const block = css.slice(start, css.indexOf('}', start));
  return new Set([...block.matchAll(/--[\w-]+\s*:\s*(#[0-9a-fA-F]{6})\s*;/g)].map((m) => m[1].toLowerCase()));
}

// Hex values of one token block in tokens.css (':root {' = light, ':root[data-theme="dark"] {' = dark).
function tokenBlockValues(marker, root = SRC) {
  const css = fs.readFileSync(path.join(root, 'styles/tokens.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
  const start = css.indexOf(marker);
  const block = css.slice(start, css.indexOf('}', start));
  return Object.fromEntries([...block.matchAll(/(--[\w-]+)\s*:\s*(#[0-9a-fA-F]{6})\s*;/g)].map((m) => [m[1], m[2].toLowerCase()]));
}

// public/index.html (boot screen and theme-color metas, outside src): every colour must be a token
// value of the scheme it is drawn in. Returns { light: [...], dark: [...], other: [...], metas }.
function scanIndexHtml(file = path.join(SRC, '../public/index.html')) {
  const html = fs.readFileSync(file, 'utf8');
  const out = { light: [], dark: [], other: [], metas: {} };
  const headEnd = html.indexOf('</head>');
  for (const m of html.slice(0, headEnd).matchAll(/<meta name="theme-color"([^>]*)>/g)) {
    const scheme = (m[1].match(/data-scheme="(\w+)"/) || [])[1];
    out.metas[scheme] = [...m[1].matchAll(/(?:content|data-default)="([^"]*)"/g)].map((x) => x[1].toLowerCase());
  }
  for (const st of html.matchAll(/<style>([\s\S]*?)<\/style>/g)) {
    const css = st[1].replace(/\/\*[\s\S]*?\*\//g, ' ');
    for (const r of css.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
      const scheme = /dark/.test(r[1]) || /prefers-color-scheme:\s*dark/.test(css.slice(0, r.index).split('}').slice(-3).join('}')) ? 'dark' : 'light';
      for (const c of r[2].matchAll(FUNC_RE)) {
        const line = lineOf(html, st.index + 7 + r.index + r[1].length + 1 + c.index);
        const item = { file: '../public/index.html', line, text: c[0] };
        if (/^#[0-9a-fA-F]{6}$/.test(c[0])) out[scheme].push(item); else out.other.push(item);
      }
      for (const c of r[2].replace(/font-family:[^;]*/g, '').matchAll(NAMED_RE)) out.other.push({ file: '../public/index.html', line: 0, text: c[0] });
    }
  }
  return out;
}

const format = (items) => items.map((x) => `  frontend/src/${x.file}:${x.line}  ${x.text}`).join('\n');

module.exports = { scanIndexHtml, tokenBlockValues, scan, scanCss, scanJs, scanFile, sizePx, lightTokenValues, format, COLOUR_ALLOWLIST, FONT_ALLOWLIST, SRC };
