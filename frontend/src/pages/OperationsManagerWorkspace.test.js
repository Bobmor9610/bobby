import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import OperationsManagerWorkspace, { settleDashboardMutation } from './OperationsManagerWorkspace';
import coreRepository from '../repositories/coreRepository';

jest.mock('../context/AuthContext', () => ({
  useAuth: () => ({ user: { id: 1, role: 'operations_manager' } }),
}));

jest.mock('../context/LangContext', () => ({
  useLang: () => ({ lang: 'en', isRTL: false }),
}));

let mockPathname = '/operations';
let mockSearch = '';
const mockNavigate = jest.fn();

jest.mock('react-router-dom', () => ({
  Link: ({ children, ...props }) => <a {...props}>{children}</a>,
  useLocation: () => ({ hash: '', pathname: mockPathname, search: mockSearch }),
  useNavigate: () => mockNavigate,
}));

const analytics = {
  totals: { orders: 7, devices: 9, completed: 3, canceled: 1, unassigned: 2, slaRisk: 4 },
  byStatus: [{ status: 'pending', count: 4 }, { status: 'completed', count: 3 }],
  byDate: [{ date: '2026-08-09', total: 7, actionable: 4, historical: 3, canceled: 1 }],
  byTechnician: [{ technicianId: 5, technicianName: 'Mona', count: 3 }],
  byArea: [{ area: 'Riyadh', count: 7 }],
  updatedAt: '2026-08-09T10:00:00.000Z',
};

const page = {
  orders: [{
    id: 41,
    city: 'Riyadh',
    customerName: 'Bounded customer',
    phone: '0500000000',
    scheduledDate: '2026-08-09',
    status: 'pending',
  }],
  hasMore: false,
  nextCursor: null,
};

let host;
let root;

const flush = async () => {
  for (let turn = 0; turn < 12; turn += 1) await Promise.resolve();
};

beforeAll(() => {
  window.IS_REACT_ACT_ENVIRONMENT = true;
  Object.defineProperty(window, 'matchMedia', {
    configurable: true,
    value: () => ({
      addEventListener: jest.fn(),
      matches: false,
      removeEventListener: jest.fn(),
    }),
  });
  window.IntersectionObserver = class IntersectionObserver {
    constructor(callback) { this.callback = callback; }
    disconnect() {}
    observe(target) { this.callback([{ isIntersecting: false, target }]); }
    unobserve() {}
  };
});

beforeEach(() => {
  mockPathname = '/operations';
  mockSearch = '';
  mockNavigate.mockClear();
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  jest.spyOn(coreRepository.operations, 'getAnalytics').mockResolvedValue(analytics);
  jest.spyOn(coreRepository.operations, 'listTaskPage').mockResolvedValue(page);
  jest.spyOn(coreRepository.operations, 'getDashboard').mockResolvedValue({ orders: [], technicians: [] });
  jest.spyOn(coreRepository.operations, 'getAssignmentReview').mockResolvedValue({ orders: [] });
  jest.spyOn(coreRepository.operations, 'getReferenceData').mockResolvedValue({ technicians: [], areas: [] });
  jest.spyOn(coreRepository.operations, 'listOpenReturns').mockResolvedValue([]);
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
  jest.restoreAllMocks();
});

test('dashboard reads aggregate analytics and one bounded task page only', async () => {
  await act(async () => {
    root.render(<OperationsManagerWorkspace />);
    await flush();
  });

  expect(coreRepository.operations.getAnalytics).toHaveBeenCalledTimes(1);
  const analyticsRange = coreRepository.operations.getAnalytics.mock.calls[0][0];
  expect(analyticsRange.dateFrom).toBe(analyticsRange.dateTo);
  expect(coreRepository.operations.listTaskPage).toHaveBeenCalledTimes(1);
  expect(coreRepository.operations.listTaskPage.mock.calls[0][0]).toMatchObject({
    includeTotal: false,
    pageSize: 50,
  });
  expect(coreRepository.operations.getDashboard).not.toHaveBeenCalled();
  expect(coreRepository.operations.getAssignmentReview).not.toHaveBeenCalled();
  expect(coreRepository.operations.listOpenReturns).not.toHaveBeenCalled();
  expect(coreRepository.operations.getReferenceData).not.toHaveBeenCalled();
  expect(host.textContent).toContain('Bounded customer');
  expect(host.textContent).toContain('7');
});

