import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import PerformancePeriodsPage from './PerformancePeriodsPage';
import coreRepository from '../repositories/coreRepository';

jest.mock('../context/AuthContext', () => ({ useAuth: () => ({ user: { id: 1, role: 'operations_manager' } }) }));
jest.mock('../context/LangContext', () => ({ useLang: () => ({ lang: 'en', isRTL: false }) }));
jest.mock('react-router-dom', () => ({
  Link: ({ children, to, ...props }) => <a href={to} {...props}>{children}</a>,
  useLocation: () => ({ pathname: global.location.pathname, search: global.location.search, hash: '' }),
}));

const weekDates = ['2026-11-29', '2026-11-30', '2026-12-01', '2026-12-02', '2026-12-03', '2026-12-04', '2026-12-05'];
const daily = (scores) => weekDates.map((date, index) => ({
  date,
  status: scores[index] === 'p' ? 'pending' : scores[index] === 'n' ? 'not_closed' : 'closed',
  policyVersion: typeof scores[index] === 'number' ? 3 : null,
  score: typeof scores[index] === 'number' ? scores[index] : null,
}));
const report = (overrides = {}) => ({
  period: 'week',
  start: '2026-11-29',
  end: '2026-12-05',
  policyVersion: 3,
  minScoredDays: 3,
  days: weekDates.map((date, index) => ({ date, status: index < 4 ? 'closed' : index === 4 ? 'not_closed' : 'pending', snapshotId: index < 4 ? index + 1 : null, policyVersion: index < 4 ? 3 : null })),
  team: { score: 78.4, sufficient: true, scoredDays: 4, orders: 120, completionRate: 91.7, closedDays: 4, totalDays: 7, delta: 2.5, deltaDirection: 'up' },
  managers: [
    { managerKey: '10', managerName: 'Ali', score: 84.6, sufficient: true, rank: 1, delta: 15.4, deltaDirection: 'up', components: [], orders: 60, completionRate: 95, carried: { customer: 1, operational: 2, noReason: 0, total: 3 }, lateClosures: 1, awaitingReason: 0, emergency: { rate: 100 }, scoredDays: 4, bestDay: { date: '2026-12-01', score: 90 }, worstDay: { date: '2026-11-29', score: 55 }, daily: daily([55, 85, 90, 70, 'n', 'p', 'p']) },
    { managerKey: '20', managerName: 'Badr', score: 40, sufficient: false, rank: null, delta: null, deltaDirection: null, components: [], orders: 5, completionRate: 40, carried: { customer: 0, operational: 0, noReason: 3, total: 3 }, lateClosures: 0, awaitingReason: 3, emergency: { rate: null }, scoredDays: 2, bestDay: null, worstDay: null, daily: daily([null, 40, 30, null, 'n', 'p', 'p']) },
  ],
  dayClose: { closers: [{ userId: 5, name: 'Sara', onTime: 3, late: 1, score: 75 }], onTimeDays: 3, lateDays: 1, notClosedDays: 1, otherClosedDays: 0, teamScore: 60, days: [] },
  previous: { start: '2026-11-22', end: '2026-11-28', teamScore: 75.9 },
  otherPolicyDays: [],
  ...overrides,
});

async function renderPage() {
  window.IS_REACT_ACT_ENVIRONMENT = true;
  const host = document.createElement('div');
  document.body.appendChild(host);
  const root = createRoot(host);
  await act(async () => {
    root.render(<PerformancePeriodsPage />);
    for (let index = 0; index < 8; index += 1) await Promise.resolve();
  });
  return { host, root, cleanup: () => { act(() => root.unmount()); host.remove(); } };
}

const flush = async () => { for (let index = 0; index < 8; index += 1) await Promise.resolve(); };
const button = (host, text) => Array.from(host.querySelectorAll('button')).find((item) => item.textContent.trim() === text);

beforeEach(() => { window.history.replaceState({}, '', '/operations-manager/performance?period=week&start=2026-12-02'); });
afterEach(() => jest.restoreAllMocks());

