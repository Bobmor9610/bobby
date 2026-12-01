import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { MemoryRouter, Route, Routes, useLocation, useNavigate } from 'react-router-dom';
import DashboardCategoryOrders from './DashboardCategoryOrders';
import coreRepository from '../../../repositories/coreRepository';
import { readCategoryFilter } from '../../../utils/operationsDashboard';

jest.mock('react-router-dom', () => {
  const { TextDecoder, TextEncoder } = jest.requireActual('util');
  Object.assign(global, { TextDecoder, TextEncoder });
  return jest.requireActual('react-router');
});
jest.mock('../../../context/AuthContext', () => ({ useAuth: () => ({ user: { id: 1, role: 'operations_manager' } }) }));

global.IS_REACT_ACT_ENVIRONMENT = true;

const labels = { loadFailed: 'Failed', retry: 'Retry', loading: 'Loading', empty: 'No orders match these filters.', open: 'Open order', previous: 'Previous', next: 'Next', pagination: 'Pages' };
let host;
let root;
const flush = async () => { for (let turn = 0; turn < 12; turn += 1) await Promise.resolve(); };
const byTestId = (id) => host.querySelector(`[data-testid="${id}"]`);

function ListRoute() {
  const location = useLocation();
  return (
    <>
      <DashboardCategoryOrders basePath="/operations-manager" filter={readCategoryFilter(location.search)} labels={labels} lang="en" onOpenOrder={() => {}} />
      <pre data-testid="url">{`${location.pathname}${location.search}`}</pre>
    </>
  );
}
function Dashboard() {
  const location = useLocation();
  const navigate = useNavigate();
  return <pre data-testid="dashboard" onClick={() => navigate(-1)}>{`${location.pathname}${location.search}${location.hash}`}</pre>;
}

async function render(search, state) {
  await act(async () => {
    root.render(
      <MemoryRouter initialEntries={[{ pathname: '/operations-manager/orders', search, state }]}>
        <Routes>
          <Route path="/operations-manager/orders" element={<ListRoute />} />
          <Route path="/operations-manager" element={<Dashboard />} />
        </Routes>
      </MemoryRouter>
    );
    await flush();
  });
}

const click = async (element) => {
  await act(async () => {
    element.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, button: 0 }));
    await flush();
  });
};

const pageOf = (count, total, hasMore = false) => ({
  orders: Array.from({ length: count }, (_, index) => ({ id: index + 1, status: 'pending', city: 'Riyadh', scheduledDate: '2026-12-01' })),
  total,
  hasMore,
  category: { key: 'forgotten', date: '2026-12-01', asOf: '2026-12-01T15:00:00.000Z', truncated: false },
});

beforeEach(() => {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  jest.spyOn(coreRepository.operations, 'listTaskPage').mockResolvedValue(pageOf(3, 3));
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
  jest.restoreAllMocks();
});

const SEARCH = '?category=forgotten&date=2026-12-01&asOf=2026-12-01T15%3A00%3A00.000Z';
const STATE = {
  from: 'operations-dashboard',
  returnTo: '/operations-manager?date=2026-11-30&queue=all&window=30#ops-focus-counter-forgotten',
  expected: { category: 'forgotten', date: '2026-12-01', team: null, hour: null, count: 4 },
};

test('back to the dashboard restores its date, queue, trend window and focus', async () => {
  await render(SEARCH, STATE);
  expect(byTestId('category-back').getAttribute('href')).toBe(STATE.returnTo);
  await click(byTestId('category-back'));
  expect(byTestId('dashboard').textContent).toBe(STATE.returnTo);
});

test('without a safe return target the back link opens the dashboard home', async () => {
  await render(SEARCH, { ...STATE, returnTo: 'https://evil.example/' });
  expect(byTestId('category-back').getAttribute('href')).toBe('/operations-manager');
});

test('a list total different from the clicked number is explained', async () => {
  await render(SEARCH, STATE);
  expect(byTestId('category-total').textContent).toContain('3 orders');
  expect(byTestId('category-drift').textContent).toBe('Orders changed since the read: it was 4 and is now 3.');
});

test('no explanation when the total matches, or when the clicked number was for another list', async () => {
  coreRepository.operations.listTaskPage.mockResolvedValue(pageOf(4, 4));
  await render(SEARCH, STATE);
  expect(byTestId('category-drift')).toBeNull();
  act(() => root.unmount());
  root = createRoot(host);
  coreRepository.operations.listTaskPage.mockResolvedValue(pageOf(3, 3));
  await render(SEARCH, { ...STATE, expected: { ...STATE.expected, team: '10' } });
  expect(byTestId('category-drift')).toBeNull();
});

test('the page is kept in the URL and each page is read once', async () => {
  coreRepository.operations.listTaskPage.mockResolvedValue(pageOf(50, 120, true));
  await render(`${SEARCH}&page=2`, STATE);
  expect(coreRepository.operations.listTaskPage).toHaveBeenCalledTimes(1);
  expect(coreRepository.operations.listTaskPage.mock.calls[0][0]).toMatchObject({ category: 'forgotten', page: 2, pageSize: 50 });
  const next = Array.from(host.querySelectorAll('button')).find((button) => button.textContent.includes('Next'));
  await click(next);
  expect(byTestId('url').textContent).toContain('page=3');
  expect(coreRepository.operations.listTaskPage).toHaveBeenCalledTimes(2);
  expect(coreRepository.operations.listTaskPage.mock.calls[1][0].page).toBe(3);
  // The router state (return target, clicked number) survives paging.
  expect(byTestId('category-back').getAttribute('href')).toBe(STATE.returnTo);
  const previous = Array.from(host.querySelectorAll('button')).find((button) => button.textContent.includes('Previous'));
  await click(previous);
  await click(Array.from(host.querySelectorAll('button')).find((button) => button.textContent.includes('Previous')));
  expect(byTestId('url').textContent).not.toContain('page=');
  expect(coreRepository.operations.listTaskPage).toHaveBeenCalledTimes(4);
});
