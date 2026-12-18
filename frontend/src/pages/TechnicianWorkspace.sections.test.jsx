import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { MemoryRouter, Route, Routes, useLocation, useNavigate } from 'react-router-dom';
import coreRepository from '../repositories/coreRepository';
import TechnicianWorkspace from './TechnicianWorkspace';

// CRA's Jest cannot resolve react-router-dom v7's `react-router/dom` export;
// the router APIs used here are re-exported unchanged by react-router.
jest.mock('react-router-dom', () => {
  const { TextDecoder, TextEncoder } = jest.requireActual('util');
  Object.assign(global, { TextDecoder, TextEncoder });
  return jest.requireActual('react-router');
});

let mockUser = null;
let mockLang = 'ar';

jest.mock('../context/AuthContext', () => ({ useAuth: () => ({ user: mockUser }) }));
jest.mock('../context/LangContext', () => ({ useLang: () => ({ lang: mockLang, isRTL: mockLang === 'ar', t: (key) => key }) }));
jest.mock('react-hot-toast', () => ({ __esModule: true, default: { success: jest.fn(), error: jest.fn() } }));
// Pin the system's operational day so ranges are deterministic.
jest.mock('../utils/internalOrders', () => ({
  ...jest.requireActual('../utils/internalOrders'),
  getOperationalDate: () => '2026-11-03',
}));
jest.mock('../components/OrderInternalChatPanel', () => () => null);
jest.mock('../components/OrderWhatsAppChatPanel', () => () => null);
jest.mock('./TechnicianTeamManagement', () => () => <div data-testid="team-management" />);
jest.mock('./TechnicianManagerProjects', () => () => <div data-testid="manager-projects" />);
jest.mock('./TechnicianProjectTasks', () => () => <div data-testid="project-tasks" />);
jest.mock('../components/copper/TechnicianCopperSection', () => () => <div data-testid="copper-section" />);
jest.mock('../repositories/coreRepository', () => ({
  __esModule: true,
  default: {
    technicians: { listOrders: jest.fn(), getWorkspaceSummary: jest.fn(), getOrderById: jest.fn() },
    complaints: { listAssignedToManager: jest.fn() },
  },
}));

global.IS_REACT_ACT_ENVIRONMENT = true;

const OPERATIONAL_DATE = '2026-11-03';
const manager = { id: 7, name: 'مدير الرياض', teamRole: 'manager', managerTechnicianId: null, coverageKeys: [] };
const member = { id: 8, name: 'فني الرياض', teamRole: 'member', managerTechnicianId: 7, coverageKeys: [] };
const summary = {
  activeOrders: 12, todayOrders: 3, todayDevices: 5, tomorrowOrders: 2, weekOrders: 9,
  followUpOrders: 1, openReturns: 0, completedOrders: 4, warehouseNotReceived: 2, pendingDistribution: 1,
};
const order = (id, overrides = {}) => ({
  id, soId: `SO-${id}`, status: 'scheduled', customerName: `عميل ${id}`, phone: '0500000000', city: 'Riyadh', acCount: 1, ...overrides,
});

let historyNavigate = null;

function LocationProbe() {
  const location = useLocation();
  historyNavigate = useNavigate();
  return <output data-testid="location">{`${location.pathname}${location.search}`}</output>;
}

const flush = () => act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });

async function renderAt(entry) {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  await act(async () => {
    root.render(
      <MemoryRouter initialEntries={[entry]}>
        <Routes>
          <Route path="/technician" element={<TechnicianWorkspace />} />
          <Route path="/technician/orders/:orderId" element={<TechnicianWorkspace />} />
          <Route path="/technician/project-tasks" element={<TechnicianWorkspace forcedViewKey="project-tasks" />} />
          <Route path="/technician/:viewKey" element={<TechnicianWorkspace />} />
        </Routes>
        <LocationProbe />
      </MemoryRouter>
    );
  });
  await flush();
  return {
    container,
    location: () => container.querySelector('[data-testid="location"]').textContent,
    heading: () => container.querySelector('.technician-page-header h1')?.textContent,
    activeTab: () => container.querySelector('.technician-section-nav button.active span')?.textContent,
    click: async (element) => { await act(async () => { element.dispatchEvent(new MouseEvent('click', { bubbles: true })); }); await flush(); },
    search: async (value) => {
      const input = container.querySelector('.technician-global-search input');
      await act(async () => {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, value);
        input.dispatchEvent(new Event('input', { bubbles: true }));
      });
      await act(async () => container.querySelector('.technician-global-search form').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })));
      await flush();
    },
    browserBack: async () => { await act(async () => { historyNavigate(-1); }); await flush(); },
    unmount: () => act(() => root.unmount()),
  };
}

