import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { NotificationMenu } from './Navbar';
import { notificationsService } from '../services/api';

let mockRole = 'operations_manager';
let mockLang = 'en';
const mockNavigate = jest.fn();

jest.mock('react-router-dom', () => ({ Link: () => null, useLocation: () => ({ pathname: '/operations-manager', hash: '' }), useNavigate: () => mockNavigate }));
jest.mock('../context/AuthContext', () => ({ useAuth: () => ({ token: 'test-token', user: { id: 1, role: mockRole } }) }));
jest.mock('../context/LangContext', () => ({ useLang: () => ({ lang: mockLang }) }));
jest.mock('../services/api', () => ({ notificationsService: { list: jest.fn(), markRead: jest.fn(), markAllRead: jest.fn().mockResolvedValue({}) } }));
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


test('shows the due-today alert in Arabic on the Arabic UI', async () => {
  mockRole = 'operations_manager';
  mockLang = 'ar';
  notificationsService.list.mockResolvedValue({ data: { unreadCount: 1, notifications: [
    { id: 8, title: 'طلبات جديدة مستحقة اليوم', kind: 'new_order_today', relatedOrderId: 71, isRead: false },
  ] } });
  const host = document.createElement('div');
  const root = createRoot(host);
  try {
    await act(async () => root.render(<NotificationMenu />));
    const alert = host.querySelector('.notification-today-alert');
    expect(alert.textContent).toBe('تنبيه: توجد مهام جديدة مستحقة اليوم');
    expect(host.textContent).not.toContain('Alert: new tasks are due today');
  } finally {
    act(() => root.unmount());
    mockLang = 'en';
  }
});

test.each([
  ['admin', '/admin/operations/orders/42'],
  ['operations_manager', '/operations-manager/orders/42'],
  ['technician', '/technician/orders/42'],
  ['customer_service', '/customer-service/orders/42'],
])('opens the actual order details for %s without legacy focusOrder', async (role, expected) => {
  mockRole = role;
  mockNavigate.mockClear();
  notificationsService.list.mockResolvedValue({ data: { unreadCount: 1, notifications: [{ id: 42, title: 'Scoped note', kind: 'internal_message', relatedOrderId: 42, isRead: false }] } });
  notificationsService.markRead.mockResolvedValue({});
  const host = document.createElement('div');
  const root = createRoot(host);
  try {
    await act(async () => root.render(<NotificationMenu />));
    await act(async () => host.querySelector('.notification-button').click());
    const item = [...host.querySelectorAll('.notification-item')].find(node => node.textContent.includes('Scoped note'));
    await act(async () => item.click());
    expect(mockNavigate).toHaveBeenCalledWith(expected);
  } finally { act(() => root.unmount()); }
});

test.each([
  ['operations_manager', 'day_close_reminder', '/operations-manager/operations-date?date=2026-12-01'],
  ['admin', 'day_close_summary', '/admin/operations-date?date=2026-12-01'],
])('opens the end-of-day report of the notification date for %s (%s)', async (role, kind, expected) => {
  mockRole = role;
  mockNavigate.mockClear();
  notificationsService.list.mockResolvedValue({ data: { unreadCount: 1, notifications: [{ id: 51, title: 'Day close', body: 'لم يُغلق اليوم.\nتاريخ التشغيل: 2026-12-01', kind, relatedOrderId: null, isRead: false }] } });
  notificationsService.markRead.mockResolvedValue({});
  const host = document.createElement('div');
  const root = createRoot(host);
  try {
    await act(async () => root.render(<NotificationMenu />));
    await act(async () => host.querySelector('.notification-button').click());
    const item = [...host.querySelectorAll('.notification-item')].find(node => node.textContent.includes('Day close'));
    await act(async () => item.click());
    expect(mockNavigate).toHaveBeenCalledWith(expected);
  } finally { act(() => root.unmount()); }
});

const openFinanceAlert = async (role) => {
  mockRole = role;
  mockNavigate.mockClear();
  notificationsService.list.mockResolvedValue({ data: { unreadCount: 1, notifications: [{ id: 61, title: 'Finance alert', kind: 'aw_finance', relatedOrderId: null, isRead: false }] } });
  notificationsService.markRead.mockResolvedValue({});
  const host = document.createElement('div');
  const root = createRoot(host);
  try {
    await act(async () => root.render(<NotificationMenu />));
    await act(async () => host.querySelector('.notification-button').click());
    const item = [...host.querySelectorAll('.notification-item')].find(node => node.textContent.includes('Finance alert'));
    await act(async () => item.click());
  } finally { act(() => root.unmount()); }
};

test('an aw_finance alert opens the requests queue for the accountant', async () => {
  await openFinanceAlert('accountant');
  expect(mockNavigate).toHaveBeenCalledWith('/accountant/requests');
});

test('an aw_finance alert navigates nowhere for the admin', async () => {
  await openFinanceAlert('admin');
  expect(mockNavigate).not.toHaveBeenCalled();
});
