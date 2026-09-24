import React, { useEffect, useMemo, useRef, useState } from 'react';
import coreRepository from '../repositories/coreRepository';
import ProjectSchoolForm from './ProjectSchoolForm';

const INITIAL_IMPORT_STATE = Object.freeze({
  phase: 'idle', file: null, preview: null, varianceReason: '', error: '',
});

const SITE_PAGE_SIZE_OPTIONS = Object.freeze([25, 50, 100]);
const HISTORY_PAGE_SIZE = 10;

const copy = {
  ar: {
    registryEyebrow: 'المدارس المسجلة',
    registryTitle: 'سجل مدارس المشروع',
    addSchool: 'إضافة مدرسة',
    editSchool: 'تعديل',
    provisionalCode: 'رقم مؤقت',
    includeInactive: 'إظهار المدارس غير النشطة',
    inactive: 'غير نشطة',
    optionalImport: 'استيراد مجمّع من Excel (اختياري)',
    importNeverRemoves: 'الاستيراد يضيف ويحدّث فقط ولا يحذف أي مدرسة.',
    schoolSaved: 'تم حفظ بيانات المدرسة.',
    actions: 'إجراءات',
    registrySubtitle: 'سجل فعلي مستقل عن أعداد المدارس التخطيطية في جداول التوزيع.',
    currentSourceRevision: 'نسخة المصدر الحالية',
    importTitle: 'استيراد سجل المدارس',
    importSubtitle: 'راجع الملف والفروقات والملاحظات قبل اعتماد نسخة المصدر الجديدة.',
    fileSelection: 'اختيار الملف',
    validating: 'جارٍ التحقق',
    reconciliationReady: 'المطابقة جاهزة',
    committed: 'تم الاعتماد',
    chooseFile: 'ملف المدارس بصيغة XLSX',
    validatingWorkbook: 'جارٍ التحقق من ملف المدارس...',
    previewFailed: 'تعذر التحقق من ملف المدارس.',
    previewAgain: 'المعاينة لم تعد صالحة. حُدّثت البيانات؛ اختر الملف وأنشئ معاينة جديدة قبل الاعتماد.',
    commitFailed: 'تعذر اعتماد استيراد المدارس.',
    refreshFailed: 'تعذر تحديث بعض بيانات مساحة المشروع. أعد محاولة التحميل.',
    summary: 'ملخص الاستيراد',
    uniqueSchools: 'المدارس الفريدة في الملف',
    windowUnits: 'مكيفات الشباك',
    splitUnits: 'مكيفات الإسبليت',
    added: 'مدارس مضافة',
    updated: 'مدارس محدثة',
    unchanged: 'دون تغيير',
    missing: 'غير موجودة في المصدر الجديد',
    errors: 'أخطاء',
    warnings: 'تحذيرات',
    reconciliation: 'مطابقة كميات المناطق',
    area: 'المنطقة',
    importedWindow: 'شباك في الملف',
    plannedWindow: 'شباك مخطط',
    windowDelta: 'فرق الشباك',
    importedSplit: 'إسبليت في الملف',
    plannedSplit: 'إسبليت مخطط',
    splitDelta: 'فرق الإسبليت',
    reconciliationStatus: 'المطابقة',
    match: 'متطابق',
    mismatch: 'يوجد فرق',
    issues: 'ملاحظات التحقق',
    row: 'الصف',
    severity: 'النوع',
    code: 'الرمز',
    message: 'الرسالة',
    error: 'خطأ',
    warning: 'تحذير',
    noIssues: 'لا توجد أخطاء أو تحذيرات في هذا الملف.',
    varianceReason: 'سبب اعتماد فرق الكميات',
    varianceHint: 'اكتب سببًا واضحًا من 10 أحرف على الأقل لاعتماد اختلاف الكميات.',
    commitImport: 'اعتماد الاستيراد',
    committing: 'جارٍ الاعتماد...',
    noCommitPermission: 'صلاحياتك الحالية لا تسمح باعتماد استيراد المدارس. تواصل مع مسؤول العمليات لمنحك صلاحية "اعتماد استيراد المواقع".',
    commitBlockedErrors: 'لا يمكن الاعتماد لوجود أخطاء حرجة في الملف. صحّح الأخطاء المذكورة أعلاه ثم أعد المعاينة.',
    commitBlockedVariance: 'يوجد فرق في الكميات عن الخطة يتطلب كتابة سبب اعتماد لا يقل عن 10 أحرف في الحقل أدناه.',
    confirmCommit: 'تأكيد اعتماد الملف {fileName}؟ ستُعلّم المدارس غير الموجودة في المصدر الجديد بأنها مفقودة من أحدث نسخة.',
    committedAnnouncement: 'تم اعتماد سجل المدارس. رقم نسخة المصدر الجديدة: {revision}.',
    filters: 'مرشحات سجل المدارس',
    searchSchools: 'البحث في المدارس',
    searchPlaceholder: 'كود المدرسة أو اسمها',
    allAreas: 'كل المناطق',
    city: 'المدينة',
    allCities: 'كل المدن',
    educationOffice: 'مكتب التعليم',
    allEducationOffices: 'كل مكاتب التعليم',
    sourcePresence: 'حالة الوجود في المصدر',
    allPresence: 'كل حالات المصدر',
    present: 'موجودة في أحدث مصدر',
    missingFromLatest: 'مفقودة من أحدث مصدر',
    rowsPerPage: 'عدد الصفوف في الصفحة',
    applyFilters: 'تطبيق المرشحات',
    loadingRegistry: 'جارٍ تحميل سجل المدارس وسجل الاستيراد...',
    loadFailed: 'تعذر تحميل سجل المدارس أو سجل الاستيراد.',
    retryLoading: 'إعادة محاولة التحميل',
    schoolCode: 'كود المدرسة',
    schoolName: 'اسم المدرسة',
    windowTarget: 'كمية الشباك المستهدفة',
    splitTarget: 'كمية الإسبليت المستهدفة',
    lastSourceRevision: 'آخر نسخة مصدر',
    noSchools: 'لا توجد مدارس مطابقة للمرشحات الحالية.',
    pageOf: 'الصفحة {page} من {totalPages}',
    previousPage: 'الصفحة السابقة',
    nextPage: 'الصفحة التالية',
    importHistory: 'سجل الاستيراد',
    historySubtitle: 'المعاينات وعمليات الاعتماد السابقة لهذا المشروع.',
    fileName: 'اسم الملف',
    status: 'الحالة',
    sourceRevision: 'نسخة المصدر',
    schools: 'المدارس',
    previewedAt: 'وقت المعاينة',
    noHistory: 'لا توجد عمليات استيراد سابقة.',
    preview: 'معاينة',
    rejected: 'مرفوض',
    expired: 'منتهي',
  },
  en: {
    registryEyebrow: 'Registered schools',
    registryTitle: 'Project school registry',
    addSchool: 'Add school',
    editSchool: 'Edit',
    provisionalCode: 'Provisional code',
    includeInactive: 'Show inactive schools',
    inactive: 'Inactive',
    optionalImport: 'Bulk import from Excel (optional)',
    importNeverRemoves: 'Import only adds and updates; it never removes a school.',
    schoolSaved: 'School saved.',
    actions: 'Actions',
    registrySubtitle: 'The actual site registry, kept separate from planned school allocations in distribution tables.',
    currentSourceRevision: 'Current source revision',
    importTitle: 'Import school registry',
    importSubtitle: 'Review the workbook, reconciliation, and issues before committing a new source revision.',
    fileSelection: 'File selection',
    validating: 'Validating',
    reconciliationReady: 'Reconciliation ready',
    committed: 'Committed',
    chooseFile: 'XLSX school file',
    validatingWorkbook: 'Validating school workbook...',
    previewFailed: 'Could not validate the school workbook.',
    previewAgain: 'Preview again: the previous preview is no longer current. Data was refreshed; select the file to create a new preview.',
    commitFailed: 'Could not commit the school import.',
    refreshFailed: 'Some project workspace data could not be refreshed. Retry loading.',
    summary: 'Import summary',
    uniqueSchools: 'Unique schools in file',
    windowUnits: 'Window units',
    splitUnits: 'Split units',
    added: 'Schools added',
    updated: 'Schools updated',
    unchanged: 'Unchanged',
    missing: 'Missing from new source',
    errors: 'Errors',
    warnings: 'Warnings',
    reconciliation: 'Area quantity reconciliation',
    area: 'Area',
    importedWindow: 'Imported window',
    plannedWindow: 'Planned window',
    windowDelta: 'Window delta',
    importedSplit: 'Imported split',
    plannedSplit: 'Planned split',
    splitDelta: 'Split delta',
    reconciliationStatus: 'Reconciliation',
    match: 'Match',
    mismatch: 'Mismatch',
    issues: 'Validation issues',
    row: 'Row',
    severity: 'Severity',
    code: 'Code',
    message: 'Message',
    error: 'Error',
    warning: 'Warning',
    noIssues: 'This workbook has no errors or warnings.',
    varianceReason: 'Variance approval reason',
    varianceHint: 'Enter a clear reason of at least 10 characters to approve quantity differences.',
    commitImport: 'Commit import',
    committing: 'Committing...',
    noCommitPermission: 'Your role cannot commit the school import. Ask an operations manager to grant "commit site import" access.',
    commitBlockedErrors: 'Committing is blocked by critical errors in the file. Fix the issues listed above and preview again.',
    commitBlockedVariance: 'The quantities differ from the plan and require a reason of at least 10 characters in the field below.',
    confirmCommit: 'Confirm committing {fileName}? Schools absent from the new source will be marked as missing from the latest revision.',
    committedAnnouncement: 'School registry committed. New source revision: {revision}.',
    filters: 'School registry filters',
    searchSchools: 'Search schools',
    searchPlaceholder: 'School code or name',
    allAreas: 'All areas',
    city: 'City',
    allCities: 'All cities',
    educationOffice: 'Education office',
    allEducationOffices: 'All education offices',
    sourcePresence: 'Source presence',
    allPresence: 'All source states',
    present: 'Present in latest source',
    missingFromLatest: 'Missing from latest source',
    rowsPerPage: 'Rows per page',
    applyFilters: 'Apply filters',
    loadingRegistry: 'Loading school registry and import history...',
    loadFailed: 'Could not load the school registry or import history.',
    retryLoading: 'Retry loading',
    schoolCode: 'School code',
    schoolName: 'School name',
    windowTarget: 'Window target quantity',
    splitTarget: 'Split target quantity',
    lastSourceRevision: 'Last source revision',
    noSchools: 'No schools match the current filters.',
    pageOf: 'Page {page} of {totalPages}',
    previousPage: 'Previous page',
    nextPage: 'Next page',
    importHistory: 'Import history',
    historySubtitle: 'Previous previews and commits for this project.',
    fileName: 'File name',
    status: 'Status',
    sourceRevision: 'Source revision',
    schools: 'Schools',
    previewedAt: 'Previewed at',
    noHistory: 'No imports have been created yet.',
    preview: 'Preview',
    rejected: 'Rejected',
    expired: 'Expired',
  },
};

