import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import TechnicianFile from './TechnicianFile';

global.IS_REACT_ACT_ENVIRONMENT = true;

function renderTechnician(technician) {
  const host = document.createElement('div');
  const root = createRoot(host);
  act(() => root.render(<TechnicianFile lang="en" technician={technician} />));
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

test('does not label an incomplete technician reference as a team manager', () => {
  const { host, root } = renderTechnician({ id: '70', name: 'nadeem ahmed', status: 'busy' });

  expect(host.querySelector('.customer-context-person p').textContent).toBe('—');
  act(() => root.unmount());
});
