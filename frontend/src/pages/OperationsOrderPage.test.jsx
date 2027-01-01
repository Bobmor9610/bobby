import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import OperationsOrderPage, { resolveReturnTo } from './OperationsOrderPage';
import awRepository from '../repositories/awV2Repository';
import { resetAwStatusCache } from '../hooks/useAwStatus';

jest.mock('react-router-dom', () => {
  const { TextDecoder, TextEncoder } = jest.requireActual('util');
  Object.assign(global, { TextDecoder, TextEncoder });
  return jest.requireActual('react-router');
});
let mockRole = 'operations_manager';
jest.mock('../context/AuthContext', () => ({ useAuth: () => ({ user: { id: 1, role: mockRole } }) }));
jest.mock('../repositories/awV2Repository', () => ({ __esModule: true, newCommandKey: () => 'k', default: { status: jest.fn(), orderSummary: jest.fn() } }));
jest.mock('../context/LangContext', () => ({ useLang: () => ({ lang: 'en', isRTL: false }) }));
jest.mock('../repositories/coreRepository', () => ({ __esModule: true, default: { operations: { getOrderById: jest.fn() } } }));
let mockLoadedOrder = null;
jest.mock('../components/operations/Tasks/OperationsOrderPageView', () => ({ __esModule: true, default: function MockOrderView({ onOrderUpdated }) {
  const { useEffect } = jest.requireActual('react');
  useEffect(() => { if (mockLoadedOrder) onOrderUpdated(mockLoadedOrder); }, [onOrderUpdated]);
  return <div />;
} }));
jest.mock('../components/CustomerPaidOrderPanel', () => ({ __esModule: true, default: ({ order }) => (order ? <div data-testid="cpo-panel" /> : null) }));

global.IS_REACT_ACT_ENVIRONMENT = true;
beforeEach(() => { mockRole = 'operations_manager'; resetAwStatusCache(); });
const REPORT = '/operations-manager/operations-date?date=2026-11-29&manager=10#awaiting-reason-section';

const backLink = async (state) => {
  const host = document.createElement('div');
  const root = createRoot(host);
  await act(async () => root.render(
    <MemoryRouter initialEntries={[{ pathname: '/operations-manager/orders/7', state }]}>
      <Routes><Route path="/operations-manager/orders/:orderId" element={<OperationsOrderPage />} /></Routes>
    </MemoryRouter>
  ));
  const link = host.querySelector('a.btn-light');
  const result = { text: link.textContent, href: link.getAttribute('href') };
  act(() => root.unmount());
  return result;
};

test('without router state the back link is unchanged', async () => {
  expect(await backLink(undefined)).toEqual({ text: 'Back to tasks', href: '/operations-manager/daily' });
});

test('from the end-of-day report the back link returns to the report section', async () => {
  expect(await backLink({ from: 'daily-report', returnTo: REPORT })).toEqual({ text: 'Back to end-of-day report', href: REPORT });
});

test('from the monitoring report the back link names the monitoring report', async () => {
  const returnTo = '/operations-manager/daily-monitoring?date=2026-11-30#awaiting-reason-section';
  expect(await backLink({ from: 'daily-monitoring', returnTo })).toEqual({ text: 'Back to daily monitoring report', href: returnTo });
});

test('from the operations dashboard the back link restores the dashboard and the focused item', async () => {
  const returnTo = '/operations-manager?queue=all#ops-focus-queue-802';
  expect(await backLink({ from: 'operations-dashboard', returnTo })).toEqual({ text: 'Back to the operations dashboard', href: returnTo });
});

test('a foreign returnTo is ignored', async () => {
  for (const returnTo of ['https://evil.example/operations-manager/x', '//evil.example/operations-manager/x', '/admin/operations-date', 'javascript:alert(1)'] /* eslint-disable-line no-script-url */) {
    expect(await backLink({ from: 'daily-report', returnTo })).toEqual({ text: 'Back to tasks', href: '/operations-manager/daily' });
  }
});

test('resolveReturnTo only accepts same-origin paths inside the workspace base path', () => {
  const base = '/operations-manager';
  expect(resolveReturnTo(REPORT, base)).toBe(REPORT);
  expect(resolveReturnTo('/operations-manager', base)).toBe('/operations-manager');
  for (const bad of ['', null, undefined, 42, '/operations-managerx/a', '/operations-manager/../admin', '\\\\evil.example', '/operations-manager\\@evil', 'operations-manager/a', '/operations-manager/a\n', '//operations-manager/a']) {
    expect(resolveReturnTo(bad, base)).toBe('');
  }
  expect(resolveReturnTo(REPORT, '')).toBe('');
});

