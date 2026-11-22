import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useLocation, useNavigate, useParams } from 'react-router-dom';
import {
  FiArrowLeft,
  FiArrowRight,
  FiCalendar,
  FiLayers,
  FiMapPin,
  FiPackage,
  FiPlusCircle,
  FiRefreshCw,
  FiTruck,
  FiUsers,
} from 'react-icons/fi';
import { useAuth } from '../context/AuthContext';
import { useLang } from '../context/LangContext';
import coreRepository from '../repositories/coreRepository';
import { buildSchoolAcProjectDraft, summarizeProjectAreas } from '../data/schoolAcProjectTemplate';
import { getWorkspaceBasePath } from '../utils/workspaceRoles';
import { projectSections } from '../utils/workspaceNavigation';
import ProjectSchoolRegistry from './ProjectSchoolRegistry';
import ProjectPlanningPanel from './ProjectPlanningPanel';
import ProjectCommandCenter from './ProjectCommandCenter';
import ProjectExecutionPanel from './ProjectExecutionPanel';
import ProjectInspectionPanel from './ProjectInspectionPanel';
import ProjectCustomerAccessPanel from './ProjectCustomerAccessPanel';
import ProjectAccessAuditPanel from './ProjectAccessAuditPanel';
import ProjectConfigurationPanel from './ProjectConfigurationPanel';
import ProjectGeographyPanel from './ProjectGeographyPanel';
import ProjectChangeRequestsPanel from './ProjectChangeRequestsPanel';
import ProjectOverviewPanel from './ProjectOverviewPanel';
import ProjectReportsPanel from './ProjectReportsPanel';
import './ProjectWorkspace.css';

