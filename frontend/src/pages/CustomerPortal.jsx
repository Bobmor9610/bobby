import React, { useEffect, useRef, useState } from 'react';
import { FiArrowLeft, FiCheckCircle, FiClock, FiFileText, FiMapPin, FiRefreshCw, FiTool } from 'react-icons/fi';
import { useAuth } from '../context/AuthContext';
import { useLang } from '../context/LangContext';
import coreRepository from '../repositories/coreRepository';
import { customerSafeProjectSummary } from '../utils/projectProgress';
import { STAGE_LABELS, equipmentLines, localizedLabel } from '../utils/projectExecution';
import ProjectOverviewPanel from './ProjectOverviewPanel';
import '../styles/customer-portal.css';

const STAGES = ['unassigned', 'assigned', 'delivered', 'installed', 'correction_required', 'inspected', 'closed'];
const copy = {
  ar: { title: 'متابعة مشروع المدارس', subtitle: 'النسب والمراحل أدناه محسوبة من التنفيذ المسجل فعليًا.', loading: 'جارٍ تحميل مشاريعك...', failed: 'تعذر تحميل بيانات المشروع.', retry: 'إعادة المحاولة', projects: 'مشاريعك', empty: 'لا يوجد مشروع مرتبط بحسابك بعد. تواصل مع مدير المشروع لربط الحساب.', open: 'فتح المتابعة', back: 'العودة للمشاريع', schools: 'المدارس', evidence: 'الأدلة المتاحة', noEvidence: 'لا توجد أدلة منشورة للعميل بعد.', unassigned: 'غير موزع', assigned: 'موزع', delivered: 'تم التسليم', installed: 'تم التركيب', inspected: 'تم الفحص', closed: 'مغلق', completion: 'نسبة الإغلاق', allAreas: 'كل المناطق', area: 'المنطقة', backToSchools: 'العودة لقائمة المدارس', equipment: 'تنفيذ المعدات', baseline: 'المخطط', history: 'السجل الزمني', noHistory: 'لا يوجد سجل بعد لهذه المدرسة.', viewSchool: 'عرض تفاصيل المدرسة' },
  en: { title: 'School project tracking', subtitle: 'The percentages and stages below come from actual persisted execution.', loading: 'Loading your projects...', failed: 'Could not load project data.', retry: 'Retry', projects: 'Your projects', empty: 'No project is linked to your account yet. Ask the project manager to link it.', open: 'Open tracking', back: 'Back to projects', schools: 'Schools', evidence: 'Available evidence', noEvidence: 'No customer-visible evidence has been published yet.', unassigned: 'Unassigned', assigned: 'Assigned', delivered: 'Delivered', installed: 'Installed', inspected: 'Inspected', closed: 'Closed', completion: 'Closure rate', allAreas: 'All areas', area: 'Area', backToSchools: 'Back to schools', equipment: 'Equipment execution', baseline: 'Baseline', history: 'History', noHistory: 'No history recorded for this school yet.', viewSchool: 'View school details' },
};
const number = (value, lang) => new Intl.NumberFormat(lang === 'ar' ? 'ar-SA' : 'en-US').format(Number(value || 0));

