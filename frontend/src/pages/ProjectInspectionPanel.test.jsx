import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import coreRepository from '../repositories/coreRepository';
import ProjectInspectionPanel from './ProjectInspectionPanel';

URL.createObjectURL = jest.fn(() => 'blob:preview');
URL.revokeObjectURL = jest.fn();

jest.mock('../repositories/coreRepository', () => ({
  __esModule: true,
  default: { projects: { getExecution: jest.fn(), executeAction: jest.fn() } },
}));

global.IS_REACT_ACT_ENVIRONMENT = true;

const installedSite = {
  id: 41,
  site_code: 'SCH-041',
  name: 'School 41',
  execution: { id: 7, stage: 'installed', version: 3, team_id: 4 },
  capabilities: { actions: ['require_correction', 'approve_inspection'] },
  equipment: [{ equipment_type_id: 71, baseline_unit_count: 2, delivered_unit_count: 2, installed_unit_count: 2, accepted_unit_count: 0 }],
};

async function renderPanel(props = {}, data = { sites: [installedSite], teams: [], events: [] }) {
  coreRepository.projects.getExecution.mockResolvedValue(data);
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  await act(async () => {
    root.render(<ProjectInspectionPanel lang="en" projectId={5} role="technician" {...props} />);
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
  return { container, root };
}

describe('ProjectInspectionPanel', () => {
  beforeEach(() => jest.clearAllMocks());

  it('never exposes inspection or closure controls to an ordinary technician', async () => {
    const { container, root } = await renderPanel({}, { sites: [{ ...installedSite, capabilities: { actions: [] } }], teams: [], events: [] });
    expect(container.textContent).not.toContain('Approve inspection');
    expect(container.textContent).not.toContain('Close school');
    await act(async () => root.unmount()); container.remove();
  });

  it('shows only server-returned manager inspection and correction actions', async () => {
    const { container, root } = await renderPanel();
    expect(container.textContent).toContain('Inspection and closure queue');
    expect(container.textContent).toContain('Approve inspection');
    expect(container.textContent).toContain('Require correction');
    expect(container.textContent).not.toContain('Close school');
    await act(async () => root.unmount()); container.remove();
  });

  it('shows closure only for an inspected school and admin override requires a detailed reason', async () => {
    const inspected = { ...installedSite, execution: { ...installedSite.execution, stage: 'inspected' }, capabilities: { actions: ['close_site', 'admin_override'] } };
    const { container, root } = await renderPanel({ role: 'admin' }, { sites: [inspected], teams: [], events: [] });
    expect(container.textContent).toContain('Close school');
    const overrideButton = Array.from(container.querySelectorAll('button')).find((button) => button.textContent.includes('Administrative override'));
    await act(async () => overrideButton.dispatchEvent(new MouseEvent('click', { bubbles: true })));
    expect(container.textContent).toContain('Allow incomplete delivery, installation, or closure');
    const form = container.querySelector('form.project-action-dialog');
    await act(async () => form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })));
    expect(container.textContent).toContain('Enter at least 20 characters');
    expect(coreRepository.projects.executeAction).not.toHaveBeenCalled();
    await act(async () => root.unmount()); container.remove();
  });

  it('submits inspection evidence with quantities for every equipment type', async () => {
    coreRepository.projects.executeAction.mockResolvedValue({ stage: 'inspected' });
    const multiEquipmentSite = {
      ...installedSite,
      equipment: [
        ...installedSite.equipment,
        { equipment_type_id: 72, baseline_unit_count: 1, delivered_unit_count: 1, installed_unit_count: 1, accepted_unit_count: 0 },
      ],
    };
    const { container, root } = await renderPanel({}, { sites: [multiEquipmentSite], teams: [], events: [] });
    const approve = Array.from(container.querySelectorAll('button')).find((button) => button.textContent.includes('Approve inspection'));
    await act(async () => approve.dispatchEvent(new MouseEvent('click', { bubbles: true })));
    const input = container.querySelector('input[type="file"]');
    const evidence = new File(['proof'], 'inspection.pdf', { type: 'application/pdf' });
    Object.defineProperty(input, 'files', { configurable: true, value: [evidence] });
    await act(async () => input.dispatchEvent(new Event('change', { bubbles: true })));
    const categorySelect = container.querySelector('form.project-action-dialog select[required]');
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(categorySelect, 'installation');
      categorySelect.dispatchEvent(new Event('change', { bubbles: true }));
    });
    await act(async () => {
      container.querySelector('form.project-action-dialog').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    expect(coreRepository.projects.executeAction).toHaveBeenCalledWith(5, expect.objectContaining({
      action: 'approve_inspection', evidence: [evidence], evidenceCategory: 'installation',
      quantities: [{ equipmentTypeId: 71, acceptedUnits: 2 }, { equipmentTypeId: 72, acceptedUnits: 1 }],
      idempotencyKey: expect.stringMatching(/^[0-9a-f-]{36}$/),
    }), expect.objectContaining({ onUploadProgress: expect.any(Function) }));
    await act(async () => root.unmount()); container.remove();
  });

  it('requires a photo category before submitting evidence', async () => {
    const { container, root } = await renderPanel({}, { sites: [installedSite], teams: [], events: [] });
    const approve = Array.from(container.querySelectorAll('button')).find((button) => button.textContent.includes('Approve inspection'));
    await act(async () => approve.dispatchEvent(new MouseEvent('click', { bubbles: true })));
    const input = container.querySelector('input[type="file"]');
    const evidence = new File(['proof'], 'inspection.pdf', { type: 'application/pdf' });
    Object.defineProperty(input, 'files', { configurable: true, value: [evidence] });
    await act(async () => input.dispatchEvent(new Event('change', { bubbles: true })));
    await act(async () => {
      container.querySelector('form.project-action-dialog').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    expect(container.textContent).toContain('Choose a photo category before submitting');
    expect(coreRepository.projects.executeAction).not.toHaveBeenCalled();
    await act(async () => root.unmount()); container.remove();
  });

  it('shows thumbnail previews for selected evidence files before submitting', async () => {
    const { container, root } = await renderPanel({}, { sites: [installedSite], teams: [], events: [] });
    const approve = Array.from(container.querySelectorAll('button')).find((button) => button.textContent.includes('Approve inspection'));
    await act(async () => approve.dispatchEvent(new MouseEvent('click', { bubbles: true })));
    const fileInput = container.querySelector('.project-execution-file input[type="file"]');
    const file = new File(['x'], 'proof.jpg', { type: 'image/jpeg' });
    Object.defineProperty(fileInput, 'files', { value: [file] });
    await act(async () => { fileInput.dispatchEvent(new Event('change', { bubbles: true })); });
    expect(container.querySelectorAll('.evidence-upload-preview-tile')).toHaveLength(1);
    await act(async () => root.unmount()); container.remove();
  });

  it('refreshes the queue and reports a version conflict', async () => {
    coreRepository.projects.executeAction.mockRejectedValue({ response: { status: 409 } });
    const { container, root } = await renderPanel();
    const correction = Array.from(container.querySelectorAll('button')).find((button) => button.textContent.includes('Require correction'));
    await act(async () => correction.dispatchEvent(new MouseEvent('click', { bubbles: true })));
    const reason = container.querySelector('form.project-action-dialog textarea');
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(reason, 'Drain line must be corrected');
      reason.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await act(async () => {
      container.querySelector('form.project-action-dialog').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    expect(coreRepository.projects.getExecution).toHaveBeenCalledTimes(2);
    expect(container.textContent).toContain('The school changed while you were reviewing it');
    await act(async () => root.unmount()); container.remove();
  });
});