test('renders KPIs, the ranking, insufficient-data rows and heat calendar labels; the start snaps to Sunday', async () => {
  const spy = jest.spyOn(coreRepository.operations, 'getPerformancePeriods').mockResolvedValue(report());
  const { host, cleanup } = await renderPage();
  expect(spy.mock.calls[0][0]).toEqual({ period: 'week', start: '2026-11-29' });
  expect(host.querySelector('[data-testid="kpi-team-score"]').textContent).toBe('78.4');
  expect(host.querySelector('[data-testid="kpi-closed-days"]').textContent).toBe('4/7');
  expect(host.querySelector('[data-testid="kpi-punctuality"]').textContent).toBe('60%');
  expect(host.querySelector('[data-testid="insufficient-20"]').textContent).toBe('Insufficient data');
  expect(host.textContent).toContain('Improved');
  // Heat cells: a number and a full text label; colour band by threshold, grey for gaps.
  const good = host.querySelector('[data-testid="heat-10-2026-12-01"]');
  expect(good.className).toBe('is-good');
  expect(good.textContent).toBe('90');
  expect(good.querySelector('a').getAttribute('aria-label')).toBe('Ali - 2026-12-01: 90');
  expect(good.querySelector('a').getAttribute('href')).toBe('/operations-manager/operations-date?date=2026-12-01');
  expect(host.querySelector('[data-testid="heat-10-2026-12-02"]').className).toBe('is-watch');
  expect(host.querySelector('[data-testid="heat-10-2026-11-29"]').className).toBe('is-risk');
  const gap = host.querySelector('[data-testid="heat-10-2026-12-03"]');
  expect(gap.className).toBe('is-none');
  expect(gap.querySelector('a').getAttribute('aria-label')).toBe('Ali - 2026-12-03: Not closed');
  // Gaps are labelled visibly in the cell, not only for screen readers.
  expect(gap.textContent).toBe('Not closed');
  expect(host.querySelector('[data-testid="heat-10-2026-12-04"]').textContent).toBe('Not closed yet');
  expect(host.querySelector('[data-testid="heat-20-2026-11-29"]').textContent).toBe('No orders');
  // The team delta tile carries an arrow and text, and the score caption names the closed days.
  const teamTile = host.querySelector('[data-testid="kpi-team-score"]').closest('.r-kpi');
  expect(teamTile.textContent).toContain('↑');
  expect(teamTile.textContent).toContain('+2.5');
  expect(teamTile.textContent).toContain('Improved');
  expect(host.querySelector('[data-testid="team-score-caption"]').textContent).toContain('based on 4 closed days');
  // No previous-policy days: no scope note on orders and completion.
  expect(host.querySelector('[data-testid="kpi-orders"]').closest('.r-kpi').textContent).not.toContain('Current-policy');
  expect(host.querySelector('[data-testid="heat-10-2026-12-04"] a').getAttribute('aria-label')).toBe('Ali - 2026-12-04: Not closed yet');
  expect(host.querySelector('[data-testid="heat-20-2026-11-29"] a').getAttribute('aria-label')).toBe('Badr - 2026-11-29: No orders');
  cleanup();
});

test('period navigation requests the previous and next periods and the month switch snaps', async () => {
  const spy = jest.spyOn(coreRepository.operations, 'getPerformancePeriods').mockResolvedValue(report());
  const { host, cleanup } = await renderPage();
  await act(async () => { button(host, 'Previous week').click(); await flush(); });
  expect(spy.mock.calls.at(-1)[0]).toEqual({ period: 'week', start: '2026-11-22' });
  expect(window.location.search).toBe('?period=week&start=2026-11-22');
  await act(async () => { button(host, 'Next week').click(); await flush(); });
  await act(async () => { button(host, 'Next week').click(); await flush(); });
  expect(spy.mock.calls.at(-1)[0]).toEqual({ period: 'week', start: '2026-12-06' });
  await act(async () => { button(host, 'Month').click(); await flush(); });
  expect(spy.mock.calls.at(-1)[0]).toEqual({ period: 'month', start: '2026-12-01' });
  await act(async () => { button(host, 'Previous month').click(); await flush(); });
  expect(spy.mock.calls.at(-1)[0]).toEqual({ period: 'month', start: '2026-11-01' });
  cleanup();
});

