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
          { id: '11', name: 'Riyadh Team', assignmentEligible: true },
          { id: '12', name: 'Team Member', assignmentEligible: false },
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
  let resolveReferences;
  coreRepository.operations.getReferenceData.mockImplementationOnce(() => new Promise((resolve) => {
    resolveReferences = resolve;
  }));
  await act(async () => {
    root.render(
      <OperationsOrderDetails
        canManageAssignment
        lang="ar"
        onOrderUpdated={(order) => updates.push(order)}
        order={{ id: 7, customerName: 'Customer', status: 'scheduled', technicianId: '10', technicianName: 'Old Team' }}
      />
    );
  });

  expect(host.textContent).toContain('محادثة داخلية للطلب');
  const changeButton = Array.from(host.querySelectorAll('button')).find((button) => button.textContent.includes('تغيير التعيين'));
  expect(changeButton).toBeTruthy();
  expect(coreRepository.operations.getReferenceData).not.toHaveBeenCalled();

  act(() => {
    changeButton.dispatchEvent(new MouseEvent('click', { bubbles: true }));
  });
  expect(coreRepository.operations.getReferenceData).toHaveBeenCalledTimes(1);
  await act(async () => resolveReferences({
    technicians: [
      { id: '11', name: 'Riyadh Team', assignmentEligible: true },
      { id: '12', name: 'Team Member', assignmentEligible: false },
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
  let resolveUpdate;
  coreRepository.orders.update.mockImplementationOnce(() => new Promise((resolve) => {
    resolveUpdate = resolve;
  }));
  click(saveButton);
  await act(async () => resolveUpdate({
    order: { id: 7, customerName: 'Customer', status: 'scheduled', technicianId: '11', technicianName: 'Riyadh Team' },
  }));

  expect(coreRepository.orders.update).toHaveBeenCalledWith(7, { technicianId: '11' });
  expect(updates).toHaveLength(1);
  expect(host.textContent).toContain('Riyadh Team');
});
