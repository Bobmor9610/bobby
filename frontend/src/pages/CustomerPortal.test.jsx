import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import coreRepository from '../repositories/coreRepository';
import CustomerPortal from './CustomerPortal';

jest.mock('../context/AuthContext', () => ({ useAuth: () => ({ user: { email: 'client@example.test' } }) }));
jest.mock('../context/LangContext', () => ({ useLang: () => ({ lang: 'en' }) }));
jest.mock('../repositories/coreRepository', () => ({ __esModule: true, default: { projects: { listCustomerProjects: jest.fn(), getCustomerProject: jest.fn(), getCustomerProjectActivity: jest.fn(), getCustomerProjectSchool: jest.fn(), getProgress: jest.fn(), getCustomerInstallationReport: jest.fn(), exportCustomerInstallationReport: jest.fn() } } }));
global.IS_REACT_ACT_ENVIRONMENT = true;
beforeEach(() => {
  jest.resetAllMocks();
  coreRepository.projects.getProgress.mockResolvedValue({ schools: {}, equipment: {} });
  coreRepository.projects.getCustomerProjectActivity.mockResolvedValue({ items: [], page: { limit: 20, offset: 0, total: 0 } });
  coreRepository.projects.getCustomerInstallationReport.mockResolvedValue({ project: { id: 7, name: 'Schools' }, schools: [] });
});

it('shows real linked project progress and public stage evidence', async () => {
  coreRepository.projects.listCustomerProjects.mockResolvedValue([
    { id: 7, name: 'School AC 2026', project_code: 'SCH-26', status: 'active' },
    { id: 8, name: 'Revoked project', project_code: 'OLD', status: 'revoked' },
    { id: 9, name: 'Completed project', status: 'completed' },
  ]);
  const sites = [{ id: 1, school_name: 'School 101', city: { code: 'riyadh', nameAr: 'الرياض', nameEn: 'Riyadh' }, educationOffice: 'North Riyadh', execution: { stage: 'closed' } }, { id: 2, school_name: 'School 102', execution: { stage: 'correction_required' } }];
  coreRepository.projects.getCustomerProject.mockImplementation(async (_projectId, params = {}) => {
    const pageSites = params.stage === 'correction_required' ? [sites[1]] : sites;
    return {
      project: { id: 7, name: 'School AC 2026' }, summary: { total: 2, closed: 1, completionPercentage: 50 },
      sites: pageSites, page: { limit: 20, offset: params.offset || 0, total: pageSites.length }, events: [], evidence: [{ id: 4, fileName: 'closure.pdf' }],
    };
  });
  coreRepository.projects.getProgress.mockResolvedValue({
    project: { id: 7, code: 'SCH-26', name: 'School AC 2026' },
    schools: { baseline: 3, closed: 1 }, equipment: { baseline: 8, accepted: 3 },
    breakdowns: { areas: [], teams: [], equipmentTypes: [] }, milestones: [], blockers: [], rows: [], page: { total: 0 },
    internalNote: 'private', actorUserId: 9, technicianName: 'private', objectKey: 'private/key',
  });
  coreRepository.projects.getCustomerProjectActivity.mockResolvedValue({
    items: [{ id: 12, schoolCode: 'SCH-101', schoolName: 'School 101', city: { code: 'riyadh', nameAr: 'الرياض', nameEn: 'Riyadh' }, educationOffice: 'North Riyadh', toStage: 'closed', publicNote: 'School closure', evidence: [{ id: 4, fileName: 'closure.pdf', visibility: 'client' }] }],
    page: { limit: 20, offset: 0, total: 1 },
  });
  const container = document.createElement('div'); document.body.appendChild(container); const root = createRoot(container);
  await act(async () => { root.render(<CustomerPortal />); await new Promise((resolve) => setTimeout(resolve, 0)); });
  const button = [...container.querySelectorAll('button')].find((item) => item.textContent.includes('School AC 2026'));
  expect(container.textContent).not.toContain('Revoked project');
  expect(container.textContent).toContain('Completed project');
  await act(async () => { button.dispatchEvent(new MouseEvent('click', { bubbles: true })); await new Promise((resolve) => setTimeout(resolve, 0)); });
  expect(container.textContent).toContain('School closure');
  expect(container.textContent).toContain('33.3%');
  expect(container.textContent).toContain('Accepted equipment');
  expect(container.textContent).toContain('37.5%');
  expect(container.querySelectorAll('.customer-analytics:not(.customer-installation-coverage) progress')).toHaveLength(2);
  expect(container.querySelector('.customer-analytics:not(.customer-installation-coverage) progress').value).toBe(33.3);
  expect(container.textContent).toContain('School 101');
  expect(container.textContent).toContain('Riyadh');
  expect(container.textContent).toContain('North Riyadh');
  expect(container.textContent).toContain('closure.pdf');
  expect(container.querySelector('.customer-project-activity .evidence-gallery-document')).toBeTruthy();
  expect(container.textContent).not.toContain('internal');
  expect(container.textContent).not.toContain('private');
  expect(coreRepository.projects.getCustomerProject).toHaveBeenCalledWith(7, { limit: 20, offset: 0 });
  expect(coreRepository.projects.getProgress).toHaveBeenCalledWith(7);
  expect(coreRepository.projects.getCustomerProjectActivity).toHaveBeenCalledWith(7, { limit: 20, offset: 0 });
  await act(async () => {
    const filter = container.querySelector('select');
    filter.value = 'correction_required';
    filter.dispatchEvent(new Event('change', { bubbles: true }));
  });
  const [fromInput] = container.querySelectorAll('input[type="date"]');
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(fromInput, '2026-09-01');
    fromInput.dispatchEvent(new Event('input', { bubbles: true }));
  });
  const [, toInput] = container.querySelectorAll('input[type="date"]');
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(toInput, '2026-09-30');
    toInput.dispatchEvent(new Event('input', { bubbles: true }));
  });
  expect(coreRepository.projects.getCustomerProject).toHaveBeenCalledTimes(1);
  await act(async () => {
    container.querySelector('form.customer-portal-toolbar').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
  expect(container.querySelector('.customer-project-schools').textContent).toContain('School 102');
  expect(container.querySelector('.customer-project-schools').textContent).not.toContain('School 101');
  expect(coreRepository.projects.getCustomerProject).toHaveBeenLastCalledWith(7, expect.objectContaining({ stage: 'correction_required', installedFrom: '2026-09-01', installedTo: '2026-09-30' }));
  await act(async () => root.unmount()); container.remove();
});