test('the ranking table sorts by score with insufficient rows last', async () => {
  const data = report();
  data.managers.push({ ...data.managers[0], managerKey: '30', managerName: 'Celine', score: 70.1, rank: 2 });
  jest.spyOn(coreRepository.operations, 'getPerformancePeriods').mockResolvedValue(data);
  const { host, cleanup } = await renderPage();
  const table = host.querySelector('table.r-table');
  const names = () => Array.from(table.querySelectorAll('tbody tr td:nth-child(2)')).map((td) => td.textContent);
  const scoreHeader = Array.from(table.querySelectorAll('th')).find((th) => th.textContent.startsWith('Score'));
  await act(async () => { scoreHeader.querySelector('button').click(); });
  expect(names()).toEqual(['Celine', 'Ali', 'Badr']);
  await act(async () => { scoreHeader.querySelector('button').click(); });
  expect(names()).toEqual(['Ali', 'Celine', 'Badr']);
  cleanup();
});

test('an error keeps the last data and retries; the empty state explains only closed days count', async () => {
  const spy = jest.spyOn(coreRepository.operations, 'getPerformancePeriods')
    .mockResolvedValueOnce(report())
    .mockRejectedValueOnce(new Error('Read failed'))
    .mockResolvedValueOnce(report({ managers: [], team: { closedDays: 0, totalDays: 7 } }));
  const { host, cleanup } = await renderPage();
  await act(async () => { button(host, 'Previous week').click(); await flush(); });
  expect(host.textContent).toContain('Read failed');
  expect(host.textContent).toContain('Refresh failed; showing the last successful load.');
  expect(host.querySelector('[data-testid="kpi-team-score"]').textContent).toBe('78.4');
  expect(host.querySelector('.r-skeleton')).toBeNull();
  await act(async () => { button(host, 'Retry').click(); await flush(); });
  expect(spy).toHaveBeenCalledTimes(3);
  expect(host.textContent).toContain('Only closed days count');
  cleanup();
});

test('a period spanning policy versions: note, scope captions and the older days with their scores', async () => {
  jest.spyOn(coreRepository.operations, 'getPerformancePeriods').mockResolvedValue(report({ otherPolicyDays: [
    { date: '2026-11-29', policyVersion: 2, managers: [{ managerKey: '10', managerName: 'Ali', score: 72.5 }, { managerKey: '20', managerName: 'Badr', score: 58 }] },
    { date: '2026-11-30', policyVersion: 2, managers: [{ managerKey: '10', managerName: 'Ali', score: 81 }] },
  ] }));
  const { host, cleanup } = await renderPage();
  expect(host.querySelector('[data-testid="other-policy-note"]').textContent).toContain('2 days on the previous scoring policy');
  expect(host.querySelector('[data-testid="kpi-orders"]').closest('.r-kpi').textContent).toContain('Current-policy days only (v3)');
  expect(host.querySelector('[data-testid="kpi-completion"]').closest('.r-kpi').textContent).toContain('Current-policy days only (v3)');
  const rows = Array.from(host.querySelectorAll('[data-testid="other-policy-table"] tbody tr')).map((tr) => Array.from(tr.querySelectorAll('td')).map((td) => td.textContent));
  expect(rows).toEqual([['2026-11-29', 'v2', 'Ali', '72.5'], ['2026-11-29', 'v2', 'Badr', '58'], ['2026-11-30', 'v2', 'Ali', '81']]);
  cleanup();
});

test('the team score shows from the first closed scored day; the delta stays suppressed', async () => {
  jest.spyOn(coreRepository.operations, 'getPerformancePeriods').mockResolvedValue(report({
    team: { score: 61.5, sufficient: false, scoredDays: 1, orders: 2, completionRate: 50, closedDays: 1, totalDays: 7, delta: null, deltaDirection: null },
  }));
  const { host, cleanup } = await renderPage();
  expect(host.querySelector('[data-testid="kpi-team-score"]').textContent).toBe('61.5');
  expect(host.querySelector('[data-testid="team-score-caption"]').textContent).toContain('based on 1 closed day');
  const tile = host.querySelector('[data-testid="kpi-team-score"]').closest('.r-kpi');
  expect(tile.textContent).toContain('No comparison');
  expect(tile.textContent).not.toContain('↑');
  cleanup();
});
