import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import coreRepository from '../repositories/coreRepository';
import TechnicianProjectTasks from './TechnicianProjectTasks';

URL.createObjectURL = jest.fn(() => 'blob:preview');
URL.revokeObjectURL = jest.fn();

jest.mock('../repositories/coreRepository', () => ({
  __esModule: true,
  default: { projects: { listTechnicianTasks: jest.fn(), executeAction: jest.fn() } },
}));

global.IS_REACT_ACT_ENVIRONMENT = true;

const task = {
  siteId: 102,
  projectId: 7,
  siteCode: 'SCH-102',
  name: 'Al Noor School',
  address: 'Riyadh',
  latitude: 24.7136,
  longitude: 46.6753,
  engineerPhone: '0500000001',
  project: { name: 'Riyadh Schools' },
  baseline: [{ equipment_type_id: 8, baseline_unit_count: 2, project_equipment_types: { name_en: 'Split AC', name_ar: 'مكيف سبليت' } }],
  equipment: [{ equipment_type_id: 8, baseline_unit_count: 2, delivered_unit_count: 2, installed_unit_count: 0 }],
  execution: { stage: 'delivered', version: 3, deliveredAt: '2026-08-30T10:00:00Z', correctionReason: '', scheduledInstallationDate: '2026-09-20' },
  capabilities: { actions: ['record_installation', 'approve_inspection'] },
};

describe('TechnicianProjectTasks', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    coreRepository.projects.listTechnicianTasks.mockResolvedValue({ tasks: [task], total: 1, scope: 'assigned' });
    coreRepository.projects.executeAction.mockResolvedValue({ version: 4 });
  });

  it('shows only field actions with map, date, and equipment count without manager data', async () => {
    const container = document.createElement('div'); document.body.appendChild(container); const root = createRoot(container);
    await act(async () => { root.render(<TechnicianProjectTasks lang="en" />); await new Promise((resolve) => setTimeout(resolve, 0)); });
    expect(container.textContent).toContain('Project tasks');
    expect(container.textContent).toContain('Riyadh Schools');
    expect(container.textContent).toContain('2 devices');
    expect(container.textContent).toContain('Split AC');
    expect(container.textContent).toContain('Open map');
    expect(container.textContent).toContain('Record installation');
    expect(container.textContent).toContain('Scheduled installation');
    expect(container.textContent).toContain('0500000001');
    expect(container.querySelector('a[href="tel:0500000001"]')).toBeTruthy();
    expect([...container.querySelectorAll('a')].some((link) => link.href.includes('24.7136') && link.href.includes('46.6753'))).toBe(true);
    expect(container.textContent).toContain(new Date('2026-09-20').toLocaleDateString('en-US'));
    expect(container.textContent).not.toContain('Installation teams');
    expect(container.textContent).not.toContain('Approve inspection');
    expect(container.textContent).not.toContain('Require correction');
    await act(async () => root.unmount()); container.remove();
  });

  it('submits search explicitly instead of fetching on every keystroke', async () => {
    const container = document.createElement('div'); document.body.appendChild(container); const root = createRoot(container);
    await act(async () => { root.render(<TechnicianProjectTasks lang="en" />); await new Promise((resolve) => setTimeout(resolve, 0)); });
    const input = container.querySelector('input[aria-label="Search assigned project tasks"]');
    await act(async () => {
      Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set.call(input, 'SCH-102');
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
    expect(coreRepository.projects.listTechnicianTasks).toHaveBeenCalledTimes(1);
    await act(async () => { container.querySelector('button[type="submit"]').click(); await new Promise((resolve) => setTimeout(resolve, 0)); });
    expect(coreRepository.projects.listTechnicianTasks).toHaveBeenLastCalledWith(
      expect.objectContaining({ q: 'SCH-102' }),
      expect.objectContaining({ signal: expect.any(AbortSignal) })
    );
    await act(async () => root.unmount()); container.remove();
  });

  it('submits every equipment line and evidence for installation', async () => {
    const container = document.createElement('div'); document.body.appendChild(container); const root = createRoot(container);
    await act(async () => { root.render(<TechnicianProjectTasks lang="en" />); await new Promise((resolve) => setTimeout(resolve, 0)); });
    await act(async () => { [...container.querySelectorAll('button')].find((button) => button.textContent.includes('Record installation')).click(); });
    const file = new File([new Uint8Array([1])], 'installation.jpg', { type: 'image/jpeg' });
    const fileInput = container.querySelector('input[type="file"]');
    Object.defineProperty(fileInput, 'files', { configurable: true, value: [file] });
    await act(async () => { fileInput.dispatchEvent(new Event('change', { bubbles: true })); });
    const categorySelect = container.querySelector('.technician-project-action select[required]');
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(categorySelect, 'installation');
      categorySelect.dispatchEvent(new Event('change', { bubbles: true }));
    });
    await act(async () => { container.querySelector('.technician-project-action').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })); await new Promise((resolve) => setTimeout(resolve, 0)); });
    expect(coreRepository.projects.executeAction).toHaveBeenCalledWith(7, expect.objectContaining({
      siteId: 102,
      expectedVersion: 3,
      action: 'record_installation',
      quantities: [{ equipmentTypeId: 8, deliveredUnits: 2, installedUnits: 2 }],
      evidence: [file],
      evidenceCategory: 'installation',
    }), expect.objectContaining({ onUploadProgress: expect.any(Function) }));
    await act(async () => root.unmount()); container.remove();
  });

  it('requires a photo category before submitting a field action with evidence', async () => {
    const container = document.createElement('div'); document.body.appendChild(container); const root = createRoot(container);
    await act(async () => { root.render(<TechnicianProjectTasks lang="en" />); await new Promise((resolve) => setTimeout(resolve, 0)); });
    await act(async () => { [...container.querySelectorAll('button')].find((button) => button.textContent.includes('Record installation')).click(); });
    const file = new File([new Uint8Array([1])], 'installation.jpg', { type: 'image/jpeg' });
    const fileInput = container.querySelector('input[type="file"]');
    Object.defineProperty(fileInput, 'files', { configurable: true, value: [file] });
    await act(async () => { fileInput.dispatchEvent(new Event('change', { bubbles: true })); container.querySelector('.technician-project-action').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })); await new Promise((resolve) => setTimeout(resolve, 0)); });
    expect(container.textContent).toContain('Choose a photo category before submitting');
    expect(coreRepository.projects.executeAction).not.toHaveBeenCalled();
    await act(async () => root.unmount()); container.remove();
  });

  it('shows thumbnail previews for selected evidence files before submitting a field action', async () => {
    const container = document.createElement('div'); document.body.appendChild(container); const root = createRoot(container);
    await act(async () => { root.render(<TechnicianProjectTasks lang="en" />); await new Promise((resolve) => setTimeout(resolve, 0)); });
    await act(async () => { [...container.querySelectorAll('button')].find((button) => button.textContent.includes('Record installation')).click(); });
    const fileInput = container.querySelector('input[type="file"]');
    const file = new File(['x'], 'proof.jpg', { type: 'image/jpeg' });
    Object.defineProperty(fileInput, 'files', { value: [file] });
    await act(async () => { fileInput.dispatchEvent(new Event('change', { bubbles: true })); });
    expect(container.querySelectorAll('.evidence-upload-preview-tile')).toHaveLength(1);
    await act(async () => root.unmount()); container.remove();
  });
});
