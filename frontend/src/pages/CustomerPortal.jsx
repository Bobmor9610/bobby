import React, { useEffect, useRef, useState } from 'react';
import { FiArrowLeft, FiCheckCircle, FiClock, FiMapPin, FiRefreshCw, FiTool } from 'react-icons/fi';
import { useAuth } from '../context/AuthContext';
import { useLang } from '../context/LangContext';
import coreRepository from '../repositories/coreRepository';
import { API_BASE_URL } from '../services/api';
import { customerSafeProjectSummary } from '../utils/projectProgress';
import { STAGE_LABELS, equipmentLines, localizedLabel } from '../utils/projectExecution';
import ProjectOverviewPanel from './ProjectOverviewPanel';
import EvidenceGallery from '../components/EvidenceGallery';
import SchoolCustomerSubmissions from '../components/SchoolCustomerSubmissions';
import '../styles/customer-portal.css';

const STAGES = ['unassigned', 'assigned', 'delivered', 'installed', 'correction_required', 'inspected', 'closed'];
const CUSTOMER_PAGE_SIZE = 20;
const copy = {
  ar: { title: 'متابعة مشروع المدارس', subtitle: 'النسب والمراحل أدناه محسوبة من التنفيذ المسجل فعليًا.', loading: 'جارٍ تحميل مشاريعك...', failed: 'تعذر تحميل بيانات المشروع.', retry: 'إعادة المحاولة', projects: 'مشاريعك', empty: 'لا يوجد مشروع مرتبط بحسابك بعد. تواصل مع مدير المشروع لربط الحساب.', open: 'فتح المتابعة', back: 'العودة للمشاريع', schools: 'المدارس', activity: 'سجل التنفيذ والأدلة', noActivity: 'لا توجد تحديثات منشورة للعميل بعد.', unassigned: 'غير موزع', assigned: 'موزع', delivered: 'تم التسليم', installed: 'تم التركيب', inspected: 'تم الفحص', closed: 'مغلق', completion: 'نسبة الإغلاق', backToSchools: 'العودة لقائمة المدارس', equipment: 'تنفيذ المعدات', baseline: 'المخطط', history: 'السجل الزمني', noHistory: 'لا يوجد سجل بعد لهذه المدرسة.', viewSchool: 'عرض تفاصيل المدرسة', schoolFailed: 'تعذر تحميل تفاصيل المدرسة.', schoolNotFound: 'لم يتم العثور على هذه المدرسة ضمن مشروعك.', schoolNetworkFailed: 'تعذّر الوصول إلى الخادم. تحقّق من اتصال الإنترنت وأعد المحاولة.', accepted: 'المقبول', installedDate: 'تاريخ التركيب', installedToday: 'مركّب اليوم', exportDateRange: 'تصدير تقرير للتواريخ المحددة',
    categorySerialNumber: 'السريال نمبر', categoryInstallation: 'التركيب', categoryOldUnit: 'الوحدات القديمة',
    exportReport: 'تصدير التقرير', exportFailed: 'تعذر تصدير التقرير.', coverage: 'تغطية الأدلة', serialCoverage: 'مدارس بها صور سريال نمبر', installCoverage: 'مدارس بها صور تركيب', installedByType: 'إجمالي التركيب حسب النوع' },
  en: { title: 'School project tracking', subtitle: 'The percentages and stages below come from actual persisted execution.', loading: 'Loading your projects...', failed: 'Could not load project data.', retry: 'Retry', projects: 'Your projects', empty: 'No project is linked to your account yet. Ask the project manager to link it.', open: 'Open tracking', back: 'Back to projects', schools: 'Schools', activity: 'Execution activity and evidence', noActivity: 'No customer-visible updates have been published yet.', unassigned: 'Unassigned', assigned: 'Assigned', delivered: 'Delivered', installed: 'Installed', inspected: 'Inspected', closed: 'Closed', completion: 'Closure rate', backToSchools: 'Back to schools', equipment: 'Equipment execution', baseline: 'Baseline', history: 'History', noHistory: 'No history recorded for this school yet.', viewSchool: 'View school details', schoolFailed: 'Could not load this school.', schoolNotFound: 'This school was not found in your project.', schoolNetworkFailed: 'Could not reach the server. Check your internet connection and try again.', accepted: 'Accepted', installedDate: 'Installed date', installedToday: 'Installed today', exportDateRange: 'Export report for selected dates',
    categorySerialNumber: 'Serial number', categoryInstallation: 'Installation', categoryOldUnit: 'Old units',
    exportReport: 'Export report', exportFailed: 'Could not export the report.', coverage: 'Evidence coverage', serialCoverage: 'Schools with serial-number photos', installCoverage: 'Schools with installation photos', installedByType: 'Total installed by type' },
};

