import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import coreRepository from '../repositories/coreRepository';
import ProjectConfigurationPanel from './ProjectConfigurationPanel';

jest.mock('../repositories/coreRepository', () => ({
  __esModule: true,
  default: { projects: {
    getConfiguration: jest.fn(), getWorkspace: jest.fn(), listVersions: jest.fn(), saveCatalog: jest.fn(),
    adjustBaseline: jest.fn(), saveDraft: jest.fn(), validateDraft: jest.fn(), proposeDraft: jest.fn(), publishVersion: jest.fn(), compareVersions: jest.fn(),
  } },
}));

global.IS_REACT_ACT_ENVIRONMENT = true;

const configuration = {
  project: { id: 5, source_revision: 8, catalogVersion: 1 },
  configuration: { id: 3, versionNumber: 2, sourceRevision: 8, status: 'draft', version: 4, reason: 'Initial' },
  equipmentTypes: [{ equipmentTypeId: 7, code: 'cassette', nameAr: 'كاسيت', nameEn: 'Cassette', unitName: 'unit', status: 'active', sortOrder: 10 }],
  areas: [{ projectAreaId: 12, code: 'north', name: 'North', status: 'active', startDate: '2026-09-01', targetDate: '2026-11-30', teamCount: 2, dailyCapacity: 8, parallelGroupCode: 'A', sortOrder: 10 }],
  targets: [{ projectAreaId: 12, equipmentTypeId: 7, targetUnits: 2, targetSchools: 1, unitsPerTeamDay: 4, riskBufferPercent: 10 }],
  siteTargets: [{ projectAreaId: 12, siteId: 91, siteCode: 'SCH-091', siteNameAr: 'المدرسة المركزية', siteNameEn: 'Central School', equipmentTypeId: 7, baselineUnits: 2, sourceRevision: 8, sourceImportId: '00000000-0000-0000-0000-000000000008', sourcePresenceStatus: 'present' }],
};

const workspace = { areas: [{ id: 12, code: 'north', name: 'North', status: 'active', plannedStartDate: '2026-09-01', targetCompletionDate: '2026-11-30', allocatedTeamCount: 2, parallelGroupCode: 'A', sortOrder: 10 }] };

async function renderPanel(props = {}) {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  await act(async () => { root.render(<ProjectConfigurationPanel projectId={5} role="operations_manager" lang="en" {...props} />); await new Promise((resolve) => setTimeout(resolve, 0)); });
  return { container, root };
}

