import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import WorkspaceSidebar from './WorkspaceSidebar';

jest.mock('react-router-dom', () => ({
  NavLink: ({ children, className, to }) => <a className={className({ isActive: false })} href={to}>{children}</a>,
  useLocation: () => ({ pathname: '/admin/projects/7', search: '?section=overview', hash: '' }),
}));
jest.mock('../context/AuthContext', () => ({ useAuth: () => ({ user: { role: 'admin', name: 'Admin', email: 'admin@example.test' }, logout: jest.fn() }) }));
jest.mock('../context/LangContext', () => ({ useLang: () => ({ lang: 'en', toggleLang: jest.fn(), t: (key) => key }) }));
jest.mock('../hooks/useWorkProjectsStatus', () => ({ __esModule: true, default: () => false }));
jest.mock('../hooks/useAwStatus', () => ({ __esModule: true, default: () => ({ loading: false, awHttp: false, awWrites: false, financeHttp: false, financeWrites: false, isSystemOwner: false }) }));
global.IS_REACT_ACT_ENVIRONMENT = true;

it('collapses the global workspace sidebar behind an accessible control at laptop width', async () => {
  const listeners = new Set();
  window.matchMedia = jest.fn(() => ({
    matches: true,
    addEventListener: (_event, listener) => listeners.add(listener),
    removeEventListener: (_event, listener) => listeners.delete(listener),
  }));
  const container = document.createElement('div'); document.body.appendChild(container); const root = createRoot(container);
  await act(async () => root.render(<WorkspaceSidebar />));
  const launcher = container.querySelector('button[aria-controls="workspace-sidebar-mobile"]');
  expect(launcher).not.toBeNull();
  expect(launcher.getAttribute('aria-expanded')).toBe('false');
  expect(container.querySelector('aside').className).toContain('workspace-sidebar-mobile');
  await act(async () => launcher.dispatchEvent(new MouseEvent('click', { bubbles: true })));
  expect(launcher.getAttribute('aria-expanded')).toBe('true');
  await act(async () => root.unmount()); container.remove();
});