it('opens a school detail view with equipment progress and history when its card is clicked', async () => {
  coreRepository.projects.listCustomerProjects.mockResolvedValue([{ id: 7, name: 'School AC 2026', project_code: 'SCH-26', status: 'active' }]);
  coreRepository.projects.getCustomerProject.mockResolvedValue({
    project: { id: 7, name: 'School AC 2026' },
    summary: { total: 1, closed: 0, completionPercentage: 0 },
    sites: [{ id: 1, school_code: 'SC-1', school_name: 'School 101', project_area_id: 13, execution: { stage: 'installed' } }],
    page: { limit: 20, offset: 0, total: 1 },
    installedToday: 2,
  });
  coreRepository.projects.getCustomerProjectSchool.mockResolvedValue({
    site: {
      id: 1,
      school_code: 'SC-1',
      school_name: 'School 101',
      execution: { stage: 'installed' },
      project_site_equipment_targets: [{ equipment_type_id: 7, baseline_unit_count: 4, project_equipment_types: { code: 'window', name_en: 'Window AC' } }],
      equipment: [{ equipment_type_id: 7, delivered_unit_count: 4, installed_unit_count: 3, accepted_unit_count: 0, installed_at: '2026-09-10T08:00:00Z' }],
    },
    events: [{ id: 90, project_site_id: 1, event_type: 'stage_changed', to_stage: 'installed', public_note: 'Installed by the crew', occurred_at: '2026-09-01T10:00:00Z' }],
    evidence: [
      { id: 4, fileName: 'install.jpg', contentType: 'image/jpeg', eventId: 90, category: 'installation' },
      { id: 5, fileName: 'serial.jpg', contentType: 'image/jpeg', eventId: 90, category: 'serial_number' },
    ],
  });
  const container = document.createElement('div'); document.body.appendChild(container); const root = createRoot(container);
  await act(async () => { root.render(<CustomerPortal />); await new Promise((resolve) => setTimeout(resolve, 0)); });
  await act(async () => {
    [...container.querySelectorAll('button')].find((item) => item.textContent.includes('School AC 2026')).click();
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
  expect(container.textContent).toContain('Installed today');
  expect(container.querySelector('.customer-installed-today').textContent).toContain('2');
  const schoolCard = [...container.querySelectorAll('.customer-school-card')].find((item) => item.textContent.includes('School 101'));
  expect(schoolCard).toBeTruthy();
  await act(async () => { schoolCard.click(); await new Promise((resolve) => setTimeout(resolve, 0)); });
  expect(coreRepository.projects.getCustomerProjectSchool).toHaveBeenCalledWith(7, 1);
  expect(container.textContent).toContain('Window AC');
  expect(container.textContent).toContain('Installed by the crew');
  expect(container.textContent).toContain('Installed date');
  expect(container.querySelector('.evidence-gallery-grid img')).toBeTruthy();
  const sections = [...container.querySelectorAll('.customer-evidence-section')];
  expect(sections).toHaveLength(2);
  expect(sections.map((section) => section.querySelector('h3').textContent)).toEqual(['Serial number', 'Installation']);
  expect(sections[0].querySelector('img').getAttribute('alt')).toBe('serial.jpg');
  expect(sections[1].querySelector('img').getAttribute('alt')).toBe('install.jpg');
  const backButton = [...container.querySelectorAll('button')].find((item) => item.textContent.includes('Back to schools'));
  await act(async () => { backButton.click(); });
  expect(container.textContent).toContain('School 101');
  await act(async () => root.unmount()); container.remove();
});

it('shows a photo-count badge on a school card when the site has client-visible evidence', async () => {
  coreRepository.projects.listCustomerProjects.mockResolvedValue([{ id: 7, name: 'School AC 2026', project_code: 'SCH-26', status: 'active' }]);
  coreRepository.projects.getCustomerProject.mockResolvedValue({
    project: { id: 7, name: 'School AC 2026' },
    summary: { total: 1, closed: 0, completionPercentage: 0 },
    sites: [{ id: 1, school_code: 'SC-1', school_name: 'School 101', evidenceCount: 3, execution: { stage: 'installed' } }],
    page: { limit: 20, offset: 0, total: 1 },
  });
  const container = document.createElement('div'); document.body.appendChild(container); const root = createRoot(container);
  await act(async () => { root.render(<CustomerPortal />); await new Promise((resolve) => setTimeout(resolve, 0)); });
  await act(async () => {
    [...container.querySelectorAll('button')].find((item) => item.textContent.includes('School AC 2026')).click();
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
  const schoolCard = [...container.querySelectorAll('.customer-school-card')].find((item) => item.textContent.includes('School 101'));
  expect(schoolCard.textContent).toContain('3');
  await act(async () => root.unmount()); container.remove();
});

it('shows installation coverage stats, per-type totals, and an export button', async () => {
  coreRepository.projects.listCustomerProjects.mockResolvedValue([{ id: 7, name: 'School AC 2026', project_code: 'SCH-26', status: 'active' }]);
  coreRepository.projects.getCustomerProject.mockResolvedValue({
    project: { id: 7, name: 'School AC 2026', project_code: 'SCH-26' },
    summary: { unassigned: 0, assigned: 0, delivered: 0, installed: 0, correction_required: 0, inspected: 0, closed: 1, completionPercentage: 100 },
    sites: [{ id: 1, school_code: 'SC-1', school_name: 'School 101', evidenceCount: 0, execution: { stage: 'closed' } }],
    page: { limit: 20, offset: 0, total: 1 },
  });
  coreRepository.projects.getProgress.mockResolvedValue({ schools: { baseline: 1, closed: 1 }, equipment: { baseline: 4, accepted: 4 } });
  coreRepository.projects.getCustomerInstallationReport.mockResolvedValue({
    project: { id: 7, name: 'School AC 2026' },
    schools: [{
      id: 1, schoolCode: 'SC-1', schoolName: 'School 101',
      equipment: [{ code: 'split', nameAr: 'إسبليت', nameEn: 'Split', installedUnitCount: 4 }],
      serialNumberEvidence: [{ id: 5, fileName: 'serial.jpg' }],
      installationEvidence: [],
      oldUnitEvidence: [],
    }],
  });
  const container = document.createElement('div'); document.body.appendChild(container); const root = createRoot(container);
  await act(async () => { root.render(<CustomerPortal />); await new Promise((resolve) => setTimeout(resolve, 0)); });
  await act(async () => {
    [...container.querySelectorAll('button')].find((item) => item.textContent.includes('School AC 2026')).click();
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
  expect(container.textContent).toContain('Split: 4 installed');
  const exportButton = [...container.querySelectorAll('button')].find((item) => item.textContent.includes('Export report'));
  expect(exportButton).toBeTruthy();
  await act(async () => { exportButton.click(); await new Promise((resolve) => setTimeout(resolve, 0)); });
  expect(coreRepository.projects.exportCustomerInstallationReport).toHaveBeenCalledWith(7, {});
  await act(async () => root.unmount()); container.remove();
});

it('exports a date-scoped report only once an installed-date range is selected', async () => {
  coreRepository.projects.listCustomerProjects.mockResolvedValue([{ id: 7, name: 'School AC 2026', project_code: 'SCH-26', status: 'active' }]);
  coreRepository.projects.getCustomerProject.mockResolvedValue({
    project: { id: 7, name: 'School AC 2026', project_code: 'SCH-26' },
    summary: { unassigned: 0, assigned: 0, delivered: 0, installed: 0, correction_required: 0, inspected: 0, closed: 1, completionPercentage: 100 },
    sites: [{ id: 1, school_code: 'SC-1', school_name: 'School 101', evidenceCount: 0, execution: { stage: 'closed' } }],
    page: { limit: 20, offset: 0, total: 1 },
  });
  coreRepository.projects.getProgress.mockResolvedValue({ schools: { baseline: 1, closed: 1 }, equipment: { baseline: 4, accepted: 4 } });
  const container = document.createElement('div'); document.body.appendChild(container); const root = createRoot(container);
  await act(async () => { root.render(<CustomerPortal />); await new Promise((resolve) => setTimeout(resolve, 0)); });
  await act(async () => {
    [...container.querySelectorAll('button')].find((item) => item.textContent.includes('School AC 2026')).click();
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
  const dateRangeExportButton = () => [...container.querySelectorAll('button')].find((item) => item.textContent === 'Export report for selected dates');
  expect(dateRangeExportButton().disabled).toBe(true);
  const [fromInput] = container.querySelectorAll('input[type="date"]');
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(fromInput, '2026-09-01');
    fromInput.dispatchEvent(new Event('input', { bubbles: true }));
  });
  expect(dateRangeExportButton().disabled).toBe(false);
  await act(async () => { dateRangeExportButton().click(); await new Promise((resolve) => setTimeout(resolve, 0)); });
  expect(coreRepository.projects.exportCustomerInstallationReport).toHaveBeenCalledWith(7, { installedFrom: '2026-09-01' });
  await act(async () => root.unmount()); container.remove();
});

it('renders a server-owned total and requests subsequent pages without loading the dataset', async () => {
  coreRepository.projects.listCustomerProjects.mockResolvedValue([{ id: 7, name: 'Paged project' }]);
  coreRepository.projects.getCustomerProject.mockResolvedValue({
    project: { id: 7, name: 'Paged project' },
    summary: { total: 41, unassigned: 1, assigned: 10, delivered: 8, installed: 7, correction_required: 3, inspected: 6, closed: 6, completionPercentage: 15 },
    sites: [{ id: 1, school_name: 'Page one school', execution: { stage: 'assigned' } }],
    page: { limit: 20, offset: 0, total: 41 }, events: [], evidence: [],
  });
  coreRepository.projects.getCustomerProjectActivity.mockResolvedValue({ items: [{ id: 1, schoolName: 'Page one update', evidence: [] }], page: { limit: 20, offset: 0, total: 41 } });
  const container = document.createElement('div'); document.body.appendChild(container); const root = createRoot(container);
  await act(async () => { root.render(<CustomerPortal />); await new Promise((resolve) => setTimeout(resolve, 0)); });
  await act(async () => { container.querySelector('.customer-project-button').click(); await new Promise((resolve) => setTimeout(resolve, 0)); });
  expect(container.querySelector('.customer-school-panel').textContent).toContain('41 Schools');
  expect(container.querySelector('nav').textContent).toContain('1 / 3');
  await act(async () => { [...container.querySelectorAll('.customer-school-panel nav button')].find((button) => button.textContent.includes('Next')).click(); await new Promise((resolve) => setTimeout(resolve, 0)); });
  expect(coreRepository.projects.getCustomerProject).toHaveBeenLastCalledWith(7, { limit: 20, offset: 20 });
  expect(container.querySelector('.customer-activity-panel').textContent).toContain('1 / 3');
  await act(async () => { [...container.querySelectorAll('.customer-activity-panel nav button')].find((button) => button.textContent.includes('Next')).click(); await new Promise((resolve) => setTimeout(resolve, 0)); });
  expect(coreRepository.projects.getCustomerProjectActivity).toHaveBeenLastCalledWith(7, { limit: 20, offset: 20 });
  await act(async () => root.unmount()); container.remove();
});

it('retries the requested project after its first load fails', async () => {
  coreRepository.projects.listCustomerProjects.mockResolvedValue([{ id: 7, name: 'Retry project' }]);
  coreRepository.projects.getCustomerProject.mockRejectedValueOnce(new Error('private provider detail'));
  const container = document.createElement('div'); document.body.appendChild(container); const root = createRoot(container);
  await act(async () => { root.render(<CustomerPortal />); });
  await act(async () => { container.querySelector('.customer-project-button').click(); });
  expect(container.textContent).not.toContain('private provider detail');
  coreRepository.projects.getCustomerProject.mockResolvedValue({ project: { id: 7, name: 'Recovered project' }, sites: [], summary: {}, page: { limit: 20, offset: 0, total: 0 }, evidence: [] });
  await act(async () => { [...container.querySelectorAll('button')].find((button) => button.textContent.includes('Retry')).click(); });
  expect(container.textContent).toContain('Recovered project');
  expect(container.textContent).toContain('No baseline is available');
  expect(container.textContent).not.toContain('0%');
  await act(async () => root.unmount()); container.remove();
});
