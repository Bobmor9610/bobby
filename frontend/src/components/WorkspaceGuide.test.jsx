import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import WorkspaceGuide, { openWorkspaceGuide } from './WorkspaceGuide';

jest.mock('react-router-dom', () => ({
  useLocation: () => ({ pathname: '/technician/closure', search: '', hash: '' }),
}));
jest.mock('../context/AuthContext', () => ({ useAuth: () => ({ user: { role: 'technician' } }) }));
jest.mock('../services/assistantApi', () => ({
  assistantApi: { status: jest.fn().mockResolvedValue(false), ask: jest.fn() },
  ASSISTANT_QUESTION_MAX: 500,
  assistantErrorMessage: () => 'error',
}));
let mockIsRTL = false;
jest.mock('../context/LangContext', () => ({ useLang: () => ({ lang: 'en', isRTL: mockIsRTL }) }));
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

beforeEach(() => {
  window.localStorage.clear();
  mockIsRTL = false;
});

const keydown = (element, key, shiftKey = false) => element.dispatchEvent(
  new KeyboardEvent('keydown', { key, shiftKey, bubbles: true, cancelable: true })
);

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


it('contains Tab and Shift+Tab, rejects outside focus, and restores the actual opener', async () => {
  const opener = document.createElement('button');
  document.body.appendChild(opener);
  const { container, cleanup } = await renderGuide();
  opener.focus();
  await act(async () => openWorkspaceGuide());
  const dialog = container.querySelector('[role="dialog"]');
  const close = dialog.querySelector('.workspace-guide-close');
  const panel = dialog.querySelector('[role="tabpanel"]');
  expect(document.activeElement).toBe(dialog);
  await act(async () => keydown(dialog, 'Tab', true));
  expect(document.activeElement).toBe(panel);
  await act(async () => keydown(panel, 'Tab'));
  expect(document.activeElement).toBe(close);
  await act(async () => keydown(close, 'Tab', true));
  expect(document.activeElement).toBe(panel);
  await act(async () => opener.focus());
  expect(document.activeElement).toBe(dialog);
  await act(async () => keydown(dialog, 'Escape'));
  expect(document.activeElement).toBe(opener);
  await cleanup();
  opener.remove();
});

it.each(['removed', 'hidden'])('falls back to the floating trigger when the opener is %s', async (state) => {
  const opener = document.createElement('button');
  document.body.appendChild(opener);
  const { container, cleanup } = await renderGuide();
  opener.focus();
  await act(async () => openWorkspaceGuide());
  if (state === 'removed') opener.remove();
  else opener.style.display = 'none';
  await act(async () => click(container.querySelector('.workspace-guide-close')));
  expect(document.activeElement).toBe(container.querySelector('.workspace-guide-trigger'));
  await cleanup();
  opener.remove();
});

it.each([false, true])('uses one tab stop and directional tab navigation (RTL: %s)', async (rtl) => {
  mockIsRTL = rtl;
  const { container, cleanup } = await renderGuide();
  await act(async () => click(container.querySelector('.workspace-guide-trigger')));
  const tabs = Array.from(container.querySelectorAll('[role="tab"]'));
  expect(tabs.map((tab) => tab.tabIndex)).toEqual([0, -1, -1, -1]);
  tabs[0].focus();
  await act(async () => keydown(tabs[0], 'ArrowRight'));
  const next = rtl ? 3 : 1;
  expect(document.activeElement).toBe(tabs[next]);
  expect(tabs[next].getAttribute('aria-selected')).toBe('true');
  expect(tabs.filter((tab) => tab.tabIndex === 0)).toEqual([tabs[next]]);
  await act(async () => keydown(tabs[next], 'ArrowLeft'));
  expect(document.activeElement).toBe(tabs[0]);
  await act(async () => keydown(tabs[0], 'End'));
  expect(document.activeElement).toBe(tabs[3]);
  await act(async () => keydown(tabs[3], 'Home'));
  expect(document.activeElement).toBe(tabs[0]);
  expect(container.querySelector('[role="tabpanel"]').getAttribute('aria-labelledby')).toBe(tabs[0].id);
  await cleanup();
});

it('adds the assistant tab only when the server enables it', async () => {
  const assistant = { status: jest.fn().mockResolvedValue(true), ask: jest.fn() };
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  await act(async () => { root.render(<WorkspaceGuide assistant={assistant} />); });
  await act(async () => { openWorkspaceGuide(); });
  const tabNames = [...document.querySelectorAll('[role="tab"]')].map((tab) => tab.textContent);
  expect(tabNames).toContain('Ask the assistant');
  expect(assistant.status).toHaveBeenCalledTimes(1);
  await act(async () => root.unmount());
  container.remove();
});

test('the guide launcher is labelled and stays out of the header on phones', () => {
  const css = require('fs').readFileSync(require('path').join(__dirname, 'WorkspaceGuide.css'), 'utf8');
  const phone = css.slice(css.indexOf('@media (max-width: 768px)'));
  expect(phone).toMatch(/\.workspace-guide-trigger \{[^}]*top: auto;[^}]*bottom: max\(16px/);
  expect(phone).toMatch(/inline-size: 46px/);
  expect(require('fs').readFileSync(require('path').join(__dirname, 'WorkspaceGuide.jsx'), 'utf8')).toContain('aria-label={copy.trigger}');
});
