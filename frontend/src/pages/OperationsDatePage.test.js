import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import OperationsDatePage from './OperationsDatePage';
import coreRepository from '../repositories/coreRepository';

jest.mock('../context/AuthContext', () => ({ useAuth: () => ({ user: { id: 1, role: 'operations_manager' } }) }));
jest.mock('../context/LangContext', () => ({ useLang: () => ({ lang: 'en', isRTL: false }) }));
let mockRouteSearch = null;
jest.mock('react-router-dom', () => ({
  Link: ({ children, ...props }) => <a {...props}>{children}</a>,
  useLocation: () => ({ pathname: global.location.pathname, search: mockRouteSearch ?? global.location.search, hash: global.location.hash }),
}));

const items = Array.from({ length: 40 }, (_, index) => ({
  id: `ORD-${index + 1}`,
  requestNumber: `REQ-${index + 1}`,
  customerName: `Customer ${index + 1}`,
  city: 'Riyadh',
  status: 'pending',
  technicianName: 'Ali',
  reasons: ['open'],
}));
const firstReport = {
  summary: { total: 43, completed: 2, open: 41, canceled: 0, devices: 43, unassigned: 0, returnOpen: 0, completionRate: 5 },
  technicianRows: [], cityRows: [], statusRows: [],
  issues: { total: 41, items, hasMore: true, nextCursor: 'next-40' },
};

