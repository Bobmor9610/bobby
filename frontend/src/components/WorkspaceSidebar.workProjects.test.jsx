import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import WorkspaceSidebar from './WorkspaceSidebar';
import { workProjectsApi } from '../services/workProjectsApi';
import { resetWorkProjectsStatusCache } from '../hooks/useWorkProjectsStatus';

// CRA's Jest cannot resolve react-router-dom v7's `react-router/dom` export.
jest.mock('react-router-dom', () => {
  const { TextDecoder, TextEncoder } = jest.requireActual('util');
  Object.assign(global, { TextDecoder, TextEncoder });
  return jest.requireActual('react-router');
});

let mockUser = null;
jest.mock('../context/AuthContext', () => ({ useAuth: () => ({ user: mockUser, logout: jest.fn() }) }));
jest.mock('../context/LangContext', () => ({ useLang: () => ({ lang: 'ar', toggleLang: jest.fn(), t: (key) => key }) }));
jest.mock('../hooks/useAwStatus', () => ({ __esModule: true, default: () => ({ awHttp: false, awWrites: false, financeHttp: false }) }));
jest.mock('../services/workProjectsApi', () => ({ workProjectsApi: { status: jest.fn() } }));

global.IS_REACT_ACT_ENVIRONMENT = true;

const sidebarText = async () => {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  await act(async () => { root.render(<MemoryRouter initialEntries={['/operations-manager']}><WorkspaceSidebar /></MemoryRouter>); });
  const text = container.textContent;
  await act(async () => root.unmount());
  container.remove();
  return text;
};

beforeEach(() => {
  window.matchMedia = () => ({ matches: false, addEventListener: () => {}, removeEventListener: () => {} });
  mockUser = { id: 3, role: 'operations_manager', name: 'مدير' };
  workProjectsApi.status.mockReset();
  resetWorkProjectsStatusCache();
});

it('shows the item when the status says enabled and asks once per session', async () => {
  workProjectsApi.status.mockResolvedValue({ enabled: true });
  expect(await sidebarText()).toContain('المشاريع الميدانية');
  expect(await sidebarText()).toContain('المشاريع الميدانية');
  expect(workProjectsApi.status).toHaveBeenCalledTimes(1);
});

it.each([
  ['is disabled', () => Promise.resolve({ enabled: false })],
  ['fails', () => Promise.reject(new Error('offline'))],
])('hides the item when the status %s', async (_title, answer) => {
  workProjectsApi.status.mockImplementation(answer);
  expect(await sidebarText()).not.toContain('المشاريع الميدانية');
});

it('does not ask for roles without the section', async () => {
  mockUser = { id: 9, role: 'customer_service', name: 'خدمة' };
  await sidebarText();
  expect(workProjectsApi.status).not.toHaveBeenCalled();
});
