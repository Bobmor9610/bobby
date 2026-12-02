// Visual system phase 3: browsers without color-mix() (older Android WebViews used by field staff)
// drop a declaration they cannot parse. Every token-based color-mix() declaration in the operations
// and reports stylesheets therefore follows a fallback declaration of the same property with a plain value.
// scripts/visual-tokenize.mjs --write emits these fallbacks.
const fs = require('fs');
const path = require('path');

const FILES = [
  '../index.css', '../components/operations/Dashboard/operationsDashboard.css',
  // Reports (phase 3): end-of-day report, daily monitoring, weekly/monthly performance, .reports-ui.
  '../pages/OperationsDatePage.css', '../pages/PerformancePeriodsPage.css', '../components/reportsUi/reportsUi.css', './reports-tokens.css',
];
// Token-based mixes only: color-mix(in srgb, var(--token) ...). Mixes whose var() carries its own
// literal fallback (older rules outside the operations area) are not produced by the codemod.
const TOKEN_MIX = /color-mix\(in srgb,\s*var\(--[\w-]+\)/;

function declarationsByRule(css) {
  const clean = css.replace(/\/\*[\s\S]*?\*\//g, ' ');
  const rules = [];
  // Innermost blocks: a selector (or at-rule prelude) followed by a body without nested braces.
  for (const match of clean.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    const selector = match[1].trim();
    if (selector.startsWith('@')) continue;
    const declarations = match[2].split(';').map((part) => {
      const d = part.match(/^\s*([\w-]+)\s*:\s*([\s\S]*?)\s*$/);
      return d ? { prop: d[1], value: d[2] } : null;
    }).filter(Boolean);
    rules.push({ selector, declarations });
  }
  return rules;
}

describe('color-mix() fallbacks in the operations and reports stylesheets', () => {
  for (const relative of FILES) {
    test(`${path.basename(relative)}: every token color-mix() declaration has a fallback before it`, () => {
      const css = fs.readFileSync(path.join(__dirname, relative), 'utf8');
      const missing = [];
      let checked = 0;
      for (const { selector, declarations } of declarationsByRule(css)) {
        for (const [index, declaration] of declarations.entries()) {
          if (declaration.prop.startsWith('--') || !TOKEN_MIX.test(declaration.value)) continue;
          checked += 1;
          const previous = declarations[index - 1];
          const ok = previous && previous.prop === declaration.prop && !/color-mix\(/.test(previous.value);
          if (!ok) missing.push(`${selector.replace(/\s+/g, ' ').slice(0, 80)} { ${declaration.prop} }`);
        }
      }
      expect(missing).toEqual([]);
      if (relative.endsWith('index.css')) expect(checked).toBeGreaterThan(200);
      if (relative.endsWith('OperationsDatePage.css')) expect(checked).toBeGreaterThan(0);
    });
  }

  test.each(FILES)('%s: fallback values contain no color-mix() and no colour literal', (relative) => {
    const css = fs.readFileSync(path.join(__dirname, relative), 'utf8');
    for (const { declarations } of declarationsByRule(css)) {
      declarations.forEach((declaration, index) => {
        const next = declarations[index + 1];
        if (!next || next.prop !== declaration.prop || !TOKEN_MIX.test(next.value)) return;
        expect(declaration.value).not.toMatch(/color-mix\(|#[0-9a-fA-F]{3,8}\b|rgba?\(/);
      });
    }
  });
});

// Orders (phase 3): the order screens and the shared order components (order list and drawer,
// customer file, technician file, reason dialog, status chips). Their rules in index.css hold no
// colour literal at all, and each token color-mix() follows a plain-token fallback.
const MIN_ORDER_MIXES = 20;
describe('color-mix() fallbacks in the orders area of index.css', () => {
  const ORDER_SELECTOR = /\.(order-(?:compact|list|audit|detail|site-issue|proof|provider|inline|master)|customer-(?:context|request|complaint|linked|source|history|notes|empty)|action-dialog|status-(?:badge|pill)|device-(?:breakdown|filter)|warehouse-receipt(?![-\w])|proof-photo)/;
  const css = fs.readFileSync(path.join(__dirname, '../index.css'), 'utf8');
  const orderRules = declarationsByRule(css).filter(({ selector }) => ORDER_SELECTOR.test(selector));

  test('order rules: every token color-mix() declaration has a plain fallback before it', () => {
    const missing = [];
    let checked = 0;
    for (const { selector, declarations } of orderRules) {
      for (const [index, declaration] of declarations.entries()) {
        if (declaration.prop.startsWith('--') || !TOKEN_MIX.test(declaration.value)) continue;
        checked += 1;
        const previous = declarations[index - 1];
        const ok = previous && previous.prop === declaration.prop && !/color-mix\(|#[0-9a-fA-F]{3,8}\b|rgba?\(/.test(previous.value);
        if (!ok) missing.push(`${selector.replace(/\s+/g, ' ').slice(0, 80)} { ${declaration.prop} }`);
      }
    }
    expect(missing).toEqual([]);
    expect(checked).toBeGreaterThan(MIN_ORDER_MIXES);
  });

  test('order rules hold no colour literal outside tokens.css', () => {
    const literal = /#[0-9a-fA-F]{3,8}\b|rgba?\(|hsla?\(|(?<![-\w])(?:white|black)(?![-\w])/;
    const offenders = orderRules
      .filter(({ declarations }) => declarations.some(({ prop, value }) => !prop.startsWith('--') && literal.test(value.replace(/var\([^()]*\)/g, ''))))
      .map(({ selector }) => selector.replace(/\s+/g, ' ').slice(0, 80));
    expect(offenders).toEqual([]);
  });
});
