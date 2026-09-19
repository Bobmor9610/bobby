import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import coreRepository from '../repositories/coreRepository';
import TechnicianManagerProjects from './TechnicianManagerProjects';

jest.mock('../repositories/coreRepository', () => ({
  __esModule: true,
  default: {
    projects: {
      listTechnicianManaged: jest.fn(),
      getExecution: jest.fn(),
      assignExecutionTechnician: jest.fn(),
    },
  },
}));

global.IS_REACT_ACT_ENVIRONMENT = true;

const dashboard = {
  project: { id: 7, name: 'مشروع مدارس الرياض' },
  summary: { total: 2, assigned: 1, delivered: 0, installed: 1, inspected: 0, closed: 0, completionPercentage: 0 },
  teams: [{ id: 20, name: 'فريق الرياض' }],
  eligibleTechnicians: [{ userId: 14, name: 'مدير الرياض' }, { userId: 15, name: 'فني الرياض' }],
  sites: [
    {
      id: 101,
      name: 'مدرسة النور',
      site_code: 'SCH-101',
      engineer_phone: '0500000001', supervisor_phone: '0500000002', guard_phone: '0500000003', latitude: 24.7136, longitude: 46.6753,
      execution: { team_id: 20, assigned_user_id: null, stage: 'assigned', version: 1 },
    },
    {
      id: 102,
      name: 'مدرسة المستقبل',
      site_code: 'SCH-102',
      execution: { team_id: 20, assigned_user_id: 15, stage: 'installed', version: 3 },
      capabilities: { actions: ['require_correction', 'approve_inspection'] },
    },
  ],
};

