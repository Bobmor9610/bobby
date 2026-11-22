import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import apiClient, { footerService, homeService, notificationsService, orderSourceService } from '../services/api';
import coreRepository from '../repositories/coreRepository';
import toast from 'react-hot-toast';
import AdminSettings from './AdminSettings';

let mockHash = '';

jest.mock('react-hot-toast', () => ({ success: jest.fn(), error: jest.fn() }));

jest.mock('react-router-dom', () => ({
  Link: ({ children, to }) => <a href={to}>{children}</a>,
  Navigate: ({ to }) => <span data-navigate={to} />,
  useLocation: () => ({ hash: mockHash }),
}));

jest.mock('../context/LangContext', () => ({
  useLang: () => ({ lang: 'en' }),
}));

jest.mock('../services/api', () => ({
  __esModule: true,
  default: { get: jest.fn().mockResolvedValue({ data: { message: 'ok' } }) },
  footerService: { adminGet: jest.fn().mockResolvedValue({ data: { footer: {} } }), update: jest.fn() },
  homeService: { adminGet: jest.fn().mockResolvedValue({ data: { homeSettings: {} } }) },
  notificationsService: { getConfig: jest.fn().mockResolvedValue({ data: { enabled: true } }) },
  orderSourceService: { list: jest.fn().mockResolvedValue({ data: { sources: [], queues: {} } }) },
}));

jest.mock('../repositories/coreRepository', () => ({
  __esModule: true,
  default: {
    operations: {
      getSummary: jest.fn().mockResolvedValue({ summary: { totalOrders: 0, activeOrders: 0 } }),
      getAssignmentSettings: jest.fn().mockResolvedValue({ assignmentSettings: {} }),
    },
    orderIntake: {
      getAdminDeviceCatalog: jest.fn().mockResolvedValue({
        revision: 1,
        deviceTypes: [],
        auditEvents: [],
      }),
      updateAdminDeviceCatalog: jest.fn(),
    },
  },
}));

global.IS_REACT_ACT_ENVIRONMENT = true;