test('customer-service orders route is server-filtered to manual intake and keeps source filters available', async () => {
  mockPathname = '/operations-manager/customer-service-orders';

  await act(async () => {
    root.render(<OperationsManagerWorkspace />);
    await flush();
  });

  expect(coreRepository.operations.listTaskPage).toHaveBeenCalledTimes(1);
  expect(coreRepository.operations.listTaskPage.mock.calls[0][0]).toMatchObject({
    importMethods: 'manual',
    includeTotal: false,
    pageSize: 50,
  });
  expect(host.textContent).toContain('Customer service orders');
  expect(host.textContent).toContain('Order source');
  expect(coreRepository.operations.getAnalytics).not.toHaveBeenCalled();
});

test('switching from all orders resets the list into the customer-service intake scope', async () => {
  mockPathname = '/operations-manager/orders';
  await act(async () => {
    root.render(<OperationsManagerWorkspace testPath={mockPathname} />);
    await flush();
  });
  expect(coreRepository.operations.listTaskPage.mock.calls.at(-1)[0].importMethods).toBeUndefined();

  mockPathname = '/operations-manager/customer-service-orders';
  await act(async () => {
    root.render(<OperationsManagerWorkspace testPath={mockPathname} />);
    await flush();
  });

  expect(host.textContent).toContain('Customer service orders');
  const exportExcel = Array.from(host.querySelectorAll('button'))
    .find((button) => button.textContent.includes('Export Excel'));
  expect(exportExcel).toBeTruthy();
  await act(async () => {
    exportExcel.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    await flush();
  });
  expect(coreRepository.operations.listTaskPage.mock.calls.at(-1)[0]).toMatchObject({
    importMethods: 'manual',
    pageSize: 50,
  });
});

test('aggregate dashboard omits duplicate summaries and applies critical metric as a server filter', async () => {
  await act(async () => {
    root.render(<OperationsManagerWorkspace />);
    await flush();
  });

  expect(host.querySelector('.operations-summary-grid')).toBeNull();
  expect(host.querySelector('.ops-pulse-panel')).toBeNull();
  expect(host.querySelector('.ops-mobile-quick-panel')).toBeNull();
  expect(host.querySelector('.ops-bi-critical')).toBeNull();
  expect(host.querySelector('.ops-activity-log-panel')).toBeNull();

  const critical = Array.from(host.querySelectorAll('button')).find((button) => button.textContent.includes('Critical orders'));
  expect(critical).toBeTruthy();
  const callsBeforeCritical = coreRepository.operations.listTaskPage.mock.calls.length;
  await act(async () => {
    critical.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    await flush();
  });
  expect(coreRepository.operations.listTaskPage).toHaveBeenCalledTimes(callsBeforeCritical + 1);
  expect(coreRepository.operations.listTaskPage.mock.calls.at(-1)[0]).toMatchObject({ slaRisk: true, pageSize: 50 });
});

test.each(['replace', 'refetch'])('settles a %s mutation locally and invalidates analytics once', async (classification) => {
  const invalidateAnalytics = jest.fn();
  const getOrderById = jest.fn();
  const retryTask = jest.fn();
  const applyTaskMutation = jest.fn(() => classification);

  await expect(settleDashboardMutation({
    after: { id: 41, status: 'pending' },
    applyTaskMutation,
    before: { id: 41, status: 'scheduled' },
    getOrderById,
    invalidateAnalytics,
    retryTask,
  })).resolves.toBe(classification);

  expect(getOrderById).not.toHaveBeenCalled();
  expect(retryTask).not.toHaveBeenCalled();
  expect(invalidateAnalytics).toHaveBeenCalledTimes(1);
});

