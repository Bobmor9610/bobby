#!/usr/bin/env node
// Operations dashboard layout check (2026-12-01 design, proposal section 2): the third "do now"
// item must be visible without scrolling on a 360×640 phone and a 1366×768 desktop.
// Serves a production build (frontend/build) on 127.0.0.1, answers every /api/ call locally with a
// realistic Arabic payload (no network, no Staging, no credentials) and measures real layout in
// headless Chromium. Usage: node scripts/ops-dashboard-layout-check.mjs [buildDir] [--json]
import { createServer } from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import path from 'node:path';
import process from 'node:process';
import { chromium } from '@playwright/test';
import { operationsApiAnswer } from './ops-layout-fixtures.mjs';

// Targets: the third item ends by 600px on the phone (margin under 640) and within 768px on desktop,
// in Arabic and in English (the Staging gate signs in with English).
const VIEWPORTS = [
  { name: 'phone-ar', width: 360, height: 640, limit: 600, lang: 'ar' },
  { name: 'phone-en', width: 360, height: 640, limit: 600, lang: 'en' },
  { name: 'desktop-ar', width: 1366, height: 768, limit: 768, lang: 'ar' },
  { name: 'desktop-en', width: 1366, height: 768, limit: 768, lang: 'en' },
];
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon', '.woff2': 'font/woff2', '.webmanifest': 'application/manifest+json' };