describe('ProjectConfigurationPanel', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    coreRepository.projects.getConfiguration.mockResolvedValue(configuration);
    coreRepository.projects.getWorkspace.mockResolvedValue(workspace);
    coreRepository.projects.listVersions.mockResolvedValue({ versions: [{ ...configuration.configuration }, { id: 2, versionNumber: 1, status: 'published', version: 1 }], pagination: { page: 1, totalPages: 1 } });
    coreRepository.projects.validateDraft.mockResolvedValue({ valid: true, issues: [] });
    coreRepository.projects.adjustBaseline.mockResolvedValue({ adjustmentId: 4, sourceRevision: 9, previousBaselineUnits: 2, newBaselineUnits: 3, requiresChangeRequest: false });
    coreRepository.projects.saveDraft.mockResolvedValue({ configurationVersionId: 3, version: 5 });
    window.confirm = jest.fn(() => true);
  });

  it('lets operations save and propose snapshots without catalog or publish controls', async () => {
    const { container, root } = await renderPanel();
    expect(button(container, 'Save draft')).not.toBeNull();
    expect(button(container, 'Propose for approval')).not.toBeNull();
    expect(button(container, 'Save catalog')).toBeNull();
    expect(button(container, 'Publish version')).toBeNull();
    expect(container.textContent).toContain('Central School');
    expect(container.textContent).not.toContain('School 91');
    await act(async () => root.unmount());
  });

  it('shows audited plus and minus baseline controls only to the admin system owner', async () => {
    const ordinary = await renderPanel({ role: 'admin' });
    expect(ordinary.container.textContent).not.toContain('System owner baseline control');
    await act(async () => ordinary.root.unmount());

    const { container, root } = await renderPanel({ role: 'admin', systemAuthorities: ['system_owner'] });
    expect(container.textContent).toContain('System owner baseline control');
    const reason = container.querySelector('.project-baseline-control textarea');
    const increase = container.querySelector('button[aria-label^="Increase baseline"]');
    await act(async () => setTextArea(reason, 'Approved school quantity correction'));
    await act(async () => { increase.click(); await new Promise((resolve) => setTimeout(resolve, 0)); });

    expect(coreRepository.projects.adjustBaseline).toHaveBeenCalledWith(5, {
      siteId: 91,
      equipmentTypeId: 7,
      expectedSourceRevision: 8,
      expectedBaselineUnits: 2,
      newBaselineUnits: 3,
      reason: 'Approved school quantity correction',
    }, expect.any(String));
    expect(coreRepository.projects.saveDraft).toHaveBeenCalledWith(5, expect.objectContaining({
      configurationVersionId: null,
      expectedVersion: 0,
      sourceRevision: 9,
      reason: 'Approved school quantity correction',
    }));
    expect(container.textContent).toContain('Baseline adjusted and a new configuration draft was created.');
    await act(async () => root.unmount());
  });

  it('does not expose canceled catalog areas or their derived targets for editing', async () => {
    const canceledArea = { projectAreaId: 99, code: 'CANCELLED', name: 'Canceled Area', status: 'canceled', teamCount: 0, dailyCapacity: 0 };
    coreRepository.projects.getConfiguration.mockResolvedValue({
      ...configuration,
      areas: [...configuration.areas, canceledArea],
      targets: [...configuration.targets, { projectAreaId: 99, equipmentTypeId: 7, targetUnits: 90, targetSchools: 9, unitsPerTeamDay: 2, riskBufferPercent: 1 }],
    });
    const { container, root } = await renderPanel({ catalogAreas: [...workspace.areas, canceledArea] });
    expect(container.textContent).not.toContain('Canceled Area');
    expect(container.textContent).not.toContain('90');
    await act(async () => root.unmount());
  });

  it('uses a neutral localized unknown label when a legacy site row has no semantic identity', async () => {
    const legacySiteTarget = { ...configuration.siteTargets[0] };
    delete legacySiteTarget.siteNameAr;
    delete legacySiteTarget.siteNameEn;
    delete legacySiteTarget.siteCode;
    coreRepository.projects.getConfiguration.mockResolvedValue({ ...configuration, siteTargets: [legacySiteTarget] });
    const { container, root } = await renderPanel();
    expect(container.textContent).toContain('Unknown school');
    expect(container.textContent).not.toContain('School 91');
    await act(async () => root.unmount());
  });

  it('lets admin save the authoritative catalog before using allocated IDs in a draft', async () => {
    coreRepository.projects.saveCatalog.mockResolvedValue({ catalogVersion: 2, areas: [{ projectAreaId: 12, code: 'north', name: 'North', status: 'active', startDate: '2026-09-01', targetDate: '2026-11-30', teamCount: 2, parallelGroupCode: 'A', sortOrder: 10 }], equipmentTypes: configuration.equipmentTypes });
    const { container, root } = await renderPanel({ role: 'admin' });
    expect(button(container, 'Save catalog')).not.toBeNull();
    expect(button(container, 'Publish version')).toBeNull();
    await act(async () => button(container, 'Save catalog').click());
    expect(coreRepository.projects.saveCatalog).toHaveBeenCalledWith(5, expect.objectContaining({ expectedCatalogVersion: 1 }), expect.any(String));
    expect(coreRepository.projects.getConfiguration).toHaveBeenCalledTimes(2);
    await act(async () => button(container, 'Save draft').click());
    const sent = coreRepository.projects.saveDraft.mock.calls[0][1];
    expect(sent.equipmentTypes.every((item) => Number.isInteger(item.equipmentTypeId) && item.equipmentTypeId > 0)).toBe(true);
    await act(async () => root.unmount());
  });

  it('turns a newly saved eastern area into editable zero targets for every active equipment type', async () => {
    const easternArea = { projectAreaId: 13, code: 'EST', name: 'المنطقة الشرقية', status: 'active', startDate: '', targetDate: '', teamCount: 0, parallelGroupCode: '', sortOrder: 20 };
    coreRepository.projects.saveCatalog.mockResolvedValue({
      catalogVersion: 2,
      areas: [configuration.areas[0], easternArea],
      equipmentTypes: configuration.equipmentTypes,
    });
    const { container, root } = await renderPanel({ role: 'admin' });

    await act(async () => button(container, 'Add area').click());
    const newArea = [...container.querySelector('.project-catalog-editor > .project-configuration-grid').children].at(-1);
    const inputs = newArea.querySelectorAll('input');
    await act(async () => {
      setInput(inputs[0], 'EST');
      setInput(inputs[1], 'المنطقة الشرقية');
      setInput(inputs[6], '20');
    });
    await act(async () => button(container, 'Save catalog').click());

    expect(coreRepository.projects.saveCatalog.mock.calls[0][1].areas).toContainEqual(expect.objectContaining({
      projectAreaId: null,
      code: 'EST',
      name: 'المنطقة الشرقية',
      status: 'active',
      teamCount: 0,
      sortOrder: 20,
    }));
    await act(async () => button(container, 'Save draft').click());
    expect(coreRepository.projects.saveDraft.mock.calls[0][1].targets).toContainEqual(expect.objectContaining({
      projectAreaId: 13,
      equipmentTypeId: 7,
      targetUnits: 0,
      targetSchools: 0,
    }));
    await act(async () => root.unmount());
  });

  it('adopts the saved optimistic version before proposing the draft', async () => {
    coreRepository.projects.saveDraft.mockResolvedValue({ configurationVersionId: 3, status: 'draft', version: 5 });
    coreRepository.projects.proposeDraft.mockResolvedValue({ configurationVersionId: 3, status: 'proposed', version: 6 });
    const { container, root } = await renderPanel();
    await act(async () => button(container, 'Save draft').click());
    await act(async () => button(container, 'Propose for approval').click());
    expect(coreRepository.projects.proposeDraft).toHaveBeenCalledWith(5, {
      configurationVersionId: 3,
      expectedVersion: 5,
    });
    await act(async () => root.unmount());
  });

  it('can clone a published version into a new draft and then propose its allocated ID', async () => {
    coreRepository.projects.getConfiguration.mockResolvedValue({
      ...configuration,
      configuration: { ...configuration.configuration, status: 'published' },
    });
    coreRepository.projects.saveDraft.mockResolvedValue({ configurationVersionId: 4, status: 'draft', version: 0 });
    coreRepository.projects.proposeDraft.mockResolvedValue({ configurationVersionId: 4, status: 'proposed', version: 1 });
    const { container, root } = await renderPanel({ role: 'admin' });
    expect(button(container, 'Save draft')).toBeNull();
    await act(async () => button(container, 'Start new draft').click());
    await act(async () => button(container, 'Save draft').click());
    await act(async () => button(container, 'Propose for approval').click());
    expect(coreRepository.projects.saveDraft.mock.calls[0][1]).toEqual(expect.objectContaining({
      configurationVersionId: null,
      expectedVersion: 0,
    }));
    expect(coreRepository.projects.proposeDraft).toHaveBeenCalledWith(5, {
      configurationVersionId: 4,
      expectedVersion: 0,
    });
    expect(button(container, 'Publish version')).not.toBeNull();
    await act(async () => root.unmount());
  });

  it('preserves edited input when validation returns repair issues', async () => {
    coreRepository.projects.validateDraft.mockResolvedValue({ valid: false, issues: [{ code: 'target_mismatch', path: 'targets', message: 'Totals do not reconcile' }] });
    const { container, root } = await renderPanel();
    const reason = container.querySelector('input[name="reason"]');
    await act(async () => setInput(reason, 'My unsaved reason'));
    await act(async () => button(container, 'Validate draft').click());
    expect(reason.value).toBe('My unsaved reason');
    expect(container.textContent).toContain('Totals do not reconcile');
    await act(async () => root.unmount());
  });

  it('keeps edits and renders before/after comparison after a 409 reload', async () => {
    const conflict = new Error('conflict'); conflict.response = { status: 409, data: { message: 'Changed concurrently' } };
    coreRepository.projects.saveDraft.mockRejectedValueOnce(conflict).mockResolvedValueOnce({ configurationVersionId: 4, status: 'draft', version: 2 });
    coreRepository.projects.getConfiguration.mockResolvedValueOnce(configuration).mockResolvedValueOnce({ ...configuration, configuration: { ...configuration.configuration, id: 4, versionNumber: 3, version: 1 } });
    coreRepository.projects.compareVersions.mockResolvedValue({ before: { version: configuration.configuration, targets: configuration.targets }, after: { version: { id: 4, versionNumber: 3 }, targets: [{ ...configuration.targets[0], targetUnits: 3 }] } });
    const { container, root } = await renderPanel();
    const reason = container.querySelector('input[name="reason"]');
    await act(async () => setInput(reason, 'Keep this edit'));
    await act(async () => button(container, 'Save draft').click());
    expect(reason.value).toBe('Keep this edit');
    expect(container.textContent).toContain('Before');
    expect(container.textContent).toContain('After');
    expect(container.textContent).toContain('"targetUnits": 3');
    expect(coreRepository.projects.compareVersions).toHaveBeenCalledWith(5, { baseVersionId: 3, targetVersionId: 4 }, expect.any(Object));
    await act(async () => button(container, 'Rebase edits on latest draft').click());
    await act(async () => button(container, 'Save draft').click());
    expect(coreRepository.projects.saveDraft.mock.calls[1][1]).toEqual(expect.objectContaining({
      configurationVersionId: 4,
      expectedVersion: 1,
      reason: 'Keep this edit',
    }));
    await act(async () => root.unmount());
  });

  it('renders immutable published history and explicit zero school targets with pagination', async () => {
    const manyTargets = Array.from({ length: 27 }, (_, index) => ({ ...configuration.siteTargets[0], siteId: index + 1, baselineUnits: index === 0 ? 0 : 2 }));
    coreRepository.projects.getConfiguration.mockResolvedValue({ ...configuration, siteTargets: manyTargets });
    const { container, root } = await renderPanel();
    expect(container.textContent).toContain('Published');
    expect(container.textContent).toContain('0');
    expect(container.textContent).toContain('Page 1 of 2');
    await act(async () => root.unmount());
  });

  it('renders Arabic labels in an RTL region', async () => {
    const { container, root } = await renderPanel({ lang: 'ar' });
    expect(container.firstElementChild.getAttribute('dir')).toBe('rtl');
    expect(container.textContent).toContain('حفظ المسودة');
    await act(async () => root.unmount());
  });
});

function button(container, label) {
  return [...container.querySelectorAll('button')].find((item) => item.textContent.trim() === label) || null;
}

function setInput(input, value) {
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, value);
  input.dispatchEvent(new Event('input', { bubbles: true }));
}

function setTextArea(input, value) {
  Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(input, value);
  input.dispatchEvent(new Event('input', { bubbles: true }));
}