const copy = {
  ar: {
    eyebrow: 'مساحة تخطيط المشروع',
    listTitle: 'المشاريع',
    listSubtitle: 'نقطة الدخول إلى خطط النقل والتركيب وتوزيع المناطق والفرق.',
    detailSubtitle: 'ملخص تخطيطي مبني على البيانات المحفوظة للمشروع.',
    commandCenter: 'مركز قيادة المشروع',
    overviewTab: 'نظرة عامة',
    reportsTab: 'التقارير',
    inspectionTab: 'الفحص والإغلاق',
    customersAuditTab: 'العملاء والتدقيق',
    workspaceSections: 'أقسام مساحة المشروع',
    commandCenterHint: 'ملخص تنفيذي للبيانات المحفوظة حاليًا، دون احتساب تقدم تنفيذي غير مسجل.',
    planningTab: 'التخطيط والإصدارات',
    configurationTab: 'الإعدادات والإصدارات',
    changesTab: 'طلبات التغيير',
    schoolsTab: 'سجل المدارس',
    executionTab: 'التنفيذ والإغلاق',
    sourceRevision: 'نسخة مصدر المدارس',
    executionNotReady: 'متابعة التنفيذ والإغلاق غير مهيأة بعد',
    executionNotReadyHint: 'لم تُنشأ بعد دورة توزيع المدارس على الفرق والتسليم والتركيب والفحص والإغلاق. لن يعرض النظام نسب إنجاز قبل وجود سجل تنفيذي حقيقي.',
    deliveryStage: 'التسليم للموقع',
    installationStage: 'التركيب',
    inspectionStage: 'الفحص',
    closureStage: 'الإغلاق',
    lifecyclePending: 'بانتظار تهيئة دورة التنفيذ',
    loading: 'جارٍ تحميل بيانات المشاريع...',
    loadFailed: 'تعذر تحميل بيانات مساحة المشروع.',
    retry: 'إعادة المحاولة',
    emptyTitle: 'لم تُنشأ بيانات مشروع بعد',
    emptyBody: 'ابدأ من زر إعداد مشروع المدارس لمراجعة الخطة وإدخال بيانات التنفيذ.',
    newProject: 'إعداد مشروع المدارس',
    setupTitle: 'إعداد خطة المشروع',
    setupSubtitle: 'راجع الكميات المعتمدة، ثم أدخل الجدول التنفيذي والفرق ومجموعات العمل المتوازي.',
    saveProject: 'إنشاء مساحة المشروع',
    savingProject: 'جارٍ إنشاء المشروع...',
    cancelSetup: 'إلغاء',
    projectName: 'اسم المشروع',
    description: 'الوصف',
    projectStatus: 'حالة الخطة',
    scopeType: 'نطاق المشروع',
    nationalScope: 'مشروع وطني',
    regionalScope: 'مشروع إقليمي',
    scopeRegion: 'المنطقة الإقليمية',
    selectedRegions: 'المناطق المحددة',
    noReferenceRegions: 'تعذر تحميل المناطق المرجعية النشطة.',
    referenceLoading: 'جارٍ تحميل المناطق المرجعية النشطة...',
    referenceLoadFailed: 'تعذر تحميل المناطق المرجعية النشطة.',
    draft: 'مسودة',
    planned: 'مخطط',
    optional: 'اختياري',
    methodologyPlaceholder: 'اكتب آلية استلام المكيفات، التجميع في المستودعات، النقل للمدارس، إثبات التسليم، وخطة معالجة التعثر...',
    sourcePlan: 'الكميات المعتمدة من جداول المشروع',
    windowTarget: 'شباك (مكيفات / مدارس)',
    splitTarget: 'إسبليت (مكيفات / مدارس)',
    teamCount: 'عدد الفرق',
    parallelGroup: 'مجموعة التوازي',
    parallelPlaceholder: 'مثال: الموجة 1',
    areaStart: 'بداية المنطقة',
    areaCompletion: 'إكمال المنطقة',
    createFailed: 'تعذر إنشاء مساحة المشروع.',
    invalidDates: 'يجب أن يكون تاريخ الإكمال بعد تاريخ البداية.',
    open: 'فتح مساحة المشروع',
    back: 'العودة إلى المشاريع',
    projectCode: 'كود المشروع',
    status: 'الحالة',
    installationWindow: 'نافذة التركيب',
    startDate: 'تاريخ البداية',
    completionDate: 'تاريخ الإكمال المستهدف',
    transportTitle: 'منهجية النقل والتسليم',
    transportEmpty: 'لم تُحفظ منهجية النقل والتسليم بعد.',
    areas: 'المناطق',
    plannedUnits: 'المكيفات المخططة',
    plannedSchools: 'المدارس المخططة حسب جداول التوزيع',
    registeredSchools: 'المدارس المسجلة فعليًا',
    teams: 'فرق التركيب المخصصة',
    parallelGroups: 'مجموعات العمل المتوازي',
    areaPlan: 'خطة المناطق والكميات',
    areaPlanHint: 'أعداد المدارس هنا هي الأعداد التخطيطية لكل نوع مكيف، وليست سجل المدارس الفعلي.',
    area: 'المنطقة',
    parallel: 'مجموعة التوازي',
    noParallel: 'غير محدد',
    units: 'مكيف',
    schools: 'مدرسة',
    total: 'الإجمالي',
    noAreas: 'لم تُدخل المناطق والأهداف التخطيطية بعد.',
    notSet: 'غير محدد',
  },
  en: {
    eyebrow: 'Project planning workspace',
    listTitle: 'Projects',
    listSubtitle: 'The entry point for transport, installation, area, and team planning.',
    detailSubtitle: 'A planning summary built only from persisted project data.',
    commandCenter: 'Project command center',
    overviewTab: 'Overview',
    reportsTab: 'Reports',
    inspectionTab: 'Inspection and closure',
    customersAuditTab: 'Customers and audit',
    workspaceSections: 'Project workspace sections',
    commandCenterHint: 'An executive summary of currently persisted data, without calculating unrecorded execution progress.',
    planningTab: 'Planning and versions',
    configurationTab: 'Configuration and versions',
    changesTab: 'Change requests',
    schoolsTab: 'School registry',
    executionTab: 'Execution and closure',
    sourceRevision: 'School source revision',
    executionNotReady: 'Execution tracking is not configured yet',
    executionNotReadyHint: 'School-to-team distribution, delivery, installation, inspection, and closure do not have an execution lifecycle yet. No progress percentage is shown without real execution records.',
    deliveryStage: 'Site delivery',
    installationStage: 'Installation',
    inspectionStage: 'Inspection',
    closureStage: 'Closure',
    lifecyclePending: 'Waiting for execution lifecycle setup',
    loading: 'Loading project data...',
    loadFailed: 'Could not load the project workspace.',
    retry: 'Retry',
    emptyTitle: 'No project data has been created yet',
    emptyBody: 'Use the school project setup button to review the plan and enter execution details.',
    newProject: 'Set up school project',
    setupTitle: 'Set up project plan',
    setupSubtitle: 'Review the approved quantities, then enter the schedule, teams, and parallel work groups.',
    saveProject: 'Create project workspace',
    savingProject: 'Creating project...',
    cancelSetup: 'Cancel',
    projectName: 'Project name',
    description: 'Description',
    projectStatus: 'Plan status',
    scopeType: 'Project scope',
    nationalScope: 'National project',
    regionalScope: 'Regional project',
    scopeRegion: 'Regional scope',
    selectedRegions: 'Selected regions',
    noReferenceRegions: 'Active canonical regions are not available.',
    referenceLoading: 'Loading active canonical regions...',
    referenceLoadFailed: 'Could not load canonical project regions.',
    draft: 'Draft',
    planned: 'Planned',
    optional: 'Optional',
    methodologyPlaceholder: 'Describe receiving, area hubs, school delivery, proof of delivery, and exception handling...',
    sourcePlan: 'Approved quantities from the project tables',
    windowTarget: 'Window (units / schools)',
    splitTarget: 'Split (units / schools)',
    teamCount: 'Teams',
    parallelGroup: 'Parallel group',
    parallelPlaceholder: 'Example: Wave 1',
    areaStart: 'Area start',
    areaCompletion: 'Area completion',
    createFailed: 'Could not create the project workspace.',
    invalidDates: 'Completion date must be on or after the start date.',
    open: 'Open project workspace',
    back: 'Back to projects',
    projectCode: 'Project code',
    status: 'Status',
    installationWindow: 'Installation window',
    startDate: 'Start date',
    completionDate: 'Target completion',
    transportTitle: 'Transport and delivery methodology',
    transportEmpty: 'The transport and delivery methodology has not been recorded yet.',
    areas: 'Areas',
    plannedUnits: 'Planned units',
    plannedSchools: 'Schools planned in distribution tables',
    registeredSchools: 'Registered schools',
    teams: 'Allocated installation teams',
    parallelGroups: 'Parallel work groups',
    areaPlan: 'Area and quantity plan',
    areaPlanHint: 'School counts are planning allocations per equipment type, not the registered site list.',
    area: 'Area',
    parallel: 'Parallel group',
    noParallel: 'Not set',
    units: 'units',
    schools: 'schools',
    total: 'Total',
    noAreas: 'No areas or planning targets have been entered yet.',
    notSet: 'Not set',
  },
};

