import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import coreRepository from '../repositories/coreRepository';
import ProjectCustomerAccessPanel from './ProjectCustomerAccessPanel';

jest.mock('../repositories/coreRepository', () => ({ __esModule: true, default: { projects: { listCustomerAccess: jest.fn(), setCustomerAccess: jest.fn() } } }));
global.IS_REACT_ACT_ENVIRONMENT = true;

it('lists customer accounts and current project links', async () => {
  coreRepository.projects.listCustomerAccess.mockResolvedValue({ access: [{ id: 1, user_id: 8, status: 'active', can_view_evidence: true, users: { name: 'Client Owner', email: 'client@example.test' } }], customers: [{ id: 8, name: 'Client Owner', email: 'client@example.test' }] });
  const container = document.createElement('div'); document.body.appendChild(container); const root = createRoot(container);
  await act(async () => { root.render(<ProjectCustomerAccessPanel lang="en" projectId={7} />); await new Promise((resolve) => setTimeout(resolve, 0)); });
  expect(container.textContent).toContain('Project customer access');
  expect(container.textContent).toContain('Client Owner');
  expect(container.textContent).toContain('Active');
  expect(container.querySelector('input[type="email"]')).toBeNull();
  expect(container.querySelector('input[type="password"]')).toBeNull();
  expect(container.textContent).not.toContain('Create account');
  await act(async () => root.unmount()); container.remove();
});
