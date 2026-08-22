import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import coreRepository from '../repositories/coreRepository';
import CustomerPortal from './CustomerPortal';

jest.mock('../context/AuthContext', () => ({ useAuth: () => ({ user: { email: 'client@example.test' } }) }));
jest.mock('../context/LangContext', () => ({ useLang: () => ({ lang: 'en' }) }));
jest.mock('../repositories/coreRepository', () => ({ __esModule: true, default: { projects: { listCustomerProjects: jest.fn(), getCustomerProject: jest.fn() } } }));
global.IS_REACT_ACT_ENVIRONMENT = true;

it('shows real linked project progress and public stage evidence', async () => {
  coreRepository.projects.listCustomerProjects.mockResolvedValue([{ id: 7, name: 'School AC 2026', project_code: 'SCH-26' }]);
  coreRepository.projects.getCustomerProject.mockResolvedValue({
    project: { id: 7, name: 'School AC 2026' }, summary: { total: 2, closed: 1, completionPercentage: 50 },
    sites: [{ id: 1, school_name: 'School 101', execution: { stage: 'closed' } }], events: [], evidence: [{ id: 4, fileName: 'closure.pdf' }],
  });
  const container = document.createElement('div'); document.body.appendChild(container); const root = createRoot(container);
  await act(async () => { root.render(<CustomerPortal />); await new Promise((resolve) => setTimeout(resolve, 0)); });
  const button = [...container.querySelectorAll('button')].find((item) => item.textContent.includes('School AC 2026'));
  await act(async () => { button.dispatchEvent(new MouseEvent('click', { bubbles: true })); await new Promise((resolve) => setTimeout(resolve, 0)); });
  expect(container.textContent).toContain('50%');
  expect(container.textContent).toContain('School 101');
  expect(container.textContent).toContain('closure.pdf');
  expect(container.textContent).not.toContain('internal');
  await act(async () => root.unmount()); container.remove();
});
