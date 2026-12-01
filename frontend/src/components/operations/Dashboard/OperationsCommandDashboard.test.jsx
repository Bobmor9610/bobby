import React, { act } from 'react';
import fs from 'fs';
import path from 'path';
import { createRoot } from 'react-dom/client';
import { MemoryRouter, Route, Routes, useLocation, useNavigate } from 'react-router-dom';
import OperationsCommandDashboard from './OperationsCommandDashboard';
import coreRepository from '../../../repositories/coreRepository';
import { FIXTURE_AS_OF, operationsFixture } from './fixtures';

jest.mock('react-router-dom', () => {
  const { TextDecoder, TextEncoder } = jest.requireActual('util');
  Object.assign(global, { TextDecoder, TextEncoder });
  return jest.requireActual('react-router');
});

let mockRole = 'operations_manager';
let mockLang = 'en';
jest.mock('../../../context/AuthContext', () => ({ useAuth: () => ({ user: { id: 1, role: mockRole } }) }));
jest.mock('../../../context/LangContext', () => ({ useLang: () => ({ lang: mockLang, isRTL: mockLang === 'ar' }) }));

global.IS_REACT_ACT_ENVIRONMENT = true;

let host;
let root;
const flush = async () => { for (let turn = 0; turn < 12; turn += 1) await Promise.resolve(); };

const LocationProbe = () => {
  const location = useLocation();
  const navigate = useNavigate();
  return (
    <>
      <pre data-testid="probe">{JSON.stringify({ pathname: location.pathname, search: location.search, hash: location.hash, state: location.state })}</pre>
      <button data-testid="history-back" onClick={() => navigate(-1)} type="button">back</button>
    </>
  );
};

async function render(entry = '/operations-manager') {
  await act(async () => {
    root.render(
      <MemoryRouter initialEntries={[entry]}>
        <Routes>
          <Route path="/operations-manager" element={<OperationsCommandDashboard />} />
          <Route path="/admin/operations" element={<OperationsCommandDashboard />} />
          <Route path="*" element={<LocationProbe />} />
        </Routes>
      </MemoryRouter>
    );
    await flush();
  });
}

const byTestId = (id) => host.querySelector(`[data-testid="${id}"]`);
const click = async (element) => {
  await act(async () => {
    element.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, button: 0 }));
    await flush();
  });
};
const probe = () => JSON.parse(byTestId('probe').textContent);

beforeEach(() => {
  mockRole = 'operations_manager';
  mockLang = 'en';
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  jest.spyOn(coreRepository.operations, 'getDashboardView').mockResolvedValue(operationsFixture());
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
  jest.useRealTimers();
  jest.restoreAllMocks();
});

test('reads the operations view once and renders the six counters in the owner order', async () => {
  await render();
  expect(coreRepository.operations.getDashboardView).toHaveBeenCalledTimes(1);
  expect(coreRepository.operations.getDashboardView.mock.calls[0][0]).toEqual({ view: 'operations' });
  const tiles = Array.from(host.querySelectorAll('[data-testid="now-strip"] > li'));
  expect(tiles.map((tile) => tile.dataset.counter)).toEqual(['at_risk', 'late_execution', 'forgotten', 'zamil_return', 'unassigned_today', 'open_emergency']);
  expect(byTestId('counter-value-at_risk').textContent).toBe('4');
  expect(byTestId('command-bar')).not.toBeNull();
  expect(host.textContent).toContain('Fresh');
});

test('every counter links to the filtered orders list; a zero is grey but still opens its list', async () => {
  await render();
  const atRisk = byTestId('counter-at_risk');
  expect(atRisk.getAttribute('href')).toBe(`/operations-manager/orders?category=at_risk&date=2026-12-01&asOf=${encodeURIComponent(FIXTURE_AS_OF)}`);
  const zero = host.querySelector('[data-counter="unassigned_today"]');
  expect(zero.classList.contains('is-zero')).toBe(true);
  expect(byTestId('counter-unassigned_today').getAttribute('href')).toContain('category=unassigned_today');
  expect(byTestId('counter-return-overdue').getAttribute('href')).toContain('category=return_overdue');
  expect(byTestId('counter-return-due-soon').classList.contains('is-zero')).toBe(true);
  // Colour is never the only signal: a severity word goes with the shape.
  expect(host.querySelector('[data-counter="at_risk"] [data-severity="critical"]').textContent).toContain('Critical');
  await click(atRisk);
  expect(probe().pathname).toBe('/operations-manager/orders');
  expect(probe().search).toContain('category=at_risk');
});

