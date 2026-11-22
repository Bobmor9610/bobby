import React, { act } from 'react';
import { createRoot } from 'react-dom/client';

import OperationsOrderDetails from './OperationsOrderDetails';
import coreRepository from '../../../repositories/coreRepository';

jest.mock('../../../repositories/coreRepository', () => ({
  __esModule: true,
  default: {
    chats: {
      getInternal: jest.fn(async () => ({ messages: [] })),
      sendInternal: jest.fn(async () => ({ messages: [] })),
    },
    operations: {
      getReferenceData: jest.fn(async () => ({
        technicians: [
          { id: '11', name: 'Riyadh Team', assignmentEligible: true, coverageKeys: ['riyadh'] },
          { id: '12', name: 'Team Member', assignmentEligible: false },
          { id: '13', name: 'Jeddah Team', assignmentEligible: true, coverageKeys: ['jeddah'] },
          { id: '14', name: 'Mohsin Mohsin', assignmentEligible: true, coverageKeys: ['ras_tanura'] },
        ],
        areas: [],
      })),
    },
    orders: {
      update: jest.fn(async (_orderId, patch) => ({
        order: { id: 7, customerName: 'Customer', status: 'scheduled', technicianId: patch.technicianId, technicianName: 'Riyadh Team' },
      })),
    },
  },
}));

jest.mock('../../OrderWhatsAppChatPanel', () => ({ __esModule:true, default: ({order}) => <div data-whatsapp-order={order.id} /> }));

let host;
let root;
window.IS_REACT_ACT_ENVIRONMENT = true;

const click = (element) => act(() => element.dispatchEvent(new MouseEvent('click', { bubbles: true })));

