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