test('before 13:00 the at-risk tile reads as awaiting pickup', async () => {
  const fixture = operationsFixture();
  fixture.counters[0] = { ...fixture.counters[0], phase: 'awaiting_pickup', severity: 'warning' };
  coreRepository.operations.getDashboardView.mockResolvedValue(fixture);
  await render();
  expect(host.querySelector('[data-counter="at_risk"]').textContent).toContain('Awaiting pickup');
  expect(host.querySelector('[data-counter="at_risk"]').classList.contains('is-warning')).toBe(true);
});

test('the do-now queue shows three items, expands to the rest and links each SO to its order', async () => {
  await render();
  const items = () => Array.from(host.querySelectorAll('[data-testid="action-queue"] > li'));
  expect(items()).toHaveLength(3);
  const first = byTestId('queue-item-214');
  expect(first.getAttribute('href')).toBe('/operations-manager/orders/214');
  const so = first.querySelector('bdi');
  expect(so.textContent).toBe('SO-214');
  expect(so.getAttribute('dir')).toBe('ltr');
  expect(first.textContent).toContain('not completed by the 17:00 milestone');
  const toggle = byTestId('queue-toggle');
  expect(toggle.getAttribute('aria-expanded')).toBe('false');
  await click(toggle);
  expect(items()).toHaveLength(5);
  expect(byTestId('queue-toggle').getAttribute('aria-expanded')).toBe('true');
  await click(byTestId('queue-item-802'));
  const state = probe().state;
  expect(probe().pathname).toBe('/operations-manager/orders/802');
  expect(state).toEqual({ from: 'operations-dashboard', returnTo: '/operations-manager?queue=all#ops-focus-queue-802' });
});

test('returning from an order restores the expanded queue and the focus on the opened item', async () => {
  await render('/operations-manager?queue=all#ops-focus-queue-802');
  expect(host.querySelectorAll('[data-testid="action-queue"] > li')).toHaveLength(5);
  expect(document.activeElement?.id).toBe('ops-focus-queue-802');
});

test('back from a counter list returns to the dashboard with the same counter focused', async () => {
  await render('/operations-manager?window=30');
  await click(byTestId('counter-forgotten'));
  expect(probe().search).toContain('category=forgotten');
  await click(byTestId('history-back'));
  expect(byTestId('now-strip')).not.toBeNull();
  expect(document.activeElement?.id).toBe('ops-focus-counter-forgotten');
  expect(byTestId('trend-completion').textContent).toBe('75%');
});

test('Arabic sentences keep the SO reference direction-isolated', async () => {
  mockLang = 'ar';
  await render();
  const first = byTestId('queue-item-214');
  expect(first.querySelector('bdi').textContent).toBe('SO-214');
  expect(first.textContent).toContain('لم يكتمل بعد موعد الإنجاز');
  expect(host.querySelector('.ops-dashboard').getAttribute('dir')).toBe('rtl');
});

test('team cards are separate links per metric, with the unknown-manager bucket', async () => {
  await render();
  const card = host.querySelector('[data-team="10"]');
  expect(card.querySelector('.ops-team-card__name').textContent).toBe('Ali');
  expect(card.classList.contains('r-manager-card')).toBe(false);
  expect(byTestId('team-10-orders').getAttribute('href')).toContain('category=day_orders');
  expect(byTestId('team-10-orders').getAttribute('href')).toContain('team=10');
  expect(byTestId('team-10-completed').getAttribute('href')).toContain('category=day_completed');
  expect(byTestId('team-10-late').getAttribute('href')).toContain('category=late_execution');
  expect(card.querySelectorAll('a')).toHaveLength(6);
  const unowned = host.querySelector('[data-team="unowned"]');
  expect(unowned.querySelector('.ops-team-card__name').textContent).toBe('No known manager');
  expect(byTestId('team-unowned-atRisk').getAttribute('href')).toContain('team=unowned');
  await click(byTestId('team-10-atRisk'));
  expect(probe().state.teamName).toBe('Ali');
});