export function arabicDashboardPayload(now = new Date()) {
  const date = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Riyadh' }).format(now);
  const asOf = now.toISOString();
  const list = (category, extra = {}) => ({ kind: 'orders', category, date, asOf, ...extra });
  const item = (rank, orderId, category, textAr, textEn) => ({
    rank, orderId, soId: `SO-${orderId}`, requestNumber: null, woId: null, reference: `SO-${orderId}`, category, reasons: [category],
    severity: 3, points: 12 - rank, ageUnits: 2, ageUnit: 'hour', eventAt: asOf, zamil: true, teamKey: '10', messageKey: category,
    textAr: `SO-${orderId}: ${textAr}`, textEn: `SO-${orderId}: ${textEn}`,
    target: { kind: 'order', orderId, date, asOf }, listTarget: list(category),
  });
  const hours = Array.from({ length: 24 }, (_, hour) => ({
    hour, planned: hour === 9 ? 38 : 0, started: [8, 9, 10, 11].includes(hour) ? 6 : 0, completed: [11, 12, 13, 14, 15].includes(hour) ? 5 : 0,
    targets: { planned: list('planned_hour', { hour }), started: list('started_hour', { hour }), completed: list('completed_hour', { hour }) },
  }));
  const team = (key, name) => ({
    teamKey: key, managerTechnicianId: Number(key) || null, name, orders: 14, completed: 6, atRisk: 3, noPickupSignal: 2, late: 4,
    targets: { orders: list('day_orders', { team: key }), completed: list('day_completed', { team: key }), atRisk: list('at_risk', { team: key }), noPickupSignal: list('no_pickup_signal', { team: key }), late: list('late_execution', { team: key }) },
  });
  const windowShape = (days) => ({
    fromDate: date, toDate: date, daysAvailable: days,
    completion: { numerator: 210, denominator: 260, value: 80.8 }, carryForward: { numerator: 50, denominator: 260, value: 19.2 },
    carryForwardReasons: [{ key: 'customer_deferred', value: 21 }, { key: 'customer_unreachable', value: 12 }, { key: 'awaiting_reason', value: 9 }],
    delayedCities: [{ city: 'الرياض', lateOrders: 18 }, { city: 'الدمام', lateOrders: 7 }],
    returns: [{ date, open: 6, overdue: 2 }],
    targets: { weekly: { kind: 'performance', period: 'week', date }, monthly: { kind: 'performance', period: 'month', date }, report: { kind: 'daily_report', date } },
  });
  return {
    schemaVersion: 1, view: 'operations', date, timezone: 'Asia/Riyadh', asOf, requestId: 'layout-check',
    policyVersion: { dashboard: 1, report: 3 },
    sectionStatus: { orders: 'ok', facts: 'ok', command: 'ok', trends: 'ok', dayClose: 'ok' },
    command: {
      lastSuccessfulSyncAt: asOf, minutesSinceSync: 47, syncState: 'late',
      closeTargetAt: new Date(now.getTime() + 185 * 60000).toISOString(), minutesToClose: 185, closeState: 'open', closedAt: null,
      targets: { sync: { kind: 'sync_log', source: 'zamil' }, close: { kind: 'daily_report', date } },
    },
    counters: [
      { key: 'at_risk', phase: 'at_risk', value: 17, severity: 'critical', breakdown: { zamilNotShipped: 11, noPickupSignal: 6 }, target: list('at_risk') },
      { key: 'late_execution', value: 23, severity: 'critical', target: list('late_execution') },
      { key: 'forgotten', value: 128, severity: 'critical', target: list('forgotten') },
      { key: 'zamil_return', value: 9, severity: 'critical', breakdown: { overdue: { value: 4, target: list('return_overdue') }, dueSoon: { value: 5, target: list('return_due_soon') }, unknownDeadline: 1 }, target: list('zamil_return') },
      { key: 'unassigned_today', value: 0, severity: 'none', target: list('unassigned_today') },
      { key: 'open_emergency', value: 3, severity: 'warning', target: list('open_emergency') },
    ],
    actionQueue: [
      item(1, 2611204587, 'late_execution', 'لم يكتمل بعد موعد الإنجاز 17:00 — منذ ساعتين، وما زال لدى فريق المنطقة الشرقية دون تحديث للحالة.', 'not completed by the 17:00 milestone — 2 hours ago, still with the eastern team and no status update.'),
      item(2, 2611198830, 'forgotten', 'مرّت 6 أيام دون أي تغيير على الطلب أو رسالة داخلية، والموعد المسجل قبل أسبوع وما زال مفتوحًا.', 'no change or internal message for 6 days; the recorded appointment was a week ago and it is still open.'),
      item(3, 2611187112, 'zamil_return', 'انقضت مهلة مرتجع زامل أمس دون تسجيل الاستلام من العميل أو تحديث مرحلة الإرجاع في النظام.', 'the Zamil return deadline passed yesterday with no pickup recorded and no return-phase update.'),
      item(4, 2611210045, 'at_risk', 'بلا إشارة استلام منذ 13:00 — لم يُسجَّل شحن زامل ولا بدء العمل.', 'no pickup signal since 13:00 — no Zamil shipment and no work start.'),
      item(5, 2611210099, 'open_emergency', 'طارئ مفتوح منذ 3 ساعات دون إغلاق.', 'emergency open for 3 hours.'),
    ],
    actionQueueTotal: 44,
    flow: { currentHour: 19, hours, unscheduledTime: { planned: 4, target: list('unscheduled_time') } },
    teams: [team('10', 'م. عبدالله القحطاني'), team('20', 'م. فهد الدوسري'), team('unowned', null)],
    trends: { windows: { 7: windowShape(7), 30: windowShape(30) }, points: [{ date, source: 'live', total: 120, completed: 80, carryForward: 40, reasons: {}, target: { kind: 'daily_report', date } }] },
    dayClose: {
      state: 'open', awaitingReason: 7, openFollowUps: 3, closedAt: null, closedAtRiyadh: null, closedBy: null,
      targets: { awaitingReason: { kind: 'daily_report', date, section: 'awaiting_reason' }, openFollowUps: { kind: 'daily_report', date, section: 'action_items' }, report: { kind: 'daily_report', date } },
    },
  };
}

// Staging's header state on the operations-manager phone: 70 unread notifications, one of them a
// "new tasks due today" alert (shown as a banner under the bell), the user button, and the page
// guide popup on first visit (no guide flag in storage).
const STAGING_NOTIFICATIONS = {
  unreadCount: 70,
  notifications: Array.from({ length: 20 }, (_, index) => ({
    id: 9000 + index,
    kind: index === 0 ? 'new_order_today' : 'order_updated',
    title: index === 0 ? 'طلبات جديدة مستحقة اليوم' : `تحديث على الطلب SO-26112${String(index).padStart(5, '0')}`,
    body: 'تفاصيل الإشعار',
    isRead: false,
    createdAt: new Date().toISOString(),
  })),
};