describe('AdminSettings access model', () => {
  beforeEach(() => {
    apiClient.get.mockResolvedValue({ data: { message: 'ok' } });
    notificationsService.getConfig.mockResolvedValue({ data: { enabled: true } });
    coreRepository.operations.getSummary.mockResolvedValue({ summary: { totalOrders: 0, activeOrders: 0 } });
    homeService.adminGet.mockResolvedValue({ data: { homeSettings: {} } });
    footerService.adminGet.mockResolvedValue({ data: { footer: {} } });
    orderSourceService.list.mockResolvedValue({ data: { sources: [], queues: {} } });
    coreRepository.operations.getAssignmentSettings.mockResolvedValue({ assignmentSettings: {} });
    coreRepository.orderIntake.getAdminDeviceCatalog.mockResolvedValue({
      revision: 1,
      deviceTypes: [],
      auditEvents: [],
    });
  });

  it('documents current school project, regional manager, and technician boundaries', async () => {
    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);

    await act(async () => {
      root.render(<AdminSettings />);
      await new Promise((resolve) => setTimeout(resolve, 0));
    });

    const accessButton = Array.from(container.querySelectorAll('button'))
      .find((button) => button.textContent.includes('Access and roles'));
    expect(accessButton).toBeDefined();

    await act(async () => {
      accessButton.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });

    expect(container.textContent).toContain('School project access');
    expect(container.textContent).toContain('Administration and operations manager');
    expect(container.textContent).toContain('Regional technician manager');
    expect(container.textContent).toContain('Linked regional team only');
    expect(container.textContent).toContain('Technician member');
    expect(container.textContent).toContain('Assigned orders only');
    expect(container.querySelector('a[href="/admin/projects"]')).not.toBeNull();
    expect(container.querySelector('a[href="/admin/accounts"]')).not.toBeNull();

    await act(async () => root.unmount());
    container.remove();
  });

  it('opens the centralized AC catalog from its own settings tab', async () => {
    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);

    await act(async () => {
      root.render(<AdminSettings />);
      await new Promise((resolve) => setTimeout(resolve, 0));
    });

    const catalogButton = Array.from(container.querySelectorAll('button'))
      .find((button) => button.textContent.includes('AC catalog'));
    expect(catalogButton).toBeDefined();

    await act(async () => {
      catalogButton.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });

    expect(container.querySelector('#admin-settings-catalog')).not.toBeNull();
    expect(container.textContent).toContain('Available device catalog');
    expect(container.textContent).toContain('Add type');
    expect(container.querySelector('#admin-settings-content')).toBeNull();

    await act(async () => root.unmount());
    container.remove();
  });

  it('separates the bounded smart refresh from the explicit full Zamil sync', async () => {
    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);

    await act(async () => {
      root.render(<AdminSettings />);
      await new Promise((resolve) => setTimeout(resolve, 0));
    });

    const connectionsButton = Array.from(container.querySelectorAll('button'))
      .find((button) => button.textContent.includes('Connections'));
    expect(connectionsButton).toBeDefined();

    await act(async () => {
      connectionsButton.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });

    const buttons = Array.from(container.querySelectorAll('button'));
    expect(buttons.some((button) => button.textContent.includes('Smart refresh now'))).toBe(true);
    expect(buttons.some((button) => button.textContent.includes('Full sync'))).toBe(true);
    expect(container.textContent).toContain('reconciles today and nearby tasks');

    await act(async () => root.unmount());
    container.remove();
  });

  it('redirects the old assignment settings anchor to the assignments section', async () => {
    mockHash = '#admin-settings-assignment';
    const container = document.createElement('div');
    const root = createRoot(container);
    await act(async () => {
      root.render(<AdminSettings />);
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    expect(container.querySelector('[data-navigate="/admin/operations/assignments?tab=settings"]')).not.toBeNull();
    expect(container.textContent).not.toContain('Save assignment settings');
    mockHash = '';
    await act(async () => root.unmount());
  });

  it('saves the footer with the loaded revision and shows the current version on a stale conflict', async () => {
    mockHash = '#admin-settings-content';
    footerService.adminGet.mockResolvedValue({ data: { footer: { aboutText: 'Mine' }, updatedAt: '2026-11-17T08:00:00.123456+00:00' } });
    footerService.update.mockReset();
    footerService.update.mockRejectedValueOnce(Object.assign(new Error('stale'), { response: { status: 409, data: {
      code: 'STALE_CONTENT_SETTINGS', footer: { aboutText: 'Theirs' }, updatedAt: '2026-11-17T08:05:00.000Z' } } }));
    footerService.update.mockResolvedValueOnce({ data: { footer: { aboutText: 'Theirs' }, updatedAt: '2026-11-17T08:06:00.000Z' } });
    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);
    await act(async () => { root.render(<AdminSettings />); await new Promise((resolve) => setTimeout(resolve, 0)); });
    const contentTab = Array.from(container.querySelectorAll('button')).find((button) => button.textContent.trim() === 'Content');
    if (contentTab) await act(async () => { contentTab.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
    const form = container.querySelector('#admin-settings-content');
    await act(async () => { form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })); await new Promise((resolve) => setTimeout(resolve, 0)); });
    expect(footerService.update.mock.calls[0][0].expectedUpdatedAt).toBe('2026-11-17T08:00:00.123456+00:00');
    expect(toast.error).toHaveBeenCalledWith(expect.stringContaining('Another admin changed the footer first'));
    expect(container.querySelector('#admin-settings-content').textContent + container.querySelector('#admin-settings-content textarea')?.value).toContain('Theirs');
    await act(async () => { form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })); await new Promise((resolve) => setTimeout(resolve, 0)); });
    expect(footerService.update.mock.calls[1][0].expectedUpdatedAt).toBe('2026-11-17T08:05:00.000Z');
    await act(async () => root.unmount());
    container.remove();
    mockHash = '';
  });
});
