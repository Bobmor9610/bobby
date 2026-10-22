import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { NotificationMenu } from './Navbar';
import { notificationsService } from '../services/api';

jest.mock('react-router-dom', () => ({ Link: () => null, useLocation: () => ({ pathname: '/operations-manager', hash: '' }), useNavigate: () => jest.fn() }));
jest.mock('../context/AuthContext', () => ({ useAuth: () => ({ token: 'test-token', user: { id: 1, role: 'operations_manager' } }) }));
jest.mock('../context/LangContext', () => ({ useLang: () => ({ lang: 'en' }) }));
jest.mock('../services/api', () => ({ notificationsService: { list: jest.fn(), markRead: jest.fn() } }));
jest.mock('../utils/mobileNative', () => ({ sendAppNotification: jest.fn() }));
global.IS_REACT_ACT_ENVIRONMENT = true;

test('keeps same-day arrivals visible until read and exposes device setup', async () => {
  notificationsService.list.mockResolvedValue({ data: { unreadCount: 1, notifications: [
    { id: 7, title: 'Today task', kind: 'new_order_today', relatedOrderId: 70, isRead: false },
  ] } });
  const host = document.createElement('div');
  const root = createRoot(host);
  const invalidate = jest.fn();
  window.addEventListener('operations-updated', invalidate);
  await act(async () => root.render(<NotificationMenu />));
  expect(invalidate).toHaveBeenCalledTimes(1);
  window.removeEventListener('operations-updated', invalidate);
  expect(host.textContent).toContain('Alert: new tasks are due today');
  act(() => host.querySelector('.notification-today-alert').click());
  expect(host.textContent).toContain('Today task');
  const setup = jest.fn();
  window.addEventListener('open-notification-settings', setup);
  act(() => host.querySelector('.notification-panel button').click());
  expect(setup).toHaveBeenCalledTimes(1);
  window.removeEventListener('open-notification-settings', setup);
  act(() => root.unmount());
});