// The workspace also polls the closure queue; read the section list request.
const lastListParams = () => coreRepository.technicians.listOrders.mock.calls.map(([params]) => params).filter((params) => params.workQueue !== 'closure').at(-1);

describe('technician workspace sections', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockLang = 'ar';
    window.innerWidth = 1280;
    coreRepository.technicians.getWorkspaceSummary.mockResolvedValue(summary);
    coreRepository.complaints.listAssignedToManager.mockResolvedValue([]);
  });

  afterEach(() => {
    document.body.innerHTML = '';
  });

  const useManager = (orders = [order(1, { technicianId: 7, technicianName: manager.name }), order(2, { technicianId: null })]) => {
    mockUser = { role: 'technician', technician: manager };
    coreRepository.technicians.listOrders.mockResolvedValue({
      technician: manager, isRegionalLead: true, teamTechnicians: [member], orders, pagination: { page: 1, hasMore: false },
    });
  };
  const useMember = (orders = [order(3, { technicianId: 8 })]) => {
    mockUser = { role: 'technician', technician: member };
    coreRepository.technicians.listOrders.mockResolvedValue({
      technician: member, isRegionalLead: false, teamTechnicians: [], orders, pagination: { page: 1, hasMore: false },
    });
  };

  test('shows the operations board only on the overview', async () => {
    useManager();
    const view = await renderAt('/technician');
    expect(view.heading()).toBe('لوحة التشغيل');
    expect(view.activeTab()).toBe('لوحة التشغيل');
    expect(view.container.querySelector('[data-testid="technician-operations-board"]')).not.toBeNull();
    expect(view.container.querySelector('[data-testid="technician-scope-insights"]')).toBeNull();
    await view.unmount();
  });

  test.each([
    ['/technician?scope=today', 'مهام اليوم', OPERATIONAL_DATE, OPERATIONAL_DATE],
    ['/technician?scope=tomorrow', 'مهام الغد', '2026-11-04', '2026-11-04'],
    ['/technician?scope=week', 'مهام الأسبوع', OPERATIONAL_DATE, '2026-11-09'],
  ])('%s has its own heading, active tab, range and server-side date scope without the board', async (entry, title, dateFrom, dateTo) => {
    useManager();
    const view = await renderAt(entry);
    expect(view.heading()).toBe(title);
    expect(view.activeTab()).toBe(title);
    expect(view.container.querySelector('[data-testid="technician-operations-board"]')).toBeNull();
    expect(view.container.querySelector('[data-testid="technician-scope-insights"]')).not.toBeNull();
    expect(view.container.querySelector('[data-testid="technician-scope-range"]').textContent).toContain(dateFrom);
    expect(lastListParams()).toEqual(expect.objectContaining({ dateFrom, dateTo, operationalDate: OPERATIONAL_DATE }));
    await view.unmount();
  });

  test('a chosen day stays on the day page with that date', async () => {
    useMember();
    const view = await renderAt('/technician?scope=custom&date=2026-11-07');
    expect(view.heading()).toBe('مهام يوم محدد');
    expect(view.activeTab()).toBe('مهام اليوم');
    expect(lastListParams()).toEqual(expect.objectContaining({ dateFrom: '2026-11-07', dateTo: '2026-11-07' }));
    expect(view.container.querySelector('.technician-day-picker input').value).toBe('2026-11-07');
    await view.unmount();
  });

  test('legacy dated paths redirect to the canonical scope page', async () => {
    useMember();
    const view = await renderAt('/technician/tomorrow');
    expect(view.location()).toBe('/technician?scope=tomorrow');
    expect(view.heading()).toBe('مهام الغد');
    await view.unmount();
  });

  test('manager sees team load and distribution; technician sees neither', async () => {
    useManager();
    const managerView = await renderAt('/technician?scope=today');
    expect(managerView.container.querySelector('.technician-team-load')).not.toBeNull();
    expect(managerView.container.textContent).toContain('بانتظار التوزيع');
    expect(managerView.container.textContent).toContain('SO ID: SO-1');
    await managerView.unmount();

    useMember();
    const memberView = await renderAt('/technician?scope=today');
    expect(memberView.container.querySelector('.technician-team-load')).toBeNull();
    expect(memberView.container.textContent).not.toContain('بانتظار التوزيع');
    expect(memberView.container.textContent).toContain('SO ID: SO-3');
    await memberView.unmount();
  });

  test('direct manager routes stay protected for an ordinary technician and vice versa', async () => {
    useMember();
    const memberView = await renderAt('/technician/team');
    expect(memberView.container.querySelector('[data-testid="team-management"]')).toBeNull();
    expect(memberView.container.querySelector('[role="alert"]').textContent).toContain('لا يملك صلاحية');
    expect(memberView.container.querySelector('[data-testid="technician-operations-board"]')).toBeNull();
    await memberView.unmount();

    useManager();
    const managerView = await renderAt('/technician/project-tasks');
    expect(managerView.container.querySelector('[data-testid="project-tasks"]')).toBeNull();
    expect(managerView.container.querySelector('[role="alert"]')).not.toBeNull();
    await managerView.unmount();

    const teamView = await renderAt('/technician/team');
    expect(teamView.container.querySelector('[data-testid="team-management"]')).not.toBeNull();
    expect(teamView.activeTab()).toBe('فرق التركيب');
    await teamView.unmount();
  });

  test('filters applied in one section do not leak into the next', async () => {
    useManager();
    const view = await renderAt('/technician');
    const pendingTile = Array.from(view.container.querySelectorAll('.technician-board-tile')).find((tile) => tile.textContent.includes('بانتظار التوزيع'));
    await view.click(pendingTile);
    expect(lastListParams()).toEqual(expect.objectContaining({ assignmentState: 'pending_distribution' }));

    const tomorrowTab = Array.from(view.container.querySelectorAll('.technician-section-nav button')).find((tab) => tab.textContent.includes('مهام الغد'));
    await view.click(tomorrowTab);
    expect(view.location()).toBe('/technician?scope=tomorrow');
    expect(lastListParams().assignmentState).toBeUndefined();
    await view.unmount();
  });

  test('tomorrow never displays today orders while its request is pending or failed, and retry recovers', async () => {
    useManager([order(701, { taskDate: OPERATIONAL_DATE, technicianId: 7 })]);
    const view = await renderAt('/technician?scope=today');
    expect(view.container.textContent).toContain('SO-701');
    let rejectTomorrow;
    coreRepository.technicians.listOrders.mockImplementation((params) => params.dateFrom === '2026-11-04'
      ? new Promise((_resolve, reject) => { rejectTomorrow = reject; })
      : Promise.resolve({ technician: manager, isRegionalLead: true, orders: [], pagination: { page: 1, hasMore: false } }));
    try {
      const tab = Array.from(view.container.querySelectorAll('.technician-section-nav button')).find((item) => item.textContent.includes('مهام الغد'));
      await view.click(tab);
      expect(view.location()).toBe('/technician?scope=tomorrow');
      expect(view.container.textContent).not.toContain('SO-701');
      await act(async () => rejectTomorrow(new Error('tomorrow unavailable')));
      expect(view.container.textContent).not.toContain('SO-701');
      coreRepository.technicians.listOrders.mockResolvedValue({ technician: manager, isRegionalLead: true,
        orders: [order(702, { taskDate: '2026-11-04', technicianId: 7 })], pagination: { page: 1, hasMore: false } });
      const retry = Array.from(view.container.querySelectorAll('button')).find((item) => item.textContent.includes('إعادة المحاولة'));
      await view.click(retry);
      expect(view.heading()).toBe('مهام الغد');
      expect(view.container.textContent).toContain('SO-702');
      expect(view.container.textContent).not.toContain('SO-701');
    } finally { view.unmount(); }
  });

  test('equivalent query-string ordering keeps the current scope results', async () => {
    useManager([order(703, { taskDate: OPERATIONAL_DATE, technicianId: 7 })]);
    const view = await renderAt('/technician?scope=today');
    try {
      await act(async () => historyNavigate('/technician?technicianId=&scope=today'));
      await flush();
      expect(view.heading()).toBe('مهام اليوم');
      expect(view.container.textContent).toContain('SO-703');
    } finally { view.unmount(); }
  });

  test('on a phone, opening an order and going back returns to its section with its filters', async () => {
    window.innerWidth = 390;
    useManager();
    const view = await renderAt('/technician?scope=tomorrow');
    const memberLoad = Array.from(view.container.querySelectorAll('.technician-team-load button')).find((button) => button.textContent.includes(manager.name));
    await view.click(memberLoad);
    expect(lastListParams()).toEqual(expect.objectContaining({ technicianIds: '7' }));

    coreRepository.technicians.getOrderById.mockResolvedValue(order(1, { technicianId: 7 }));
    await view.click(view.container.querySelector('.technician-order-open'));
    expect(view.location()).toBe('/technician/orders/1');

    const back = Array.from(view.container.querySelectorAll('button')).find((button) => button.textContent.includes('العودة للمهام'));
    await view.click(back);
    expect(view.location()).toBe('/technician?scope=tomorrow');
    expect(view.heading()).toBe('مهام الغد');
    expect(lastListParams()).toEqual(expect.objectContaining({ technicianIds: '7', dateFrom: '2026-11-04' }));
    await view.unmount();
  });

  test('the browser Back button also restores the section filters', async () => {
    window.innerWidth = 390;
    useManager();
    const view = await renderAt('/technician?scope=today');
    const managerLoad = Array.from(view.container.querySelectorAll('.technician-team-load button')).find((button) => button.textContent.includes(manager.name));
    await view.click(managerLoad);
    coreRepository.technicians.getOrderById.mockResolvedValue(order(1, { technicianId: 7 }));
    await view.click(view.container.querySelector('.technician-order-open'));
    expect(view.location()).toBe('/technician/orders/1');

    await view.browserBack();
    expect(view.location()).toBe('/technician?scope=today');
    expect(view.heading()).toBe('مهام اليوم');
    expect(lastListParams()).toEqual(expect.objectContaining({ technicianIds: '7', dateFrom: OPERATIONAL_DATE }));
    await view.unmount();
  });

  test('clearing global search restores the custom date from its URL', async () => {
    useMember();
    const view = await renderAt('/technician?scope=custom&date=2026-11-07');
    await view.search('SO-3');
    expect(lastListParams().search).toBe('SO-3');
    await view.click(view.container.querySelector('.technician-global-search .btn-light'));
    expect(lastListParams()).toEqual(expect.objectContaining({ dateFrom: '2026-11-07', dateTo: '2026-11-07' }));
    expect(lastListParams().search).toBeUndefined();
    expect(view.container.querySelector('.technician-day-picker input').value).toBe('2026-11-07');
    await view.unmount();
  });

  test('mobile global search survives opening a completed result and browser Back, then resets on another tab', async () => {
    window.innerWidth = 390;
    const completed = order(15, { status: 'completed', technicianId: 7, taskDate: '2026-10-01' });
    useManager([completed]);
    const view = await renderAt('/technician?scope=tomorrow');
    await view.search('SO-15');
    expect(lastListParams().search).toBe('SO-15');
    expect(view.container.querySelector('.technician-order-open')).not.toBeNull();
    coreRepository.technicians.getOrderById.mockResolvedValue(completed);
    await view.click(view.container.querySelector('.technician-order-open'));
    expect(view.location()).toBe('/technician/orders/15');
    await view.browserBack();
    expect(view.location()).toBe('/technician?scope=tomorrow');
    expect(view.container.querySelector('.technician-global-search input').value).toBe('SO-15');
    expect(lastListParams().search).toBe('SO-15');
    expect(view.container.querySelector('.technician-order-open')).not.toBeNull();
    expect(view.container.querySelector('[data-testid="technician-scope-insights"]')).toBeNull();
    const todayTab = Array.from(view.container.querySelectorAll('.technician-section-nav button')).find((tab) => tab.textContent.includes('مهام اليوم'));
    await view.click(todayTab);
    expect(lastListParams().search).toBeUndefined();
    expect(view.container.querySelector('.technician-global-search input').value).toBe('');
    expect(view.container.querySelector('[data-testid="technician-scope-insights"]')).not.toBeNull();
    await view.unmount();
  });

  test('the copper section is mounted on the order detail only for the technician role', async () => {
    useMember();
    coreRepository.technicians.getOrderById.mockResolvedValue(order(3, { technicianId: 8, providerId: 'zamil' }));
    const tech = await renderAt('/technician/orders/3');
    expect(tech.container.querySelector('[data-testid="copper-section"]')).not.toBeNull();
    await tech.unmount();
    document.body.innerHTML = '';
    mockUser = { role: 'operations_manager', technician: member };
    const other = await renderAt('/technician/orders/3');
    expect(other.container.querySelector('.task-detail-stack')).not.toBeNull();
    expect(other.container.querySelector('[data-testid="copper-section"]')).toBeNull();
    await other.unmount();
  });

  test('pending distribution counts manager assignments rather than null assignments', async () => {
    useManager([order(1, { technicianId: 7 }), order(2, { technicianId: 7 }), order(3, { technicianId: null })]);
    const view = await renderAt('/technician?scope=today');
    const pending = Array.from(view.container.querySelectorAll('.technician-scope-stats > div')).find((stat) => stat.textContent.includes('بانتظار التوزيع'));
    expect(pending.querySelector('dd').textContent).toBe('2');
    await view.unmount();
  });

  test('a singular technician URL filter narrows partial counts and switches exclusively to plural selection', async () => {
    useManager([order(2, { technicianId: 8, technicianName: member.name })]);
    coreRepository.technicians.listOrders.mockResolvedValue({
      technician: manager, isRegionalLead: true, teamTechnicians: [member],
      orders: [order(2, { technicianId: 8 })], pagination: { page: 1, hasMore: true },
    });
    const view = await renderAt('/technician?scope=tomorrow&technicianId=8');
    expect(lastListParams().technicianId).toBe('8');
    expect(view.container.querySelector('.technician-filter-disclosure summary strong').textContent).toContain('1');
    expect(view.container.querySelector('.technician-scope-stats dd').textContent).toBe('1');
    const rows = view.container.querySelectorAll('.technician-team-load li button');
    expect(rows).toHaveLength(1);
    expect(rows[0].textContent).toContain(member.name);
    expect(rows[0].getAttribute('aria-pressed')).toBe('true');
    await view.click(rows[0]);
    expect(lastListParams().technicianId).toBeUndefined();
    expect(lastListParams().technicianIds).toBeUndefined();
    const managerRow = Array.from(view.container.querySelectorAll('.technician-team-load li button')).find((button) => button.textContent.includes(manager.name));
    await view.click(managerRow);
    expect(lastListParams().technicianId).toBeUndefined();
    expect(lastListParams().technicianIds).toBe('7');
    expect(view.container.querySelector('.technician-filter-disclosure summary strong').textContent).toContain('1');
    await view.unmount();
  });

  test('editing a singular URL selection in the technician checklist submits only the plural filter', async () => {
    useManager([order(2, { technicianId: 8 })]);
    const view = await renderAt('/technician?scope=today&technicianId=8');
    const checkboxFor = (name) => Array.from(view.container.querySelectorAll('.multi-select-filter-menu label')).find((label) => label.textContent === name).querySelector('input');
    expect(checkboxFor(member.name).checked).toBe(true);
    await view.click(checkboxFor(manager.name));
    await act(async () => view.container.querySelector('.technician-order-filters').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })));
    await flush();
    expect(lastListParams().technicianId).toBeUndefined();
    expect(lastListParams().technicianIds).toBe('8,7');
    expect(view.container.querySelector('.technician-filter-disclosure summary strong').textContent).toContain('1');
    await view.unmount();
  });

  test('English copy follows the same structure', async () => {
    mockLang = 'en';
    useMember();
    const view = await renderAt('/technician?scope=week');
    expect(view.heading()).toBe('Week tasks');
    expect(view.container.querySelector('.technician-week-plan')).not.toBeNull();
    expect(view.container.querySelector('[data-testid="technician-scope-range"]').textContent).toContain('Tuesday 3 November');
    await view.unmount();
  });
});