const statusLabels = {
  ar: { draft: 'مسودة', planned: 'مخطط', active: 'نشط', on_hold: 'متوقف مؤقتًا', completed: 'مكتمل', canceled: 'ملغي' },
  en: { draft: 'Draft', planned: 'Planned', active: 'Active', on_hold: 'On hold', completed: 'Completed', canceled: 'Canceled' },
};

function formatNumber(value, lang) {
  return new Intl.NumberFormat(lang === 'ar' ? 'ar-SA' : 'en-US').format(Number(value || 0));
}

function formatDate(value, lang, fallback) {
  if (!value) return fallback;
  const date = new Date(`${String(value).slice(0, 10)}T00:00:00Z`);
  if (Number.isNaN(date.getTime())) return String(value);
  return new Intl.DateTimeFormat(lang === 'ar' ? 'ar-SA' : 'en-GB', {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    timeZone: 'UTC',
  }).format(date);
}

function StatusBadge({ status, lang }) {
  return <span className={`project-status project-status-${status || 'draft'}`}>{statusLabels[lang]?.[status] || status}</span>;
}

export default function ProjectWorkspace() {
  const { projectId } = useParams();
  const isSetupRoute = projectId === 'new';
  const activeProjectId = isSetupRoute ? '' : projectId;
  const { user } = useAuth();
  const { lang } = useLang();
  const ui = copy[lang] || copy.en;
  const basePath = getWorkspaceBasePath(user?.role);
  const location = useLocation();
  const navigate = useNavigate();
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [showSetup, setShowSetup] = useState(isSetupRoute);
  const [referenceData, setReferenceData] = useState(null);
  const [referenceLoading, setReferenceLoading] = useState(false);
  const [referenceError, setReferenceError] = useState('');

  const refreshDetail = useCallback(async () => {
    if (!activeProjectId) return;
    const workspacePromise = coreRepository.projects.getWorkspace(activeProjectId);
    const geographyPromise = typeof coreRepository.projects.getProjectGeography === 'function'
      ? coreRepository.projects.getProjectGeography(activeProjectId).catch(() => null)
      : Promise.resolve(null);
    const [workspace, geography] = await Promise.all([workspacePromise, geographyPromise]);
    setData({ ...workspace, geography });
  }, [activeProjectId]);

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      if (activeProjectId) {
        const workspacePromise = coreRepository.projects.getWorkspace(activeProjectId);
        const geographyPromise = typeof coreRepository.projects.getProjectGeography === 'function'
          ? coreRepository.projects.getProjectGeography(activeProjectId)
          : Promise.resolve(null);
        const [workspaceResult, geographyResult] = await Promise.allSettled([workspacePromise, geographyPromise]);
        if (workspaceResult.status === 'rejected') throw workspaceResult.reason;
        const workspace = workspaceResult.value;
        const geography = geographyResult.status === 'fulfilled' ? geographyResult.value : null;
        setData({ ...workspace, geography });
      } else {
        setData(await coreRepository.projects.list());
      }
    } catch (nextError) {
      setError(nextError?.response?.data?.message || ui.loadFailed);
    } finally {
      setLoading(false);
    }
  }, [activeProjectId, ui.loadFailed]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    if (activeProjectId || !showSetup || typeof coreRepository.projects.getGeographyReferenceData !== 'function') return undefined;
    let mounted = true;
    setReferenceLoading(true);
    setReferenceError('');
    Promise.resolve(coreRepository.projects.getGeographyReferenceData())
      .then((nextReferenceData) => {
        if (mounted) setReferenceData(nextReferenceData);
      })
      .catch(() => {
        if (mounted) setReferenceError(ui.referenceLoadFailed);
      })
      .finally(() => {
        if (mounted) setReferenceLoading(false);
      });
    return () => { mounted = false; };
  }, [activeProjectId, showSetup, ui.referenceLoadFailed]);

  useEffect(() => {
    if (loading || !activeProjectId || !location.hash) return;
    const target = document.getElementById(location.hash.slice(1));
    target?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }, [activeProjectId, loading, location.hash]);

  if (loading) {
    return <main className="project-workspace project-workspace-state" role="status">{ui.loading}</main>;
  }

  if (error) {
    return (
      <main className="project-workspace project-workspace-state">
        <p>{error}</p>
        <button type="button" onClick={load}><FiRefreshCw /> {ui.retry}</button>
      </main>
    );
  }

  if (!activeProjectId) {
    const projects = Array.isArray(data) ? data : [];
    const canCreateProjects = user?.role !== 'excel_uploader';
    const createProject = async (payload) => {
      const result = await coreRepository.projects.create(payload);
      navigate(`${basePath}/projects/${result.projectId}`);
    };
    return (
      <main className="project-workspace" dir={lang === 'ar' ? 'rtl' : 'ltr'}>
        <header className="project-hero">
          <p>{ui.eyebrow}</p>
          <h1>{ui.listTitle}</h1>
          <span>{ui.listSubtitle}</span>
        </header>
        {canCreateProjects ? <div className="project-list-actions">
          <button type="button" onClick={() => setShowSetup((visible) => !visible)}>
            <FiPlusCircle /> {showSetup ? ui.cancelSetup : ui.newProject}
          </button>
        </div> : null}
        {canCreateProjects && showSetup ? (
          referenceLoading ? <div className="project-form-state" role="status">{ui.referenceLoading}</div>
            : referenceError ? <div className="project-form-error" role="alert">{referenceError}</div>
              : <ProjectSetupForm lang={lang} onCreate={createProject} ui={ui} referenceData={referenceData} />
        ) : null}
        {projects.length ? (
          <section className="project-list-grid">
            {projects.map((project) => (
              <article className="project-list-card" key={project.id}>
                <div>
                  <StatusBadge status={project.status} lang={lang} />
                  <p>{project.projectCode}</p>
                  <h2>{project.name}</h2>
                  <span>{project.description || ui.detailSubtitle}</span>
                </div>
                <Link to={`${basePath}/projects/${project.id}`}>
                  {ui.open} {lang === 'ar' ? <FiArrowLeft /> : <FiArrowRight />}
                </Link>
              </article>
            ))}
          </section>
        ) : showSetup ? null : (
          <section className="project-empty-state">
            <FiLayers />
            <h2>{ui.emptyTitle}</h2>
            <p>{ui.emptyBody}</p>
          </section>
        )}
      </main>
    );
  }

  const project = data?.project || {};
  const areas = Array.isArray(data?.areas) ? data.areas : [];
  const summary = data?.summary || {};
  return (
    <ProjectDetail
      areas={areas}
      basePath={basePath}
      capabilities={data?.capabilities}
      initialGeography={data?.geography}
      lang={lang}
      project={project}
      role={user?.role}
      systemAuthorities={user?.systemAuthorities || []}
      section={new URLSearchParams(location.search).get('section')}
      onWorkspaceRefresh={refreshDetail}
      summary={summary}
      ui={ui}
    />
  );
}