test('end-of-day view shows the exact blocker total and loads its final cursor page', async () => {
  window.IS_REACT_ACT_ENVIRONMENT = true;
  const host = document.createElement('div');
  document.body.appendChild(host);
  const root = createRoot(host);
  jest.spyOn(coreRepository.operations, 'getDailyReport')
    .mockResolvedValueOnce(firstReport)
    .mockResolvedValueOnce({ ...firstReport, issues: { total: 41, items: [{ id: 'ORD-41', requestNumber: 'REQ-41', status: 'pending', reasons: ['open'] }], hasMore: false, nextCursor: '' } });
  jest.spyOn(coreRepository.operations, 'listEndOfDaySnapshots').mockResolvedValue([]);

  await act(async () => {
    root.render(<OperationsDatePage />);
    for (let index = 0; index < 10; index += 1) await Promise.resolve();
  });
  expect(host.textContent).toContain('43');
  expect(host.textContent).toContain('41');
  expect(host.textContent).toContain('40 / 41');

  const loadMore = Array.from(host.querySelectorAll('button')).find((button) => button.textContent.includes('Load more'));
  await act(async () => {
    loadMore.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    for (let index = 0; index < 6; index += 1) await Promise.resolve();
  });
  expect(coreRepository.operations.getDailyReport.mock.calls[1][0]).toMatchObject({ cursor: 'next-40', limit: 40, mode: 'end_of_day' });
  expect(host.textContent).toContain('REQ-41');

  act(() => root.unmount());
  host.remove();
  jest.restoreAllMocks();
});

 test('failed initial load shows an error and allows retry instead of perpetual loading', async () => {
  window.IS_REACT_ACT_ENVIRONMENT = true;
  const host = document.createElement('div');
  document.body.appendChild(host);
  const root = createRoot(host);
  jest.spyOn(coreRepository.operations, 'getDailyReport').mockRejectedValueOnce(new Error('Report unavailable')).mockResolvedValueOnce(firstReport);
  jest.spyOn(coreRepository.operations, 'listEndOfDaySnapshots').mockResolvedValue([]);
  await act(async () => { root.render(<OperationsDatePage />); });
  expect(host.textContent).toContain('Report unavailable');
  expect(host.textContent).not.toContain('Loading end-of-day report');
  const retry = Array.from(host.querySelectorAll('button')).find((button) => button.textContent === 'Retry');
  expect(retry).toBeDefined();
  await act(async () => { retry.click(); });
  expect(host.textContent).toContain('Scheduled orders summary');
  act(() => root.unmount());
  host.remove();
  jest.restoreAllMocks();
 });

 test('date navigation stays available after failure and requests the selected past date', async () => {
  window.IS_REACT_ACT_ENVIRONMENT = true;
  window.history.replaceState({}, '', '/?date=2026-11-09');
  const host = document.createElement('div');
  document.body.appendChild(host);
  const root = createRoot(host);
  jest.spyOn(coreRepository.operations, 'getDailyReport').mockRejectedValueOnce(new Error('Unavailable')).mockResolvedValue(firstReport);
  jest.spyOn(coreRepository.operations, 'listEndOfDaySnapshots').mockResolvedValue([]);
  await act(async () => { root.render(<OperationsDatePage />); });
  const previous = Array.from(host.querySelectorAll('button')).find((button) => button.textContent === 'Previous day');
  expect(previous).toBeDefined();
  await act(async () => { previous.click(); });
  expect(coreRepository.operations.getDailyReport.mock.calls.at(-1)[0].date).toBe('2026-11-08');
  expect(host.querySelector('input[type=date]').value).toBe('2026-11-08');
  expect(window.location.search).toBe('?date=2026-11-08');
  act(() => root.unmount()); host.remove(); jest.restoreAllMocks();
  window.history.replaceState({}, '', '/');
 });

 test('switching dates ignores the obsolete request even when it resolves last', async () => {
  window.IS_REACT_ACT_ENVIRONMENT = true;
  window.history.replaceState({}, '', '/?date=2026-11-09');
  const host = document.createElement('div'); document.body.appendChild(host);
  const root = createRoot(host);
  let resolveOld;
  jest.spyOn(coreRepository.operations, 'getDailyReport')
    .mockImplementationOnce(() => new Promise((resolve) => { resolveOld = resolve; }))
    .mockResolvedValue({ ...firstReport, summary: { ...firstReport.summary, total: 77 } });
  jest.spyOn(coreRepository.operations, 'listEndOfDaySnapshots').mockResolvedValue([]);
  await act(async () => { root.render(<OperationsDatePage />); });
  const previous = Array.from(host.querySelectorAll('button')).find((button) => button.textContent === 'Previous day');
  expect(previous).toBeDefined();
  await act(async () => { previous.click(); });
  await act(async () => { resolveOld({ ...firstReport, summary: { ...firstReport.summary, total: 999 } }); });
  expect(host.textContent).toContain('77'); expect(host.textContent).not.toContain('999');
  expect(coreRepository.operations.getDailyReport.mock.calls[0][1].signal.aborted).toBe(true);
  act(() => root.unmount()); host.remove(); jest.restoreAllMocks(); window.history.replaceState({}, '', '/');
 });

 test('page root is reports-ui, maps history per manager and renders/closes action items', async () => {
  window.IS_REACT_ACT_ENVIRONMENT = true;
  const host = document.createElement('div'); document.body.appendChild(host);
  const root = createRoot(host);
  const report = {
    ...firstReport,
    managerPerformance: [{ managerKey: '10', managerName: 'Manager Alpha', score: 60, label: 'watch', confidence: 'medium', direction: { direction: 'stable' }, components: [], technicians: [] }],
    history: { boundary: false, points: [{ operationalDate: '2026-11-28', source: 'snapshot', policyVersion: 2, managers: { 10: 61 } }] },
    actionItems: [
      { id: 5, managerKey: '10', status: 'open', correctiveAction: 'Call the customer', responsiblePerson: 'Ali', followUpDate: '2026-11-30' },
      { id: 6, managerKey: '99', status: 'open', correctiveAction: 'Other manager action' },
    ],
  };
  jest.spyOn(coreRepository.operations, 'getDailyReport').mockResolvedValue(report);
  jest.spyOn(coreRepository.operations, 'listEndOfDaySnapshots').mockResolvedValue([]);
  const close = jest.spyOn(coreRepository.operations, 'closeEndOfDayActionItem').mockResolvedValue({});
  await act(async () => { root.render(<OperationsDatePage />); });
  expect(host.querySelector('.reports-ui')).not.toBeNull();
  expect(host.querySelector('.executive-summary')).not.toBeNull();
  expect(host.querySelector('#operations-date-control')).not.toBeNull();
  expect(host.querySelectorAll('circle[data-source="snapshot"]').length).toBeGreaterThan(0);
  expect(host.textContent).toContain('Call the customer');
  // Manager 99 has no work today: its follow-up is listed in the absent-managers section, not under Manager Alpha.
  expect(host.querySelector('.manager-detail').textContent).not.toContain('Other manager action');
  const absent = host.querySelector('[data-testid="absent-manager-actions"]');
  expect(absent.textContent).toContain("Open follow-ups for managers not in today's report");
  expect(absent.textContent).toContain('Other manager action');
  expect(absent.textContent).toContain('Manager #99');
  expect(absent.querySelector('th').textContent).toContain('Manager');
  const done = Array.from(host.querySelectorAll('button')).find((button) => button.textContent === 'Mark as done');
  await act(async () => { done.click(); });
  const confirm = Array.from(host.querySelectorAll('button')).find((button) => button.textContent === 'Confirm');
  await act(async () => { confirm.click(); });
  expect(close).toHaveBeenCalledWith(5, { note: '' });
  expect(host.textContent).toContain('Call the customer');
  expect(host.querySelector('.r-skeleton')).toBeNull();
  const absentDone = Array.from(absent.querySelectorAll('button')).find((button) => button.textContent === 'Mark as done');
  await act(async () => { absentDone.click(); });
  await act(async () => { Array.from(absent.querySelectorAll('button')).find((button) => button.textContent === 'Confirm').click(); });
  expect(close).toHaveBeenCalledWith(6, { note: '' });
  coreRepository.operations.getDailyReport.mockResolvedValue({ ...report, actionItems: [{ ...report.actionItems[0], status: 'done' }] });
  await act(async () => { window.dispatchEvent(new CustomEvent('operations-updated')); await new Promise((resolve) => setTimeout(resolve, 800)); });
  expect(host.textContent).not.toContain('Mark as done');
  act(() => root.unmount()); host.remove(); jest.restoreAllMocks();
 });

 test('actionItemsError shows an error state instead of an empty list', async () => {
  window.IS_REACT_ACT_ENVIRONMENT = true;
  const host = document.createElement('div'); document.body.appendChild(host);
  const root = createRoot(host);
  jest.spyOn(coreRepository.operations, 'getDailyReport').mockResolvedValue({
    ...firstReport,
    managerPerformance: [{ managerKey: '10', managerName: 'Manager Alpha', score: 60, label: 'watch', confidence: 'medium', direction: { direction: 'stable' }, components: [], technicians: [] }],
    actionItems: [], actionItemsError: true,
  });
  jest.spyOn(coreRepository.operations, 'listEndOfDaySnapshots').mockResolvedValue([]);
  await act(async () => { root.render(<OperationsDatePage />); });
  expect(host.textContent).toContain('Unable to load follow-up actions.');
  expect(host.textContent).not.toContain('No open actions.');
  act(() => root.unmount()); host.remove(); jest.restoreAllMocks();
 });

 test('warns which managers have no explanation yet while saving stays enabled', async () => {
  window.IS_REACT_ACT_ENVIRONMENT = true;
  const host = document.createElement('div'); document.body.appendChild(host);
  const root = createRoot(host);
  const mk = (key, name) => ({ managerKey: key, managerName: name, score: 60, label: 'watch', confidence: 'medium', direction: { direction: 'stable' }, components: [], technicians: [] });
  jest.spyOn(coreRepository.operations, 'getDailyReport').mockResolvedValue({ ...firstReport, managerPerformance: [mk('10', 'Manager Alpha'), mk('11', 'Manager Beta')], actionItems: [] });
  jest.spyOn(coreRepository.operations, 'listEndOfDaySnapshots').mockResolvedValue([]);
  await act(async () => { root.render(<OperationsDatePage />); });
  const status = () => Array.from(host.querySelectorAll('[role=status]')).find((node) => node.textContent.includes('No explanation yet for:'));
  expect(status().textContent).toContain('Manager Alpha');
  expect(status().textContent).toContain('Manager Beta');
  const textarea = host.querySelector('.manager-action-fields textarea');
  const setter = Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, 'value').set;
  await act(async () => { setter.call(textarea, 'Explained'); textarea.dispatchEvent(new Event('input', { bubbles: true })); });
  expect(status().textContent).not.toContain('Manager Alpha');
  expect(status().textContent).toContain('Manager Beta');
  const save = Array.from(host.querySelectorAll('button')).find((button) => button.textContent === 'Save end-of-day snapshot');
  expect(save.disabled).toBe(false);
  act(() => root.unmount()); host.remove(); jest.restoreAllMocks();
 });