function formatNumber(value, lang) {
  return new Intl.NumberFormat(lang === 'ar' ? 'ar-SA' : 'en-US').format(Number(value || 0));
}

function formatDateTime(value, lang) {
  if (!value) return '—';
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) return String(value);
  return new Intl.DateTimeFormat(lang === 'ar' ? 'ar-SA' : 'en-GB', {
    dateStyle: 'medium',
    timeStyle: 'short',
  }).format(parsed);
}

function apiErrorMessage(error, fallback) {
  return error?.response?.data?.message || error?.message || fallback;
}

function isPreviewLifecycleConflict(error) {
  if (Number(error?.response?.status) !== 409) return false;
  const message = String(error?.response?.data?.message || error?.message || '').toLowerCase();
  return message.includes('source revision changed')
    || message.includes('preview has expired')
    || message.includes('no longer awaiting commit');
}

function formatTemplate(template, values) {
  return Object.entries(values).reduce(
    (result, [key, value]) => result.replace(`{${key}}`, String(value)),
    template
  );
}

function siteParams(page, pageSize, query, areaId, presence, cityCode, educationOffice, includeInactive = false) {
  return {
    page,
    pageSize,
    ...(includeInactive ? {} : { status: 'active' }),
    ...(query ? { q: query } : {}),
    ...(areaId ? { areaId } : {}),
    ...(presence ? { presence } : {}),
    ...(cityCode ? { cityCode } : {}),
    ...(educationOffice ? { educationOffice } : {}),
  };
}