test('the team card title is a keyboard-reachable link to the team day orders, also for the unknown-manager bucket', async () => {
  await render();
  const link = byTestId('team-10-open');
  expect(link.tagName).toBe('A');
  expect(link.closest('h3')).not.toBeNull();
  expect(link.textContent).toContain('Ali');
  expect(link.textContent).toContain('View team orders');
  const href = link.getAttribute('href');
  expect(href).toContain('category=day_orders');
  expect(href).toContain('team=10');
  expect(link.getAttribute('tabindex')).not.toBe('-1');
  expect(link.getAttribute('aria-label')).toContain('Ali');
  expect(byTestId('team-unowned-open').getAttribute('href')).toContain('team=unowned');
  const css = fs.readFileSync(path.join(__dirname, 'operationsDashboard.css'), 'utf8');
  expect(css).toMatch(/\.ops-team-card__link:hover/);
  expect(css).toMatch(/\.ops-team-card__link:focus-visible/);
  await click(link);
  expect(probe().pathname).toBe('/operations-manager/orders');
  expect(probe().state.expected).toEqual({ category: 'day_orders', date: '2026-12-01', team: '10', hour: null, count: 6 });
  expect(probe().state.teamName).toBe('Ali');
});

test('the queue expands to every item, with a link to all orders needing action', async () => {
  const fixture = operationsFixture();
  const base = fixture.actionQueue[0];
  fixture.actionQueue = Array.from({ length: 14 }, (_, index) => ({ ...base, rank: index + 1, orderId: 500 + index, reference: `SO-${500 + index}`, soId: `SO-${500 + index}`, target: { ...base.target, orderId: 500 + index } }));
  fixture.actionQueueTotal = 14;
  coreRepository.operations.getDashboardView.mockResolvedValue(fixture);
  await render();
  const items = () => host.querySelectorAll('[data-testid="action-queue"] > li');
  expect(items()).toHaveLength(3);
  expect(byTestId('queue-toggle').textContent).toBe('Show the remaining priorities (11)');
  await click(byTestId('queue-toggle'));
  expect(items()).toHaveLength(14);
  expect(byTestId('queue-show-all')).toBeNull();
  const all = byTestId('queue-all-link');
  expect(all.getAttribute('href')).toContain('category=action_needed');
  await click(all);
  expect(probe().pathname).toBe('/operations-manager/orders');
  expect(probe().state.expected.category).toBe('action_needed');
  expect(probe().state.expected.count).toBe(14);
});

test('a long queue shows 20 first and reveals the rest with show all', async () => {
  const fixture = operationsFixture();
  const base = fixture.actionQueue[0];
  fixture.actionQueue = Array.from({ length: 27 }, (_, index) => ({ ...base, rank: index + 1, orderId: 600 + index, reference: `SO-${600 + index}`, soId: `SO-${600 + index}`, target: { ...base.target, orderId: 600 + index } }));
  fixture.actionQueueTotal = 27;
  coreRepository.operations.getDashboardView.mockResolvedValue(fixture);
  await render();
  const items = () => host.querySelectorAll('[data-testid="action-queue"] > li');
  await click(byTestId('queue-toggle'));
  expect(items()).toHaveLength(20);
  await click(byTestId('queue-show-all'));
  expect(items()).toHaveLength(27);
  expect(byTestId('queue-show-all')).toBeNull();
  await click(byTestId('queue-item-626'));
  expect(probe().state.returnTo).toBe('/operations-manager?queue=full#ops-focus-queue-626');
});

test('today flow: planned is dashed, actual solid, with a text table whose numbers open the hour lists', async () => {
  await render();
  expect(host.querySelector('[data-series="planned"]').classList.contains('ops-flow__line--planned')).toBe(true);
  expect(host.querySelector('[data-series="started"]')).not.toBeNull();
  expect(host.querySelector('.ops-flow__chart').getAttribute('aria-label')).toBe("Today's flow: 5 planned, 3 started, 2 completed");
  const planned = byTestId('flow-planned-9');
  expect(planned.textContent).toBe('5');
  expect(planned.getAttribute('href')).toContain('category=planned_hour');
  expect(planned.getAttribute('href')).toContain('hour=9');
  expect(byTestId('flow-started-10').getAttribute('href')).toContain('category=started_hour');
  expect(byTestId('flow-unscheduled').getAttribute('href')).toContain('category=unscheduled_time');
  expect(byTestId('flow-unscheduled').classList.contains('is-zero')).toBe(true);
  expect(byTestId('flow-current-hour')).not.toBeNull();
});

