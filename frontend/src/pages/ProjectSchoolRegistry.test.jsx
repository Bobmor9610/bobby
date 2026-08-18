import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import coreRepository from '../repositories/coreRepository';
import ProjectSchoolRegistry from './ProjectSchoolRegistry';

jest.mock('../repositories/coreRepository', () => ({
  __esModule: true,
  default: {
    projects: {
      previewSiteImport: jest.fn(),
      commitSiteImport: jest.fn(),
      listSites: jest.fn(),
      listSiteImports: jest.fn(),
    },
  },
}));

const areas = [
  { id: 11, code: 'JED', name: 'جدة' },
  { id: 12, code: 'MED', name: 'المدينة المنورة' },
];

const sitePage = {
  sites: [{
    id: 51,
    projectId: 7,
    projectAreaId: 11,
    siteCode: 'SCH-001',
    name: 'First School',
    status: 'active',
    sourcePresenceStatus: 'present',
    sourceRevision: 2,
    equipmentTargets: [
      { equipmentTypeCode: 'window', plannedUnitCount: 8 },
      { equipmentTypeCode: 'split', plannedUnitCount: 5 },
    ],
    windowUnitCount: 8,
    splitUnitCount: 5,
  }],
  page: 1,
  pageSize: 25,
  total: 1,
  totalPages: 1,
};

const historyPage = {
  imports: [{
    id: '00000000-0000-4000-8000-000000000001',
    projectId: 7,
    fileName: 'previous-schools.xlsx',
    status: 'committed',
    sourceRevision: 2,
    rowCount: 1,
    validRowCount: 1,
    errorCount: 0,
    warningCount: 0,
    addedCount: 1,
    updatedCount: 0,
    unchangedCount: 0,
    missingCount: 0,
    uniqueSchoolCount: 1,
    windowUnitCount: 8,
    splitUnitCount: 5,
    previewedAt: '2026-08-18T00:00:00Z',
    expiresAt: '2026-08-19T00:00:00Z',
    committedAt: '2026-08-18T00:01:00Z',
  }],
  page: 1,
  pageSize: 10,
  total: 1,
  totalPages: 1,
};

function button(container, name) {
  return Array.from(container.querySelectorAll('button')).find((item) => item.textContent.trim() === name);
}

function controlByLabel(container, name) {
  const label = Array.from(container.querySelectorAll('label')).find((item) => item.textContent.trim().includes(name));
  return label?.querySelector('input, select');
}

async function flush() {
  await new Promise((resolve) => setTimeout(resolve, 0));
}

async function chooseFile(container, name = 'schools.xlsx') {
  const input = container.querySelector('input[type="file"]');
  const file = new File([new Uint8Array([1, 2])], name, {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  });
  Object.defineProperty(input, 'files', { configurable: true, value: [file] });
  await act(async () => {
    input.dispatchEvent(new Event('change', { bubbles: true }));
    await flush();
  });
  return file;
}