async function fetchRegistryPages(projectId, params, historyPage) {
  const sitesPromise = coreRepository.projects.listSites(projectId, params);
  const historyPromise = coreRepository.projects.listSiteImports(projectId, {
    page: historyPage,
    pageSize: HISTORY_PAGE_SIZE,
  });
  return Promise.all([sitesPromise, historyPromise]);
}

function MetricCard({ label, lang, value }) {
  return (
    <article>
      <strong>{formatNumber(value, lang)}</strong>
      <span>{label}</span>
    </article>
  );
}

function Pagination({ lang, onNext, onPrevious, page, totalPages, ui }) {
  const boundedTotalPages = Math.max(1, Number(totalPages || 0));
  return (
    <nav className="project-registry-pagination" aria-label={ui.pageOf}>
      <button type="button" disabled={page <= 1} onClick={onPrevious}>{ui.previousPage}</button>
      <span aria-current="page">
        {formatTemplate(ui.pageOf, {
          page: formatNumber(page, lang),
          totalPages: formatNumber(boundedTotalPages, lang),
        })}
      </span>
      <button type="button" disabled={page >= boundedTotalPages} onClick={onNext}>{ui.nextPage}</button>
    </nav>
  );
}

export default function ProjectSchoolRegistry({
  areas = [],
  capabilities,
  lang = 'en',
  onWorkspaceRefresh,
  projectId,
  sourceRevision,
  projectGeography,
}) {
  const ui = copy[lang] || copy.en;
  const access = capabilities || {
    canPreviewSiteImport: true,
    canCommitSiteImport: true,
    canBrowseRegistry: true,
  };
  const [importState, setImportState] = useState(INITIAL_IMPORT_STATE);
  const [commitPending, setCommitPending] = useState(false);
  const [announcement, setAnnouncement] = useState('');
  const [registryError, setRegistryError] = useState('');
  const [registryLoading, setRegistryLoading] = useState(true);
  const [workspaceRefreshError, setWorkspaceRefreshError] = useState('');
  const [workspaceRefreshPending, setWorkspaceRefreshPending] = useState(false);
  const [registryReloadRevision, setRegistryReloadRevision] = useState(0);
  const [fileInputRevision, setFileInputRevision] = useState(0);
  const [sitesData, setSitesData] = useState({ sites: [], page: 1, pageSize: 25, total: 0, totalPages: 0 });
  const [historyData, setHistoryData] = useState({ imports: [], page: 1, pageSize: HISTORY_PAGE_SIZE, total: 0, totalPages: 0 });
  const [sitePage, setSitePage] = useState(1);
  const [includeInactive, setIncludeInactive] = useState(false);
  const [schoolForm, setSchoolForm] = useState(null);
  const [pageSize, setPageSize] = useState(25);
  const [historyPage, setHistoryPage] = useState(1);
  const [draftQuery, setDraftQuery] = useState('');
  const [draftAreaId, setDraftAreaId] = useState('');
  const [draftPresence, setDraftPresence] = useState('');
  const [draftCityCode, setDraftCityCode] = useState('');
  const [draftEducationOffice, setDraftEducationOffice] = useState('');
  const [appliedQuery, setAppliedQuery] = useState('');
  const [appliedAreaId, setAppliedAreaId] = useState('');
  const [appliedPresence, setAppliedPresence] = useState('');
  const [appliedCityCode, setAppliedCityCode] = useState('');
  const [appliedEducationOffice, setAppliedEducationOffice] = useState('');
  const previewRequestSequence = useRef(0);
  const registryRequestSequence = useRef(0);
  const workspaceRefreshSequence = useRef(0);

  const activeAreas = useMemo(() => areas.filter((area) => !['canceled', 'inactive'].includes(area.status)), [areas]);
  const geographyCities = useMemo(() => {
    const rows = (projectGeography?.areas || []).flatMap((area) => (area.status === 'canceled' ? [] : area.cities || []));
    const unique = new Map();
    rows.filter((city) => city.status !== 'inactive').forEach((city) => { if (city.cityCode) unique.set(city.cityCode, city); });
    return [...unique.values()];
  }, [projectGeography]);
  const educationOffices = useMemo(() => {
    const facetRows = projectGeography?.educationOfficeFacets?.length ? projectGeography.educationOfficeFacets : projectGeography?.cityBreakdown || [];
    const rows = facetRows.filter((row) => !draftCityCode || row.cityCode === draftCityCode).map((row) => row.educationOffice).filter(Boolean);
    return [...new Set(rows)].sort((left, right) => left.localeCompare(right));
  }, [draftCityCode, projectGeography]);

  const areaNames = useMemo(
    () => new Map(areas.map((area) => [String(area.id), area.name])),
    [areas]
  );
  const canCommit = access.canCommitSiteImport === true
    && importState.phase === 'ready'
    && !importState.preview?.hasBlockingErrors
    && (!importState.preview?.requiresVarianceReason || importState.varianceReason.trim().length >= 10);

  useEffect(() => {
    if (access.canBrowseRegistry !== true) {
      setRegistryLoading(false);
      setRegistryError('');
      return undefined;
    }
    const requestSequence = ++registryRequestSequence.current;
    setRegistryLoading(true);
    setRegistryError('');
    void fetchRegistryPages(
      projectId,
      siteParams(sitePage, pageSize, appliedQuery, appliedAreaId, appliedPresence, appliedCityCode, appliedEducationOffice, includeInactive),
      historyPage
    )
      .then(([nextSites, nextHistory]) => {
        if (requestSequence !== registryRequestSequence.current) return;
        setSitesData(nextSites);
        setHistoryData(nextHistory);
      })
      .catch((error) => {
        if (requestSequence === registryRequestSequence.current) {
          setRegistryError(apiErrorMessage(error, ui.loadFailed));
        }
      })
      .finally(() => {
        if (requestSequence === registryRequestSequence.current) setRegistryLoading(false);
      });
    return () => {
      if (requestSequence === registryRequestSequence.current) {
        registryRequestSequence.current += 1;
      }
    };
  }, [access.canBrowseRegistry, projectId, sitePage, pageSize, appliedQuery, appliedAreaId, appliedPresence, appliedCityCode, appliedEducationOffice, historyPage, registryReloadRevision, includeInactive, ui.loadFailed]);

  useEffect(() => () => {
    workspaceRefreshSequence.current += 1;
  }, [projectId]);

  const refreshWorkspaceAndRegistry = async () => {
    const registrySequence = ++registryRequestSequence.current;
    const workspaceSequence = ++workspaceRefreshSequence.current;
    setRegistryLoading(true);
    setRegistryError('');
    setWorkspaceRefreshPending(true);
    setWorkspaceRefreshError('');
    const pagesPromise = fetchRegistryPages(
      projectId,
      siteParams(sitePage, pageSize, appliedQuery, appliedAreaId, appliedPresence, appliedCityCode, appliedEducationOffice, includeInactive),
      historyPage
    );
    const workspacePromise = Promise.resolve().then(() => onWorkspaceRefresh?.());
    await Promise.all([
      pagesPromise
        .then(([nextSites, nextHistory]) => {
          if (registrySequence !== registryRequestSequence.current) return;
          setSitesData(nextSites);
          setHistoryData(nextHistory);
        })
        .catch((error) => {
          if (registrySequence === registryRequestSequence.current) {
            setRegistryError(apiErrorMessage(error, ui.refreshFailed));
          }
        })
        .finally(() => {
          if (registrySequence === registryRequestSequence.current) setRegistryLoading(false);
        }),
      workspacePromise
        .catch((error) => {
          if (workspaceSequence === workspaceRefreshSequence.current) {
            setWorkspaceRefreshError(apiErrorMessage(error, ui.refreshFailed));
          }
        })
        .finally(() => {
          if (workspaceSequence === workspaceRefreshSequence.current) setWorkspaceRefreshPending(false);
        }),
    ]);
  };

  const handleRegistryRetry = () => {
    if (workspaceRefreshError) {
      void refreshWorkspaceAndRegistry();
      return;
    }
    setRegistryReloadRevision((current) => current + 1);
  };

  const handleFileChange = async (event) => {
    const requestSequence = ++previewRequestSequence.current;
    const file = event.target.files?.[0] || null;
    setAnnouncement('');
    if (!file) {
      setImportState(INITIAL_IMPORT_STATE);
      return;
    }
    setImportState({ phase: 'validating', file, preview: null, varianceReason: '', error: '' });
    try {
      const preview = await coreRepository.projects.previewSiteImport(projectId, file);
      if (requestSequence !== previewRequestSequence.current) return;
      setImportState({ phase: 'ready', file, preview, varianceReason: '', error: '' });
    } catch (error) {
      if (requestSequence !== previewRequestSequence.current) return;
      setImportState({
        phase: 'idle',
        file: null,
        preview: null,
        varianceReason: '',
        error: apiErrorMessage(error, ui.previewFailed),
      });
      setFileInputRevision((current) => current + 1);
    }
  };

  const handleCommit = async () => {
    if (!canCommit || commitPending) return;
    const activeFileName = importState.file?.name || '';
    if (!window.confirm(formatTemplate(ui.confirmCommit, { fileName: activeFileName }))) return;
    setCommitPending(true);
    setImportState((current) => ({ ...current, error: '' }));
    try {
      const committed = await coreRepository.projects.commitSiteImport(projectId, {
        importId: importState.preview.importId,
        expectedSourceRevision: importState.preview.sourceRevision,
        varianceReason: importState.varianceReason.trim(),
      });
      previewRequestSequence.current += 1;
      setImportState({ ...INITIAL_IMPORT_STATE, phase: 'committed' });
      setFileInputRevision((current) => current + 1);
      setAnnouncement(formatTemplate(ui.committedAnnouncement, {
        revision: formatNumber(committed.sourceRevision, lang),
      }));
      await refreshWorkspaceAndRegistry();
    } catch (error) {
      if (isPreviewLifecycleConflict(error)) {
        previewRequestSequence.current += 1;
        setImportState({ ...INITIAL_IMPORT_STATE, error: ui.previewAgain });
        setFileInputRevision((current) => current + 1);
        await refreshWorkspaceAndRegistry();
      } else {
        setImportState((current) => ({
          ...current,
          error: apiErrorMessage(error, ui.commitFailed),
        }));
      }
    } finally {
      setCommitPending(false);
    }
  };

  const applyFilters = (event) => {
    event.preventDefault();
    setSitePage(1);
    setAppliedQuery(draftQuery.trim());
    setAppliedAreaId(draftAreaId);
    setAppliedPresence(draftPresence);
    setAppliedCityCode(draftCityCode);
    setAppliedEducationOffice(draftEducationOffice);
  };

  const preview = importState.preview;
  const issues = Array.isArray(preview?.issues) ? preview.issues : [];
  const reconciliation = Array.isArray(preview?.areaReconciliation) ? preview.areaReconciliation : [];
  const sites = Array.isArray(sitesData?.sites) ? sitesData.sites : [];
  const imports = Array.isArray(historyData?.imports) ? historyData.imports : [];
  const phaseOrder = ['idle', 'validating', 'ready', 'committed'];
  const phaseLabels = [ui.fileSelection, ui.validating, ui.reconciliationReady, ui.committed];

  return (
    <section className="project-school-registry" aria-labelledby="project-school-registry-title">
      <div className="project-section-heading">
        <div><p>{ui.registryEyebrow}</p><h2 id="project-school-registry-title">{ui.registryTitle}</h2></div>
        <span>
          {ui.registrySubtitle}
          <small className="project-current-source-revision">
            {ui.currentSourceRevision}: {formatNumber(sourceRevision, lang)}
          </small>
        </span>
      </div>

      <details className="project-import-disclosure">
        <summary>{ui.optionalImport}</summary>
        <p className="project-muted">{ui.importNeverRemoves}</p>
      <article className="project-panel project-import-panel" id="project-school-import">
        <div className="project-section-heading project-registry-section-heading">
          <div><p>{ui.importTitle}</p><h3>{ui.importTitle}</h3></div>
          <span>{ui.importSubtitle}</span>
        </div>
        <ol className="project-import-phases" aria-label={ui.importTitle}>
          {phaseLabels.map((label, index) => (
            <li
              aria-current={phaseOrder[index] === importState.phase ? 'step' : undefined}
              className={phaseOrder[index] === importState.phase ? 'project-import-phase-current' : ''}
              key={phaseOrder[index]}
            >
              <span>{index + 1}</span>{label}
            </li>
          ))}
        </ol>

        <label className="project-import-file">
          <span>{ui.chooseFile}</span>
          <input
            key={`project-import-file-${fileInputRevision}`}
            type="file"
            accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
            disabled={commitPending}
            onChange={handleFileChange}
          />
        </label>

        {importState.phase === 'validating' ? <p className="project-registry-loading" role="status">{ui.validatingWorkbook}</p> : null}
        {importState.error ? <div className="project-form-error" role="alert">{importState.error}</div> : null}

        {preview ? (
          <div className="project-import-preview">
            <h4>{ui.summary}</h4>
            <div className="project-import-summary">
              <MetricCard label={ui.uniqueSchools} lang={lang} value={preview.summary?.uniqueSchoolCount} />
              <MetricCard label={ui.windowUnits} lang={lang} value={preview.summary?.windowUnitCount} />
              <MetricCard label={ui.splitUnits} lang={lang} value={preview.summary?.splitUnitCount} />
              <MetricCard label={ui.added} lang={lang} value={preview.summary?.addedCount} />
              <MetricCard label={ui.updated} lang={lang} value={preview.summary?.updatedCount} />
              <MetricCard label={ui.unchanged} lang={lang} value={preview.summary?.unchangedCount} />
              <MetricCard label={ui.missing} lang={lang} value={preview.summary?.missingCount} />
              <MetricCard label={ui.errors} lang={lang} value={preview.summary?.errorCount} />
              <MetricCard label={ui.warnings} lang={lang} value={preview.summary?.warningCount} />
            </div>

            <h4>{ui.reconciliation}</h4>
            <div className="project-table-wrap project-school-table-wrap">
              <table className="project-plan-table" aria-label={ui.reconciliation}>
                <thead>
                  <tr>
                    <th>{ui.area}</th>
                    <th>{ui.importedWindow}</th>
                    <th>{ui.plannedWindow}</th>
                    <th>{ui.windowDelta}</th>
                    <th>{ui.importedSplit}</th>
                    <th>{ui.plannedSplit}</th>
                    <th>{ui.splitDelta}</th>
                    <th>{ui.reconciliationStatus}</th>
                  </tr>
                </thead>
                <tbody>
                  {reconciliation.map((area) => (
                    <tr key={area.projectAreaId || area.areaCode}>
                      <td><strong>{area.areaName}</strong><small>{area.areaCode}</small></td>
                      <td>{formatNumber(area.importedWindowUnitCount, lang)}</td>
                      <td>{formatNumber(area.plannedWindowUnitCount, lang)}</td>
                      <td>{formatNumber(area.windowUnitDelta, lang)}</td>
                      <td>{formatNumber(area.importedSplitUnitCount, lang)}</td>
                      <td>{formatNumber(area.plannedSplitUnitCount, lang)}</td>
                      <td>{formatNumber(area.splitUnitDelta, lang)}</td>
                      <td><span className={`project-reconciliation-${area.status}`}>{area.status === 'match' ? ui.match : ui.mismatch}</span></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <h4>{ui.issues}</h4>
            {issues.length ? (
              <div className="project-table-wrap project-school-table-wrap">
                <table className="project-plan-table" aria-label={ui.issues}>
                  <thead><tr><th>{ui.row}</th><th>{ui.severity}</th><th>{ui.code}</th><th>{ui.message}</th></tr></thead>
                  <tbody>
                    {issues.map((issue, index) => (
                      <tr className={`project-import-issue-${issue.severity}`} key={issue.id || `${issue.rowNumber}-${issue.code}-${index}`}>
                        <td>{issue.rowNumber ?? '—'}</td>
                        <td>{issue.severity === 'warning' ? ui.warning : ui.error}</td>
                        <td>{issue.code}</td>
                        <td>{issue.message}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : <p className="project-muted">{ui.noIssues}</p>}

            {preview.requiresVarianceReason && access.canCommitSiteImport ? (
              <label className="project-variance-reason">
                <span>{ui.varianceReason}</span>
                <input
                  maxLength="2000"
                  value={importState.varianceReason}
                  onChange={(event) => setImportState((current) => ({ ...current, varianceReason: event.target.value }))}
                />
                <small>{ui.varianceHint}</small>
              </label>
            ) : null}
            {!access.canCommitSiteImport ? (
              <p className="project-muted project-registry-notice" role="status">{ui.noCommitPermission}</p>
            ) : (
              <>
                {importState.preview?.hasBlockingErrors ? (
                  <p className="project-muted project-registry-notice" role="status">{ui.commitBlockedErrors}</p>
                ) : importState.preview?.requiresVarianceReason && importState.varianceReason.trim().length < 10 ? (
                  <p className="project-muted project-registry-notice" role="status">{ui.commitBlockedVariance}</p>
                ) : null}
                <div className="project-import-actions">
                  <button type="button" disabled={!canCommit || commitPending} onClick={handleCommit}>
                    {commitPending ? ui.committing : ui.commitImport}
                  </button>
                </div>
              </>
            )}
          </div>
        ) : null}
      </article>
      </details>

      <div className="project-registry-message" aria-live="polite" aria-atomic="true">{announcement}</div>

      {access.canBrowseRegistry ? <article className="project-panel project-registry-panel" id="project-school-registry">
        <form className="project-registry-toolbar" aria-label={ui.filters} onSubmit={applyFilters}>
          <label>
            <span>{ui.searchSchools}</span>
            <input value={draftQuery} placeholder={ui.searchPlaceholder} onChange={(event) => setDraftQuery(event.target.value)} />
          </label>
          <label>
            <span>{ui.area}</span>
            <select value={draftAreaId} onChange={(event) => setDraftAreaId(event.target.value)}>
              <option value="">{ui.allAreas}</option>
              {activeAreas.map((area) => <option value={String(area.id)} key={area.id}>{area.name}</option>)}
            </select>
          </label>
          <label>
            <span>{ui.city}</span>
            <select value={draftCityCode} onChange={(event) => { setDraftCityCode(event.target.value); setDraftEducationOffice(''); }}>
              <option value="">{ui.allCities}</option>
              {geographyCities.map((city) => <option value={city.cityCode} key={city.cityCode}>{lang === 'ar' ? city.nameAr || city.nameEn : city.nameEn || city.nameAr}</option>)}
            </select>
          </label>
          <label>
            <span>{ui.educationOffice}</span>
            <select value={draftEducationOffice} onChange={(event) => setDraftEducationOffice(event.target.value)} disabled={!draftCityCode}>
              <option value="">{ui.allEducationOffices}</option>
              {educationOffices.map((office) => <option value={office} key={office}>{office}</option>)}
            </select>
          </label>
          <label>
            <span>{ui.sourcePresence}</span>
            <select value={draftPresence} onChange={(event) => setDraftPresence(event.target.value)}>
              <option value="">{ui.allPresence}</option>
              <option value="present">{ui.present}</option>
              <option value="missing_from_latest">{ui.missingFromLatest}</option>
            </select>
          </label>
          <label>
            <span>{ui.rowsPerPage}</span>
            <select value={pageSize} onChange={(event) => { setPageSize(Math.min(100, Number(event.target.value))); setSitePage(1); }}>
              {SITE_PAGE_SIZE_OPTIONS.map((size) => <option value={size} key={size}>{formatNumber(size, lang)}</option>)}
            </select>
          </label>
          <button type="submit">{ui.applyFilters}</button>
        </form>

        {workspaceRefreshError || registryError ? (
          <div className="project-form-error project-registry-load-error" role="alert">
            <span>{workspaceRefreshError || registryError}</span>
            <button type="button" onClick={handleRegistryRetry}>{ui.retryLoading}</button>
          </div>
        ) : null}
        {registryLoading || workspaceRefreshPending ? <p className="project-registry-loading" role="status">{ui.loadingRegistry}</p> : null}

        <div className="project-registry-toolbar">
          {access.canManageSchools ? (
            <button type="button" data-testid="school-add" onClick={() => setSchoolForm({ siteId: null })}>{ui.addSchool}</button>
          ) : null}
          <label>
            <input name="includeInactive" type="checkbox" checked={includeInactive} onChange={(event) => { setSitePage(1); setIncludeInactive(event.target.checked); }} />
            {ui.includeInactive}
          </label>
        </div>

        <div className="project-table-wrap project-school-table-wrap">
          <table className="project-plan-table project-school-table" aria-label={ui.registryTitle}>
            <thead>
              <tr>
                <th>{ui.schoolCode}</th>
                <th>{ui.schoolName}</th>
                <th>{ui.area}</th>
                <th>{ui.windowTarget}</th>
                <th>{ui.splitTarget}</th>
                <th>{ui.sourcePresence}</th>
                <th>{ui.lastSourceRevision}</th>
                <th>{ui.city}</th>
                <th>{ui.educationOffice}</th>
                <th>{ui.actions}</th>
              </tr>
            </thead>
            <tbody>
              {sites.length ? sites.map((site) => (
                <tr key={site.id}>
                  <td><strong>{site.siteCode}</strong>{site.siteCodeProvisional ? <span className="project-school-provisional">{ui.provisionalCode}</span> : null}{site.status === 'inactive' ? <span className="project-muted"> {ui.inactive}</span> : null}</td>
                  <td>{site.name}</td>
                  <td>{areaNames.get(String(site.projectAreaId)) || '—'}</td>
                  <td>{formatNumber(site.windowUnitCount, lang)}</td>
                  <td>{formatNumber(site.splitUnitCount, lang)}</td>
                  <td><span className={`project-source-presence-${site.sourcePresenceStatus}`}>{site.sourcePresenceStatus === 'present' ? ui.present : ui.missingFromLatest}</span></td>
                  <td>{formatNumber(site.sourceRevision, lang)}</td>
                  <td>{lang === 'ar' ? site.cityNameAr || site.cityName || site.city?.nameAr || site.city?.nameEn || site.cityCode || '—' : site.cityNameEn || site.cityName || site.city?.nameEn || site.city?.nameAr || site.cityCode || '—'}</td>
                  <td>{site.educationOffice || '—'}</td>
                  <td>{access.canEditSchoolDetails ? <button type="button" data-testid={`school-edit-${site.id}`} onClick={() => setSchoolForm({ siteId: site.id })}>{ui.editSchool}</button> : null}</td>
                </tr>
              )) : (
                <tr><td className="project-registry-empty" colSpan="10">{ui.noSchools}</td></tr>
              )}
            </tbody>
          </table>
        </div>
        <Pagination
          lang={lang}
          onNext={() => setSitePage((current) => current + 1)}
          onPrevious={() => setSitePage((current) => Math.max(1, current - 1))}
          page={Number(sitesData?.page || sitePage)}
          totalPages={Number(sitesData?.totalPages || 0)}
          ui={ui}
        />
      </article> : null}

      {access.canBrowseRegistry ? <article className="project-panel project-history-panel" id="project-import-history">
        <div className="project-section-heading project-registry-section-heading">
          <div><p>{ui.importHistory}</p><h3>{ui.importHistory}</h3></div>
          <span>{ui.historySubtitle}</span>
        </div>
        <div className="project-table-wrap project-school-table-wrap">
          <table className="project-plan-table project-history-table" aria-label={ui.importHistory}>
            <thead>
              <tr>
                <th>{ui.fileName}</th>
                <th>{ui.status}</th>
                <th>{ui.sourceRevision}</th>
                <th>{ui.schools}</th>
                <th>{ui.errors}</th>
                <th>{ui.warnings}</th>
                <th>{ui.previewedAt}</th>
              </tr>
            </thead>
            <tbody>
              {imports.length ? imports.map((item) => (
                <tr key={item.id}>
                  <td><strong>{item.fileName}</strong></td>
                  <td>{ui[item.status] || item.status}</td>
                  <td>{item.sourceRevision === null ? '—' : formatNumber(item.sourceRevision, lang)}</td>
                  <td>{formatNumber(item.uniqueSchoolCount, lang)}</td>
                  <td>{formatNumber(item.errorCount, lang)}</td>
                  <td>{formatNumber(item.warningCount, lang)}</td>
                  <td>{formatDateTime(item.previewedAt, lang)}</td>
                </tr>
              )) : (
                <tr><td className="project-registry-empty" colSpan="7">{ui.noHistory}</td></tr>
              )}
            </tbody>
          </table>
        </div>
        <Pagination
          lang={lang}
          onNext={() => setHistoryPage((current) => current + 1)}
          onPrevious={() => setHistoryPage((current) => Math.max(1, current - 1))}
          page={Number(historyData?.page || historyPage)}
          totalPages={Number(historyData?.totalPages || 0)}
          ui={ui}
        />
      </article> : null}

      {schoolForm ? (
        <ProjectSchoolForm
          projectId={projectId}
          siteId={schoolForm.siteId}
          lang={lang}
          canManageSchools={access.canManageSchools === true}
          onClose={() => setSchoolForm(null)}
          onSaved={() => {
            setSchoolForm(null);
            setAnnouncement(ui.schoolSaved);
            setRegistryReloadRevision((current) => current + 1);
            onWorkspaceRefresh?.();
          }}
        />
      ) : null}
    </section>
  );
}