// Additional-works finance chip (PR 5). Production runs with the accounting flags off: the page must then look and behave as before.
const TODAY_HTML = '<section class="page-shell operations-order-page" dir="ltr"><div class="section-heading operations-order-page-head"><div>'
  + '<p class="eyebrow">Order details</p><h1>7</h1></div><a class="btn-light" href="/operations-manager/daily" data-discover="true">Back to tasks</a></div>'
  + '<section class="panel operations-order-page-content"><div></div></section></section>';
const ALL_ON = { awHttp: true, awWrites: true, financeHttp: true, financeWrites: true, isSystemOwner: false };
const mountOrder = async (role, orderId = '7') => {
  mockRole = role;
  const host = document.createElement('div');
  document.body.appendChild(host);
  const root = createRoot(host);
  await act(async () => {
    root.render(<MemoryRouter initialEntries={[`/operations-manager/orders/${orderId}`]}>
      <Routes><Route path="/operations-manager/orders/:orderId" element={<OperationsOrderPage />} /></Routes></MemoryRouter>);
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
  return { host, unmount: () => { act(() => root.unmount()); host.remove(); } };
};

test('flags off: the operations manager page renders exactly as before and reads no finance data', async () => {
  awRepository.status.mockResolvedValue({ awHttp: false, awWrites: false, financeHttp: false, financeWrites: false });
  const { host, unmount } = await mountOrder('operations_manager');
  expect(host.innerHTML).toBe(TODAY_HTML);
  expect(awRepository.orderSummary).not.toHaveBeenCalled();
  expect(awRepository.status).toHaveBeenCalledTimes(1);
  unmount();
});

test('flags off, route absent (404 as in Production today): the same page and no finance read', async () => {
  awRepository.status.mockRejectedValue({ response: { status: 404 } });
  const { host, unmount } = await mountOrder('operations_manager');
  expect(host.innerHTML).toBe(TODAY_HTML);
  expect(awRepository.orderSummary).not.toHaveBeenCalled();
  unmount();
});

test.each(['admin', 'accountant'])('flags off: the %s page shows no finance chip and reads no summary', async (role) => {
  awRepository.status.mockResolvedValue({ awHttp: false, awWrites: false });
  const { host, unmount } = await mountOrder(role);
  expect(host.querySelector('[data-section="finance"]')).toBeNull();
  expect(awRepository.orderSummary).not.toHaveBeenCalled();
  unmount();
});

test.each(['operations_manager', 'admin', 'accountant'])('flags on: the %s page shows the additional-works chip', async (role) => {
  awRepository.status.mockResolvedValue(ALL_ON);
  awRepository.orderSummary.mockResolvedValue({ items: [{ requestNumber: 'AWR-2026-000004', status: 'ready_to_execute', buyerKind: 'individual', grossTotal: '115.00', paymentState: 'paid' }] });
  const { host, unmount } = await mountOrder(role);
  expect(awRepository.orderSummary).toHaveBeenCalledWith('7');
  expect(host.querySelector('[data-section="finance"]').textContent).toContain('AWR-2026-000004');
  unmount();
});

test('awHttp on but awWrites off: no chip and no summary read', async () => {
  awRepository.status.mockResolvedValue({ ...ALL_ON, awWrites: false });
  const { host, unmount } = await mountOrder('operations_manager');
  expect(host.innerHTML).toBe(TODAY_HTML);
  expect(awRepository.orderSummary).not.toHaveBeenCalled();
  unmount();
});

test('customer service never mounts the chip and never calls /api/aw/status', async () => {
  awRepository.status.mockResolvedValue(ALL_ON);
  awRepository.orderSummary.mockResolvedValue({ items: [{ requestNumber: 'AWR-2026-000004', status: 'closed', paymentState: 'closed', grossTotal: '1.00' }] });
  const { host, unmount } = await mountOrder('customer_service');
  expect(awRepository.status).not.toHaveBeenCalled();
  expect(awRepository.orderSummary).not.toHaveBeenCalled();
  expect(host.querySelector('[data-section="finance"]')).toBeNull();
  unmount();
});

// Paid installation: the page hands the freshly loaded order to the panel.
// The loaded order's id is `ORD-<n>`; the route may carry it with or without the prefix.
test.each([['50', 'ORD-50', true], ['ORD-50', 'ORD-50', true], ['ORD-7', 'ORD-7', true], ['50', 'ORD-8', false]])(
  'route /orders/%s with loaded order %s: paid installation panel shown %s', async (route, id, shown) => {
    awRepository.status.mockResolvedValue({ awHttp: false, awWrites: false });
    mockLoadedOrder = { id };
    const { host, unmount } = await mountOrder('operations_manager', route);
    mockLoadedOrder = null;
    expect(Boolean(host.querySelector('[data-testid="cpo-panel"]'))).toBe(shown);
    unmount();
  });