const USER = { id: 1, name: 'مدير العمليات', email: 'ops@example.invalid', role: 'operations_manager', workspaceRoles: ['operations_manager'], systemAuthorities: [] };

function apiAnswer(url) {
  const pathname = new URL(url).pathname.replace(/^.*?\/api\//, '/api/');
  if (pathname === '/api/auth/session') return { user: USER };
  if (pathname === '/api/operations/dashboard') return arabicDashboardPayload();
  if (pathname === '/api/notifications/config') return { enabled: false };
  if (pathname.startsWith('/api/notifications')) return STAGING_NOTIFICATIONS;
  return {};
}

async function serve(root) {
  const server = createServer(async (request, response) => {
    const url = new URL(request.url, 'http://127.0.0.1');
    let file = path.join(root, decodeURIComponent(url.pathname));
    if (!file.startsWith(root)) { response.writeHead(403).end(); return; }
    try {
      if (!(await stat(file)).isFile()) throw new Error('dir');
    } catch {
      file = path.join(root, 'index.html');
    }
    response.writeHead(200, { 'content-type': TYPES[path.extname(file)] || 'application/octet-stream' });
    response.end(await readFile(file));
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  return server;
}

export async function measureDashboardLayout(buildDir) {
  const root = path.resolve(buildDir);
  const server = await serve(root);
  const origin = `http://127.0.0.1:${server.address().port}`;
  const browser = await chromium.launch();
  const results = [];
  try {
    for (const viewport of VIEWPORTS) {
      const context = await browser.newContext({ viewport: { width: viewport.width, height: viewport.height }, locale: viewport.lang === 'en' ? 'en-US' : 'ar-SA', deviceScaleFactor: 1 });
      await context.addInitScript((lang) => { window.localStorage.setItem('lang', lang); }, viewport.lang);
      await context.route((url) => url.pathname.includes('/api/') || url.origin !== new URL(origin).origin, async (route) => {
        const url = route.request().url();
        if (!url.includes('/api/')) return route.fulfill({ status: 204, body: '' });
        return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(apiAnswer(url)) });
      });
      const page = await context.newPage();
      await page.goto(`${origin}/operations-manager`);
      await page.waitForSelector('[data-testid="action-queue"] > li:nth-child(3)', { timeout: 20000 });
      const third = await page.locator('[data-testid="action-queue"] > li').nth(2).boundingBox();
      const parts = await page.evaluate(() => Object.fromEntries(
        ['.ds-topbar', '.app-access-banner', '.workspace-guide-hint', '[data-testid="command-bar"]', '[data-testid="now-strip"]', '.ops-queue .r-section-header', '[data-testid="action-queue"]']
          .map((selector) => [selector, (() => { const box = document.querySelector(selector)?.getBoundingClientRect(); return box ? { top: Math.round(box.top), height: Math.round(box.height) } : null; })()])
      ));
      if (process.env.OPS_LAYOUT_DEBUG) {
        await page.screenshot({ path: `${process.env.OPS_LAYOUT_DEBUG}/${viewport.name}.png` });
        const chain = await page.evaluate(() => {
          const target = document.querySelector('[data-testid="command-bar"]');
          const rows = [];
          for (let node = target; node && node !== document.body; node = node.parentElement) {
            for (const sibling of node.parentElement ? Array.from(node.parentElement.children) : []) {
              if (sibling === node) break;
              const box = sibling.getBoundingClientRect();
              if (box.height > 0) rows.push(`${sibling.tagName}.${String(sibling.className).slice(0, 60)} top=${Math.round(box.top)} h=${Math.round(box.height)}`);
            }
            const box = node.getBoundingClientRect();
            const style = getComputedStyle(node);
            rows.push(`> ${node.tagName}.${String(node.className).slice(0, 60)} top=${Math.round(box.top)} pad=${style.paddingTop} mar=${style.marginTop}`);
          }
          return rows;
        });
        console.log(viewport.name, chain.join('\n'));
      }
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
      const state = await page.evaluate(() => ({
        badge: document.querySelector('.notification-count')?.textContent || '',
        dueTodayAlert: Boolean(document.querySelector('.notification-wrap > .notification-today-alert')),
        accountButton: Boolean(document.querySelector('.mobile-account-button, .workspace-role-switcher, .notification-button')),
        guide: Boolean(document.querySelector('.workspace-guide-hint')),
      }));
      results.push({ ...viewport, state, thirdBottom: third ? Math.round((third.y + third.height) * 10) / 10 : null, overflow, parts, ok: Boolean(third) && third.y + third.height <= viewport.limit && overflow <= 1 });
      await context.close();
    }
  } finally {
    await browser.close();
    server.close();
  }
  return results;
}

// The page-guide launcher on a 360×640 phone must never overlap the header row, the menu button,
// the workspace switcher or the command bar (their interactive boxes), on the dashboard home and
// other pages. Screenshots go to `screenshotDir` when given.
export const GUIDE_PAGES = ['/operations-manager', '/operations-manager/orders', '/operations-manager/returns', '/operations-manager/follow-up'];

export async function measureGuideOverlap(buildDir, { screenshotDir = '', pages = GUIDE_PAGES, lang = 'ar' } = {}) {
  const root = path.resolve(buildDir);
  const server = await serve(root);
  const origin = `http://127.0.0.1:${server.address().port}`;
  const browser = await chromium.launch();
  const results = [];
  try {
    for (const route of pages) {
      for (const hint of [true, false]) {
        const context = await browser.newContext({ viewport: { width: 360, height: 640 }, locale: lang === 'en' ? 'en-US' : 'ar-SA', deviceScaleFactor: 1 });
        await context.addInitScript((value) => { window.localStorage.setItem('lang', value); }, lang);
        await context.route((url) => url.pathname.includes('/api/') || url.origin !== new URL(origin).origin, async (route2) => {
          const url = route2.request().url();
          if (!url.includes('/api/')) return route2.fulfill({ status: 204, body: '' });
          return route2.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(apiAnswer(url)) });
        });
        const page = await context.newPage();
        await page.goto(`${origin}${route}`);
        await page.waitForSelector('.workspace-guide-trigger', { timeout: 20000 });
        if (!hint) {
          const dismiss = page.locator('.workspace-guide-hint button').last();
          if (await dismiss.count()) await dismiss.click();
        }
        await page.waitForTimeout(300);
        const measured = await page.evaluate(() => {
          const box = (element) => { const r = element.getBoundingClientRect(); return { x: r.x, y: r.y, w: r.width, h: r.height, right: r.right, bottom: r.bottom }; };
          const visible = (element) => { const r = element.getBoundingClientRect(); const st = getComputedStyle(element); return r.width > 0 && r.height > 0 && st.visibility !== 'hidden' && st.display !== 'none'; };
          const trigger = document.querySelector('.workspace-guide-trigger');
          const hintEl = document.querySelector('.workspace-guide-hint');
          const floating = [['trigger', trigger], ['hint', hintEl]].filter(([, el]) => el && visible(el)).map(([name, el]) => [name, box(el)]);
          const controls = Array.from(document.querySelectorAll('.ds-topbar, .ds-topbar button, .ds-topbar a, .ds-topbar input, [data-testid="command-bar"] button, [data-testid="command-bar"] a, [data-testid="command-bar"] input, .workspace-role-switcher, .mobile-account-button, .notification-button, .ops-workspace-switcher a'))
            .filter(visible).map((el) => [`${el.tagName}.${String(el.className).slice(0, 40)}`, box(el)]);
          const overlaps = [];
          for (const [name, a] of floating) {
            for (const [label, b] of controls) {
              if (a.x < b.right && b.x < a.right && a.y < b.bottom && b.y < a.bottom) overlaps.push(`${name} x ${label}`);
            }
          }
          const t = floating.find(([name]) => name === 'trigger')?.[1] || null;
          return { overlaps, trigger: t, controls: controls.length, label: trigger?.getAttribute('aria-label') || trigger?.textContent || '', inViewport: Boolean(t) && t.x >= 0 && t.y >= 0 && t.right <= innerWidth && t.bottom <= innerHeight };
        });
        if (screenshotDir) await page.screenshot({ path: `${screenshotDir}/guide-${route.replace(/\W+/g, '_')}-${hint ? 'hint' : 'plain'}.png` });
        await page.keyboard.press('Tab');
        results.push({ route, hint, ...measured });
        await context.close();
      }
    }
  } finally {
    await browser.close();
    server.close();
  }
  return results;
}

