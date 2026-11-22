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
      getSchoolFormOptions: jest.fn(),
      getSchool: jest.fn(),
      createSchool: jest.fn(),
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
    siteCodeProvisional: true,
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

function deferred() {
  let resolve;
  let reject;
  const promise = new Promise((nextResolve, nextReject) => {
    resolve = nextResolve;
    reject = nextReject;
  });
  return { promise, reject, resolve };
}

function previewData(overrides = {}) {
  const { summary = {}, ...rest } = overrides;
  return {
    importId: '00000000-0000-4000-8000-000000000010',
    projectId: 7,
    status: 'preview',
    sourceRevision: 2,
    hasBlockingErrors: false,
    requiresVarianceReason: false,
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
      ...summary,
    },
    areaReconciliation: [],
    issues: [],
    ...rest,
  };
}

function committedData(overrides = {}) {
  return {
    importId: '00000000-0000-4000-8000-000000000010',
    projectId: 7,
    status: 'committed',
    sourceRevision: 3,
    addedCount: 2,
    updatedCount: 0,
    unchangedCount: 0,
    missingCount: 0,
    uniqueSchoolCount: 2,
    windowUnitCount: 8,
    splitUnitCount: 5,
    ...overrides,
  };
}

function pageWithSchool(name, page = 1, totalPages = 1) {
  return {
    ...sitePage,
    sites: [{ ...sitePage.sites[0], id: page, name }],
    page,
    total: totalPages * 25,
    totalPages,
  };
}

function pageWithImport(fileName, page = 1, totalPages = 1) {
  return {
    ...historyPage,
    imports: [{
      ...historyPage.imports[0],
      id: `00000000-0000-4000-8000-${String(page).padStart(12, '0')}`,
      fileName,
    }],
    page,
    total: totalPages * 10,
    totalPages,
  };
}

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