test('trends toggle between 7 and 30 days; trend numbers are plain, with a separate details link', async () => {
  await render();
  const completion = byTestId('trend-completion');
  expect(completion.textContent).toBe('80%');
  expect(completion.tagName).toBe('SPAN');
  expect(completion.classList.contains('is-plain')).toBe(true);
  expect(byTestId('trend-reasons').querySelector('a')).toBeNull();
  expect(byTestId('trend-returns').querySelector('a')).toBeNull();
  const details = byTestId('trend-rates-details');
  expect(details.classList.contains('ops-details-link')).toBe(true);
  expect(details.classList.contains('ops-num')).toBe(false);
  expect(details.textContent).toBe('View details');
  expect(details.getAttribute('href')).toContain('/operations-manager/performance?period=week');
  expect(details.parentElement.textContent).toContain('not an order list');
  expect(byTestId('trend-returns-details').getAttribute('href')).toBe('/operations-manager/operations-date?date=2026-12-01');
  const thirty = Array.from(host.querySelectorAll('.ops-switch button')).find((button) => button.textContent === '30 days');
  await click(thirty);
  expect(byTestId('trend-completion').textContent).toBe('75%');
  expect(byTestId('trend-reasons-details').getAttribute('href')).toContain('period=month');
  const cities = byTestId('delayed-cities');
  expect(cities.querySelector('a')).toBeNull();
  expect(cities.querySelector('.is-plain').getAttribute('title')).toContain('no order list for cities');
  const links = Array.from(host.querySelectorAll('.ops-trends__links a')).map((link) => link.getAttribute('href'));
  expect(links).toEqual(expect.arrayContaining([expect.stringContaining('/operations-manager/performance?period=week'), '/operations-manager/operations-date?date=2026-12-01']));
});

test('a counter link carries the dashboard to return to (with focus) and the clicked number', async () => {
  await render('/operations-manager?window=30');
  await click(byTestId('counter-at_risk'));
  expect(probe().state).toEqual({
    from: 'operations-dashboard',
    returnTo: '/operations-manager?window=30#ops-focus-counter-at_risk',
    expected: { category: 'at_risk', date: '2026-12-01', team: null, hour: null, count: 4 },
  });
});

test('a team metric link carries its team and count for the list', async () => {
  await render();
  await click(byTestId('team-10-orders'));
  expect(probe().state.expected).toEqual({ category: 'day_orders', date: '2026-12-01', team: '10', hour: null, count: 6 });
  expect(probe().state.returnTo).toBe('/operations-manager#ops-focus-team-10-orders');
});