// Page-level horizontal overflow (2026-12-08): no operations page may scroll sideways. Wide tables
// must scroll inside their own container. Checked at five sizes, light and dark, Arabic and English,
// with long Arabic names, addresses and many columns (scripts/ops-layout-fixtures.mjs).
export const OVERFLOW_PAGES = [
  ['dashboard', '/operations-manager', '[data-testid="action-queue"]'],
  ['all-orders', '/operations-manager/orders', '.operations-task-row, .ops-orders-table, main'],
  ['assignments', '/operations-manager/assignments', '#assignments'],
  ['admin-assignments', '/admin/operations/assignments', '#assignments', 'admin'],
  ['teams', '/operations-manager/teams', 'main'],
  ['analytics', '/operations-manager/analytics', 'main'],
  ['returns', '/operations-manager/returns', 'main'],
  ['follow-up', '/operations-manager/follow-up', 'main'],
  ['end-of-day-report', '/operations-manager/operations-date', '.executive-summary, main'],
  ['daily-monitoring', '/operations-manager/daily-monitoring', '.monitoring-overview, main'],
  ['performance-week', '/operations-manager/performance?period=week', '.pp-heat, main'],
  ['performance-month', '/operations-manager/performance?period=month', '.pp-heat, main'],
  ['admin-performance', '/admin/performance?period=month', '.pp-heat, main', 'admin'],
  ['order', '/operations-manager/orders/2611204588', 'main'],
];
export const OVERFLOW_VIEWPORTS = [[1366, 768], [1280, 800], [1024, 768], [820, 1180], [360, 640]];
const ADMIN = { ...USER, name: 'مدير النظام', email: 'admin@example.invalid', role: 'admin', workspaceRoles: ['admin'] };

