import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import TechnicianFile from './TechnicianFile';

global.IS_REACT_ACT_ENVIRONMENT = true;

function renderTechnician(technician, technicianOrders = []) {
  const host = document.createElement('div');
  const root = createRoot(host);
  act(() => root.render(<TechnicianFile lang="en" technician={technician} technicianOrders={technicianOrders} />));
  return { host, root };
}

test('shows a team member and their manager from the ownership reference', () => {
  const { host, root } = renderTechnician({
    id: '70',
    name: 'nadeem ahmed',
    status: 'busy',
    coverageKeys: ['dammam'],
    teamRole: 'member',
    managerTechnicianId: '36',
    managerName: 'Ali Ali',
  });

  expect(host.querySelector('.customer-context-person p').textContent)
    .toBe('Team member · Reports to manager: Ali Ali');
  act(() => root.unmount());
});

test('shows every remaining order with its SO reference and copies the selected SO', async () => {
  const writeText = jest.fn().mockResolvedValue(undefined);
  Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } });
  const orders = Array.from({ length: 7 }, (_, index) => ({ id: index + 1, customerName: `Customer ${index}`, soId: `SO-${index}`, status: 'pending' }));
  const { host, root } = renderTechnician({ id: '10', name: 'Manager', teamRole: 'manager' }, orders);
  expect(host.querySelectorAll('.customer-request-card')).toHaveLength(7);
  expect(host.textContent).toContain('SO-6');
  await act(async () => host.querySelectorAll('.customer-request-card button')[6].click());
  expect(writeText).toHaveBeenCalledWith('SO-6');
  act(() => root.unmount());
});

test('does not label an incomplete technician reference as a team manager', () => {
  const { host, root } = renderTechnician({ id: '70', name: 'nadeem ahmed', status: 'busy' });

  expect(host.querySelector('.customer-context-person p').textContent).toBe('—');
  act(() => root.unmount());
});
