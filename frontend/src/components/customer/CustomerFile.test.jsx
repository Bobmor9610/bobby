import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import CustomerFile from './CustomerFile';

global.IS_REACT_ACT_ENVIRONMENT = true;

it('shows a read-only safe linked-project summary without account or project actions', async () => {
  const container = document.createElement('div'); document.body.appendChild(container); const root = createRoot(container);
  await act(async () => root.render(<CustomerFile lang="en" phone="0500000000" customerFile={{
    phone: '966500000000', profile: { customerName: 'Client' }, orders: [],
    linkedProjects: [
      { id: 7, projectCode: 'SCH', name: 'Schools', schoolPercentage: 33.3, equipmentPercentage: 37.5, status: 'active', internalNote: 'private', objectKey: 'private/key' },
      { id: 8, projectCode: 'OLD', name: 'Revoked project', schoolPercentage: 100, equipmentPercentage: 100, status: 'revoked' },
    ],
  }} />));
  expect(container.textContent).toContain('Linked projects');
  expect(container.textContent).toContain('Schools');
  expect(container.textContent).toContain('33.3%');
  expect(container.textContent).toContain('37.5%');
  expect(container.textContent).not.toContain('private');
  expect(container.textContent).not.toContain('Revoked project');
  expect(container.textContent).not.toContain('Create account');
  expect(container.querySelector('.customer-linked-projects button')).toBeNull();
  await act(async () => root.unmount()); container.remove();
});
