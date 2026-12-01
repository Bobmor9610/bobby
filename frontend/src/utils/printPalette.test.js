// Visual system phase 3 (reports): the printable end-of-day and performance reports, and the
// html2pdf daily monitoring report, are rendered without the app stylesheet, so they carry literal colours. Each literal must equal a
// light-theme token value from src/styles/tokens.css, every text/background pair they use must
// pass 4.5:1, and no print text is smaller than 13px (9.75pt).
import fs from 'fs';
import path from 'path';
import { buildEndOfDayPrintHtml } from './endOfDayPrintReport';
import { buildPerformancePeriodsPrintHtml } from './performancePeriodsExport';
import { buildDailyMonitoringReportPayload, buildMonitoringPdfMarkup, monitoringPdfWrapperStyle } from './dailyMonitoringReport';

const tokensCss = fs.readFileSync(path.join(__dirname, '../styles/tokens.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
const root = tokensCss.slice(tokensCss.indexOf(':root {'), tokensCss.indexOf('}', tokensCss.indexOf(':root {')));
const TOKEN = Object.fromEntries([...root.matchAll(/--([\w-]+):\s*(#[0-9a-fA-F]{6})\s*;/g)].map((m) => [m[1], m[2].toLowerCase()]));
const TOKEN_VALUES = new Set(Object.values(TOKEN));

const luminance = (hex) => {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const contrast = (a, b) => { const [x, y] = [luminance(a), luminance(b)].sort((m, n) => n - m); return (x + 0.05) / (y + 0.05); };
const styleOf = (html) => html.slice(html.indexOf('<style>') + 7, html.indexOf('</style>'));
const rules = (css) => [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map((m) => ({ sel: m[1].trim(), body: m[2] }));
const prop = (body, name) => (body.match(new RegExp(`(?:^|;)${name}:([^;]+)`)) || [])[1];

const documents = {
  'end-of-day': buildEndOfDayPrintHtml({ managerPerformance: [{ managerKey: '1', managerName: '<b>x</b>', components: [] }] }, { lang: 'ar' }),
  performance: buildPerformancePeriodsPrintHtml({ period: 'week', start: '2026-11-29', end: '2026-12-05', managers: [], days: [] }, { lang: 'ar' }),
};

describe.each(Object.entries(documents))('%s print HTML', (_, html) => {
  const css = styleOf(html);

  test('every colour literal is a light token value', () => {
    const literals = css.match(/#[0-9a-fA-F]{3,8}\b/g) || [];
    expect(literals.length).toBeGreaterThan(5);
    expect(literals.map((hex) => hex.toLowerCase()).filter((hex) => !TOKEN_VALUES.has(hex))).toEqual([]);
    expect(css).not.toMatch(/rgba?\(|hsla?\(/);
  });

  test('text colours pass 4.5:1 on their own background, or on the page (white)', () => {
    const page = TOKEN.surface;
    for (const { sel, body } of rules(css)) {
      const fg = prop(body, 'color');
      if (!fg) continue;
      const bg = (prop(body, 'background') || page).trim();
      expect([sel, contrast(fg.trim(), bg) >= 4.5]).toEqual([sel, true]);
      // A coloured cell sits on the page: its background tint must keep the text readable too.
      expect([sel, contrast(fg.trim(), page) >= 4.5]).toEqual([sel, true]);
    }
  });

  test('no font size under 13px (9.75pt)', () => {
    for (const { sel, body } of rules(css)) {
      const size = prop(body, 'font-size');
      if (!size) continue;
      const px = size.endsWith('pt') ? parseFloat(size) * (4 / 3) : parseFloat(size);
      expect([sel, px >= 13]).toEqual([sel, true]);
    }
  });

  test('headings use the heading font and numbers are tabular', () => {
    expect(css).toMatch(/h1,h2[^{]*\{font-family:"IBM Plex Sans Arabic"/);
    expect(css).toContain('tabular-nums');
  });
});

test('report values stay escaped', () => {
  expect(documents['end-of-day']).toContain('&lt;b&gt;x&lt;/b&gt;');
  expect(documents['end-of-day']).not.toContain('<b>x</b>');
});

describe('daily monitoring PDF markup (html2pdf)', () => {
  const payload = buildDailyMonitoringReportPayload({
    operationalDate: '2026-07-11',
    lang: 'ar',
    technicians: [{ id: 7, name: '<i>Team</i>' }],
    orders: [{ id: 'ord-1', status: 'scheduled', technicianId: 7, scheduledDate: '2026-07-11', customerName: '<script>x</script>', city: 'Riyadh' }],
  });
  const markup = buildMonitoringPdfMarkup(payload, 'ar');
  const wrapper = monitoringPdfWrapperStyle('ar');
  // Inline style attributes plus the <style> block plus the wrapper style.
  const inlineStyles = [...markup.matchAll(/style="([^"]*)"/g)].map((m) => m[1]);
  const blocks = [...inlineStyles, wrapper, ...rules(styleOf(markup)).map((r) => r.body)];

  test('every colour literal is a light token value', () => {
    const literals = blocks.join(';').match(/#[0-9a-fA-F]{3,8}\b/g) || [];
    expect(literals.length).toBeGreaterThan(8);
    expect(literals.map((hex) => hex.toLowerCase()).filter((hex) => !TOKEN_VALUES.has(hex))).toEqual([]);
    expect(blocks.join(';')).not.toMatch(/rgba?\(|hsla?\(/);
  });

  test('text colours pass 4.5:1 on their own background and on the page', () => {
    for (const body of blocks) {
      const fg = (body.match(/(?:^|;)\s*color:\s*(#[0-9a-fA-F]{6})/) || [])[1];
      if (!fg) continue;
      const bg = (body.match(/(?:^|;)\s*background:\s*(#[0-9a-fA-F]{6})/) || [])[1] || TOKEN.surface;
      expect([body.slice(0, 60), contrast(fg, bg) >= 4.5, contrast(fg, TOKEN.surface) >= 4.5]).toEqual([body.slice(0, 60), true, true]);
    }
  });

  test('no font size under 13px', () => {
    const sizes = blocks.join(';').match(/font-size:\s*[\d.]+(px|pt)/g) || [];
    expect(sizes.length).toBeGreaterThan(3);
    for (const size of sizes) {
      const value = size.replace(/font-size:\s*/, '');
      const px = value.endsWith('pt') ? parseFloat(value) * (4 / 3) : parseFloat(value);
      expect([value, px >= 13]).toEqual([value, true]);
    }
  });

  test('headings name the heading font first, numbers are tabular', () => {
    expect(styleOf(markup)).toMatch(/h1, h2 \{ font-family:"IBM Plex Sans Arabic"/);
    expect(markup).toContain('tabular-nums');
  });

  test('values stay escaped', () => {
    expect(markup).toContain('&lt;script&gt;x&lt;/script&gt;');
    expect(markup).toContain('&lt;i&gt;Team&lt;/i&gt;');
    expect(markup).not.toMatch(/<script>|<i>Team/);
  });
});