test('a queue row without SO or request number shows its reference once', async () => {
  const fixture = operationsFixture();
  fixture.actionQueue = [
    { ...fixture.actionQueue[0], orderId: 901, soId: null, requestNumber: null, woId: null, reference: '#901', textEn: '#901: no change for 4 days.', textAr: '#901: دون تغيير منذ 4 أيام.' },
    { ...fixture.actionQueue[1], orderId: 902, soId: null, requestNumber: null, woId: 'WO-902', textEn: 'WO-902: no change for 5 days.', textAr: 'WO-902: دون تغيير منذ 5 أيام.' },
  ];
  coreRepository.operations.getDashboardView.mockResolvedValue(fixture);
  await render();
  const first = byTestId('queue-item-901');
  expect(first.querySelector('bdi').textContent).toBe('#901');
  expect(first.textContent.match(/#901/g)).toHaveLength(1);
  const second = byTestId('queue-item-902');
  expect(second.querySelector('bdi').textContent).toBe('WO-902');
  expect(second.textContent.match(/WO-902/g)).toHaveLength(1);
});

test('a partial orders read is noted on the queue, the flow and the team cards', async () => {
  coreRepository.operations.getDashboardView.mockResolvedValue(operationsFixture({
    sectionStatus: { orders: 'partial', facts: 'ok', command: 'ok', trends: 'ok', dayClose: 'ok' },
  }));
  await render();
  for (const selector of ['.ops-queue', '.ops-flow', '.ops-teams']) {
    expect(host.querySelector(`${selector} .ops-section-note`).textContent).toContain('Orders: partial data');
  }
});

test('the sticky offset is measured from the pinned top bar, and is 0 without one', async () => {
  await render();
  expect(host.querySelector('.ops-dashboard').style.getPropertyValue('--ops-sticky-top')).toBe('0px');
  act(() => root.unmount());
  const bar = document.createElement('header');
  bar.className = 'ds-topbar';
  bar.style.position = 'sticky';
  bar.getBoundingClientRect = () => ({ height: 63.4, width: 1000, top: 0, left: 0, right: 1000, bottom: 63.4 });
  document.body.prepend(bar);
  root = createRoot(host);
  await render();
  expect(host.querySelector('.ops-dashboard').style.getPropertyValue('--ops-sticky-top')).toBe('64px');
  bar.getBoundingClientRect = () => ({ height: 110 });
  await act(async () => { window.dispatchEvent(new Event('resize')); await flush(); });
  expect(host.querySelector('.ops-dashboard').style.getPropertyValue('--ops-sticky-top')).toBe('110px');
  bar.remove();
});

test('the workspace menu closes on Escape and returns focus to its button; desktop shows the tabs', async () => {
  await render();
  const toggle = host.querySelector('.ops-ws-switcher__toggle');
  await click(toggle);
  expect(toggle.getAttribute('aria-expanded')).toBe('true');
  await act(async () => {
    host.querySelector('.ops-ws-switcher__nav a').focus();
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    await flush();
  });
  expect(toggle.getAttribute('aria-expanded')).toBe('false');
  expect(document.activeElement).toBe(toggle);
  await click(toggle);
  await act(async () => { document.body.dispatchEvent(new MouseEvent('mousedown', { bubbles: true })); await flush(); });
  expect(toggle.getAttribute('aria-expanded')).toBe('false');
  const css = fs.readFileSync(path.join(__dirname, 'operationsDashboard.css'), 'utf8');
  const desktop = css.slice(css.indexOf('@media (min-width: 1024px)'));
  expect(desktop).toMatch(/\.ops-ws-switcher__toggle \{ display: none/);
  expect(desktop).toMatch(/\.ops-ws-switcher__nav[^{]*\{ display: block; position: static/);
});

test('phones keep the date input and the returns breakdown (collapsed)', async () => {
  const original = window.matchMedia;
  window.matchMedia = (query) => ({ matches: query === '(max-width: 640px)', addEventListener() {}, removeEventListener() {} });
  try {
    await render();
    const breakdown = host.querySelector('details.ops-now-tile__breakdown');
    expect(breakdown).not.toBeNull();
    expect(breakdown.open).toBe(false);
    expect(breakdown.querySelector('summary').textContent).toBe('Breakdown');
    expect(host.querySelector('.ops-command__date input[type="date"]')).not.toBeNull();
  } finally {
    window.matchMedia = original;
  }
  const css = fs.readFileSync(path.join(__dirname, 'operationsDashboard.css'), 'utf8');
  const phone = css.slice(css.indexOf('@media (max-width: 640px)'));
  expect(phone).not.toMatch(/ops-command__date \{ display: none/);
  expect(phone).not.toMatch(/ops-now-tile__breakdown[^{]*\{ display: none/);
  expect(phone).toMatch(/\.ops-command__date input \{ inline-size: 7\.75rem/);
});

test('on wider screens the returns breakdown is open', async () => {
  await render();
  expect(host.querySelector('details.ops-now-tile__breakdown').open).toBe(true);
});

test('day-close readiness links the awaiting-reason and follow-up numbers to the report sections', async () => {
  await render();
  expect(byTestId('day-close-awaiting').getAttribute('href')).toBe('/operations-manager/operations-date?date=2026-12-01#awaiting-reason-section');
  expect(byTestId('day-close-follow-ups').getAttribute('href')).toBe('/operations-manager/operations-date?date=2026-12-01#action-items-section');
  expect(byTestId('day-close-state').textContent).toContain('Open');
});

test('names the section when sectionStatus is partial or unavailable', async () => {
  coreRepository.operations.getDashboardView.mockResolvedValue(operationsFixture({
    sectionStatus: { orders: 'partial', facts: 'ok', command: 'ok', trends: 'unavailable', dayClose: 'ok' },
  }));
  await render();
  const banner = byTestId('section-problems');
  expect(banner.textContent).toContain('Orders (partial data)');
  expect(banner.textContent).toContain('Trends (unavailable)');
  expect(host.querySelector('.ops-trends .ops-section-note').textContent).toContain('Trends');
});

test('a null counter reads as unavailable, never as zero', async () => {
  const fixture = operationsFixture();
  fixture.counters[2] = { ...fixture.counters[2], value: null, severity: 'unknown' };
  coreRepository.operations.getDashboardView.mockResolvedValue(fixture);
  await render();
  expect(byTestId('counter-value-forgotten').textContent).toBe('N/A');
  expect(host.querySelector('[data-counter="forgotten"]').classList.contains('is-zero')).toBe(false);
});

test('skeleton only on the first load; a failed refresh keeps the data with the time and a retry', async () => {
  let resolveFirst;
  coreRepository.operations.getDashboardView.mockReturnValueOnce(new Promise((resolve) => { resolveFirst = resolve; }));
  await render();
  expect(byTestId('dashboard-skeleton')).not.toBeNull();
  await act(async () => { resolveFirst(operationsFixture()); await flush(); });
  expect(byTestId('dashboard-skeleton')).toBeNull();

  coreRepository.operations.getDashboardView.mockRejectedValueOnce(Object.assign(new Error('boom'), { response: { status: 503, data: { requestId: 'req-9' } } }));
  await click(byTestId('dashboard-refresh'));
  expect(byTestId('dashboard-skeleton')).toBeNull();
  expect(byTestId('counter-value-at_risk').textContent).toBe('4');
  const banner = byTestId('refresh-failed');
  expect(banner.textContent).toMatch(/Refresh failed\. Showing the last successful read from \d\d:\d\d/);
  expect(banner.textContent).toContain('req-9');

  coreRepository.operations.getDashboardView.mockResolvedValueOnce(operationsFixture({ counters: operationsFixture().counters.map((counter) => (counter.key === 'at_risk' ? { ...counter, value: 5 } : counter)) }));
  await click(banner.querySelector('button'));
  expect(byTestId('refresh-failed')).toBeNull();
  expect(byTestId('counter-value-at_risk').textContent).toBe('5');
});

test('a first-load failure shows the error with its request id and a retry', async () => {
  coreRepository.operations.getDashboardView.mockRejectedValueOnce(Object.assign(new Error('boom'), { response: { status: 500, data: { requestId: 'req-7' } } }));
  await render();
  expect(host.querySelector('.r-state--error').textContent).toContain('req-7');
});

test('a refresh keeps the keyboard focus on the same counter', async () => {
  await render();
  const link = byTestId('counter-late_execution');
  act(() => link.focus());
  expect(document.activeElement).toBe(link);
  await click(byTestId('dashboard-refresh'));
  expect(coreRepository.operations.getDashboardView).toHaveBeenCalledTimes(2);
  expect(document.activeElement).toBe(byTestId('counter-late_execution'));
});

test('operations-updated events are debounced and coalesced into one read; the 60 s timer refreshes', async () => {
  jest.useFakeTimers();
  await render();
  expect(coreRepository.operations.getDashboardView).toHaveBeenCalledTimes(1);
  await act(async () => {
    window.dispatchEvent(new CustomEvent('operations-updated'));
    window.dispatchEvent(new CustomEvent('operations-updated'));
    window.dispatchEvent(new CustomEvent('operations-updated'));
    jest.advanceTimersByTime(700);
    await flush();
  });
  expect(coreRepository.operations.getDashboardView).toHaveBeenCalledTimes(2);
  await act(async () => {
    jest.advanceTimersByTime(60 * 1000);
    await flush();
  });
  expect(coreRepository.operations.getDashboardView).toHaveBeenCalledTimes(3);
});

test('the 22:00 countdown turns into "time to close" when the target has passed', async () => {
  coreRepository.operations.getDashboardView.mockResolvedValue(operationsFixture({
    command: { ...operationsFixture().command, closeTargetAt: '2000-01-01T19:00:00.000Z', closeState: 'close_due', minutesToClose: 0 },
  }));
  await render();
  expect(byTestId('close-countdown').querySelector('.ops-chip__full').textContent).toBe('Time to close the day');
  expect(byTestId('close-countdown').getAttribute('href')).toBe('/operations-manager/operations-date?date=2026-12-01');
});

test('the workspace switcher lists every existing tool under the role base path', async () => {
  mockRole = 'admin';
  await render('/admin/operations');
  const links = Array.from(host.querySelectorAll('[data-testid="workspace-switcher"] a'));
  expect(links.map((link) => link.dataset.workspace)).toEqual(['dashboard', 'orders', 'assignments', 'teams', 'site-issues', 'zamil-reconcile', 'analytics', 'returns', 'follow-up']);
  expect(links[0].getAttribute('aria-current')).toBe('page');
  expect(links.map((link) => link.getAttribute('href'))).toContain('/admin/operations/zamil-reconcile');
  expect(byTestId('counter-at_risk').getAttribute('href')).toMatch(/^\/admin\/operations\/orders\?category=at_risk/);
  expect(byTestId('queue-item-214').getAttribute('href')).toBe('/admin/operations/orders/214');
  expect(byTestId('day-close-awaiting').getAttribute('href')).toBe('/admin/operations-date?date=2026-12-01#awaiting-reason-section');
});

test('phone command line: short sync and countdown chips, queue rows clamp to two lines with the full text in the title', async () => {
  await render();
  expect(byTestId('sync-health').querySelector('.ops-chip__short').textContent).toBe('10 min');
  expect(byTestId('close-countdown').querySelector('.ops-chip__short').textContent).toMatch(/^Close in /);
  const first = byTestId('queue-item-214');
  expect(first.getAttribute('title')).toBe('Late · SO-214: not completed by the 17:00 milestone — 2 hours ago.');
  const css = fs.readFileSync(path.join(__dirname, 'operationsDashboard.css'), 'utf8');
  expect(css).toMatch(/\.ops-queue__link \{ display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 2/);
  const phone = css.slice(css.indexOf('@media (max-width: 640px)'));
  expect(phone).toMatch(/\.ops-chip__full \{ display: none/);
  expect(phone).toMatch(/\.ops-chip__short \{ display: inline/);
});

test('360px phone layout: counters in a 3×2 grid with short names, queue before flow, search behind a button', async () => {
  await render();
  const strip = host.querySelector('ul.ops-now__grid');
  expect(strip.children).toHaveLength(6);
  expect(host.querySelectorAll('.ops-now-tile .ops-label-short')).toHaveLength(6);
  const main = host.querySelector('.ops-main-grid');
  expect(main.firstElementChild.classList.contains('ops-queue')).toBe(true);
  expect(main.children[1].classList.contains('ops-flow')).toBe(true);
  // Reading order: command bar, counters, queue (three rows), then everything else.
  const order = ['command-bar', 'now-strip', 'action-queue'].map((id) => byTestId(id));
  expect(order[0].compareDocumentPosition(order[1]) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  expect(order[1].compareDocumentPosition(order[2]) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  expect(host.querySelector('.ops-command__search-toggle')).not.toBeNull();
  const css = fs.readFileSync(path.join(__dirname, 'operationsDashboard.css'), 'utf8');
  const phone = css.slice(css.indexOf('@media (max-width: 640px)'));
  expect(phone).toMatch(/\.ops-now__grid \{ grid-template-columns: repeat\(3, minmax\(0, 1fr\)\)/);
  expect(phone).toMatch(/\.ops-command \{ position: static/);
  expect(phone).toMatch(/\.ops-label-full[^{]*\{ display: none/);
  expect(phone).toMatch(/\.ops-command__search \{ display: none/);
  expect(phone).toMatch(/\.ops-queue \.r-section-header p \{ display: none/);
  // Desktop: six counters on one row and the queue beside the flow.
  expect(css).toMatch(/\.ops-now__grid \{ display: grid; grid-template-columns: repeat\(6/);
  expect(css).toMatch(/\.ops-main-grid \{ display: grid; grid-template-columns: minmax\(0, 2fr\) minmax\(0, 1fr\)/);
});
