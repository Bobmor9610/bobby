import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import coreRepository from '../repositories/coreRepository';
import awV2Repository from '../repositories/awV2Repository';
import TechnicianWorkspace from './TechnicianWorkspace';

jest.mock('react-router-dom', () => {
  const { TextDecoder, TextEncoder } = jest.requireActual('util');
  Object.assign(global, { TextDecoder, TextEncoder });
  return jest.requireActual('react-router');
});
const mockUser = { role: 'technician', technician: { id: 8, name: 'فني', teamRole: 'member', managerTechnicianId: 7, coverageKeys: [] } };
jest.mock('../context/AuthContext', () => ({ useAuth: () => ({ user: mockUser }) }));
jest.mock('../context/LangContext', () => ({ useLang: () => ({ lang: 'ar', isRTL: true, t: (key) => key }) }));
jest.mock('react-hot-toast', () => ({ __esModule: true, default: { success: jest.fn(), error: jest.fn() } }));
jest.mock('../hooks/useAwStatus', () => () => ({ loading: false, awHttp: true, awWrites: true, financeWrites: true }));
jest.mock('../components/OrderInternalChatPanel', () => () => null);
jest.mock('../components/OrderWhatsAppChatPanel', () => () => null);
jest.mock('./TechnicianTeamManagement', () => () => null);
jest.mock('./TechnicianManagerProjects', () => () => null);
jest.mock('./TechnicianProjectTasks', () => () => null);
jest.mock('../components/copper/TechnicianCopperSection', () => () => null);
jest.mock('../repositories/awV2Repository', () => ({
  __esModule: true,
  newCommandKey: () => 'key-1',
  default: { quoteContext: jest.fn(), getTechnician: jest.fn(), collect: jest.fn() },
}));
jest.mock('../repositories/coreRepository', () => ({
  __esModule: true,
  default: {
    technicians: { listOrders: jest.fn(), getWorkspaceSummary: jest.fn(), getOrderById: jest.fn(), completeInternal: jest.fn() },
    complaints: { listAssignedToManager: jest.fn() },
  },
}));

global.IS_REACT_ACT_ENVIRONMENT = true;

const EXTRAS = 'إضافة زيادة على الطلب المدفوع';
const order = (overrides = {}) => ({
  id: 'ORD-41', soId: 'SO-41', status: 'in_transit', customerName: 'عميل', phone: '0500000000', city: 'Riyadh', acCount: 1,
  technicianId: 8, closurePolicy: 'internal_direct', orderSourceCode: 'customer_paid', ...overrides,
});
const context = (status, extra = []) => ({
  openRootRequestId: status === 'closed' ? null : 5,
  requests: [{ id: 5, requestNumber: 'AWR-5', status, parentRequestId: null, paid: status === 'ready_to_execute' }, ...extra],
});
const detail = (status) => ({
  id: 5, requestNumber: 'AWR-5', status, version: 1, grossTotal: '230.00', lines: [], refunds: [],
  nextAction: status === 'awaiting_payment' ? 'collect_full' : 'none',
});
const serve = (status) => {
  awV2Repository.quoteContext.mockResolvedValue(context(status));
  awV2Repository.getTechnician.mockResolvedValue(detail(status));
};

const flush = () => act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
let roots = [];
function LocationProbe() { return <output data-testid="location">{useLocation().pathname}</output>; }
async function renderAt(entry) {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  roots.push(root);
  await act(async () => {
    root.render(
      <MemoryRouter initialEntries={[entry]}>
        <Routes>
          <Route path="/technician/orders/:orderId" element={<TechnicianWorkspace />} />
          <Route path="/technician/orders/:orderId/additional-works" element={<div>extras page</div>} />
          <Route path="/technician/:viewKey" element={<TechnicianWorkspace />} />
        </Routes>
        <LocationProbe />
      </MemoryRouter>
    );
  });
  await flush(); await flush();
  return container;
}
const button = (container, label) => [...container.querySelectorAll('button')].find((b) => b.textContent.includes(label));
const click = async (element) => { await act(async () => { element.dispatchEvent(new MouseEvent('click', { bubbles: true })); }); await flush(); await flush(); };