export function ProjectSetupForm({ lang, onCreate, ui: providedUi, referenceData }) {
  const ui = providedUi || copy[lang] || copy.en;
  const regions = (Array.isArray(referenceData?.regions) ? referenceData.regions : [])
    .filter((region) => region?.isActive !== false && region?.is_active !== false);
  const [draft, setDraft] = useState(() => buildSchoolAcProjectDraft(referenceData));
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState('');
  const summary = useMemo(() => summarizeProjectAreas(draft.areas), [draft.areas]);

  const updateProject = (field, value) => {
    setDraft((current) => ({ ...current, [field]: value }));
  };

  const updateArea = (index, field, value) => {
    setDraft((current) => ({
      ...current,
      areas: current.areas.map((area, areaIndex) => (
        areaIndex === index ? { ...area, [field]: value } : area
      )),
    }));
  };

  const updateAreaTarget = (index, equipmentTypeCode, field, value) => {
    setDraft((current) => ({
      ...current,
      areas: current.areas.map((area, areaIndex) => (
        areaIndex === index
          ? {
            ...area,
            targets: area.targets.map((item) => (
              item.equipmentTypeCode === equipmentTypeCode ? { ...item, [field]: value } : item
            )),
          }
          : area
      )),
    }));
  };

  const changeScope = (nextScopeType, selectedRegionCodes) => {
    const nextDraft = buildSchoolAcProjectDraft(referenceData, {
      scopeType: nextScopeType,
      scopeRegionCode: nextScopeType === 'regional' ? selectedRegionCodes[0] : '',
      selectedRegionCodes,
    });
    setDraft((current) => ({
      ...nextDraft,
      projectCode: current.projectCode,
      name: current.name,
      description: current.description,
      status: current.status,
      transportMethodology: current.transportMethodology,
      installationStartDate: current.installationStartDate,
      targetCompletionDate: current.targetCompletionDate,
      areas: nextDraft.areas.map((area) => ({
        ...area,
        ...(current.areas.find((existing) => existing.regionCode === area.regionCode) || {}),
        regionCode: area.regionCode,
        code: area.code,
        name: area.name,
        targets: area.targets,
      })),
    }));
  };

  const submit = async (event) => {
    event.preventDefault();
    setFormError('');
    if (
      draft.installationStartDate &&
      draft.targetCompletionDate &&
      draft.targetCompletionDate < draft.installationStartDate
    ) {
      setFormError(ui.invalidDates);
      return;
    }
    const invalidAreaDate = draft.areas.some((area) => (
      area.plannedStartDate &&
      area.targetCompletionDate &&
      area.targetCompletionDate < area.plannedStartDate
    ));
    if (invalidAreaDate) {
      setFormError(ui.invalidDates);
      return;
    }
    if (!draft.areas.length || (draft.scopeType === 'regional' && draft.areas.length !== 1)) {
      setFormError(ui.noReferenceRegions);
      return;
    }
    setSaving(true);
    try {
      await onCreate(draft);
    } catch (error) {
      const apiErrors = error?.response?.data?.errors;
      setFormError(
        Array.isArray(apiErrors) && apiErrors.length
          ? apiErrors.join('، ')
          : error?.response?.data?.message || ui.createFailed
      );
    } finally {
      setSaving(false);
    }
  };

  return (
    <form className="project-setup" onSubmit={submit}>
      <div className="project-section-heading">
        <div><p>{ui.newProject}</p><h2>{ui.setupTitle}</h2></div>
        <span>{ui.setupSubtitle}</span>
      </div>

      {formError ? <div className="project-form-error" role="alert">{formError}</div> : null}

      <div className="project-form-grid">
        <label>
          <span>{ui.projectCode}</span>
          <input required maxLength="80" value={draft.projectCode} onChange={(event) => updateProject('projectCode', event.target.value)} />
        </label>
        <label>
          <span>{ui.projectName}</span>
          <input required maxLength="200" value={draft.name} onChange={(event) => updateProject('name', event.target.value)} />
        </label>
        <label>
          <span>{ui.projectStatus}</span>
          <select value={draft.status} onChange={(event) => updateProject('status', event.target.value)}>
            <option value="draft">{ui.draft}</option>
            <option value="planned">{ui.planned}</option>
          </select>
        </label>
        <label>
          <span>{ui.scopeType}</span>
          <select
            value={draft.scopeType}
            onChange={(event) => {
              const nextType = event.target.value;
              const selected = draft.areas.map((area) => area.regionCode);
              changeScope(nextType, nextType === 'regional' ? [selected[0] || regions[0]?.code || ''] : (selected.length ? selected : regions.map((region) => region.code)));
            }}
          >
            <option value="national">{ui.nationalScope}</option>
            <option value="regional">{ui.regionalScope}</option>
          </select>
        </label>
        {draft.scopeType === 'regional' ? (
          <label>
            <span>{ui.scopeRegion}</span>
            <select
              value={draft.scopeRegionCode || ''}
              onChange={(event) => changeScope('regional', [event.target.value])}
            >
              <option value="">{ui.noReferenceRegions}</option>
              {regions.map((region) => <option key={region.code} value={region.code}>{region.nameEn || region.name_en || region.nameAr || region.name_ar || region.code}</option>)}
            </select>
          </label>
        ) : null}
        <label>
          <span>{ui.startDate} ({ui.optional})</span>
          <input type="date" value={draft.installationStartDate} onChange={(event) => updateProject('installationStartDate', event.target.value)} />
        </label>
        <label>
          <span>{ui.completionDate} ({ui.optional})</span>
          <input type="date" min={draft.installationStartDate || undefined} value={draft.targetCompletionDate} onChange={(event) => updateProject('targetCompletionDate', event.target.value)} />
        </label>
        <label className="project-form-wide">
          <span>{ui.description}</span>
          <input maxLength="2000" value={draft.description} onChange={(event) => updateProject('description', event.target.value)} />
        </label>
        <label className="project-form-wide">
          <span>{ui.transportTitle} ({ui.optional})</span>
          <textarea maxLength="10000" rows="4" placeholder={ui.methodologyPlaceholder} value={draft.transportMethodology} onChange={(event) => updateProject('transportMethodology', event.target.value)} />
        </label>
      </div>

      {draft.scopeType === 'national' ? (
        <fieldset className="project-form-wide">
          <legend>{ui.selectedRegions}</legend>
          <div className="project-region-options">
            {regions.map((region) => {
              const selected = draft.areas.some((area) => area.regionCode === region.code);
              return (
                <label key={region.code}>
                  <input
                    type="checkbox"
                    checked={selected}
                    onChange={() => {
                      const selectedCodes = draft.areas.map((area) => area.regionCode);
                      const next = selected ? selectedCodes.filter((code) => code !== region.code) : [...selectedCodes, region.code];
                      changeScope('national', next);
                    }}
                  />
                  {region.nameEn || region.name_en || region.nameAr || region.name_ar || region.code}
                </label>
              );
            })}
          </div>
        </fieldset>
      ) : null}

      <div className="project-source-summary" aria-label={ui.sourcePlan}>
        <strong>{ui.sourcePlan}</strong>
        <span>{formatNumber(summary.areaCount, lang)} {ui.areas}</span>
        <span>{formatNumber(summary.unitCount, lang)} {ui.units}</span>
        <span>{formatNumber(summary.siteAllocationCount, lang)} {ui.schools}</span>
      </div>

      <div className="project-table-wrap">
        <table className="project-plan-table project-setup-table">
          <thead>
            <tr>
              <th>{ui.area}</th>
              <th>{ui.windowTarget}</th>
              <th>{ui.splitTarget}</th>
              <th>{ui.teamCount}</th>
              <th>{ui.parallelGroup}</th>
              <th>{ui.areaStart}</th>
              <th>{ui.areaCompletion}</th>
            </tr>
          </thead>
          <tbody>
            {draft.areas.map((area, index) => {
              const targets = new Map(area.targets.map((item) => [item.equipmentTypeCode, item]));
              const windowTarget = targets.get('window');
              const splitTarget = targets.get('split');
              return (
                <tr key={area.code}>
                  <td><strong>{area.name}</strong><small>{area.code}</small></td>
                  <td className="project-target-cell">
                    <input aria-label={`${ui.windowTarget} ${ui.units} - ${area.name}`} type="number" min="0" max="100000" value={windowTarget.unitCount} onChange={(event) => updateAreaTarget(index, 'window', 'unitCount', Number(event.target.value || 0))} />
                    <span>/</span>
                    <input aria-label={`${ui.windowTarget} ${ui.schools} - ${area.name}`} type="number" min="0" max="100000" value={windowTarget.siteAllocationCount} onChange={(event) => updateAreaTarget(index, 'window', 'siteAllocationCount', Number(event.target.value || 0))} />
                  </td>
                  <td className="project-target-cell">
                    <input aria-label={`${ui.splitTarget} ${ui.units} - ${area.name}`} type="number" min="0" max="100000" value={splitTarget.unitCount} onChange={(event) => updateAreaTarget(index, 'split', 'unitCount', Number(event.target.value || 0))} />
                    <span>/</span>
                    <input aria-label={`${ui.splitTarget} ${ui.schools} - ${area.name}`} type="number" min="0" max="100000" value={splitTarget.siteAllocationCount} onChange={(event) => updateAreaTarget(index, 'split', 'siteAllocationCount', Number(event.target.value || 0))} />
                  </td>
                  <td>
                    <input aria-label={`${ui.teamCount} - ${area.name}`} type="number" min="0" max="1000" value={area.allocatedTeamCount} onChange={(event) => updateArea(index, 'allocatedTeamCount', Number(event.target.value || 0))} />
                  </td>
                  <td>
                    <input aria-label={`${ui.parallelGroup} - ${area.name}`} maxLength="80" placeholder={ui.parallelPlaceholder} value={area.parallelGroupCode} onChange={(event) => updateArea(index, 'parallelGroupCode', event.target.value)} />
                  </td>
                  <td><input aria-label={`${ui.areaStart} - ${area.name}`} type="date" value={area.plannedStartDate} onChange={(event) => updateArea(index, 'plannedStartDate', event.target.value)} /></td>
                  <td><input aria-label={`${ui.areaCompletion} - ${area.name}`} type="date" min={area.plannedStartDate || undefined} value={area.targetCompletionDate} onChange={(event) => updateArea(index, 'targetCompletionDate', event.target.value)} /></td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      <div className="project-submit-row">
        <button type="submit" disabled={saving}>{saving ? ui.savingProject : ui.saveProject}</button>
      </div>
    </form>
  );
}

function ProjectDetail({ areas, basePath, capabilities, geography, lang, onWorkspaceRefresh, project, role, systemAuthorities = [], section: requestedSection, summary, ui }) {
  const activeAreas = useMemo(() => areas.filter((area) => !['canceled', 'inactive'].includes(area.status)), [areas]);
  const equipmentTypes = useMemo(() => {
    const result = new Map();
    for (const area of activeAreas) {
      for (const target of area.targets || []) {
        if (!result.has(target.equipmentTypeCode)) {
          result.set(target.equipmentTypeCode, target.equipmentTypeName);
        }
      }
    }
    return Array.from(result, ([code, name]) => ({ code, name }));
  }, [activeAreas]);
  const BackIcon = lang === 'ar' ? FiArrowRight : FiArrowLeft;
  const legacySections = { command: 'overview', planning: 'configuration', schools: 'registry' };
  const normalizedRequestedSection = legacySections[requestedSection] || requestedSection;
  const availableSections = projectSections(role);
  const section = availableSections.includes(normalizedRequestedSection)
    ? normalizedRequestedSection
    : (availableSections[0] || 'overview');
  const sectionLabels = {
    overview: ui.overviewTab,
    configuration: ui.configurationTab,
    registry: ui.schoolsTab,
    execution: ui.executionTab,
    inspection: ui.inspectionTab,
    changes: ui.changesTab,
    reports: ui.reportsTab,
    'customers-audit': ui.customersAuditTab,
  };
  const projectPath = `${basePath}/projects/${project.id}`;
  const areaPlanSection = (
    <section className="project-panel project-area-panel" id="project-area-plan">
      <div className="project-section-heading">
        <div><p>{ui.areas}</p><h2>{ui.areaPlan}</h2></div>
        <span>{ui.areaPlanHint}</span>
      </div>
      {activeAreas.length ? (
        <div className="project-table-wrap">
          <table className="project-plan-table">
            <thead>
              <tr>
                <th>{ui.area}</th>
                <th>{ui.parallel}</th>
                <th>{ui.teams}</th>
                {equipmentTypes.map((type) => <th key={type.code}>{type.name}</th>)}
                <th>{ui.total}</th>
              </tr>
            </thead>
            <tbody>
          {activeAreas.map((area) => {
                const targets = new Map((area.targets || []).map((target) => [target.equipmentTypeCode, target]));
                return (
                  <tr key={area.id}>
                    <td><strong>{area.name}</strong><small>{area.code}</small></td>
                    <td>{area.parallelGroupCode || ui.noParallel}</td>
                    <td>{formatNumber(area.allocatedTeamCount, lang)}</td>
                    {equipmentTypes.map((type) => {
                      const target = targets.get(type.code);
                      return (
                        <td key={type.code}>
                          <strong>{formatNumber(target?.unitCount, lang)} {ui.units}</strong>
                          <small>{formatNumber(target?.siteAllocationCount, lang)} {ui.schools}</small>
                        </td>
                      );
                    })}
                    <td>
                      <strong>{formatNumber(area.targetUnitCount, lang)} {ui.units}</strong>
                      <small>{formatNumber(area.siteAllocationCount, lang)} {ui.schools}</small>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      ) : <p className="project-muted project-no-areas">{ui.noAreas}</p>}
    </section>
  );

  return (
    <main className="project-workspace" dir={lang === 'ar' ? 'rtl' : 'ltr'}>
      <Link className="project-back-link" to={`${basePath}/projects`}><BackIcon /> {ui.back}</Link>
      <header className="project-hero project-detail-hero" id="project-overview">
        <div>
          <p>{ui.eyebrow}</p>
          <h1>{project.name}</h1>
          <span>{project.description || ui.detailSubtitle}</span>
        </div>
        <div className="project-identity">
          <StatusBadge status={project.status} lang={lang} />
          <small>{ui.projectCode}</small>
          <strong>{project.projectCode}</strong>
        </div>
      </header>

      <nav className="project-workspace-tabs" aria-label={ui.workspaceSections}>
        {availableSections.map((key) => (
          <Link aria-current={section === key ? 'page' : undefined} className={section === key ? 'active' : ''} key={key} to={`${projectPath}?section=${key}`}>{sectionLabels[key]}</Link>
        ))}
      </nav>

      <section className="project-metrics" aria-label={ui.detailSubtitle}>
        <Metric icon={FiMapPin} label={ui.areas} value={formatNumber(areas.length ? activeAreas.length : summary.areaCount, lang)} />
        <Metric icon={FiPackage} label={ui.plannedUnits} value={formatNumber(summary.targetUnitCount, lang)} />
        <Metric icon={FiLayers} label={ui.plannedSchools} value={formatNumber(summary.siteAllocationCount, lang)} />
        <Metric icon={FiMapPin} label={ui.registeredSchools} value={formatNumber(summary.registeredSiteCount, lang)} />
        <Metric icon={FiUsers} label={ui.teams} value={formatNumber(summary.allocatedTeamCount, lang)} />
        <Metric icon={FiRefreshCw} label={ui.parallelGroups} value={formatNumber(summary.parallelGroupCount, lang)} />
      </section>

      {section === 'overview' ? (
        <>
          <ProjectOverviewPanel lang={lang} projectId={project.id} />
          <ProjectCommandCenter lang={lang} projectId={project.id} />
          {areaPlanSection}
        </>
      ) : null}

      {section === 'configuration' ? (
      <>
      <ProjectGeographyPanel initialGeography={geography} lang={lang} onSaved={onWorkspaceRefresh} projectId={project.id} role={role} />
      <ProjectPlanningPanel
        lang={lang}
        onPlanChanged={onWorkspaceRefresh}
        projectId={project.id}
      />
      <section className="project-planning-grid">
        <article className="project-panel">
          <div className="project-panel-title"><FiTruck /><h2>{ui.transportTitle}</h2></div>
          <p className={project.transportMethodology ? '' : 'project-muted'}>
            {project.transportMethodology || ui.transportEmpty}
          </p>
        </article>
        <article className="project-panel">
          <div className="project-panel-title"><FiCalendar /><h2>{ui.installationWindow}</h2></div>
          <dl className="project-date-list">
            <div><dt>{ui.startDate}</dt><dd>{formatDate(project.installationStartDate, lang, ui.notSet)}</dd></div>
            <div><dt>{ui.completionDate}</dt><dd>{formatDate(project.targetCompletionDate, lang, ui.notSet)}</dd></div>
          </dl>
        </article>
      </section>
      {areaPlanSection}
      <ProjectConfigurationPanel catalogAreas={activeAreas} lang={lang} projectId={project.id} role={role} systemAuthorities={systemAuthorities} />
      </>
      ) : null}

      {section === 'registry' ? (
      <ProjectSchoolRegistry
        areas={activeAreas}
        capabilities={capabilities}
        projectGeography={geography}
        lang={lang}
        onWorkspaceRefresh={onWorkspaceRefresh}
        projectId={project.id}
        sourceRevision={project.sourceRevision}
      />
      ) : null}

      {section === 'execution' ? (
        <ProjectExecutionPanel lang={lang} projectId={project.id} projectPath={projectPath} />
      ) : null}

      {section === 'inspection' ? <ProjectInspectionPanel lang={lang} projectId={project.id} role={role} /> : null}

      {section === 'reports' ? <ProjectReportsPanel lang={lang} projectId={project.id} /> : null}

      {section === 'changes' ? <ProjectChangeRequestsPanel lang={lang} projectId={project.id} role={role} /> : null}
      {section === 'customers-audit' ? <>
        <ProjectCustomerAccessPanel lang={lang} projectId={project.id} />
        <ProjectAccessAuditPanel lang={lang} projectId={project.id} />
      </> : null}
    </main>
  );
}

function Metric({ icon: Icon, label, value }) {
  return (
    <article className="project-metric">
      <span><Icon /></span>
      <div><strong>{value}</strong><small>{label}</small></div>
    </article>
  );
}
