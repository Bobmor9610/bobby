import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import coreRepository from '../repositories/coreRepository';
import ProjectSchoolPage from './ProjectSchoolPage';

jest.mock('react-router-dom', () => ({
  Link: ({ children, to }) => <a href={to}>{children}</a>,
  useParams: () => ({ projectId: '5', siteId: '41' }),
}));
jest.mock('../context/AuthContext', () => ({ useAuth: () => ({ user: { role: 'admin' } }) }));
jest.mock('../context/LangContext', () => ({ useLang: () => ({ lang: 'en' }) }));
jest.mock('../repositories/coreRepository', () => ({
  __esModule: true,
  default: { projects: { getExecution: jest.fn(), executeAction: jest.fn(), setEvidenceVisibility: jest.fn() } },
}));

global.IS_REACT_ACT_ENVIRONMENT = true;

describe('ProjectSchoolPage', () => {
  it('renders one exact school with baseline, actuals, evidence, history, blocker, assignment, and next actions', async () => {
    coreRepository.projects.getExecution.mockResolvedValue({
      project: { id: 5, name: 'School AC 2026' },
      teams: [{ id: 4, name: 'Riyadh Team' }],
      sites: [{
        id: 41, site_code: 'SCH-041', name: 'School 41', address: 'Riyadh',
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
});