async function typeInto(control, value) {
  await act(async () => {
    const descriptor = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value');
    descriptor.set.call(control, value);
    control.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

async function selectOption(control, value) {
  await act(async () => {
    const descriptor = Object.getOwnPropertyDescriptor(window.HTMLSelectElement.prototype, 'value');
    descriptor.set.call(control, value);
    control.dispatchEvent(new Event('change', { bubbles: true }));
    await flush();
  });
}

async function renderRegistry({ lang = 'en', onWorkspaceRefresh = jest.fn().mockResolvedValue(), sourceRevision = 2 } = {}) {
  coreRepository.projects.listSites.mockResolvedValue(sitePage);
  coreRepository.projects.listSiteImports.mockResolvedValue(historyPage);
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  await act(async () => {
    root.render(
      <ProjectSchoolRegistry
        areas={areas}
        lang={lang}
        onWorkspaceRefresh={onWorkspaceRefresh}
        projectId="7"
        sourceRevision={sourceRevision}
      />
    );
    await flush();
  });
  return {
    container,
    onWorkspaceRefresh,
    async unmount() {
      await act(async () => root.unmount());
      container.remove();
    },
  };
}

global.IS_REACT_ACT_ENVIRONMENT = true;

describe('ProjectSchoolRegistry', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('requires a variance reason before committing mismatched totals', async () => {
    coreRepository.projects.previewSiteImport.mockResolvedValue({
      importId: '00000000-0000-4000-8000-000000000002',
      projectId: 7,
      status: 'preview',
      sourceRevision: 2,
      hasBlockingErrors: false,
      requiresVarianceReason: true,
      summary: {
        rowCount: 2,
        validRowCount: 2,
        errorCount: 0,
        warningCount: 0,
        addedCount: 2,
        updatedCount: 0,
        unchangedCount: 0,
        missingCount: 0,
        uniqueSchoolCount: 2,
        windowUnitCount: 8,
        splitUnitCount: 5,
      },
      areaReconciliation: [{
        projectAreaId: 11,
        areaCode: 'JED',
        areaName: 'جدة',
        importedWindowUnitCount: 8,
        importedSplitUnitCount: 5,
        plannedWindowUnitCount: 10,
        plannedSplitUnitCount: 5,
        windowUnitDelta: -2,
        splitUnitDelta: 0,
        status: 'mismatch',
      }],
      issues: [],
    });
    const view = await renderRegistry();

    await chooseFile(view.container);

    expect(button(view.container, 'Commit import').disabled).toBe(true);
    await typeInto(controlByLabel(view.container, 'Variance approval reason'), 'Client source supersedes initial allocation');
    expect(button(view.container, 'Commit import').disabled).toBe(false);

    await view.unmount();
  });

  it('labels planned allocations separately from unique registered schools', async () => {
    const view = await renderRegistry();

    expect(view.container.textContent).toContain('Registered schools');
    expect(view.container.textContent).toContain('Source presence');
    expect(view.container.textContent).not.toContain('School allocations are unique schools');

    await view.unmount();
  });

  it('shows Arabic error and warning issues and confirms a successful commit', async () => {
    coreRepository.projects.previewSiteImport.mockResolvedValue({
      importId: '00000000-0000-4000-8000-000000000003',
      projectId: 7,
      status: 'preview',
      sourceRevision: 2,
      hasBlockingErrors: false,
      requiresVarianceReason: false,
      summary: {
        rowCount: 2,
        validRowCount: 2,
        errorCount: 1,
        warningCount: 1,
        addedCount: 1,
        updatedCount: 1,
        unchangedCount: 0,
        missingCount: 0,
        uniqueSchoolCount: 2,
        windowUnitCount: 8,
        splitUnitCount: 5,
      },
      areaReconciliation: [{
        projectAreaId: 11,
        areaCode: 'JED',
        areaName: 'جدة',
        importedWindowUnitCount: 8,
        importedSplitUnitCount: 5,
        plannedWindowUnitCount: 8,
        plannedSplitUnitCount: 5,
        windowUnitDelta: 0,
        splitUnitDelta: 0,
        status: 'match',
      }],
      issues: [
        { rowNumber: 2, severity: 'error', code: 'required_field', fieldName: 'schoolName', message: 'schoolName is required', safeValue: 'SCH-001' },
        { rowNumber: 3, severity: 'warning', code: 'duplicate_name', fieldName: 'schoolName', message: 'school name is repeated', safeValue: 'SCH-002' },
      ],
    });
    coreRepository.projects.commitSiteImport.mockResolvedValue({
      importId: '00000000-0000-4000-8000-000000000003',
      projectId: 7,
      status: 'committed',
      sourceRevision: 3,
      addedCount: 1,
      updatedCount: 1,
      unchangedCount: 0,
      missingCount: 0,
      uniqueSchoolCount: 2,
      windowUnitCount: 8,
      splitUnitCount: 5,
    });
    const confirmSpy = jest.spyOn(window, 'confirm').mockReturnValue(true);
    const view = await renderRegistry({ lang: 'ar' });

    await chooseFile(view.container);

    expect(view.container.textContent).toContain('المدارس المسجلة');
    expect(view.container.textContent).toContain('حالة الوجود في المصدر');
    expect(view.container.textContent).toContain('أخطاء');
    expect(view.container.textContent).toContain('تحذيرات');

    await act(async () => {
      button(view.container, 'اعتماد الاستيراد').click();
      await flush();
    });

    expect(confirmSpy).toHaveBeenCalledWith(expect.stringContaining('تأكيد'));
    expect(coreRepository.projects.commitSiteImport).toHaveBeenCalledWith('7', {
      importId: '00000000-0000-4000-8000-000000000003',
      expectedSourceRevision: 2,
      varianceReason: '',
    });
    expect(view.container.querySelector('[aria-live="polite"]').textContent).toContain('٣');
    expect(view.onWorkspaceRefresh).toHaveBeenCalledTimes(1);
    expect(view.container.querySelector('input[type="file"]').files).toHaveLength(0);

    confirmSpy.mockRestore();
    await view.unmount();
  });

  it('applies server filters and caps the selectable registry page size at 100', async () => {
    const view = await renderRegistry();
    const queryInput = controlByLabel(view.container, 'Search schools');

    await typeInto(queryInput, 'First');
    await selectOption(controlByLabel(view.container, 'Area'), '11');
    await selectOption(controlByLabel(view.container, 'Source presence'), 'missing_from_latest');
    await selectOption(controlByLabel(view.container, 'Rows per page'), '100');
    await act(async () => {
      button(view.container, 'Apply filters').click();
      await flush();
    });

    const latestParams = coreRepository.projects.listSites.mock.calls.at(-1)[1];
    expect(latestParams).toEqual({
      page: 1,
      pageSize: 100,
      q: 'First',
      areaId: '11',
      presence: 'missing_from_latest',
    });
    expect(Array.from(controlByLabel(view.container, 'Rows per page').options).map((option) => option.value)).toEqual(['25', '50', '100']);

    await view.unmount();
  });
});
