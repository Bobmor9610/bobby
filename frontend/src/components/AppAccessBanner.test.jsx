import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import AppAccessBanner from './AppAccessBanner';

jest.mock('../context/AuthContext', () => ({ useAuth: () => ({ token: 'cookie-session', user: { id: 1, role: 'operations_manager' } }) }));
jest.mock('../context/LangContext', () => ({ useLang: () => ({ lang: 'ar' }) }));
jest.mock('../utils/mobileNative', () => ({
  getNotificationPermissionState: () => Promise.resolve('prompt'),
  requestNotificationPermissions: () => Promise.resolve('prompt'),
}));
jest.mock('../services/api', () => ({ notificationsService: { getConfig: jest.fn(), subscribe: jest.fn() } }));

global.IS_REACT_ACT_ENVIRONMENT = true;

let host;
let root;
beforeEach(() => {
  window.localStorage.clear();
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

const render = async (ui) => {
  await act(async () => { root.render(ui); await Promise.resolve(); });
};

test('the full banner keeps its pills and explanation', async () => {
  await render(<AppAccessBanner />);
  const banner = host.querySelector('.app-access-banner');
  expect(banner.classList.contains('is-compact')).toBe(false);
  expect(banner.querySelector('.app-access-pills')).not.toBeNull();
  expect(banner.querySelector('p')).not.toBeNull();
});

test('the compact banner (operations dashboard home) is one line: title, enable alerts and close', async () => {
  await render(<AppAccessBanner compact />);
  const banner = host.querySelector('.app-access-banner');
  expect(banner.classList.contains('is-compact')).toBe(true);
  expect(banner.querySelector('.app-access-pills')).toBeNull();
  expect(banner.querySelector('p')).toBeNull();
  expect(banner.querySelector('strong').getAttribute('title')).toContain('فعّل الإشعارات');
  expect(banner.querySelectorAll('button').length).toBeGreaterThanOrEqual(2);
});
