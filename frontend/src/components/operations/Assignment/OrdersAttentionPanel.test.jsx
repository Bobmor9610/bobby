import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import coreRepository from '../../../repositories/coreRepository';
import OrdersAttentionPanel from './OrdersAttentionPanel';

jest.mock('react-router-dom', () => ({ Link: ({ to, children, ...props }) => <a href={to} {...props}>{children}</a> }), { virtual: true });
jest.mock('../../../repositories/coreRepository', () => ({
  __esModule: true,
  default: { operations: { getOrdersAttention: jest.fn() } },
}));

global.IS_REACT_ACT_ENVIRONMENT = true;

const overdue = { id: 12, externalOrderId: '81527779630', city: 'القطيف', reason: 'OVERDUE_DATE', needsAction: true, taskDate: '2026-11-01', daysOverdue: 6 };
const waiting = { id: 13, externalOrderId: '81527779631', city: 'الدمام', reason: 'AUTOMATION_PENDING', needsAction: false, taskDate: '2026-11-07', daysOverdue: 0 };

async function render(props = {}) {
  const host = document.createElement('div');
  document.body.appendChild(host);
  const root = createRoot(host);
  await act(async () => {
    root.render(<OrdersAttentionPanel lang="ar" ordersPath="/operations-manager/orders" {...props} />);
  });
  return { host, cleanup: () => { act(() => root.unmount()); host.remove(); } };
}

afterEach(() => jest.clearAllMocks());

it('shows the reason and overdue days with a link to the order, and hides waiting orders by default', async () => {
  coreRepository.operations.getOrdersAttention.mockResolvedValue({ items: [overdue, waiting], policyDataAvailable: true });
  const { host, cleanup } = await render();
  expect(host.textContent).toContain('طلبات تحتاج إجراء (1)');
  expect(host.textContent).toContain('فات تاريخه');
  expect(host.textContent).toContain('متأخر 6 يوم');
  expect(host.querySelector('a').getAttribute('href')).toBe('/operations-manager/orders/12');
  expect(host.textContent).not.toContain('81527779631');
  await act(async () => { [...host.querySelectorAll('button')].find((b) => b.textContent.includes('عرض 1')).click(); });
  expect(host.textContent).toContain('81527779631');
  cleanup();
});

it('keeps a long list short so the sections below stay reachable', async () => {
  const items = Array.from({ length: 12 }, (_, i) => ({ ...overdue, id: i + 1, externalOrderId: `SO-${i + 1}` }));
  coreRepository.operations.getOrdersAttention.mockResolvedValue({ items, policyDataAvailable: true });
  const { host, cleanup } = await render();
  expect(host.querySelectorAll('li')).toHaveLength(8);
  expect(host.textContent).toContain('طلبات تحتاج إجراء (12)');
  await act(async () => { [...host.querySelectorAll('button')].find((b) => b.textContent.includes('عرض كل الطلبات (12)')).click(); });
  expect(host.querySelectorAll('li')).toHaveLength(12);
  cleanup();
});

it('says so when nothing needs action, and warns when policy data is unavailable', async () => {
  coreRepository.operations.getOrdersAttention.mockResolvedValue({ items: [], policyDataAvailable: false });
  const { host, cleanup } = await render();
  expect(host.textContent).toContain('لا توجد طلبات تحتاج إجراء');
  expect(host.textContent).toContain('تعذرت قراءة سياسات الإسناد');
  cleanup();
});

it('reports a load failure instead of claiming an empty list, and can retry', async () => {
  coreRepository.operations.getOrdersAttention.mockRejectedValueOnce(new Error('down'));
  const { host, cleanup } = await render();
  expect(host.querySelector('[role="alert"]').textContent).toContain('تعذر تحميل القائمة');
  expect(host.textContent).not.toContain('لا توجد طلبات');
  coreRepository.operations.getOrdersAttention.mockResolvedValue({ items: [overdue], policyDataAvailable: true });
  await act(async () => { host.querySelector('[role="alert"] button').click(); });
  expect(host.textContent).toContain('81527779630');
  cleanup();
});