const EVIDENCE_SECTIONS = [
  ['serial_number', 'categorySerialNumber'],
  ['installation', 'categoryInstallation'],
  ['old_unit', 'categoryOldUnit'],
];
const number = (value, lang) => new Intl.NumberFormat(lang === 'ar' ? 'ar-SA' : 'en-US').format(Number(value || 0));
const cityLabel = (site, lang) => {
  const city = site.city || {};
  return lang === 'ar' ? (city.nameAr || city.nameEn || city.code || '') : (city.nameEn || city.nameAr || city.code || '');
};

export default function CustomerPortal() {
  const { user } = useAuth();
  const { lang } = useLang();
  const ui = { ...(copy[lang] || copy.ar), correction_required: lang === 'en' ? 'Correction required' : 'يتطلب تصحيحًا' };
  const [projects, setProjects] = useState([]);
  const [selected, setSelected] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const requestSequence = useRef(0);
  const activitySequence = useRef(0);
  const requestedProject = useRef(null);
  const [search, setSearch] = useState('');
  const [schoolTab, setSchoolTab] = useState('all');
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Riyadh', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
  const [scheduledDateFilter, setScheduledDateFilter] = useState(today);
  const [stageFilter, setStageFilter] = useState('all');
  const [installedFrom, setInstalledFrom] = useState('');
  const [installedTo, setInstalledTo] = useState('');
  const [page, setPage] = useState(1);
  const [activity, setActivity] = useState({ items: [], page: { limit: CUSTOMER_PAGE_SIZE, offset: 0, total: 0 } });
  const [activityPage, setActivityPage] = useState(1);
  const [activityLoading, setActivityLoading] = useState(false);
  const [activityError, setActivityError] = useState('');
  const [selectedSite, setSelectedSite] = useState(null);
  const [siteDetail, setSiteDetail] = useState(null);
  const [siteLoading, setSiteLoading] = useState(false);
  const [siteError, setSiteError] = useState('');
  const siteSequence = useRef(0);
  const [installationReport, setInstallationReport] = useState({ project: null, schools: [] });

  const loadProjects = async () => {
    const sequence = ++requestSequence.current;
    requestedProject.current = null;
    setLoading(true); setError('');
    try {
      const linkedProjects = await coreRepository.projects.listCustomerProjects();
      if (sequence !== requestSequence.current) return;
      setProjects(linkedProjects.filter((project) => project.status !== 'revoked'));
    }
    catch (nextError) { if (sequence === requestSequence.current) setError(ui.failed); }
    finally { if (sequence === requestSequence.current) setLoading(false); }
  };
  useEffect(() => { void loadProjects(); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => () => { requestSequence.current += 1; activitySequence.current += 1; siteSequence.current += 1; }, []);

  const loadProjectPage = async (projectId, nextSearch, nextStage, nextPage, includeProgress = false, nextInstalledFrom = installedFrom, nextInstalledTo = installedTo, nextTab = schoolTab, nextScheduledDate = scheduledDateFilter) => {
    const sequence = ++requestSequence.current;
    requestedProject.current = projectId;
    setLoading(true); setError('');
    try {
      const params = {
        limit: CUSTOMER_PAGE_SIZE, offset: (nextPage - 1) * CUSTOMER_PAGE_SIZE,
        ...(nextSearch ? { q: nextSearch } : {}), ...(nextStage !== 'all' ? { stage: nextStage } : {}),
        ...(nextInstalledFrom ? { installedFrom: nextInstalledFrom } : {}),
        ...(nextInstalledTo ? { installedTo: nextInstalledTo } : {}),
        ...(nextTab === 'today' ? { scheduledDate: nextScheduledDate || today } : {}),
      };
      const requests = [coreRepository.projects.getCustomerProject(projectId, params)];
      if (includeProgress) requests.push(coreRepository.projects.getProgress(projectId));
      if (includeProgress) requests.push(coreRepository.projects.getCustomerInstallationReport(projectId).catch(() => null));
      const [detail, progressReport, report] = await Promise.all(requests);
      if (sequence !== requestSequence.current) return;
      setSelected((current) => ({ ...detail, progressReport: includeProgress ? customerSafeProjectSummary(progressReport) : current?.progressReport }));
      if (includeProgress) setInstallationReport(report || { project: null, schools: [] });
    }
    catch (nextError) { if (sequence === requestSequence.current) setError(ui.failed); }
    finally { if (sequence === requestSequence.current) setLoading(false); }
  };
  const loadActivity = async (projectId, nextPage = 1) => {
    const sequence = ++activitySequence.current;
    setActivityLoading(true); setActivityError(''); setActivityPage(nextPage);
    try {
      const detail = await coreRepository.projects.getCustomerProjectActivity(projectId, { limit: CUSTOMER_PAGE_SIZE, offset: (nextPage - 1) * CUSTOMER_PAGE_SIZE });
      if (sequence !== activitySequence.current) return;
      setActivity(detail || { items: [], page: { limit: CUSTOMER_PAGE_SIZE, offset: (nextPage - 1) * CUSTOMER_PAGE_SIZE, total: 0 } });
    }
    catch (nextError) { if (sequence === activitySequence.current) setActivityError(ui.failed); }
    finally { if (sequence === activitySequence.current) setActivityLoading(false); }
  };
  const open = async (projectId) => {
    setSchoolTab('all');
    setSearch(''); setStageFilter('all'); setInstalledFrom(''); setInstalledTo(''); setPage(1); setScheduledDateFilter(today);
    setActivity({ items: [], page: { limit: CUSTOMER_PAGE_SIZE, offset: 0, total: 0 } }); setActivityPage(1);
    void loadActivity(projectId, 1);
    await loadProjectPage(projectId, '', 'all', 1, true, '', '', 'all', today);
  };
  const reloadPage = (nextSearch = search, nextStage = stageFilter, nextPage = page, nextInstalledFrom = installedFrom, nextInstalledTo = installedTo, nextScheduledDate = scheduledDateFilter) => {
    if (selected?.project?.id) void loadProjectPage(selected.project.id, nextSearch, nextStage, nextPage, false, nextInstalledFrom, nextInstalledTo, schoolTab, nextScheduledDate);
  };
  const openSite = async (site) => {
    setSelectedSite(site);
    const sequence = ++siteSequence.current;
    setSiteLoading(true); setSiteError(''); setSiteDetail(null);
    try {
      const detail = await coreRepository.projects.getCustomerProjectSchool(selected.project.id, site.id);
      if (sequence !== siteSequence.current) return;
      setSiteDetail(detail);
    }
    catch (nextError) {
      if (sequence === siteSequence.current) {
        const status = Number(nextError?.response?.status || 0);
        const message = !nextError?.response
          ? ui.schoolNetworkFailed
          : status === 404
            ? ui.schoolNotFound
            : ui.schoolFailed;
        setSiteError(message);
      }
    }
    finally { if (sequence === siteSequence.current) setSiteLoading(false); }
  };
  const [exportingReport, setExportingReport] = useState(false);
  const [exportError, setExportError] = useState('');
  const exportReport = async (params = {}) => {
    setExportingReport(true); setExportError('');
    try {
      const blob = await coreRepository.projects.exportCustomerInstallationReport(selected.project.id, params);
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = `installation-report-${selected.project.project_code || selected.project.id}.xlsx`;
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      setTimeout(() => URL.revokeObjectURL(url), 0);
    } catch (nextError) { setExportError(ui.exportFailed); }
    finally { setExportingReport(false); }
  };
  const exportDateRangeReport = () => exportReport({
    ...(installedFrom ? { installedFrom } : {}),
    ...(installedTo ? { installedTo } : {}),
  });

  if (loading) return <section className="customer-portal-page" role="status">{ui.loading}</section>;
  if (error) return <section className="customer-portal-page"><p role="alert">{error}</p><button type="button" onClick={() => requestedProject.current ? open(requestedProject.current) : loadProjects()}><FiRefreshCw /> {ui.retry}</button><button type="button" onClick={() => { setSelected(null); void loadProjects(); }}>{ui.back}</button></section>;
  if (!selected) return (
    <section className="customer-portal-page" dir={lang === 'ar' ? 'rtl' : 'ltr'}>
      <div className="customer-portal-hero"><p className="program-control-kicker">{user?.email}</p><h1>{ui.title}</h1><p>{ui.subtitle}</p></div>
      <h2>{ui.projects}</h2>
      <div className="customer-portal-grid">
        {projects.length ? projects.map((project) => (
          <button className="customer-portal-card customer-project-button" key={project.id} type="button" onClick={() => open(project.id)}>
            <FiMapPin /><h2>{project.name}</h2><p>{project.project_code}</p><strong>{ui.open}</strong>
          </button>
        )) : <p className="customer-portal-card">{ui.empty}</p>}
      </div>
    </section>
  );

  if (selectedSite) {
    const site = siteDetail?.site;
    const lines = site ? equipmentLines(site) : [];
    const events = siteDetail?.events || [];
    const evidence = siteDetail?.evidence || [];
    return (
      <section className="customer-portal-page customer-school-detail" dir={lang === 'ar' ? 'rtl' : 'ltr'}>
        <button className="customer-back-link" type="button" onClick={() => { setSelectedSite(null); setSiteDetail(null); setSiteError(''); }}><FiArrowLeft /> {ui.backToSchools}</button>
        {siteLoading ? <p role="status">{ui.loading}</p> : null}
        {siteError ? <p role="alert">{siteError} <button type="button" onClick={() => void openSite(selectedSite)}><FiRefreshCw /> {ui.retry}</button></p> : null}
        {!siteLoading && !siteError && site ? (
          <>
            <header className="customer-portal-hero customer-school-hero">
              <div><p className="program-control-kicker">{site.school_code}</p><h1>{site.school_name || site.school_code}</h1><p>{[cityLabel(site, lang), site.educationOffice].filter(Boolean).join(' · ')}</p></div>
              <span className={`customer-stage-badge customer-stage-${site.execution?.stage || 'unassigned'}`}>{ui[site.execution?.stage || 'unassigned']}</span>
            </header>
            <section className="customer-portal-card customer-school-equipment"><h2><FiTool /> {ui.equipment}</h2>
              <div className="customer-table-wrap"><table className="customer-table"><thead><tr><th>{ui.equipment}</th><th>{ui.baseline}</th><th>{ui.delivered}</th><th>{ui.installed}</th><th>{ui.accepted}</th><th>{ui.installedDate}</th></tr></thead>
                <tbody>{lines.map((line) => <tr key={line.equipmentTypeId}><td><strong>{line.name}</strong></td><td>{number(line.baseline, lang)}</td><td>{number(line.delivered, lang)}</td><td>{number(line.installed, lang)}</td><td>{number(line.accepted, lang)}</td><td>{line.installedAt ? new Date(line.installedAt).toLocaleDateString(lang === 'ar' ? 'ar-SA' : 'en-US') : '—'}</td></tr>)}</tbody>
              </table></div>
            </section>
            <SchoolCustomerSubmissions key={`${selected.project.id}-${site.id}`} projectId={selected.project.id} siteId={site.id} lang={lang} />
            <section className="customer-portal-card customer-school-history"><h2><FiClock /> {ui.history}</h2>
              {events.length ? events.map((event) => (
                <article key={event.id} className="customer-school-event">
                  <strong>{localizedLabel(STAGE_LABELS, event.to_stage, lang) || event.event_type}</strong>
                  <time>{event.occurred_at ? new Date(event.occurred_at).toLocaleString(lang === 'ar' ? 'ar-SA' : 'en-US') : ''}</time>
                  {event.public_note ? <p>{event.public_note}</p> : null}
                </article>
              )) : <p>{ui.noHistory}</p>}
            </section>
            {evidence.length ? (
              <section className="customer-portal-card"><h2>{ui.activity}</h2>
                {EVIDENCE_SECTIONS.map(([category, labelKey]) => {
                  const sectionItems = evidence.filter((item) => (item.category || 'installation') === category);
                  if (!sectionItems.length) return null;
                  return (
                    <div className="customer-evidence-section" key={category}>
                      <h3>{ui[labelKey]}</h3>
                      <EvidenceGallery
                        lang={lang}
                        items={sectionItems.map((item) => ({
                          id: item.id,
                          fileName: item.fileName,
                          contentType: item.contentType,
                          url: `${API_BASE_URL}/customer/projects/${selected.project.id}/evidence?evidenceId=${item.id}`,
                        }))}
                      />
                    </div>
                  );
                })}
              </section>
            ) : null}
          </>
        ) : null}
      </section>
    );
  }

  const summary = selected.summary || {};
  const visibleSites = selected.sites || [];
  const pageInfo = selected.page || { limit: CUSTOMER_PAGE_SIZE, offset: 0, total: 0 };
  const pageCount = Math.max(1, Math.ceil(Number(pageInfo.total || 0) / Number(pageInfo.limit || CUSTOMER_PAGE_SIZE)));
  const currentPage = Math.min(page, pageCount);
  const activityItems = activity.items || [];
  const activityPageInfo = activity.page || { limit: CUSTOMER_PAGE_SIZE, offset: 0, total: 0 };
  const activityPageCount = Math.max(1, Math.ceil(Number(activityPageInfo.total || 0) / Number(activityPageInfo.limit || CUSTOMER_PAGE_SIZE)));
  const currentActivityPage = Math.min(activityPage, activityPageCount);
  const reportSchools = installationReport.schools || [];
  const totalReportSchools = reportSchools.length;
  const withSerial = reportSchools.filter((school) => (school.serialNumberEvidence || []).length > 0).length;
  const withInstall = reportSchools.filter((school) => (school.installationEvidence || []).length > 0).length;
  const installedByType = new Map();
  for (const school of reportSchools) {
    for (const line of school.equipment || []) {
      const key = lang === 'ar' ? (line.nameAr || line.code) : (line.nameEn || line.code);
      installedByType.set(key, (installedByType.get(key) || 0) + Number(line.installedUnitCount || 0));
    }
  }
  return (
    <section className="customer-portal-page customer-project-detail" dir={lang === 'ar' ? 'rtl' : 'ltr'}>
      <div className="customer-portal-toolbar"><button className="customer-project-back" type="button" onClick={() => { setSelected(null); setSearch(''); setStageFilter('all'); setPage(1); setSelectedSite(null); setSiteDetail(null); }}>{ui.back}</button><button type="button" onClick={() => open(selected.project.id)}><FiRefreshCw /> {lang === 'ar' ? 'تحديث البيانات' : 'Refresh data'}</button></div>
      <div className="customer-portal-hero">
        <p className="program-control-kicker">{selected.project?.project_code}</p><h1>{selected.project?.name}</h1><p>{ui.subtitle}</p>
      </div>
      <ProjectOverviewPanel compact lang={lang} projectId={selected.project?.id} report={selected.progressReport} />
      <section className="customer-analytics" aria-label={lang === 'ar' ? 'تحليلات الإنجاز' : 'Completion analytics'}>
        <h2>{lang === 'ar' ? 'الإنجاز مقابل الخطة المعتمدة' : 'Delivery against the approved plan'}</h2>
        {[
          { label: lang === 'ar' ? 'المدارس المغلقة' : 'Closed schools', baseline: selected.progressReport.schools.baseline, completed: selected.progressReport.schools.closed, percentage: selected.progressReport.schoolPercentage },
          { label: lang === 'ar' ? 'الأجهزة المقبولة' : 'Accepted devices', baseline: selected.progressReport.equipment.baseline, completed: selected.progressReport.equipment.accepted, percentage: selected.progressReport.equipmentPercentage },
        ].map((metric) => <article key={metric.label}><h3>{metric.label}</h3>{metric.baseline > 0 ? <><progress max="100" value={metric.percentage} aria-label={metric.label} /><p>{number(metric.completed, lang)} / {number(metric.baseline, lang)} · {lang === 'ar' ? 'المتبقي' : 'Remaining'}: {number(Math.max(0, metric.baseline - metric.completed), lang)}</p>{metric.completed > metric.baseline ? <p role="status">{lang === 'ar' ? 'التنفيذ يتجاوز خط الأساس؛ يلزم مراجعة الخطة مع إدارة المشروع.' : 'Execution exceeds the baseline; review the plan with the project manager.'}</p> : null}</> : <p>{lang === 'ar' ? 'لا يتوفر خط أساس لحساب النسبة.' : 'No baseline is available to calculate progress.'}</p>}</article>)}
      </section>
      <section className="customer-analytics customer-installation-coverage" aria-label={ui.coverage}>
        <h2>{ui.coverage}</h2>
        <article><h3>{ui.serialCoverage}</h3><progress max="100" value={totalReportSchools ? Math.round((withSerial / totalReportSchools) * 100) : 0} aria-label={ui.serialCoverage} /><p>{number(withSerial, lang)} / {number(totalReportSchools, lang)}</p></article>
        <article><h3>{ui.installCoverage}</h3><progress max="100" value={totalReportSchools ? Math.round((withInstall / totalReportSchools) * 100) : 0} aria-label={ui.installCoverage} /><p>{number(withInstall, lang)} / {number(totalReportSchools, lang)}</p></article>
        <article><h3>{ui.installedByType}</h3>{[...installedByType.entries()].map(([typeName, count]) => <p key={typeName}>{typeName}: {number(count, lang)} installed</p>)}</article>
        <div className="customer-installation-export">
          {exportError ? <p role="alert">{exportError}</p> : null}
          <button disabled={exportingReport} type="button" onClick={() => exportReport()}>{ui.exportReport}</button>
        </div>
      </section>
      <div className="customer-project-stages">{STAGES.map((stage) => <article className="customer-portal-card" key={stage}><span>{ui[stage]}</span><strong>{number(summary[stage], lang)}</strong></article>)}</div>
      <section className="customer-school-panel"><h2>{ui.schools}</h2>
        <div className="customer-school-tabs" role="tablist" aria-label={ui.schools}>{['all','today'].map((tab) => <button key={tab} type="button" role="tab" aria-selected={schoolTab === tab} onClick={() => {
          setSchoolTab(tab); setPage(1); setInstalledFrom(''); setInstalledTo(''); setStageFilter('all'); setScheduledDateFilter(today);
          void loadProjectPage(selected.project.id, search.trim(), 'all', 1, false, '', '', tab, today);
        }}>{tab === 'today' ? (lang === 'ar' ? 'مهام تركيب المدارس المجدولة' : 'Scheduled school installations') : (lang === 'ar' ? 'كل المدارس' : 'All schools')}</button>)}</div>
        {schoolTab === 'today' ? <form className="customer-portal-toolbar customer-scheduled-toolbar" onSubmit={(event) => {
          event.preventDefault(); setPage(1);
          void loadProjectPage(selected.project.id, search.trim(), 'all', 1, false, '', '', 'today', scheduledDateFilter);
        }}>
          <label>{lang === 'ar' ? 'تاريخ التركيب المجدول' : 'Scheduled installation date'}<input type="date" value={scheduledDateFilter} onChange={(event) => setScheduledDateFilter(event.target.value)} /></label>
          <button type="submit">{lang === 'ar' ? 'عرض هذا التاريخ' : 'Show this date'}</button>
          <button type="button" onClick={() => {
            setScheduledDateFilter(today); setPage(1);
            void loadProjectPage(selected.project.id, search.trim(), 'all', 1, false, '', '', 'today', today);
          }}>{lang === 'ar' ? 'اليوم' : 'Today'}</button>
          <p className="customer-scheduled-hint">{scheduledDateFilter === today
            ? (lang === 'ar' ? `مهام مجدولة ليوم ${today} بتوقيت الرياض؛ تُعرض حالة التنفيذ الحالية لكل مدرسة.` : `Scheduled for ${today} in Riyadh time, with each school’s current execution status.`)
            : (lang === 'ar' ? `مهام مجدولة بتاريخ ${scheduledDateFilter}؛ تُعرض حالة التنفيذ الحالية لكل مدرسة.` : `Scheduled for ${scheduledDateFilter}, with each school’s current execution status.`)}</p>
        </form> : null}
        <article className="customer-portal-card customer-installed-today"><span>{ui.installedToday}</span><strong>{number(selected.installedToday || 0, lang)}</strong></article>
        <form className="customer-portal-toolbar" onSubmit={(event) => { event.preventDefault(); setPage(1); reloadPage(search.trim(), stageFilter, 1, installedFrom, installedTo); }}>
          <label>{lang === 'ar' ? 'بحث ضمن المدارس' : 'Search schools'}<input type="search" placeholder={lang === 'ar' ? 'اسم المدرسة أو الرقم الوزاري' : 'School name or ministry number'} value={search} onChange={(event) => setSearch(event.target.value)} /></label>
          <label>{lang === 'ar' ? 'مرحلة التنفيذ' : 'Execution stage'}<select value={stageFilter} onChange={(event) => setStageFilter(event.target.value)}><option value="all">{lang === 'ar' ? 'كل المراحل' : 'All stages'}</option>{STAGES.map((stage) => <option key={stage} value={stage}>{ui[stage]}</option>)}</select></label>
          <label>{lang === 'ar' ? 'تركيب من تاريخ' : 'Installed from'}<input type="date" value={installedFrom} onChange={(event) => setInstalledFrom(event.target.value)} /></label>
          <label>{lang === 'ar' ? 'تركيب إلى تاريخ' : 'Installed to'}<input type="date" value={installedTo} onChange={(event) => setInstalledTo(event.target.value)} /></label>
          <button type="submit">{lang === 'ar' ? 'تطبيق الفلترة' : 'Apply filters'}</button>
          <button disabled={exportingReport || (!installedFrom && !installedTo)} type="button" onClick={exportDateRangeReport}>{ui.exportDateRange}</button>
        </form>
        <p role="status">{number(pageInfo.total, lang)} {ui.schools}</p>
        <div className="customer-project-schools">{visibleSites.map((site) => (
          <button
            className="customer-portal-card customer-school-card"
            key={site.id}
            type="button"
            aria-label={`${ui.viewSchool}: ${site.school_name || site.school_code}`}
            onClick={() => void openSite(site)}
          >
            <FiMapPin />
            <div><strong>{site.school_name || site.school_code}</strong><small>{[site.school_code, cityLabel(site, lang), site.educationOffice].filter(Boolean).join(' · ')}</small></div>
            <span className={`customer-stage-badge customer-stage-${site.execution?.stage || 'unassigned'}`}>{ui[site.execution?.stage || 'unassigned'] || '—'}</span>
            <small className="customer-scheduled-date"><FiClock /> {lang === 'ar' ? 'موعد التركيب: ' : 'Scheduled: '}{site.execution?.scheduled_installation_date || (lang === 'ar' ? 'لم يحدد بعد' : 'Not scheduled')}</small>
            {Number(site.evidenceCount) > 0 ? <span className="customer-photo-count-badge">📷 {number(site.evidenceCount, lang)}</span> : null}
          </button>
        ))}</div>
        {!visibleSites.length ? <p>{lang === 'ar' ? 'لا توجد مدارس مطابقة.' : 'No matching schools.'}</p> : null}
        {pageCount > 1 ? <nav className="customer-portal-toolbar" aria-label={ui.schools}><button disabled={currentPage <= 1} onClick={() => { const nextPage = currentPage - 1; setPage(nextPage); reloadPage(search, stageFilter, nextPage); }}>{lang === 'ar' ? 'السابق' : 'Previous'}</button><span>{currentPage} / {pageCount}</span><button disabled={currentPage >= pageCount} onClick={() => { const nextPage = currentPage + 1; setPage(nextPage); reloadPage(search, stageFilter, nextPage); }}>{lang === 'ar' ? 'التالي' : 'Next'}</button></nav> : null}
      </section>
      <section className="customer-activity-panel"><h2>{ui.activity}</h2>
        {activityLoading ? <p role="status">{ui.loading}</p> : null}
        {activityError ? <p role="alert">{activityError} <button type="button" onClick={() => void loadActivity(selected.project.id, currentActivityPage)}><FiRefreshCw /> {ui.retry}</button></p> : null}
        {!activityLoading && !activityError && activityItems.length ? <div className="customer-project-activity">{activityItems.map((item) => <article className="customer-portal-card" key={item.id}><FiCheckCircle /><div><strong>{item.schoolName || item.schoolCode || '—'}</strong><small>{[item.schoolCode, cityLabel(item, lang), item.educationOffice].filter(Boolean).join(' · ')}</small><span>{ui[item.toStage] || item.eventType || '—'}{item.occurredAt ? ` · ${new Date(item.occurredAt).toLocaleDateString(lang === 'ar' ? 'ar-SA' : 'en-US')}` : ''}</span>{item.publicNote ? <p>{item.publicNote}</p> : null}{(item.evidence || []).length ? <EvidenceGallery lang={lang} items={(item.evidence || []).map((evidence) => ({ id: evidence.id, fileName: evidence.fileName, contentType: evidence.contentType, category: evidence.category, url: `${API_BASE_URL}/customer/projects/${selected.project.id}/evidence?evidenceId=${evidence.id}` }))} /> : null}</div></article>)}</div> : null}
        {!activityLoading && !activityError && !activityItems.length ? <p>{ui.noActivity}</p> : null}
        {activityPageCount > 1 ? <nav className="customer-portal-toolbar" aria-label={ui.activity}><button type="button" disabled={currentActivityPage <= 1} onClick={() => void loadActivity(selected.project.id, currentActivityPage - 1)}>{lang === 'ar' ? 'السابق' : 'Previous'}</button><span>{currentActivityPage} / {activityPageCount}</span><button type="button" disabled={currentActivityPage >= activityPageCount} onClick={() => void loadActivity(selected.project.id, currentActivityPage + 1)}>{lang === 'ar' ? 'التالي' : 'Next'}</button></nav> : null}
      </section>
    </section>
  );
}