test('reconciles an uncertain mutation by one order before any page retry', async () => {
  const reconciled = { id: 41, status: 'completed', scheduledDate: '2026-08-09' };
  const applyTaskMutation = jest.fn()
    .mockReturnValueOnce('uncertain')
    .mockReturnValueOnce('refetch');
  const getOrderById = jest.fn().mockResolvedValue(reconciled);
  const invalidateAnalytics = jest.fn();
  const retryTask = jest.fn();

  await expect(settleDashboardMutation({
    after: { id: 41 },
    applyTaskMutation,
    before: { id: 41 },
    getOrderById,
    invalidateAnalytics,
    retryTask,
  })).resolves.toBe('refetch');

  expect(getOrderById).toHaveBeenCalledWith(41);
  expect(applyTaskMutation).toHaveBeenNthCalledWith(2, { id: 41 }, reconciled);
  expect(retryTask).not.toHaveBeenCalled();
  expect(invalidateAnalytics).toHaveBeenCalledTimes(1);
});

test('retries the page only after single-order reconciliation remains uncertain', async () => {
  const events = [];
  const applyTaskMutation = jest.fn(() => 'uncertain');
  const getOrderById = jest.fn(async () => {
    events.push('single-order');
    return { id: 41 };
  });
  const retryTask = jest.fn(async () => { events.push('page-retry'); });
  const invalidateAnalytics = jest.fn(() => events.push('analytics'));

  await settleDashboardMutation({
    after: { id: 41 },
    applyTaskMutation,
    before: { id: 41 },
    getOrderById,
    invalidateAnalytics,
    retryTask,
  });

  expect(events).toEqual(['single-order', 'page-retry', 'analytics']);
  expect(getOrderById).toHaveBeenCalledTimes(1);
  expect(retryTask).toHaveBeenCalledTimes(1);
  expect(invalidateAnalytics).toHaveBeenCalledTimes(1);
});


async function openDirtyAssignmentPolicy() {
  window.HTMLElement.prototype.scrollIntoView = jest.fn();
  mockPathname = '/operations-manager/assignments';
  mockSearch = '?tab=policies';
  jest.spyOn(coreRepository.operations, 'listOrdersForDate').mockResolvedValue({ orders: [] });
  jest.spyOn(coreRepository.operations, 'getAssignmentPolicies').mockResolvedValue({
    version: 0, policies: [], managerLimits: [], managers: [], cities: [],
    capacity: { loads: [], incompleteCount: 0 }, engine: { httpEnabled: false, writesEnabled: false },
  });
  jest.spyOn(coreRepository.operations, 'getAssignmentSettings').mockResolvedValue({ assignmentSettings: {} });
  await act(async () => { root.render(<OperationsManagerWorkspace />); await flush(); });
  const add = Array.from(host.querySelectorAll('button')).find(button => button.textContent.includes('New policy'));
  await act(async () => { add.click(); await flush(); });
  const reason = host.querySelector('textarea');
  await act(async () => {
    Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, 'value').set.call(reason, 'Keep this draft');
    reason.dispatchEvent(new Event('change', { bubbles: true }));
    await flush();
  });
}

test('assignment tab navigation confirms before discarding a dirty policy', async () => {
  await openDirtyAssignmentPolicy();
  const confirm = jest.spyOn(window, 'confirm').mockReturnValue(false);
  const settings = Array.from(host.querySelectorAll('[role="tab"]')).find(tab => tab.textContent.includes('Engine settings'));
  await act(async () => { settings.click(); await flush(); });
  expect(confirm).toHaveBeenCalledWith('You have unsaved changes. Discard them?');
  expect(mockNavigate).not.toHaveBeenCalled();
  expect(host.querySelector('textarea').value).toBe('Keep this draft');
  confirm.mockReturnValue(true);
  await act(async () => { settings.click(); await flush(); });
  expect(mockNavigate).toHaveBeenCalledWith({ pathname: mockPathname, search: '?tab=settings' });
});

