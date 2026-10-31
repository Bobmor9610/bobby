import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import WorkspaceGuide, { openWorkspaceGuide } from './WorkspaceGuide';

jest.mock('react-router-dom', () => ({
  useLocation: () => ({ pathname: '/technician/closure', search: '', hash: '' }),
}));
jest.mock('../context/AuthContext', () => ({ useAuth: () => ({ user: { role: 'technician' } }) }));
jest.mock('../context/LangContext', () => ({ useLang: () => ({ lang: 'en', isRTL: false }) }));
global.IS_REACT_ACT_ENVIRONMENT = true;

const click = (element) => element.dispatchEvent(new MouseEvent('click', { bubbles: true }));

async function renderGuide() {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  await act(async () => root.render(<WorkspaceGuide />));
  return {
    container,
    cleanup: async () => {
      await act(async () => root.unmount());
      container.remove();
    },
  };
}

beforeEach(() => window.localStorage.clear());

it('opens the guide for the current page and switches tabs', async () => {
  const { container, cleanup } = await renderGuide();
  const trigger = container.querySelector('.workspace-guide-trigger');
  expect(container.querySelector('[role="dialog"]')).toBeNull();

  await act(async () => click(trigger));
  const dialog = container.querySelector('[role="dialog"]');
  expect(dialog.querySelector('h2').textContent).toBe('Closure center');
  expect(dialog.textContent).toMatch(/Request OTP/);

  const mobileTab = Array.from(dialog.querySelectorAll('[role="tab"]')).find((tab) => tab.textContent === 'Mobile');
  const navigationTab = Array.from(dialog.querySelectorAll('[role="tab"]')).find((tab) => tab.textContent === 'Navigation');
  await act(async () => click(navigationTab));
  expect(dialog.querySelector('[role="tabpanel"]').textContent).toMatch(/Waiting for customer code/);

  await act(async () => click(mobileTab));
  expect(dialog.querySelector('[role="tabpanel"]').textContent).toMatch(/number pad/);

  await act(async () => window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })));
  expect(container.querySelector('[role="dialog"]')).toBeNull();
  await cleanup();
});

it('shows a one-time hint and opens from the global event', async () => {
  const { container, cleanup } = await renderGuide();
  expect(container.querySelector('.workspace-guide-hint')).not.toBeNull();

  await act(async () => openWorkspaceGuide());
  expect(container.querySelector('[role="dialog"]')).not.toBeNull();
  expect(container.querySelector('.workspace-guide-hint')).toBeNull();
  expect(window.localStorage.getItem('workspaceGuideHintSeen:technician')).toBe('1');
  await cleanup();
});