beforeEach(() => {
  jest.clearAllMocks();
  window.innerWidth = 1280;
  coreRepository.technicians.getWorkspaceSummary.mockResolvedValue({});
  coreRepository.complaints.listAssignedToManager.mockResolvedValue([]);
  coreRepository.technicians.getOrderById.mockResolvedValue(order());
  coreRepository.technicians.listOrders.mockResolvedValue({
    technician: mockUser.technician, isRegionalLead: false, teamTechnicians: [], orders: [order()], pagination: { page: 1, hasMore: false },
  });
});
afterEach(async () => { await act(async () => roots.forEach((r) => r.unmount())); roots = []; document.body.innerHTML = ''; });

test('an unpaid paid order shows «بانتظار الدفع», the cash collection step and no generic additional works button', async () => {
  serve('awaiting_payment');
  const page = await renderAt('/technician/orders/ORD-41');
  expect(page.textContent).toContain('بانتظار الدفع');
  expect(page.querySelector('[data-action="collect"]')).not.toBeNull();
  expect(button(page, 'رفع أعمال إضافية')).toBeUndefined();
  expect(button(page, EXTRAS)).toBeUndefined();
  expect(page.textContent).toContain('تُضاف الأعمال الإضافية كزيادة بعد دفع الطلب.');
  expect(button(page, 'مركز الإغلاق')).toBeUndefined();
});

test('an unpaid paid order offers no completion action in the closure center', async () => {
  serve('awaiting_payment');
  const page = await renderAt('/technician/closure');
  expect(button(page, 'إغلاق مباشر')).toBeUndefined();
});

test('completion stays hidden while the payment state cannot be read', async () => {
  awV2Repository.quoteContext.mockRejectedValue({ response: { status: 503, data: {} } });
  const page = await renderAt('/technician/closure');
  expect(button(page, 'إغلاق مباشر')).toBeUndefined();
});

test('a paid order offers completion and an increase on the paid request', async () => {
  serve('ready_to_execute');
  const closure = await renderAt('/technician/closure');
  expect(button(closure, 'إغلاق مباشر')).toBeDefined();
  const page = await renderAt('/technician/orders/ORD-41');
  expect(page.textContent).not.toContain('بانتظار الدفع');
  await click(button(page, EXTRAS));
  expect(page.querySelector('[data-testid="location"]').textContent).toBe('/technician/orders/ORD-41/additional-works');
});

test('a closed quote request offers no increase and says why', async () => {
  serve('closed');
  const page = await renderAt('/technician/orders/ORD-41');
  expect(button(page, EXTRAS)).toBeUndefined();
  expect(page.textContent).toContain('أُغلق طلب الدفع؛ لا يمكن إضافة زيادة عليه.');
});

test('recording the cash collection unlocks completion', async () => {
  serve('awaiting_payment');
  awV2Repository.collect.mockImplementation(async () => { serve('ready_to_execute'); return detail('ready_to_execute'); });
  const page = await renderAt('/technician/orders/ORD-41');
  await click(page.querySelector('[data-action="collect"]'));
  await flush();
  expect(page.textContent).not.toContain('بانتظار الدفع');
  expect(button(page, 'مركز الإغلاق')).toBeDefined();
});

test('an ordinary internal order is not gated and reads no quote', async () => {
  coreRepository.technicians.listOrders.mockResolvedValue({
    technician: mockUser.technician, isRegionalLead: false, teamTechnicians: [], orders: [order({ orderSourceCode: 'customer_service' })], pagination: { page: 1, hasMore: false },
  });
  const page = await renderAt('/technician/closure');
  expect(button(page, 'إغلاق مباشر')).toBeDefined();
  expect(awV2Repository.quoteContext).not.toHaveBeenCalled();
});

test('a refused completion shows the server message and rereads the payment state', async () => {
  serve('ready_to_execute');
  coreRepository.technicians.completeInternal.mockRejectedValue({
    response: { status: 409, data: { code: 'CPO_PAYMENT_REQUIRED', message: 'لا يمكن إنهاء الطلب قبل الدفع.' } },
  });
  const page = await renderAt('/technician/closure');
  await click(button(page, 'إغلاق مباشر'));
  serve('awaiting_payment');
  await click(button(page, 'تأكيد وإغلاق الطلب'));
  expect(page.querySelector('[role="alert"]').textContent).toContain('لا يمكن إنهاء الطلب قبل الدفع.');
  expect(awV2Repository.quoteContext).toHaveBeenCalledTimes(2);
});