test.each([false, true])('viewport refresh keeps the assignment editor mounted after initial workspace failure=%s', async (initialFailure) => {
  const previousMatchMedia = window.matchMedia;
  let viewportListener;
  const media = { matches: false, addEventListener: (_type, listener) => { viewportListener = listener; }, removeEventListener: jest.fn() };
  Object.defineProperty(window, 'matchMedia', { configurable: true, value: () => media });
  try {
    if (initialFailure) coreRepository.operations.getReferenceData.mockRejectedValueOnce(new Error('Reference read unavailable'));
    await openDirtyAssignmentPolicy();
    let finishReference;
    coreRepository.operations.getReferenceData.mockImplementationOnce(() => new Promise(resolve => { finishReference = resolve; }));
    await act(async () => { media.matches = true; viewportListener(); await flush(); });
    expect(host.querySelector('textarea')?.value).toBe('Keep this draft');
    await act(async () => { finishReference({ technicians: [], areas: [] }); await flush(); });
    expect(host.querySelector('textarea')?.value).toBe('Keep this draft');
  } finally {
    Object.defineProperty(window, 'matchMedia', { configurable: true, value: previousMatchMedia });
  }
});

test('dashboard manual assignment collects an audit reason before saving', async () => {
  mockPathname = '/operations-manager/assignments';
  const order = { id: 41, city: 'Riyadh', customerName: 'Manual assignment customer', requestNumber: 'SO-41', status: 'pending', acCount: 1 };
  const technician = { id: 5, name: 'Riyadh manager', assignmentEligible: true, teamRole: 'manager', coverageKeys: ['riyadh'] };
  coreRepository.operations.getDashboard.mockResolvedValue({ orders: [order], technicians: [technician] });
  coreRepository.operations.listTaskPage.mockResolvedValue({ ...page, orders: [order] });
  coreRepository.operations.getReferenceData.mockResolvedValue({ technicians: [technician], areas: [] });
  coreRepository.operations.getAssignmentReview.mockResolvedValue({ orders: [order] });
  jest.spyOn(coreRepository.operations, 'listOrdersForDate').mockResolvedValue({ orders: [order] });
  jest.spyOn(coreRepository.operations, 'getAssignmentSettings').mockResolvedValue({ assignmentSettings: {} });
  const update = jest.spyOn(coreRepository.orders, 'update').mockResolvedValue({ order: { ...order, technicianId: '5', technicianName: technician.name } });
  await act(async () => { root.render(<OperationsManagerWorkspace />); await flush(); });
  const select = Array.from(host.querySelectorAll('select')).find(element => Array.from(element.options).some(option => option.textContent === 'Riyadh manager'));
  expect(select).toBeTruthy();
  act(() => {
    Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(select, '5');
    select.dispatchEvent(new Event('change', { bubbles: true }));
  });
  expect(update).not.toHaveBeenCalled();
  const dialog = host.querySelector('[role="dialog"]');
  expect(dialog).toBeTruthy();
  const reason = dialog.querySelector('select');
  expect(dialog.querySelector('textarea')).toBeNull();
  act(() => {
    Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(reason, 'موازنة الأحمال بين فرق العمل');
    reason.dispatchEvent(new Event('change', { bubbles: true }));
  });
  await act(async () => { dialog.querySelector('.btn-primary').click(); await flush(); });
  expect(update).toHaveBeenCalledWith(41, { technicianId: '5', assignmentReason: 'موازنة الأحمال بين فرق العمل' }, expect.any(Object));

});