async function renderRegistry({
  capabilities,
  configureLists = true,
  lang = 'en',
  onWorkspaceRefresh = jest.fn().mockResolvedValue(),
  sourceRevision = 2,
  projectGeography,
} = {}) {
  if (configureLists) {
    coreRepository.projects.listSites.mockResolvedValue(sitePage);
    coreRepository.projects.listSiteImports.mockResolvedValue(historyPage);
  }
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
        capabilities={capabilities}
        projectGeography={projectGeography}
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

test('uses the selected language for canonical registry city names and office facets', async () => {
  const view = await renderRegistry({
    lang: 'en',
    projectGeography: {
      areas: [{ status: 'active', cities: [{ cityCode: 'dammam', nameAr: 'الدمام', nameEn: 'Dammam', status: 'active' }] }],
      educationOfficeFacets: [{ cityCode: 'dammam', cityNameAr: 'الدمام', cityNameEn: 'Dammam', educationOffice: 'East Dammam' }],
    },
  });
  expect(view.container.textContent).toContain('Dammam');
  expect(view.container.textContent).not.toContain('الدمام');
  expect(view.container.textContent).toContain('East Dammam');
  await view.unmount();
});

test('keeps a scoped uploader in preview-only mode without registry reads or commit controls', async () => {
  coreRepository.projects.previewSiteImport.mockResolvedValue(previewData());
  const view = await renderRegistry({
    capabilities: { canPreviewSiteImport: true, canCommitSiteImport: false, canBrowseRegistry: false },
    configureLists: false,
  });

  await chooseFile(view.container);

  expect(view.container.textContent).toContain('Import summary');
  expect(button(view.container, 'Commit import')).toBeUndefined();
  expect(view.container.querySelector('#project-school-registry')).toBeNull();
  expect(view.container.querySelector('#project-import-history')).toBeNull();
  expect(coreRepository.projects.listSites).not.toHaveBeenCalled();
  expect(coreRepository.projects.listSiteImports).not.toHaveBeenCalled();
  expect(coreRepository.projects.commitSiteImport).not.toHaveBeenCalled();
  await view.unmount();
});

function RefreshingRegistryHarness({ refreshWorkspace }) {
  const [sourceRevision, setSourceRevision] = React.useState(2);

  const handleWorkspaceRefresh = async () => {
    const nextSourceRevision = await refreshWorkspace();
    setSourceRevision(nextSourceRevision);
  };

  return (
    <ProjectSchoolRegistry
      areas={areas}
      lang="en"
      onWorkspaceRefresh={handleWorkspaceRefresh}
      projectId="7"
      sourceRevision={sourceRevision}
    />
  );
}

async function renderRefreshingRegistry(refreshWorkspace) {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  await act(async () => {
    root.render(<RefreshingRegistryHarness refreshWorkspace={refreshWorkspace} />);
    await flush();
  });
  return {
    container,
    async unmount() {
      await act(async () => root.unmount());
      container.remove();
    },
  };
}

global.IS_REACT_ACT_ENVIRONMENT = true;

describe('ProjectSchoolRegistry', () => {
  it('requests active schools by default and all schools when the inactive toggle is on', async () => {
    const { container, unmount } = await renderRegistry({ lang: 'ar', capabilities: { canBrowseRegistry: true, canCommitSiteImport: true, canPreviewSiteImport: true, canManageSchools: true, canEditSchoolDetails: true } });
    expect(coreRepository.projects.listSites).toHaveBeenLastCalledWith('7', expect.objectContaining({ status: 'active' }));
    const toggle = container.querySelector('input[name="includeInactive"]');
    await act(async () => { toggle.click(); await flush(); });
    expect(coreRepository.projects.listSites.mock.calls.at(-1)[1]).not.toHaveProperty('status');
    await unmount();
  });

  it('shows add and edit actions by capability and marks provisional codes', async () => {
    const { container, unmount } = await renderRegistry({ lang: 'ar', capabilities: { canBrowseRegistry: true, canManageSchools: false, canEditSchoolDetails: true } });
    expect(container.querySelector('[data-testid="school-add"]')).toBeNull();
    expect(container.querySelector('[data-testid="school-edit-51"]')).not.toBeNull();
    expect(container.textContent).toContain('رقم مؤقت');
    await unmount();
  });

  it('opens the form from the add button', async () => {
    coreRepository.projects.getSchoolFormOptions.mockResolvedValue({ equipmentTypes: [], areas: [] });
    const { container, unmount } = await renderRegistry({ lang: 'ar', capabilities: { canBrowseRegistry: true, canManageSchools: true, canEditSchoolDetails: true } });
    await act(async () => { container.querySelector('[data-testid="school-add"]').click(); await flush(); });
    expect(container.querySelector('.project-school-form-panel')).not.toBeNull();
    await unmount();
  });

  it('keeps the excel import inside a collapsed optional section', async () => {
    const { container, unmount } = await renderRegistry({ lang: 'ar', capabilities: { canBrowseRegistry: true, canPreviewSiteImport: true, canCommitSiteImport: true } });
    const details = container.querySelector('details.project-import-disclosure');
    expect(details).not.toBeNull();
    expect(details.open).toBe(false);
    expect(details.querySelector('summary').textContent).toContain('اختياري');
    await unmount();
  });

  beforeEach(() => {
    jest.restoreAllMocks();
    jest.clearAllMocks();
  });

  it('requires a variance reason before committing mismatched totals', async () => {
    coreRepository.projects.previewSiteImport.mockResolvedValue(previewData({
      importId: '00000000-0000-4000-8000-000000000002',
      requiresVarianceReason: true,
      summary: {
        uniqueSchoolCount: 2,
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
    }));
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
    expect(view.container.textContent).toContain('Current source revision: 2');
    expect(view.container.textContent).not.toContain('School allocations are unique schools');

    await view.unmount();
  });

  it('keeps a blocking Arabic preview visible but impossible to commit', async () => {
    coreRepository.projects.previewSiteImport.mockResolvedValue(previewData({
      importId: '00000000-0000-4000-8000-000000000003',
      hasBlockingErrors: true,
      summary: {
        validRowCount: 1,
        errorCount: 1,
        warningCount: 1,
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
    }));
    const view = await renderRegistry({ lang: 'ar' });

    await chooseFile(view.container);

    expect(view.container.textContent).toContain('المدارس المسجلة');
    expect(view.container.textContent).toContain('حالة الوجود في المصدر');
    expect(view.container.textContent).toContain('أخطاء');
    expect(view.container.textContent).toContain('تحذيرات');
    expect(view.container.textContent).toContain('schoolName is required');
    expect(button(view.container, 'اعتماد الاستيراد').disabled).toBe(true);

    await act(async () => {
      button(view.container, 'اعتماد الاستيراد').click();
      await flush();
    });

    expect(coreRepository.projects.commitSiteImport).not.toHaveBeenCalled();

    await view.unmount();
  });

  it('commits a nonblocking Arabic preview with localized active-file confirmation and announcement', async () => {
    coreRepository.projects.previewSiteImport.mockResolvedValue(previewData());
    coreRepository.projects.commitSiteImport.mockResolvedValue(committedData());
    const confirmSpy = jest.spyOn(window, 'confirm').mockReturnValue(true);
    const view = await renderRegistry({ lang: 'ar' });

    await chooseFile(view.container, 'مدارس-جدة.xlsx');
    await act(async () => {
      button(view.container, 'اعتماد الاستيراد').click();
      await flush();
    });

    expect(confirmSpy).toHaveBeenCalledWith(expect.stringContaining('تأكيد اعتماد الملف مدارس-جدة.xlsx'));
    expect(view.container.querySelector('li[aria-current="step"]').textContent).toContain('تم الاعتماد');
    expect(view.container.querySelector('[aria-live="polite"]').textContent).toBe('تم اعتماد سجل المدارس. رقم نسخة المصدر الجديدة: ٣.');
    expect(button(view.container, 'اعتماد الاستيراد')).toBeUndefined();
    expect(view.container.textContent).not.toContain('ملخص الاستيراد');
    expect(view.container.querySelector('input[type="file"]').files).toHaveLength(0);

    await view.unmount();
  });

  it.each([
    ['ar','اعتماد الاستيراد','ستُحفظ المدارس الغائبة وكمياتها السابقة','ستُعلّم'],
    ['en','Commit import','keep their previous quantities and source-presence state','will be marked as missing'],
  ])('accurately explains absent-school preservation in %s confirmation',async(lang,label,expected,forbidden)=>{
    coreRepository.projects.previewSiteImport.mockResolvedValue(previewData());
    const confirmSpy=jest.spyOn(window,'confirm').mockReturnValue(false);
    const view=await renderRegistry({lang});
    await chooseFile(view.container,'subset.xlsx');
    await act(async()=>{button(view.container,label).click();await flush();});
    expect(confirmSpy.mock.calls[0][0]).toContain(expected);
    expect(confirmSpy.mock.calls[0][0]).not.toContain(forbidden);
    expect(coreRepository.projects.commitSiteImport).not.toHaveBeenCalled();
    await view.unmount();
  });

  it('ignores late preview A after B resolves and confirms the active B filename', async () => {
    const previewA = deferred();
    const previewB = deferred();
    coreRepository.projects.previewSiteImport.mockImplementation((_projectId, file) => (
      file.name === 'A.xlsx' ? previewA.promise : previewB.promise
    ));
    coreRepository.projects.commitSiteImport.mockResolvedValue(committedData({
      importId: '00000000-0000-4000-8000-000000000012',
    }));
    const confirmSpy = jest.spyOn(window, 'confirm').mockReturnValue(true);
    const view = await renderRegistry();

    await chooseFile(view.container, 'A.xlsx');
    expect(view.container.textContent).toContain('Validating school workbook...');
    await chooseFile(view.container, 'B.xlsx');
    await act(async () => {
      previewB.resolve(previewData({
        importId: '00000000-0000-4000-8000-000000000012',
        summary: { uniqueSchoolCount: 22 },
      }));
      await flush();
    });
    await act(async () => {
      previewA.resolve(previewData({
        importId: '00000000-0000-4000-8000-000000000011',
        summary: { uniqueSchoolCount: 11 },
      }));
      await flush();
    });

    expect(view.container.textContent).toContain('22');
    expect(view.container.textContent).not.toContain('11');
    await act(async () => {
      button(view.container, 'Commit import').click();
      await flush();
    });
    expect(confirmSpy).toHaveBeenCalledWith(expect.stringContaining('B.xlsx'));
    expect(confirmSpy.mock.calls[0][0]).not.toContain('A.xlsx');
    expect(coreRepository.projects.commitSiteImport).toHaveBeenCalledWith('7', {
      importId: '00000000-0000-4000-8000-000000000012',
      expectedSourceRevision: 2,
      varianceReason: '',
    });

    await view.unmount();
  });

  it('resets server filters from page two and paginates history independently', async () => {
    coreRepository.projects.listSites.mockImplementation((_projectId, params) => (
      Promise.resolve(pageWithSchool(`Site page ${params.page}`, params.page, 3))
    ));
    coreRepository.projects.listSiteImports.mockImplementation((_projectId, params) => (
      Promise.resolve(pageWithImport(`history-page-${params.page}.xlsx`, params.page, 3))
    ));
    const view = await renderRegistry({ configureLists: false });
    const queryInput = controlByLabel(view.container, 'Search schools');

    const nextButtons = Array.from(view.container.querySelectorAll('button')).filter((item) => item.textContent === 'Next page');
    await act(async () => {
      nextButtons[0].click();
      await flush();
    });
    expect(coreRepository.projects.listSites.mock.calls.at(-1)[1].page).toBe(2);

    await act(async () => {
      nextButtons[1].click();
      await flush();
    });
    expect(coreRepository.projects.listSiteImports.mock.calls.at(-1)[1].page).toBe(2);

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
      status: 'active',
    });
    expect(Array.from(controlByLabel(view.container, 'Rows per page').options).map((option) => option.value)).toEqual(['25', '50', '100']);

    await view.unmount();
  });

  it('resets the file control after preview failure so the same file can be selected again', async () => {
    coreRepository.projects.previewSiteImport
      .mockRejectedValueOnce(new Error('Workbook rejected'))
      .mockResolvedValueOnce(previewData());
    const view = await renderRegistry();

    await chooseFile(view.container, 'schools.xlsx');
    expect(view.container.textContent).toContain('Workbook rejected');
    expect(view.container.querySelector('input[type="file"]').files).toHaveLength(0);

    await chooseFile(view.container, 'schools.xlsx');
    expect(coreRepository.projects.previewSiteImport).toHaveBeenCalledTimes(2);
    expect(button(view.container, 'Commit import').disabled).toBe(false);

    await view.unmount();
  });

  it('offers an explicit retry after initial registry loading fails', async () => {
    coreRepository.projects.listSites
      .mockRejectedValueOnce(new Error('Registry unavailable'))
      .mockResolvedValueOnce(sitePage);
    coreRepository.projects.listSiteImports.mockResolvedValue(historyPage);
    const view = await renderRegistry({ configureLists: false });

    expect(view.container.textContent).toContain('Registry unavailable');
    expect(button(view.container, 'Retry loading')).toBeDefined();
    await act(async () => {
      button(view.container, 'Retry loading').click();
      await flush();
    });

    expect(coreRepository.projects.listSites).toHaveBeenCalledTimes(2);
    expect(coreRepository.projects.listSiteImports).toHaveBeenCalledTimes(2);
    expect(view.container.textContent).toContain('First School');

    await view.unmount();
  });

  it.each([
    ['stale', 'Project source revision changed; refresh and preview again'],
    ['expired', 'Project site import preview has expired'],
    ['already-used', 'Project site import is no longer awaiting commit'],
  ])('invalidates a %s preview, refreshes data, and requires a new preview', async (_kind, message) => {
    coreRepository.projects.previewSiteImport.mockResolvedValue(previewData());
    coreRepository.projects.commitSiteImport.mockRejectedValue({
      response: {
        status: 409,
        data: { message },
      },
    });
    const confirmSpy = jest.spyOn(window, 'confirm').mockReturnValue(true);
    const view = await renderRegistry();

    await chooseFile(view.container, 'stale.xlsx');
    await act(async () => {
      button(view.container, 'Commit import').click();
      await flush();
    });

    expect(view.container.textContent).toContain('Preview again');
    expect(button(view.container, 'Commit import')).toBeUndefined();
    expect(view.container.querySelector('input[type="file"]').files).toHaveLength(0);
    expect(view.onWorkspaceRefresh).toHaveBeenCalledTimes(1);
    expect(coreRepository.projects.listSites).toHaveBeenCalledTimes(2);
    expect(coreRepository.projects.listSiteImports).toHaveBeenCalledTimes(2);
    expect(confirmSpy).toHaveBeenCalledWith(expect.stringContaining('stale.xlsx'));

    await view.unmount();
  });

  it('keeps a preview available after an unrelated retryable commit failure', async () => {
    coreRepository.projects.previewSiteImport.mockResolvedValue(previewData());
    coreRepository.projects.commitSiteImport.mockRejectedValue({
      response: { status: 503, data: { message: 'Temporarily unavailable' } },
    });
    jest.spyOn(window, 'confirm').mockReturnValue(true);
    const view = await renderRegistry();

    await chooseFile(view.container, 'retry.xlsx');
    await act(async () => {
      button(view.container, 'Commit import').click();
      await flush();
    });

    expect(view.container.textContent).toContain('Temporarily unavailable');
    expect(button(view.container, 'Commit import').disabled).toBe(false);
    expect(view.onWorkspaceRefresh).not.toHaveBeenCalled();

    await view.unmount();
  });

  it('starts post-commit sites and history refresh together and ignores the older effect response', async () => {
    const oldSites = deferred();
    const oldHistory = deferred();
    const newSites = deferred();
    const newHistory = deferred();
    const workspace = deferred();
    coreRepository.projects.listSites
      .mockReturnValueOnce(oldSites.promise)
      .mockReturnValueOnce(newSites.promise);
    coreRepository.projects.listSiteImports
      .mockReturnValueOnce(oldHistory.promise)
      .mockReturnValueOnce(newHistory.promise);
    coreRepository.projects.previewSiteImport.mockResolvedValue(previewData());
    coreRepository.projects.commitSiteImport.mockResolvedValue(committedData());
    jest.spyOn(window, 'confirm').mockReturnValue(true);
    const view = await renderRegistry({
      configureLists: false,
      onWorkspaceRefresh: jest.fn(() => workspace.promise),
    });

    await chooseFile(view.container, 'current.xlsx');
    await act(async () => {
      button(view.container, 'Commit import').click();
      await flush();
    });

    expect(coreRepository.projects.listSites).toHaveBeenCalledTimes(2);
    expect(coreRepository.projects.listSiteImports).toHaveBeenCalledTimes(2);
    expect(view.onWorkspaceRefresh).toHaveBeenCalledTimes(1);
    await act(async () => {
      newSites.resolve(pageWithSchool('New registry'));
      await flush();
    });
    expect(view.container.textContent).not.toContain('New registry');
    await act(async () => {
      newHistory.resolve(pageWithImport('new-history.xlsx'));
      workspace.resolve();
      await flush();
    });
    expect(view.container.textContent).toContain('New registry');
    expect(view.container.textContent).toContain('new-history.xlsx');

    await act(async () => {
      oldSites.resolve(pageWithSchool('Old registry'));
      oldHistory.resolve(pageWithImport('old-history.xlsx'));
      await flush();
    });
    expect(view.container.textContent).toContain('New registry');
    expect(view.container.textContent).not.toContain('Old registry');

    await view.unmount();
  });

  it('retries the workspace refresh after a post-commit failure until displayed revisions converge', async () => {
    const revisedSites = {
      ...pageWithSchool('Revised registry'),
      sites: [{ ...sitePage.sites[0], name: 'Revised registry', sourceRevision: 3 }],
    };
    const revisedHistory = {
      ...pageWithImport('revised-schools.xlsx'),
      imports: [{ ...historyPage.imports[0], fileName: 'revised-schools.xlsx', sourceRevision: 3 }],
    };
    coreRepository.projects.listSites
      .mockResolvedValueOnce(sitePage)
      .mockResolvedValueOnce(revisedSites)
      .mockResolvedValueOnce(revisedSites);
    coreRepository.projects.listSiteImports
      .mockResolvedValueOnce(historyPage)
      .mockResolvedValueOnce(revisedHistory)
      .mockResolvedValueOnce(revisedHistory);
    coreRepository.projects.previewSiteImport.mockResolvedValue(previewData());
    coreRepository.projects.commitSiteImport.mockResolvedValue(committedData());
    const refreshWorkspace = jest.fn()
      .mockRejectedValueOnce(new Error('Workspace unavailable'))
      .mockResolvedValueOnce(3);
    jest.spyOn(window, 'confirm').mockReturnValue(true);
    const view = await renderRefreshingRegistry(refreshWorkspace);

    await chooseFile(view.container, 'schools-v3.xlsx');
    await act(async () => {
      button(view.container, 'Commit import').click();
      await flush();
    });

    expect(view.container.textContent).toContain('Workspace unavailable');
    expect(view.container.querySelector('.project-current-source-revision').textContent).toContain('2');
    expect(view.container.querySelector('[aria-live="polite"]').textContent).toContain('3');
    await act(async () => {
      button(view.container, 'Retry loading').click();
      await flush();
    });

    expect(refreshWorkspace).toHaveBeenCalledTimes(2);
    expect(coreRepository.projects.listSites).toHaveBeenCalledTimes(3);
    expect(coreRepository.projects.listSiteImports).toHaveBeenCalledTimes(3);
    expect(view.container.querySelector('.project-current-source-revision').textContent).toBe('Current source revision: 3');
    const schoolRow = view.container.querySelector('table[aria-label="Project school registry"] tbody tr');
    const historyRow = view.container.querySelector('table[aria-label="Import history"] tbody tr');
    expect(schoolRow.textContent).toContain('Revised registry');
    expect(schoolRow.cells[6].textContent).toBe('3');
    expect(historyRow.textContent).toContain('revised-schools.xlsx');
    expect(historyRow.cells[2].textContent).toBe('3');
    expect(view.container.querySelector('[aria-live="polite"]').textContent).toBe('School registry committed. New source revision: 3.');
    expect(view.container.textContent).not.toContain('Workspace unavailable');

    await view.unmount();
  });

  it('preserves a failed post-commit workspace refresh while filters change, then retries to convergence', async () => {
    const firstWorkspaceRefresh = deferred();
    const revisedSites = {
      ...pageWithSchool('Filtered revised registry'),
      sites: [{ ...sitePage.sites[0], name: 'Filtered revised registry', sourceRevision: 3 }],
    };
    const revisedHistory = {
      ...pageWithImport('filtered-revised.xlsx'),
      imports: [{ ...historyPage.imports[0], fileName: 'filtered-revised.xlsx', sourceRevision: 3 }],
    };
    coreRepository.projects.listSites
      .mockResolvedValueOnce(sitePage)
      .mockResolvedValueOnce(revisedSites)
      .mockResolvedValueOnce(revisedSites)
      .mockResolvedValueOnce(revisedSites);
    coreRepository.projects.listSiteImports
      .mockResolvedValueOnce(historyPage)
      .mockResolvedValueOnce(revisedHistory)
      .mockResolvedValueOnce(revisedHistory)
      .mockResolvedValueOnce(revisedHistory);
    coreRepository.projects.previewSiteImport.mockResolvedValue(previewData());
    coreRepository.projects.commitSiteImport.mockResolvedValue(committedData());
    const refreshWorkspace = jest.fn()
      .mockReturnValueOnce(firstWorkspaceRefresh.promise)
      .mockResolvedValueOnce(3);
    jest.spyOn(window, 'confirm').mockReturnValue(true);
    const view = await renderRefreshingRegistry(refreshWorkspace);

    await chooseFile(view.container, 'schools-v3-filtered.xlsx');
    await act(async () => {
      button(view.container, 'Commit import').click();
      await flush();
    });
    await typeInto(controlByLabel(view.container, 'Search schools'), 'Filtered');
    await act(async () => {
      button(view.container, 'Apply filters').click();
      await flush();
    });
    await act(async () => {
      firstWorkspaceRefresh.reject(new Error('Workspace refresh failed after filter'));
      await flush();
    });

    expect(view.container.textContent).toContain('Workspace refresh failed after filter');
    expect(button(view.container, 'Retry loading')).toBeDefined();
    expect(view.container.querySelector('.project-current-source-revision').textContent).toContain('2');

    await act(async () => {
      button(view.container, 'Retry loading').click();
      await flush();
    });

    expect(refreshWorkspace).toHaveBeenCalledTimes(2);
    expect(view.container.querySelector('.project-current-source-revision').textContent).toBe('Current source revision: 3');
    expect(view.container.textContent).toContain('Filtered revised registry');
    expect(view.container.textContent).not.toContain('Workspace refresh failed after filter');

    await view.unmount();
  });
});
