import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import OperationsOrderPage, { resolveReturnTo } from './OperationsOrderPage';

jest.mock('react-router-dom', () => {
  const { TextDecoder, TextEncoder } = jest.requireActual('util');
  Object.assign(global, { TextDecoder, TextEncoder });
  return jest.requireActual('react-router');
});
jest.mock('../context/AuthContext', () => ({ useAuth: () => ({ user: { id: 1, role: 'operations_manager' } }) }));
jest.mock('../context/LangContext', () => ({ useLang: () => ({ lang: 'en', isRTL: false }) }));
jest.mock('../repositories/coreRepository', () => ({ __esModule: true, default: { operations: { getOrderById: jest.fn() } } }));
jest.mock('../components/operations/Tasks/OperationsOrderPageView', () => ({ __esModule: true, default: () => <div /> }));

global.IS_REACT_ACT_ENVIRONMENT = true;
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
