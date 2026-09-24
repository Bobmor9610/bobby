import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import coreRepository from '../repositories/coreRepository';
import ProjectSchoolPage from './ProjectSchoolPage';

URL.createObjectURL = jest.fn(() => 'blob:preview');
URL.revokeObjectURL = jest.fn();

jest.mock('react-router-dom', () => ({
  Link: ({ children, to }) => <a href={to}>{children}</a>,
  useParams: () => ({ projectId: '5', siteId: '41' }),
}));
var mockUseAuth = jest.fn(() => ({ user: { role: 'admin' } }));
jest.mock('../context/AuthContext', () => ({ useAuth: () => mockUseAuth() }));
jest.mock('../context/LangContext', () => ({ useLang: () => ({ lang: 'en' }) }));
jest.mock('../repositories/coreRepository', () => ({
  __esModule: true,
  default: { projects: { getExecution: jest.fn(), executeAction: jest.fn(), setEvidenceVisibility: jest.fn(), addExecutionSiteEvidence: jest.fn(), getSchoolFormOptions: jest.fn(), getSchool: jest.fn() } },
}));

global.IS_REACT_ACT_ENVIRONMENT = true;

describe('ProjectSchoolPage', () => {
  beforeEach(() => { mockUseAuth.mockReturnValue({ user: { role: 'admin' } }); });

  it('offers school detail editing to managers only', async () => {
    const data = {
      project: { id: 5, name: 'School AC 2026' },
      teams: [],
      sites: [{ id: 41, site_code: 'SCH-041', name: 'School 41', address: 'Riyadh', execution: { id: 7, stage: 'assigned', version: 1 }, capabilities: { actions: [] }, equipment: [] }],
      events: [],
    };
    coreRepository.projects.getExecution.mockResolvedValue(data);
    for (const [role, visible] of [['admin', true], ['operations_manager', true], ['technician', false]]) {
      mockUseAuth.mockReturnValue({ user: { role, id: 9 } });
      const container = document.createElement('div'); document.body.appendChild(container); const root = createRoot(container);
      await act(async () => { root.render(<ProjectSchoolPage />); await new Promise((resolve) => setTimeout(resolve, 0)); });
      expect(Boolean(container.querySelector('[data-testid="school-page-edit"]'))).toBe(visible);
      await act(async () => root.unmount()); container.remove();
    }
  });

  it('renders one exact school with baseline, actuals, evidence, history, blocker, assignment, and next actions', async () => {
    coreRepository.projects.getExecution.mockResolvedValue({
      project: { id: 5, name: 'School AC 2026' },
      teams: [{ id: 4, name: 'Riyadh Team' }],
      sites: [{
        id: 41, site_code: 'SCH-041', name: 'School 41', address: 'Riyadh', latitude: 24.7136, longitude: 46.6753, engineer_name: 'Engineer A', engineer_phone: '0500000001',
        execution: { id: 7, team_id: 4, assigned_user_id: 18, stage: 'correction_required', version: 4, correction_reason: 'Replace damaged drain pipe', users: { name: 'Field Technician' } },
        capabilities: { actions: ['admin_override'] },
        equipment: [{ equipment_type_id: 71, baseline_unit_count: 2, delivered_unit_count: 2, installed_unit_count: 1, accepted_unit_count: 0, project_equipment_types: { name_en: 'Window AC' } }],
      }],
      events: [{ id: 90, project_site_id: 41, event_type: 'correction_requested', occurred_at: '2026-08-31T10:00:00Z', public_note: 'Correction required', project_execution_evidence: [{ id: 8, file_name: 'inspection.pdf', evidence_kind: 'inspection_report', evidence_category: 'old_unit' }] }],
    });
    const container = document.createElement('div'); document.body.appendChild(container); const root = createRoot(container);
    await act(async () => { root.render(<ProjectSchoolPage />); await new Promise((resolve) => setTimeout(resolve, 0)); });
    expect(coreRepository.projects.getExecution).toHaveBeenCalledWith(5, expect.objectContaining({ siteId: 41, limit: 1 }));
    for (const text of ['School 41', 'SCH-041', 'Window AC', '2', '1', 'Riyadh Team', 'Field Technician', 'Correction required', 'Replace damaged drain pipe', 'inspection.pdf', 'Administrative override', 'Old unit']) {
      expect(container.textContent).toContain(text);
    }
    expect(container.querySelector('a[href="tel:0500000001"]')).toBeTruthy();
    expect([...container.querySelectorAll('a')].some((link) => link.href.includes('24.7136') && link.href.includes('46.6753'))).toBe(true);
    await act(async () => root.unmount()); container.remove();
  });

  it('changes an evidence file visibility and reloads the execution record', async () => {
    const buildData = () => ({
      project: { id: 5, name: 'School AC 2026' },
      teams: [{ id: 4, name: 'Riyadh Team' }],
      sites: [{
        id: 41, site_code: 'SCH-041', name: 'School 41', address: 'Riyadh',
        execution: { id: 7, team_id: 4, assigned_user_id: 18, stage: 'correction_required', version: 4, correction_reason: 'Replace damaged drain pipe', users: { name: 'Field Technician' } },
        capabilities: { actions: ['admin_override'] },
        equipment: [{ equipment_type_id: 71, baseline_unit_count: 2, delivered_unit_count: 2, installed_unit_count: 1, accepted_unit_count: 0, project_equipment_types: { name_en: 'Window AC' } }],
      }],
      events: [{ id: 90, project_site_id: 41, event_type: 'correction_requested', occurred_at: '2026-08-31T10:00:00Z', public_note: 'Correction required', project_execution_evidence: [{ id: 501, file_name: 'x.jpg', content_type: 'image/jpeg', visibility: 'internal' }] }],
    });
    coreRepository.projects.getExecution.mockResolvedValue(buildData());
    coreRepository.projects.setEvidenceVisibility.mockResolvedValue({ id: 501, visibility: 'client' });
    const container = document.createElement('div'); document.body.appendChild(container); const root = createRoot(container);
    await act(async () => { root.render(<ProjectSchoolPage />); await new Promise((resolve) => setTimeout(resolve, 0)); });
    const toggle = container.querySelector('[data-testid="evidence-visibility-toggle-501"]');
    await act(async () => { toggle.click(); });
    expect(coreRepository.projects.setEvidenceVisibility).toHaveBeenCalledWith(5, 501, 'client');
    expect(coreRepository.projects.getExecution).toHaveBeenCalledTimes(2);
    await act(async () => root.unmount()); container.remove();
  });

  it('surfaces an inline error and leaves the toggle retryable when the visibility change fails', async () => {
    const buildData = () => ({
      project: { id: 5, name: 'School AC 2026' },
      teams: [{ id: 4, name: 'Riyadh Team' }],
      sites: [{
        id: 41, site_code: 'SCH-041', name: 'School 41', address: 'Riyadh',
        execution: { id: 7, team_id: 4, assigned_user_id: 18, stage: 'correction_required', version: 4, correction_reason: 'Replace damaged drain pipe', users: { name: 'Field Technician' } },
        capabilities: { actions: ['admin_override'] },
        equipment: [{ equipment_type_id: 71, baseline_unit_count: 2, delivered_unit_count: 2, installed_unit_count: 1, accepted_unit_count: 0, project_equipment_types: { name_en: 'Window AC' } }],
      }],
      events: [{ id: 90, project_site_id: 41, event_type: 'correction_requested', occurred_at: '2026-08-31T10:00:00Z', public_note: 'Correction required', project_execution_evidence: [{ id: 501, file_name: 'x.jpg', content_type: 'image/jpeg', visibility: 'internal' }] }],
    });
    coreRepository.projects.getExecution.mockResolvedValue(buildData());
    coreRepository.projects.setEvidenceVisibility.mockRejectedValueOnce(new Error('network down'));
    const container = document.createElement('div'); document.body.appendChild(container); const root = createRoot(container);
    await act(async () => { root.render(<ProjectSchoolPage />); await new Promise((resolve) => setTimeout(resolve, 0)); });
    const toggle = container.querySelector('[data-testid="evidence-visibility-toggle-501"]');
    await act(async () => { toggle.click(); });
    expect(container.textContent).toContain('Could not load this school.');
    expect(coreRepository.projects.getExecution).toHaveBeenCalledTimes(1);
    coreRepository.projects.setEvidenceVisibility.mockResolvedValue({ id: 501, visibility: 'client' });
    await act(async () => { toggle.click(); });
    expect(coreRepository.projects.getExecution).toHaveBeenCalledTimes(2);
    await act(async () => root.unmount()); container.remove();
  });

  const buildStandaloneData = () => ({
    project: { id: 5, name: 'School AC 2026' },
    teams: [{ id: 4, name: 'Riyadh Team' }],
    sites: [{
      id: 41, site_code: 'SCH-041', name: 'School 41', address: 'Riyadh',
      execution: { id: 7, team_id: 4, assignedUserId: 18, stage: 'delivered', version: 2 },
      capabilities: { actions: [] },
      equipment: [],
    }],
    events: [],
  });

  it('lets an operations manager add standalone evidence and reloads the execution record', async () => {
    mockUseAuth.mockReturnValue({ user: { role: 'operations_manager', id: 9 } });
    coreRepository.projects.getExecution.mockResolvedValue(buildStandaloneData());
    coreRepository.projects.addExecutionSiteEvidence.mockResolvedValue({ eventId: 900 });
    const container = document.createElement('div'); document.body.appendChild(container); const root = createRoot(container);
    await act(async () => { root.render(<ProjectSchoolPage />); await new Promise((resolve) => setTimeout(resolve, 0)); });

    const addButton = [...container.querySelectorAll('button')].find((button) => button.textContent === 'Add photos');
    expect(addButton).toBeTruthy();
    await act(async () => { addButton.click(); });

    const fileInput = container.querySelector('.project-execution-file input[type="file"]');
    const file = new File([new Uint8Array([1])], 'serial.jpg', { type: 'image/jpeg' });
    Object.defineProperty(fileInput, 'files', { configurable: true, value: [file] });
    await act(async () => { fileInput.dispatchEvent(new Event('change', { bubbles: true })); });

    const categorySelect = container.querySelector('form.project-action-dialog select[required]');
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(categorySelect, 'serial_number');
      categorySelect.dispatchEvent(new Event('change', { bubbles: true }));
    });
    await act(async () => {
      container.querySelector('form.project-action-dialog').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
      await new Promise((resolve) => setTimeout(resolve, 0));
    });

    expect(coreRepository.projects.addExecutionSiteEvidence).toHaveBeenCalledWith(5, expect.objectContaining({
      siteId: 41, evidence: [file], evidenceCategory: 'serial_number', visibility: 'internal',
      idempotencyKey: expect.stringMatching(/^[0-9a-f-]{36}$/),
    }), expect.objectContaining({ onUploadProgress: expect.any(Function) }));
    expect(coreRepository.projects.getExecution).toHaveBeenCalledTimes(2);
    await act(async () => root.unmount()); container.remove();
  });

  it('hides the add-photos button from a technician who is not assigned to the school', async () => {
    mockUseAuth.mockReturnValue({ user: { role: 'technician', id: 99 } });
    coreRepository.projects.getExecution.mockResolvedValue(buildStandaloneData());
    const container = document.createElement('div'); document.body.appendChild(container); const root = createRoot(container);
    await act(async () => { root.render(<ProjectSchoolPage />); await new Promise((resolve) => setTimeout(resolve, 0)); });

    expect([...container.querySelectorAll('button')].some((button) => button.textContent === 'Add photos')).toBe(false);
    await act(async () => root.unmount()); container.remove();
  });

  it('shows the add-photos button to the technician assigned to the school', async () => {
    mockUseAuth.mockReturnValue({ user: { role: 'technician', id: 18 } });
    coreRepository.projects.getExecution.mockResolvedValue(buildStandaloneData());
    const container = document.createElement('div'); document.body.appendChild(container); const root = createRoot(container);
    await act(async () => { root.render(<ProjectSchoolPage />); await new Promise((resolve) => setTimeout(resolve, 0)); });

    expect([...container.querySelectorAll('button')].some((button) => button.textContent === 'Add photos')).toBe(true);
    await act(async () => root.unmount()); container.remove();
  });
});