test('monitoring page shows the server generation time in Riyadh time and updates after a silent reload', async () => {
  window.IS_REACT_ACT_ENVIRONMENT = true;
  window.history.replaceState({}, '', '/');
  const host = document.createElement('div');
  document.body.appendChild(host);
  const root = createRoot(host);
  jest.spyOn(coreRepository.operations, 'getDailyReport')
    .mockResolvedValueOnce({ ...firstReport, generatedAt: '2026-11-29T06:05:00.000Z' })
    .mockResolvedValueOnce({ ...firstReport, generatedAt: '2026-11-29T07:30:00.000Z' });
  jest.spyOn(coreRepository.operations, 'listEndOfDaySnapshots').mockResolvedValue([]);
  await act(async () => {
    root.render(<OperationsDatePage mode="monitoring" />);
    for (let index = 0; index < 10; index += 1) await Promise.resolve();
  });
  const stamp = () => host.querySelector('time');
  expect(stamp().textContent).toBe('Last updated: 09:05');
  expect(stamp().getAttribute('datetime')).toBe('2026-11-29T06:05:00.000Z');
  await act(async () => {
    window.dispatchEvent(new Event('operations-updated'));
    await new Promise((resolve) => setTimeout(resolve, 900));
  });
  expect(stamp().textContent).toBe('Last updated: 10:30');
  act(() => root.unmount());
  host.remove();
  jest.restoreAllMocks();
});

