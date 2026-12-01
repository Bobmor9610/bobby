import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import ExecutiveOperationsCard from './ExecutiveOperationsCard';
import useOperationsDashboardView from '../../../hooks/useOperationsDashboardView';
import coreRepository from '../../../repositories/coreRepository';
import { executiveFixture } from './fixtures';

jest.mock('react-router-dom', () => {
  const { TextDecoder, TextEncoder } = jest.requireActual('util');
  Object.assign(global, { TextDecoder, TextEncoder });
  return jest.requireActual('react-router');
});

global.IS_REACT_ACT_ENVIRONMENT = true;

let host;
let root;
const flush = async () => { for (let turn = 0; turn < 12; turn += 1) await Promise.resolve(); };
const byTestId = (id) => host.querySelector(`[data-testid="${id}"]`);

async function render(ui) {
  await act(async () => {
    root.render(<MemoryRouter>{ui}</MemoryRouter>);
    await flush();
  });
}

beforeEach(() => {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  jest.spyOn(coreRepository.operations, 'getDashboardView').mockResolvedValue(executiveFixture());
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
  jest.restoreAllMocks();
});

test('admin sees day status, the provisional team score, three linked risks and the close state', async () => {
  await render(<ExecutiveOperationsCard role="admin" lang="ar" />);
  expect(coreRepository.operations.getDashboardView).toHaveBeenCalledWith({ view: 'executive' });
  expect(byTestId('executive-status').textContent).toContain('يحتاج تدخلًا');
  expect(byTestId('executive-score').textContent).toContain('78/100');
  expect(byTestId('executive-score').textContent).toContain('مؤقتة');
  const risks = Array.from(byTestId('executive-risks').querySelectorAll('li'));
  expect(risks).toHaveLength(3);
  expect(byTestId('executive-risk-late_execution').getAttribute('href')).toContain('/admin/operations/orders?category=late_execution');
  expect(byTestId('executive-risk-late_execution').textContent).toBe('4');
  expect(byTestId('executive-close').textContent).toContain('مفتوح');
  expect(byTestId('executive-open-dashboard').getAttribute('href')).toBe('/admin/operations?date=2026-12-01');
});

test('after the close the saved score is labelled saved', async () => {
  const fixture = executiveFixture();
  fixture.executive.teamScore = { score: 81.5, state: 'saved', sample: 10, managersScored: 2 };
  fixture.executive.dayClose = { ...fixture.executive.dayClose, state: 'closed_on_time', closedAt: '2026-12-01T18:30:00.000Z' };
  coreRepository.operations.getDashboardView.mockResolvedValue(fixture);
  await render(<ExecutiveOperationsCard role="admin" lang="en" />);
  expect(byTestId('executive-score').textContent).toContain('81.5/100');
  expect(byTestId('executive-score').textContent).toContain('Saved');
  expect(byTestId('executive-close').textContent).toContain('Closed on time · 21:30');
});

test('insufficient data shows the label instead of a number', async () => {
  const fixture = executiveFixture();
  fixture.executive.teamScore = { score: null, state: 'insufficient_data' };
  coreRepository.operations.getDashboardView.mockResolvedValue(fixture);
  await render(<ExecutiveOperationsCard role="admin" lang="en" />);
  expect(byTestId('executive-score').textContent).toContain('Insufficient data');
  expect(byTestId('executive-score').textContent).not.toContain('/100');
});

test.each(['operations_manager', 'customer_service', 'technician', undefined])('role %s gets no executive card and no read', async (role) => {
  await render(<ExecutiveOperationsCard role={role} lang="en" />);
  expect(byTestId('executive-card')).toBeNull();
  expect(coreRepository.operations.getDashboardView).not.toHaveBeenCalled();
});

test('a 403 from the Worker hides the card', async () => {
  coreRepository.operations.getDashboardView.mockRejectedValue(Object.assign(new Error('forbidden'), { response: { status: 403 } }));
  await render(<ExecutiveOperationsCard role="admin" lang="en" />);
  expect(byTestId('executive-card')).toBeNull();
});

function HookProbe({ fetcher, onState }) {
  const state = useOperationsDashboardView({ view: 'operations', fetcher });
  onState(state);
  return null;
}

test('reads requested while one is in flight are coalesced into a single follow-up read', async () => {
  const resolvers = [];
  const fetcher = jest.fn(() => new Promise((resolve) => { resolvers.push(resolve); }));
  let latest;
  await render(<HookProbe fetcher={fetcher} onState={(state) => { latest = state; }} />);
  expect(fetcher).toHaveBeenCalledTimes(1);
  await act(async () => {
    latest.refresh();
    latest.refresh();
    latest.refresh();
    await flush();
  });
  expect(fetcher).toHaveBeenCalledTimes(1);
  await act(async () => { resolvers[0]({ view: 'operations' }); await flush(); });
  expect(fetcher).toHaveBeenCalledTimes(2);
  await act(async () => { resolvers[1]({ view: 'operations', n: 2 }); await flush(); });
  expect(fetcher).toHaveBeenCalledTimes(2);
  expect(latest.data).toEqual({ view: 'operations', n: 2 });
});