export async function measurePageOverflow(buildDir, {
  pages = OVERFLOW_PAGES, viewports = OVERFLOW_VIEWPORTS, langs = ['ar', 'en'], schemes = ['light', 'dark'], screenshot = null,
  // answer(url, { role, user, method }) -> { status?, body } replaces the operations mocks (other areas);
  // fresh: reload the page at every size instead of resizing one loaded page.
  answer = null, fresh = false,
} = {}) {
  const root = path.resolve(buildDir);
  const server = await serve(root);
  const origin = `http://127.0.0.1:${server.address().port}`;
  const browser = await chromium.launch();
  const results = [];
  try {
    for (const [name, route, waitFor, role, pageViewports, action] of pages) {
      const sizes = pageViewports || viewports;
      for (const lang of langs) {
        for (const scheme of schemes) {
          const user = role === 'admin' ? ADMIN : USER;
          const context = await browser.newContext({ viewport: { width: sizes[0][0], height: sizes[0][1] }, locale: lang === 'en' ? 'en-US' : 'ar-SA', deviceScaleFactor: 1, colorScheme: scheme });
          await context.addInitScript((value) => {
            window.localStorage.setItem('lang', value);
            for (const key of ['operations_manager', 'customer_service', 'accountant', 'admin', 'technician', 'customer']) window.localStorage.setItem(`workspaceGuideHintSeen:${key}`, '1');
          }, lang);
          await context.route((url) => url.pathname.includes('/api/') || url.origin !== new URL(origin).origin, async (r) => {
            const url = r.request().url();
            if (!url.includes('/api/')) return r.fulfill({ status: 204, body: '' });
            if (answer) {
              const custom = answer(url, { role, user, method: r.request().method() });
              return r.fulfill({ status: custom.status || 200, contentType: 'application/json', body: JSON.stringify(custom.body ?? {}) });
            }
            const body = operationsApiAnswer(url, { user, dashboard: arabicDashboardPayload, notifications: STAGING_NOTIFICATIONS });
            return r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) });
          });
          const page = await context.newPage();
          for (const [width, height] of sizes) {
            await page.setViewportSize({ width, height });
            if (fresh || page.url() === 'about:blank') await page.goto(`${origin}${route}`);
            await page.waitForSelector(waitFor, { timeout: 20000 }).catch(() => {});
            await page.waitForLoadState('networkidle').catch(() => {});
            if (action && (fresh || width === sizes[0][0])) await action(page).catch(() => {});
            await page.waitForTimeout(250);
            const measured = await page.evaluate(() => {
              const doc = document.documentElement;
              const vw = doc.clientWidth;
              // .app-layout clips overflow (overflow: clip), so scrollWidth alone misses content pushed
              // past an edge: also find the outermost elements that stick out past the viewport and are
              // not contained by a scroll/clip box that itself lies inside the viewport.
              const contains = (el) => {
                const style = getComputedStyle(el);
                if (!['auto', 'scroll', 'hidden', 'clip'].includes(style.overflowX)) return false;
                // Page-level wrappers (.app-layout clips at the viewport) do not count as containers.
                if (el.matches('.app-layout, .app-shell, .app-route-shell, .page-shell')) return false;
                const box = el.getBoundingClientRect();
                return box.left >= -1 && box.right <= vw + 1;
              };
              const offenders = [];
              for (const el of document.body.querySelectorAll('*')) {
                const r = el.getBoundingClientRect();
                if (!r.width || !r.height || (r.right <= vw + 1 && r.left >= -1)) continue;
                if (offenders.some((o) => o.el.contains(el))) continue;
                if (getComputedStyle(el).position === 'fixed') continue;
                let contained = false;
                for (let a = el.parentElement; a && a !== document.body; a = a.parentElement) { if (contains(a)) { contained = true; break; } }
                if (contained) continue;
                offenders.push({ el, label: `${el.tagName.toLowerCase()}.${String(el.className).trim().split(/\s+/).slice(0, 3).join('.')}`, left: Math.round(r.left), right: Math.round(r.right), protrusion: Math.round(Math.max(-r.left, r.right - vw)) });
              }
              return { scrollWidth: doc.scrollWidth, clientWidth: vw, protrusion: Math.max(0, ...offenders.map((o) => o.protrusion)), offenders: offenders.slice(0, 6).map(({ el, ...rest }) => rest) };
            });
            const overflow = Math.max(measured.scrollWidth - measured.clientWidth, measured.protrusion);
            if (screenshot) await screenshot(page, { name, lang, scheme, width, height });
            results.push({ name, route, lang, scheme, width, height, overflow, scrollOverflow: measured.scrollWidth - measured.clientWidth, clippedOverflow: measured.protrusion, offenders: measured.offenders, ok: overflow <= 1 });
          }
          await context.close();
        }
      }
    }
  } finally {
    await browser.close();
    server.close();
  }
  return results;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const buildDir = process.argv[2] && !process.argv[2].startsWith('--') ? process.argv[2] : 'frontend/build';
  const results = await measureDashboardLayout(buildDir);
  for (const result of results) {
    console.log(`${result.name} ${result.width}x${result.height}: third item bottom ${result.thirdBottom}px (limit ${result.limit}), horizontal overflow ${result.overflow}px ${result.ok ? 'OK' : 'FAIL'}`);
    if (process.argv.includes('--json')) console.log(JSON.stringify({ state: result.state, parts: result.parts }));
  }
  const guide = await measureGuideOverlap(buildDir, { screenshotDir: process.env.OPS_GUIDE_SHOTS || '' });
  for (const result of guide) {
    const ok = result.overlaps.length === 0 && result.inViewport;
    console.log(`guide ${result.route} hint=${result.hint}: ${ok ? 'OK' : `FAIL ${result.overlaps.join('; ')}`}`);
    if (!ok) results.push({ ok: false });
  }
  const overflow = await measurePageOverflow(buildDir);
  for (const result of overflow) {
    if (!result.ok || process.argv.includes('--verbose')) console.log(`overflow ${result.name} ${result.lang} ${result.scheme} ${result.width}x${result.height}: ${result.overflow}px ${result.ok ? 'OK' : `FAIL ${JSON.stringify(result.offenders)}`}`);
  }
  console.log(`page overflow: ${overflow.filter((result) => result.ok).length}/${overflow.length} OK`);
  results.push(...overflow);
  process.exit(results.every((result) => result.ok) ? 0 : 1);
}