test('monitoring page shows workload tiles and awaiting-reason and emergency lists without history', async () => {
  window.IS_REACT_ACT_ENVIRONMENT = true;
  window.history.replaceState({}, '', '/');
  const host = document.createElement('div');
  document.body.appendChild(host);
  const root = createRoot(host);
  jest.spyOn(coreRepository.operations, 'getDailyReport').mockResolvedValue({
    ...firstReport,
    history: null,
    workload: { total: 12, carryForward: 3, cohorts: { sameDayEmergencies: 2 }, outcomes: { completed: 9, open: 1, canceled: 1, deferred: 0, awaitingReason: 1 } },
    managerPerformance: [{
      managerKey: '10', managerName: 'Manager Alpha', score: 60, label: 'watch', confidence: 'medium', components: [], technicians: [],
      carryForward: [
        { id: 'A1', requestNumber: 'REQ-AWAIT', cohort: 'today_commitment', outcome: 'awaiting_reason', reasonCategory: 'awaiting_reason', risks: ['awaiting_reason'] },
        { id: 'E1', requestNumber: 'REQ-EMERG', cohort: 'same_day_emergency', outcome: 'open', reasonCategory: 'operational_reason', risks: [] },
      ],
    }],
  });
  jest.spyOn(coreRepository.operations, 'listEndOfDaySnapshots').mockResolvedValue([]);
  await act(async () => {
    root.render(<OperationsDatePage mode="monitoring" />);
    for (let index = 0; index < 10; index += 1) await Promise.resolve();
  });
  expect(host.querySelector('[data-testid="workload-total"]').textContent).toBe('12');
  const tables = Array.from(host.querySelectorAll('.monitoring-overview table'));
  const awaiting = tables.find((table) => table.querySelector('caption').textContent === 'Orders awaiting a reason');
  const emergencies = tables.find((table) => table.querySelector('caption').textContent === 'Same-day emergencies not yet completed');
  expect(awaiting.textContent).toContain('REQ-AWAIT');
  expect(awaiting.textContent).not.toContain('REQ-EMERG');
  expect(emergencies.textContent).toContain('REQ-EMERG');
  expect(emergencies.textContent).toContain('Manager Alpha');
  expect(host.textContent).toContain('Orders scheduled for this date');
  expect(host.querySelector('.executive-summary')).toBeNull();
  act(() => root.unmount());
  host.remove();
  jest.restoreAllMocks();
});