test('a failed refresh keeps the card with a stale note and a retry', async () => {
  jest.useFakeTimers();
  await render(<ExecutiveOperationsCard role="admin" lang="en" />);
  expect(byTestId('executive-stale')).toBeNull();
  coreRepository.operations.getDashboardView.mockRejectedValueOnce(Object.assign(new Error('boom'), { response: { status: 503 } }));
  await act(async () => {
    window.dispatchEvent(new CustomEvent('operations-updated'));
    jest.advanceTimersByTime(700);
    await flush();
  });
  jest.useRealTimers();
  expect(byTestId('executive-card')).not.toBeNull();
  expect(byTestId('executive-status').textContent).toContain('Needs intervention');
  const stale = byTestId('executive-stale');
  expect(stale.textContent).toMatch(/Refresh failed\. Showing the last successful read from \d\d:\d\d/);
  await act(async () => { stale.querySelector('button').click(); await flush(); });
  expect(byTestId('executive-stale')).toBeNull();
});

test('before 13:00 an at-risk risk reads as awaiting pickup', async () => {
  const fixture = executiveFixture();
  fixture.executive.topCategories = [{ key: 'at_risk', phase: 'awaiting_pickup', value: 5, severity: 'warning', target: { kind: 'orders', category: 'at_risk', date: '2026-12-01' } }];
  coreRepository.operations.getDashboardView.mockResolvedValue(fixture);
  await render(<ExecutiveOperationsCard role="admin" lang="en" />);
  expect(byTestId('executive-risks').textContent).toContain('Awaiting pickup');
  expect(byTestId('executive-risks').textContent).not.toContain('At risk');
});

function setVisibility(value) {
  Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => value });
}

describe('dashboard view hook: visibility, 403 and date changes', () => {
  afterEach(() => {
    jest.useRealTimers();
    setVisibility('visible');
  });

  function DateProbe({ fetcher, date, onState, intervalMs }) {
    const state = useOperationsDashboardView({ view: 'operations', date, fetcher, intervalMs, debounceMs: 10 });
    onState(state);
    return null;
  }

  test('updates that arrive while hidden are read once when the tab returns', async () => {
    jest.useFakeTimers();
    const fetcher = jest.fn().mockResolvedValue({ view: 'operations' });
    await render(<DateProbe fetcher={fetcher} onState={() => {}} />);
    expect(fetcher).toHaveBeenCalledTimes(1);
    setVisibility('hidden');
    await act(async () => {
      window.dispatchEvent(new CustomEvent('operations-updated'));
      window.dispatchEvent(new CustomEvent('operations-updated'));
      jest.advanceTimersByTime(60 * 1000 * 2);
      await flush();
    });
    expect(fetcher).toHaveBeenCalledTimes(1);
    setVisibility('visible');
    await act(async () => { document.dispatchEvent(new Event('visibilitychange')); await flush(); });
    expect(fetcher).toHaveBeenCalledTimes(2);
    await act(async () => { document.dispatchEvent(new Event('visibilitychange')); await flush(); });
    expect(fetcher).toHaveBeenCalledTimes(2);
  });

  test('a 403 stops the polling and the update events', async () => {
    jest.useFakeTimers();
    const fetcher = jest.fn().mockRejectedValue(Object.assign(new Error('forbidden'), { response: { status: 403 } }));
    await render(<DateProbe fetcher={fetcher} onState={() => {}} />);
    expect(fetcher).toHaveBeenCalledTimes(1);
    await act(async () => {
      window.dispatchEvent(new CustomEvent('operations-updated'));
      jest.advanceTimersByTime(60 * 1000 * 3);
      await flush();
    });
    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  test('a date change while a read is in flight keeps one read at a time for the new date', async () => {
    const resolvers = [];
    const fetcher = jest.fn(() => new Promise((resolve) => { resolvers.push(resolve); }));
    let latest;
    await render(<DateProbe fetcher={fetcher} date="2026-11-30" onState={(state) => { latest = state; }} />);
    await render(<DateProbe fetcher={fetcher} date="2026-11-29" onState={(state) => { latest = state; }} />);
    expect(fetcher).toHaveBeenCalledTimes(2);
    expect(fetcher.mock.calls[1][0]).toEqual({ view: 'operations', date: '2026-11-29' });
    // The old date's answer lands: ignored, and it does not release the new date's guard.
    await act(async () => { resolvers[0]({ date: '2026-11-30' }); await flush(); });
    expect(latest.data).toBeNull();
    await act(async () => { latest.refresh(); latest.refresh(); await flush(); });
    expect(fetcher).toHaveBeenCalledTimes(2);
    await act(async () => { resolvers[1]({ date: '2026-11-29' }); await flush(); });
    expect(latest.data).toEqual({ date: '2026-11-29' });
    expect(fetcher).toHaveBeenCalledTimes(3);
    await act(async () => { resolvers[2]({ date: '2026-11-29', n: 2 }); await flush(); });
    expect(fetcher).toHaveBeenCalledTimes(3);
  });
});

test('the admin card imports the shared severity mark, not the whole dashboard page', () => {
  const source = jest.requireActual('fs').readFileSync(require.resolve('./ExecutiveOperationsCard.jsx'), 'utf8');
  expect(source).toMatch(/from '\.\/SeverityMark'/);
  expect(source).not.toMatch(/OperationsCommandDashboard/);
});