describe('TechnicianManagerProjects', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    coreRepository.projects.listTechnicianManaged.mockResolvedValue([
      { id: 7, project_code: 'SCH-7', name: 'مشروع مدارس الرياض', status: 'active' },
    ]);
    coreRepository.projects.getExecution.mockResolvedValue(dashboard);
    coreRepository.projects.assignExecutionTechnician.mockResolvedValue({ version: 2 });
  });

  it('shows assigned projects separately and distributes an unstarted school to a linked technician', async () => {
    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);
    await act(async () => {
      root.render(
        <TechnicianManagerProjects lang="ar" />
      );
      await new Promise((resolve) => setTimeout(resolve, 0));
    });

    expect(container.textContent).toContain('طلبات المشاريع');
    expect(container.textContent).toContain('مشروع مدارس الرياض');
    expect(container.textContent).toContain('مدرسة النور');
    expect(container.textContent).toContain('فني الرياض');
    expect(container.textContent).toContain('غير مسند لفني');
    expect(container.textContent).toContain('الفحص');
    expect(container.querySelector('a[href="tel:0500000001"]')).toBeTruthy();
    expect([...container.querySelectorAll('a')].some((link) => link.href.includes('24.7136') && link.href.includes('46.6753'))).toBe(true);
    expect(container.querySelector('.tech-manager-open-school')).toBeTruthy();
    expect(container.querySelector('.tech-manager-add-evidence')).toBeTruthy();
    expect(container.textContent).not.toContain('إنشاء فريق');

    const select = container.querySelector('select[aria-label="إسناد مدرسة النور"]');
    await act(async () => {
      select.value = '15';
      select.dispatchEvent(new Event('change', { bubbles: true }));
      await new Promise((resolve) => setTimeout(resolve, 0));
    });

    expect(coreRepository.projects.assignExecutionTechnician).toHaveBeenCalledWith(7, {
      siteId: 101,
      technicianUserId: 15,
      expectedVersion: 1,
    });

    await act(async () => root.unmount());
    container.remove();
  });

  it('bulk assignment offers only linked members and applies selected unassigned schools', async () => {
    const container = document.createElement('div'); document.body.appendChild(container);
    const root = createRoot(container);
    await act(async () => { root.render(<TechnicianManagerProjects lang="en" />); await new Promise((resolve) => setTimeout(resolve, 0)); });

    const school = container.querySelector('input[aria-label="Select مدرسة النور"]');
    await act(async () => { school.click(); });
    const technician = container.querySelector('select[aria-label="Bulk technician"]');
    expect([...technician.options].map((option) => option.textContent)).toEqual(['Choose technician', 'مدير الرياض', 'فني الرياض']);
    await act(async () => {
      technician.value = '15';
      technician.dispatchEvent(new Event('change', { bubbles: true }));
      container.querySelector('button[aria-label="Assign selected schools"]').click();
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    expect(coreRepository.projects.assignExecutionTechnician).toHaveBeenCalledWith(7, {
      siteId: 101, technicianUserId: 15, expectedVersion: 1,
    });
    await act(async () => root.unmount()); container.remove();
  });

  it('keeps row-scoped conflict feedback and refreshes the execution page once', async () => {
    coreRepository.projects.assignExecutionTechnician.mockRejectedValue({ response: { status: 409 } });
    const container = document.createElement('div'); document.body.appendChild(container);
    const root = createRoot(container);
    await act(async () => { root.render(<TechnicianManagerProjects lang="en" />); await new Promise((resolve) => setTimeout(resolve, 0)); });
    const initialReads = coreRepository.projects.getExecution.mock.calls.length;
    const select = container.querySelector('select[aria-label="Assign مدرسة النور"]');
    await act(async () => { select.value = '15'; select.dispatchEvent(new Event('change', { bubbles: true })); await new Promise((resolve) => setTimeout(resolve, 0)); });
    expect(coreRepository.projects.getExecution).toHaveBeenCalledTimes(initialReads + 1);
    expect(container.querySelector('.tech-manager-project-row-error').textContent).toContain('changed');
    await act(async () => { [...container.querySelectorAll('[role="tab"]')].find((button) => button.textContent.includes('Inspection')).click(); });
    expect(container.textContent).toContain('مدرسة المستقبل');
    await act(async () => root.unmount()); container.remove();
  });

  it('forwards a chosen scheduled installation date when assigning a single school', async () => {
    const container = document.createElement('div'); document.body.appendChild(container);
    const root = createRoot(container);
    await act(async () => { root.render(<TechnicianManagerProjects lang="en" />); await new Promise((resolve) => setTimeout(resolve, 0)); });
    const dateInput = container.querySelector('input[aria-label="Scheduled installation date مدرسة النور"]');
    await act(async () => {
      Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set.call(dateInput, '2026-09-25');
      dateInput.dispatchEvent(new Event('input', { bubbles: true }));
    });
    const select = container.querySelector('select[aria-label="Assign مدرسة النور"]');
    await act(async () => { select.value = '15'; select.dispatchEvent(new Event('change', { bubbles: true })); await new Promise((resolve) => setTimeout(resolve, 0)); });
    expect(coreRepository.projects.assignExecutionTechnician).toHaveBeenCalledWith(7, {
      siteId: 101, technicianUserId: 15, expectedVersion: 1, scheduledInstallationDate: '2026-09-25',
    });
    await act(async () => root.unmount()); container.remove();
  });

  it('forwards a chosen scheduled installation date when bulk-assigning schools', async () => {
    const container = document.createElement('div'); document.body.appendChild(container);
    const root = createRoot(container);
    await act(async () => { root.render(<TechnicianManagerProjects lang="en" />); await new Promise((resolve) => setTimeout(resolve, 0)); });
    const school = container.querySelector('input[aria-label="Select مدرسة النور"]');
    await act(async () => { school.click(); });
    const bulkDate = container.querySelector('input[aria-label="Scheduled installation date"]');
    await act(async () => {
      Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set.call(bulkDate, '2026-09-30');
      bulkDate.dispatchEvent(new Event('input', { bubbles: true }));
    });
    const technician = container.querySelector('select[aria-label="Bulk technician"]');
    await act(async () => {
      technician.value = '15';
      technician.dispatchEvent(new Event('change', { bubbles: true }));
      container.querySelector('button[aria-label="Assign selected schools"]').click();
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    expect(coreRepository.projects.assignExecutionTechnician).toHaveBeenCalledWith(7, {
      siteId: 101, technicianUserId: 15, expectedVersion: 1, scheduledInstallationDate: '2026-09-30',
    });
    await act(async () => root.unmount()); container.remove();
  });

  it('retries an initial project-list failure with a real abort signal', async () => {
    coreRepository.projects.listTechnicianManaged
      .mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValueOnce([{ id: 7, project_code: 'SCH-7', name: 'Recovered project' }]);
    const container = document.createElement('div'); document.body.appendChild(container);
    const root = createRoot(container);
    await act(async () => { root.render(<TechnicianManagerProjects lang="en" />); await new Promise((resolve) => setTimeout(resolve, 0)); });
    const retry = [...container.querySelectorAll('button')].find((button) => button.textContent.includes('Retry'));
    await act(async () => { retry.click(); await new Promise((resolve) => setTimeout(resolve, 0)); });
    expect(coreRepository.projects.listTechnicianManaged).toHaveBeenCalledTimes(2);
    expect(coreRepository.projects.listTechnicianManaged.mock.calls[1][0].signal).toBeInstanceOf(AbortSignal);
    expect(container.textContent).toContain('Recovered project');
    await act(async () => root.unmount()); container.remove();
  });
});