test('returning from an order restores the date and manager and scrolls to the awaiting-reason section', async () => {
  window.IS_REACT_ACT_ENVIRONMENT = true;
  window.history.pushState({}, '', '/operations-manager/operations-date?date=2026-11-29&manager=11#awaiting-reason-section');
  const scroll = jest.fn();
  Element.prototype.scrollIntoView = scroll;
  const host = document.createElement('div'); document.body.appendChild(host);
  const root = createRoot(host);
  const mk = (key, name, carry = []) => ({ managerKey: key, managerName: name, score: 60, label: 'watch', confidence: 'medium', direction: { direction: 'stable' }, components: [], technicians: [], carryForward: carry });
  const awaiting = [{ id: 'ORD-9', managerKey: '11', cohort: 'prior_backlog', outcome: 'awaiting_reason', reasonCategory: 'awaiting_reason' }];
  const spy = jest.spyOn(coreRepository.operations, 'getDailyReport').mockResolvedValue({ ...firstReport, managerPerformance: [mk('10', 'Manager Alpha'), mk('11', 'Manager Beta', awaiting)], actionItems: [] });
  jest.spyOn(coreRepository.operations, 'listEndOfDaySnapshots').mockResolvedValue([]);
  await act(async () => { root.render(<OperationsDatePage />); });
  expect(spy.mock.calls[0][0].date).toBe('2026-11-29');
  expect(host.querySelector('#manager-detail-title').textContent).toBe('Manager Beta');
  expect(scroll).toHaveBeenCalledTimes(1);
  expect(host.querySelector('a[to="/operations-manager/orders/ORD-9"]')).not.toBeNull();
  act(() => root.unmount()); host.remove(); jest.restoreAllMocks();
  delete Element.prototype.scrollIntoView;
  window.history.pushState({}, '', '/');
});

test('a navigation to another ?date= while the report is open switches the shown date', async () => {
  window.IS_REACT_ACT_ENVIRONMENT = true;
  window.history.replaceState({}, '', '/operations-manager/operations-date?date=2026-11-30');
  const host = document.createElement('div');
  document.body.appendChild(host);
  const root = createRoot(host);
  jest.spyOn(coreRepository.operations, 'getDailyReport').mockResolvedValue(firstReport);
  jest.spyOn(coreRepository.operations, 'listEndOfDaySnapshots').mockResolvedValue([]);
  try {
    await act(async () => {
      root.render(<OperationsDatePage />);
      for (let index = 0; index < 10; index += 1) await Promise.resolve();
    });
    expect(coreRepository.operations.getDailyReport.mock.calls.at(-1)[0]).toMatchObject({ date: '2026-11-30' });

    // The router navigates (notification click) without remounting the page.
    mockRouteSearch = '?date=2026-12-01';
    await act(async () => {
      root.render(<OperationsDatePage />);
      for (let index = 0; index < 10; index += 1) await Promise.resolve();
    });
    expect(coreRepository.operations.getDailyReport.mock.calls.at(-1)[0]).toMatchObject({ date: '2026-12-01' });
    expect(host.querySelector('input[type="date"]')?.value).toBe('2026-12-01');
  } finally {
    mockRouteSearch = null;
    act(() => root.unmount());
    host.remove();
    jest.restoreAllMocks();
    window.history.replaceState({}, '', '/');
  }
});
