import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import CustomerFile from './CustomerFile';

global.IS_REACT_ACT_ENVIRONMENT = true;

function fixture(overrides = {}) {
  return {
    phone: '0500000000',
    profile: { customerName: 'Client', city: 'Riyadh' },
    totalOrders: 1,
    orders: [{ id: 91, requestNumber: 'CS-100', soId: 'CS-100', woId: 'WO-100', phone: '0500000000', source: 'customer_service', status: 'scheduled', acCount: 2 }],
    complaints: [{ id: 'CMP-7', requestNumber: 'CMP-7', phone: '0500000000', category: 'delay', details: 'Installation was delayed', status: 'open', linkedOrderId: '91', linkedOrderReference: 'CS-100' }],
    ...overrides,
  };
}

it('shows a linked manual request inside the customer complaint context', async () => {
  const onSelectOrder = jest.fn();
  const container = document.createElement('div'); document.body.appendChild(container); const root = createRoot(container);
  await act(async () => root.render(<CustomerFile customerFile={fixture()} lang="en" onSelectOrder={onSelectOrder} phone="0500000000" />));

  expect(container.textContent).toContain('Customer service');
  expect(container.textContent).toContain('CS-100');
  expect(container.textContent).not.toContain('WO-100');
  expect(container.textContent).toContain('Installation was delayed');
  expect(container.textContent).toContain('Devices: 2');
  const linkedButton = container.querySelector('.customer-linked-order');
  await act(async () => linkedButton.dispatchEvent(new MouseEvent('click', { bubbles: true })));
  expect(onSelectOrder).toHaveBeenCalledWith(91);

  await act(async () => root.unmount()); container.remove();
});

it('uses the scoped complaints returned by the customer-file endpoint', async () => {
  const container = document.createElement('div'); document.body.appendChild(container); const root = createRoot(container);
  await act(async () => root.render(<CustomerFile
    complaints={[{ id: 'CMP-WRONG', phone: '0500000000', details: 'Global list must not win', status: 'open' }]}
    customerFile={fixture()}
    lang="en"
    phone="0500000000"
  />));

  expect(container.textContent).toContain('Installation was delayed');
  expect(container.textContent).not.toContain('Global list must not win');
  await act(async () => root.unmount()); container.remove();
});

it('shows a read-only safe linked-project summary without account or project actions', async () => {
  const container = document.createElement('div'); document.body.appendChild(container); const root = createRoot(container);
  await act(async () => root.render(<CustomerFile lang="en" phone="0500000000" customerFile={fixture({
    orders: [], complaints: [],
    linkedProjects: [
      { id: 7, projectCode: 'SCH', name: 'Schools', schoolPercentage: 33.3, equipmentPercentage: 37.5, status: 'active', internalNote: 'private' },
      { id: 8, projectCode: 'OLD', name: 'Revoked project', schoolPercentage: 100, equipmentPercentage: 100, status: 'revoked' },
    ],
  })} />));
  const contextTab = [...container.querySelectorAll('.customer-context-tabs button')].find((button) => button.textContent.includes('History'));
  await act(async () => contextTab.dispatchEvent(new MouseEvent('click', { bubbles: true })));
  expect(container.textContent).toContain('Schools');
  expect(container.textContent).toContain('33.3%');
  expect(container.textContent).toContain('37.5%');
  expect(container.textContent).not.toContain('private');
  expect(container.textContent).not.toContain('Revoked project');
  expect(container.textContent).not.toContain('Create account');
  await act(async () => root.unmount()); container.remove();
});
