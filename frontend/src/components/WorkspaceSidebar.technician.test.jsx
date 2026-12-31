import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import WorkspaceSidebar from './WorkspaceSidebar';

// CRA's Jest cannot resolve react-router-dom v7's `react-router/dom` export;
// NavLink and MemoryRouter are re-exported unchanged by react-router.
jest.mock('react-router-dom', () => {
  const { TextDecoder, TextEncoder } = jest.requireActual('util');
  Object.assign(global, { TextDecoder, TextEncoder });
  return jest.requireActual('react-router');
});

let mockUser = null;
jest.mock('../context/AuthContext', () => ({ useAuth: () => ({ user: mockUser, logout: jest.fn() }) }));
jest.mock('../context/LangContext', () => ({ useLang: () => ({ lang: 'ar', toggleLang: jest.fn(), t: (key) => key }) }));
jest.mock('../hooks/useWorkProjectsStatus', () => ({ __esModule: true, default: () => false }));
jest.mock('../hooks/useAwStatus', () => ({ __esModule: true, default: () => ({ loading: false, awHttp: false, awWrites: false, financeHttp: false, financeWrites: false, isSystemOwner: false }) }));

global.IS_REACT_ACT_ENVIRONMENT = true;

const activeLabels = async (entry) => {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  await act(async () => {
    root.render(<MemoryRouter initialEntries={[entry]}><WorkspaceSidebar /></MemoryRouter>);
  });
  const labels = Array.from(container.querySelectorAll('.workspace-sidebar-link.active')).map((link) => link.textContent);
  await act(async () => root.unmount());
  container.remove();
  return labels;
};

describe('technician sidebar active item', () => {
  beforeEach(() => {
    window.matchMedia = () => ({ matches: false, addEventListener: () => {}, removeEventListener: () => {} });
    mockUser = { role: 'technician', name: 'فني', technician: { teamRole: 'member', managerTechnicianId: 7 } };
  });

  test.each([
    ['/technician', 'لوحة التشغيل'],
    ['/technician?scope=today', 'مهام اليوم'],
    ['/technician?scope=custom&date=2026-11-07', 'مهام اليوم'],
    ['/technician?scope=tomorrow', 'مهام الغد'],
    ['/technician?scope=week', 'مهام الأسبوع'],
    ['/technician/closure', 'مركز الإغلاق'],
  ])('%s highlights exactly one matching item', async (entry, label) => {
    expect(await activeLabels(entry)).toEqual([label]);
  });
});