beforeEach(() => {
  jest.clearAllMocks();
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

it('shows internal conversation and lazily changes assignment to an eligible regional team', async () => {
  const updates = [];
  const mutationOrigins = [];
  let resolveReferences;
  coreRepository.operations.getReferenceData.mockImplementationOnce(() => new Promise((resolve) => {
    resolveReferences = resolve;
  }));
  await act(async () => {
    root.render(
      <OperationsOrderDetails
        canManageAssignment
        lang="ar"
        onMutationOrigin={(token) => mutationOrigins.push(token)}
        onOrderUpdated={(order) => updates.push(order)}
        order={{ id: 7, city: 'Riyadh', customerName: 'Customer', status: 'scheduled', technicianId: '10', technicianName: 'Old Team' }}
      />
    );
  });

  expect(host.textContent).toContain('محادثة داخلية للطلب');
  expect(Array.from(host.querySelectorAll('button')).some((button) => button.textContent.includes('تصدير المهمة'))).toBe(true);
  const changeButton = Array.from(host.querySelectorAll('button')).find((button) => button.textContent.includes('تغيير التعيين'));
  expect(changeButton).toBeTruthy();
  expect(coreRepository.operations.getReferenceData).not.toHaveBeenCalled();

  act(() => {
    changeButton.dispatchEvent(new MouseEvent('click', { bubbles: true }));
  });
  expect(coreRepository.operations.getReferenceData).toHaveBeenCalledTimes(1);
  await act(async () => resolveReferences({
    technicians: [
      { id: '11', name: 'Riyadh Team', assignmentEligible: true, coverageKeys: ['riyadh'] },
      { id: '12', name: 'Team Member', assignmentEligible: false },
      { id: '13', name: 'Jeddah Team', assignmentEligible: true, coverageKeys: ['jeddah'] },
    ],
    areas: [],
  }));
  const select = host.querySelector('[data-assignment-select]');
  expect(Array.from(select.options).map((option) => option.textContent)).toEqual(['بدون تعيين', 'Riyadh Team', 'Old Team']);

  act(() => {
    const setter = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set;
    setter.call(select, '11');
    select.dispatchEvent(new Event('change', { bubbles: true }));
  });
  const saveButton = Array.from(host.querySelectorAll('button')).find((button) => button.textContent.includes('حفظ التعيين'));
  click(saveButton);
  expect(coreRepository.orders.update).not.toHaveBeenCalled();
  expect(host.querySelector('[role="alert"]').textContent).toContain('اختر سبب');
  let resolveUpdate;
  coreRepository.orders.update.mockImplementationOnce(() => new Promise((resolve) => {
    resolveUpdate = resolve;
  }));
  act(() => {
    const reason = host.querySelector('[data-assignment-reason]');
    expect(host.querySelector('.ops-order-assignment-form textarea')).toBeNull();
    Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(reason, 'تصحيح تعيين سابق للطلب');
    reason.dispatchEvent(new Event('change', { bubbles: true }));
  });
  click(saveButton);
  await act(async () => resolveUpdate({
    order: { id: 7, customerName: 'Customer', status: 'scheduled', technicianId: '11', technicianName: 'Riyadh Team' },
  }));

  expect(coreRepository.orders.update).toHaveBeenCalledWith(7, { technicianId: '11', assignmentReason: 'تصحيح تعيين سابق للطلب' }, expect.objectContaining({ eventOriginToken: expect.any(String) }));
  expect(mutationOrigins).toEqual([coreRepository.orders.update.mock.calls[0][2].eventOriginToken]);
  expect(updates).toHaveLength(1);
  expect(host.textContent).toContain('Riyadh Team');
});

it('hides task export when the viewer cannot manage assignments', async () => {
  await act(async () => {
    root.render(
      <OperationsOrderDetails
        lang="ar"
        order={{ id: 8, customerName: 'Customer', status: 'scheduled' }}
      />
    );
  });

  expect(host.textContent).not.toContain('تصدير المهمة');
});

it('excludes and rejects an assignment-eligible team outside the order city coverage', async () => {
  await act(async () => {
    root.render(
      <OperationsOrderDetails
        canManageAssignment
        lang="en"
        order={{ id: 7, city: 'Riyadh', customerName: 'Customer', status: 'scheduled' }}
      />
    );
  });
  const changeButton = Array.from(host.querySelectorAll('button')).find((button) => button.textContent.includes('Change assignment'));
  await act(async () => changeButton.dispatchEvent(new MouseEvent('click', { bubbles: true })));
  const select = host.querySelector('[data-assignment-select]');
  expect(Array.from(select.options).map((option) => option.textContent)).not.toContain('Jeddah Team');

  Object.defineProperty(select, 'value', { configurable: true, value: '13' });
  act(() => select.dispatchEvent(new Event('change', { bubbles: true })));
  const saveButton = Array.from(host.querySelectorAll('button')).find((button) => button.textContent.includes('Save assignment'));
  act(() => {
    const reason = host.querySelector('[data-assignment-reason]');
    expect(host.querySelector('.ops-order-assignment-form textarea')).toBeNull();
    Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(reason, 'تصحيح تعيين سابق للطلب');
    reason.dispatchEvent(new Event('change', { bubbles: true }));
  });
  click(saveButton);
  expect(coreRepository.orders.update).not.toHaveBeenCalled();
  expect(host.querySelector('[role="alert"]').textContent).toContain('cover');
});

it('allows assigning a Ras Tanura team when the imported order uses Ras Tanurah', async () => {
  coreRepository.operations.getReferenceData.mockResolvedValueOnce({
    technicians: [{ id: '14', name: 'Mohsin Mohsin', assignmentEligible: true, coverageKeys: ['ras_tanura'] }],
    areas: [],
  });
  await act(async () => {
    root.render(
      <OperationsOrderDetails
        canManageAssignment
        lang="en"
        order={{ id: 77, city: 'Ras Tanurah', customerName: 'Customer', status: 'scheduled' }}
      />
    );
  });
  const changeButton = Array.from(host.querySelectorAll('button')).find((button) => button.textContent.includes('Change assignment'));
  await act(async () => changeButton.dispatchEvent(new MouseEvent('click', { bubbles: true })));
  const select = host.querySelector('[data-assignment-select]');
  expect(Array.from(select.options).map((option) => option.textContent)).toContain('Mohsin Mohsin');
});

it('restores the individual task PDF action for operations and exports the selected order', async () => {
  const internalOrders = require('../../../utils/internalOrders');
  const exportTask = jest.spyOn(internalOrders, 'exportOrdersReport').mockResolvedValue(undefined);
  const order = { id: 41, soId: 'SO-41', customerName: 'PDF customer', taskDate: '2026-11-09', status: 'scheduled' };
  await act(async () => root.render(<OperationsOrderDetails canManageAssignment lang="en" order={order} />));
  const button = Array.from(host.querySelectorAll('button')).find((item) => item.textContent.includes('Export task'));
  expect(button).toBeDefined();
  await act(async () => button.click());
  expect(exportTask).toHaveBeenCalledWith(expect.objectContaining({ orders: [order], format: 'pdf', scopeLabel: 'technician-order', fileDate: '2026-11-09' }));
  exportTask.mockRestore();
});

it('mounts the WhatsApp order workflow beside internal chat', async () => {
  await act(async()=>root.render(<OperationsOrderDetails order={{id:7,status:'scheduled'}} lang="en"/>));
  expect(host.querySelector('[data-whatsapp-order="7"]')).not.toBeNull();
});