export default function CustomerPortal() {
  const { user } = useAuth();
  const { lang } = useLang();
  const ui = { ...(copy[lang] || copy.ar), correction_required: lang === 'en' ? 'Correction required' : 'يتطلب تصحيحًا' };
  const [projects, setProjects] = useState([]);
  const [selected, setSelected] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const requestSequence = useRef(0);
  const requestedProject = useRef(null);
  const [search, setSearch] = useState('');
  const [stageFilter, setStageFilter] = useState('all');
  const [areaFilter, setAreaFilter] = useState('all');
  const [page, setPage] = useState(1);
  const [selectedSite, setSelectedSite] = useState(null);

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
  useEffect(() => () => { requestSequence.current += 1; }, []);

  const open = async (projectId) => {
    const sequence = ++requestSequence.current;
    requestedProject.current = projectId;
    setLoading(true); setError('');
    try {
      const [detail, progressReport] = await Promise.all([
        coreRepository.projects.getCustomerProject(projectId),
        coreRepository.projects.getProgress(projectId),
      ]);
      if (sequence !== requestSequence.current) return;
      setSelected({ ...detail, progressReport: customerSafeProjectSummary(progressReport) });
    }
    catch (nextError) { if (sequence === requestSequence.current) setError(ui.failed); }
    finally { if (sequence === requestSequence.current) setLoading(false); }
  };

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
    const lines = equipmentLines(selectedSite);
    const siteEvents = (selected.events || []).filter((event) => Number(event.project_site_id) === Number(selectedSite.id));
    const eventIds = new Set(siteEvents.map((event) => Number(event.id)));
    const siteEvidence = (selected.evidence || []).filter((item) => eventIds.has(Number(item.eventId)));
    return (
      <section className="customer-portal-page customer-school-detail" dir={lang === 'ar' ? 'rtl' : 'ltr'}>
        <button className="customer-project-back customer-back-link" type="button" onClick={() => setSelectedSite(null)}><FiArrowLeft /> {ui.backToSchools}</button>
        <header className="customer-portal-hero customer-school-hero">
          <div><p className="program-control-kicker">{selectedSite.school_code}</p><h1>{selectedSite.school_name || selectedSite.school_code}</h1></div>
          <span className={`customer-stage-badge customer-stage-${selectedSite.execution?.stage || 'unassigned'}`}>{ui[selectedSite.execution?.stage || 'unassigned']}</span>
        </header>
        <section className="customer-portal-card customer-school-equipment"><h2><FiTool /> {ui.equipment}</h2>
          <div className="customer-table-wrap"><table className="customer-table"><thead><tr><th>{ui.equipment}</th><th>{ui.baseline}</th><th>{ui.delivered}</th><th>{ui.installed}</th><th>{lang === 'ar' ? 'المقبول' : 'Accepted'}</th></tr></thead>
            <tbody>{lines.map((line) => <tr key={line.equipmentTypeId}><td><strong>{line.name}</strong></td><td>{number(line.baseline, lang)}</td><td>{number(line.delivered, lang)}</td><td>{number(line.installed, lang)}</td><td>{number(line.accepted, lang)}</td></tr>)}</tbody>
          </table></div>
        </section>
        <section className="customer-portal-card customer-school-history"><h2><FiClock /> {ui.history}</h2>
          {siteEvents.length ? siteEvents.map((event) => (
            <article key={event.id} className="customer-school-event">
              <strong>{localizedLabel(STAGE_LABELS, event.to_stage, lang) || event.event_type}</strong>
              <time>{event.occurred_at ? new Date(event.occurred_at).toLocaleString(lang === 'ar' ? 'ar-SA' : 'en-US') : ''}</time>
              {event.public_note ? <p>{event.public_note}</p> : null}
            </article>
          )) : <p>{ui.noHistory}</p>}
        </section>
        {siteEvidence.length ? (
          <section className="customer-portal-card"><h2>{ui.evidence}</h2>
            <div className="customer-project-evidence">{siteEvidence.map((item) => (
              <a className="customer-portal-card" href={`/api/customer/projects/${selected.project.id}/evidence?evidenceId=${item.id}`} key={item.id} rel="noreferrer" target="_blank">
                <FiFileText /><strong>{item.fileName}</strong><FiCheckCircle />
              </a>
            ))}</div>
          </section>
        ) : null}
      </section>
    );
  }

  const summary = Object.fromEntries(STAGES.map((stage) => [stage, (selected.sites || []).filter((site) => (site.execution?.stage || 'unassigned') === stage).length]));
  const areaOptions = selected.areas || [];
  const filteredSites = (selected.sites || []).filter((site) =>
    (stageFilter === 'all' || (site.execution?.stage || 'unassigned') === stageFilter)
    && (areaFilter === 'all' || Number(site.project_area_id) === Number(areaFilter))
    && [site.school_name, site.school_code, site.city, site.district].some((value) => String(value || '').toLocaleLowerCase().includes(search.trim().toLocaleLowerCase())));
  const pageCount = Math.max(1, Math.ceil(filteredSites.length / 20));
  const visibleSites = filteredSites.slice((Math.min(page, pageCount) - 1) * 20, Math.min(page, pageCount) * 20);
  return (
    <section className="customer-portal-page customer-project-detail" dir={lang === 'ar' ? 'rtl' : 'ltr'}>
      <div className="customer-portal-toolbar"><button className="customer-project-back" type="button" onClick={() => { setSelected(null); setSearch(''); setStageFilter('all'); setAreaFilter('all'); setPage(1); setSelectedSite(null); }}>{ui.back}</button><button type="button" onClick={() => open(selected.project.id)}><FiRefreshCw /> {lang === 'ar' ? 'تحديث البيانات' : 'Refresh data'}</button></div>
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
      <div className="customer-project-stages">{STAGES.map((stage) => <article className="customer-portal-card" key={stage}><span>{ui[stage]}</span><strong>{number(summary[stage], lang)}</strong></article>)}</div>
      <section className="customer-school-panel"><h2>{ui.schools}</h2>
        <div className="customer-portal-toolbar">
          <label>{lang === 'ar' ? 'بحث ضمن المدارس المعروضة' : 'Search available schools'}<input type="search" value={search} onChange={(event) => { setSearch(event.target.value); setPage(1); }} /></label>
          <label>{lang === 'ar' ? 'مرحلة التنفيذ' : 'Execution stage'}<select value={stageFilter} onChange={(event) => { setStageFilter(event.target.value); setPage(1); }}><option value="all">{lang === 'ar' ? 'كل المراحل' : 'All stages'}</option>{STAGES.map((stage) => <option key={stage} value={stage}>{ui[stage]}</option>)}</select></label>
          {areaOptions.length > 1 ? <label>{ui.area}<select value={areaFilter} onChange={(event) => { setAreaFilter(event.target.value); setPage(1); }}><option value="all">{ui.allAreas}</option>{areaOptions.map((area) => <option key={area.id} value={area.id}>{area.name}</option>)}</select></label> : null}
        </div>
        <p role="status">{number(filteredSites.length, lang)} {ui.schools}</p>
        <div className="customer-project-schools">{visibleSites.map((site) => (
          <button
            className="customer-portal-card customer-school-card"
            key={site.id}
            type="button"
            aria-label={`${ui.viewSchool}: ${site.school_name || site.school_code}`}
            onClick={() => setSelectedSite(site)}
          >
            <FiMapPin />
            <div><strong>{site.school_name || site.school_code}</strong><small>{[site.school_code, site.city, site.district].filter(Boolean).join(' · ')}</small></div>
            <span className={`customer-stage-badge customer-stage-${site.execution?.stage || 'unassigned'}`}>{ui[site.execution?.stage || 'unassigned'] || '—'}</span>
          </button>
        ))}</div>
        {!visibleSites.length ? <p>{lang === 'ar' ? 'لا توجد مدارس مطابقة.' : 'No matching schools.'}</p> : null}
        {pageCount > 1 ? <nav className="customer-portal-toolbar" aria-label={ui.schools}><button disabled={page <= 1} onClick={() => setPage(page - 1)}>{lang === 'ar' ? 'السابق' : 'Previous'}</button><span>{page} / {pageCount}</span><button disabled={page >= pageCount} onClick={() => setPage(page + 1)}>{lang === 'ar' ? 'التالي' : 'Next'}</button></nav> : null}
      </section>
      <section><h2>{ui.evidence}</h2><div className="customer-project-evidence">{(selected.evidence || []).length ? selected.evidence.map((item) => <a className="customer-portal-card" href={`/api/customer/projects/${selected.project.id}/evidence?evidenceId=${item.id}`} key={item.id} rel="noreferrer" target="_blank"><FiFileText /><strong>{item.fileName}</strong><FiCheckCircle /></a>) : <p>{ui.noEvidence}</p>}</div></section>
    </section>
  );
}
