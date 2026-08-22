import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { FiBriefcase, FiCheckCircle, FiRefreshCw, FiUsers } from 'react-icons/fi';
import coreRepository from '../repositories/coreRepository';

const STAGES = ['assigned', 'delivered', 'installed', 'inspected', 'closed'];

const copy = {
  ar: {
    title: 'طلبات المشاريع',
    eyebrow: 'إدارة تنفيذ المشاريع',
    hint: 'المشاريع منفصلة عن طلبات التشغيل العادية. وزّع المدارس المسندة إلى فريقك وتابع تقدمها من سجل التنفيذ الحقيقي.',
    loading: 'جارٍ تحميل مشاريع فريقك...', failed: 'تعذر تحميل مشاريع مدير الفنيين.', retry: 'إعادة المحاولة',
    empty: 'لا توجد مشاريع مسندة لك كمدير فريق حتى الآن.', project: 'المشروع', school: 'المدرسة', team: 'فريق المشروع',
    technician: 'الفني المنفذ', stage: 'المرحلة', choose: 'اختر الفني', self: 'المدير ينفذ', saved: 'تم إسناد المدرسة للفني.',
    assigned: 'بانتظار التنفيذ', delivered: 'تم التسليم', installed: 'تم التركيب', inspected: 'تم الفحص', closed: 'مغلق',
    total: 'إجمالي المدارس', completion: 'نسبة الإغلاق', noSchools: 'لا توجد مدارس مسندة ضمن هذا المشروع.', started: 'بدأ التنفيذ ولا يمكن تغيير الفني من هذه الشاشة.', currentPageFilter: 'الفلترة على المدارس الظاهرة في الصفحة الحالية فقط.', conflict: 'تغير سجل المدرسة؛ تم تحديث الصفحة مرة واحدة. راجع الحالة وحاول مجددًا.', denied: 'لا تملك صلاحية تعديل هذه المدرسة.',
  },
  en: {
    title: 'Project orders', eyebrow: 'Project execution management',
    hint: 'Projects stay separate from regular service orders. Distribute assigned schools across your team and follow persisted execution progress.',
    loading: 'Loading your team projects...', failed: 'Could not load technician manager projects.', retry: 'Retry',
    empty: 'No projects are assigned to you as a team manager yet.', project: 'Project', school: 'School', team: 'Project team',
    technician: 'Field technician', stage: 'Stage', choose: 'Choose technician', self: 'Manager handles it', saved: 'School assigned to technician.',
    assigned: 'Awaiting execution', delivered: 'Delivered', installed: 'Installed', inspected: 'Inspected', closed: 'Closed',
    total: 'Total schools', completion: 'Closure rate', noSchools: 'No schools are assigned in this project.', started: 'Execution has started; assignment is locked here.', currentPageFilter: 'This filters only schools visible on the current page.', conflict: 'The school record changed; the page was refreshed once. Review and retry.', denied: 'You cannot update this school.',
  },
};

const number = (value, lang) => new Intl.NumberFormat(lang === 'ar' ? 'ar-SA' : 'en-US').format(Number(value || 0));
const siteName = (site) => site.school_name || site.schoolName || site.name || site.school_code || site.id;
const teamName = (team) => team?.name || team?.team_name || team?.team_code || '—';
const technicianUserId = (technician) => technician?.userId || technician?.user_id || technician?.id;
const responseStatus = (error) => Number(error?.response?.status || error?.status || 0);

export default function TechnicianManagerProjects({ lang = 'en', search = typeof window !== 'undefined' ? window.location.search : '' }) {
  const ui = copy[lang] || copy.en;
  const technicianFilter = new URLSearchParams(search).get('technicianId') || '';
  const [projects, setProjects] = useState([]);
  const [projectId, setProjectId] = useState('');
  const [dashboard, setDashboard] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [busySiteId, setBusySiteId] = useState('');
  const [rowErrors, setRowErrors] = useState({});
  const [projectReload, setProjectReload] = useState(0);
  const projectRequest = useRef(0);
  const dashboardRequest = useRef(0);

  const loadProjects = useCallback(async (signal) => {
    const generation = ++projectRequest.current;
    setLoading(true);
    setError('');
    try {
      const rows = await coreRepository.projects.listTechnicianManaged({ signal });
      if (signal?.aborted || generation !== projectRequest.current) return;
      setProjects(rows);
      setProjectId((current) => String(rows.some((row) => String(row.id) === current) ? current : rows[0]?.id || ''));
    } catch (nextError) {
      if (signal?.aborted || generation !== projectRequest.current) return;
      setError(nextError?.response?.data?.message || nextError.message || ui.failed);
    } finally {
      if (!signal?.aborted && generation === projectRequest.current) setLoading(false);
    }
  }, [ui.failed]);

  const loadDashboard = useCallback(async (signal) => {
    const generation = ++dashboardRequest.current;
    if (!projectId) {
      setDashboard(null);
      return;
    }
    setLoading(true);
    setError('');
    try {
      const next = await coreRepository.projects.getExecution(projectId, { limit: 100 }, { signal });
      if (signal?.aborted || generation !== dashboardRequest.current) return;
      setDashboard(next);
    } catch (nextError) {
      if (signal?.aborted || generation !== dashboardRequest.current) return;
      setError(nextError?.response?.data?.message || nextError.message || ui.failed);
    } finally {
      if (!signal?.aborted && generation === dashboardRequest.current) setLoading(false);
    }
  }, [projectId, ui.failed]);

  useEffect(() => { const controller = new AbortController(); void loadProjects(controller.signal); return () => controller.abort(); }, [loadProjects, projectReload]);
  useEffect(() => { const controller = new AbortController(); void loadDashboard(controller.signal); return () => controller.abort(); }, [loadDashboard]);

  const technicians = useMemo(() => {
    const rows = Array.isArray(dashboard?.eligibleTechnicians) ? dashboard.eligibleTechnicians : [];
    return [...new Map(rows.filter(technicianUserId).map((item) => [String(technicianUserId(item)), item])).values()];
  }, [dashboard?.eligibleTechnicians]);
  const technicianByUserId = useMemo(
    () => new Map(technicians.map((item) => [String(technicianUserId(item)), item])),
    [technicians]
  );
  const teamById = useMemo(
    () => new Map((dashboard?.teams || []).map((team) => [String(team.id), team])),
    [dashboard?.teams]
  );

  const assign = async (site, technicianUserId) => {
    const execution = site.execution || {};
    setBusySiteId(String(site.id));
    setError('');
    setMessage('');
    setRowErrors((current) => ({ ...current, [site.id]: '' }));
    try {
      await coreRepository.projects.assignExecutionTechnician(Number(projectId), {
        siteId: Number(site.id),
        technicianUserId: Number(technicianUserId),
        expectedVersion: Number(execution.version),
      });
      setMessage(ui.saved);
      const controller = new AbortController();
      await loadDashboard(controller.signal);
    } catch (nextError) {
      const status = responseStatus(nextError);
      const rowMessage = status === 409 ? ui.conflict : status === 403 ? ui.denied : nextError?.response?.data?.message || nextError.message || ui.failed;
      setRowErrors((current) => ({ ...current, [site.id]: rowMessage }));
      if (status === 409) {
        const controller = new AbortController();
        try { await loadDashboard(controller.signal); } catch (_error) { /* keep visible rows */ }
      }
    } finally {
      setBusySiteId('');
    }
  };

  if (loading && !projects.length && !dashboard) return <div className="tech-manager-projects-state">{ui.loading}</div>;
  if (error && !projects.length) return <div className="tech-manager-projects-state"><p role="alert">{error}</p><button className="btn-primary" onClick={() => setProjectReload((value) => value + 1)} type="button"><FiRefreshCw /> {ui.retry}</button></div>;

  const summary = dashboard?.summary || {};
  const sites = dashboard?.sites || [];
  const filteredSites = technicianFilter
    ? sites.filter((site) => String(site.execution?.assigned_user_id || site.execution?.assignedUserId || '') === technicianFilter)
    : sites;
  return (
    <section className="tech-manager-projects" dir={lang === 'ar' ? 'rtl' : 'ltr'}>
      <header className="tech-manager-projects-head">
        <div><p className="eyebrow">{ui.eyebrow}</p><h2><FiBriefcase /> {ui.title}</h2><span>{ui.hint}</span></div>
        <div className="tech-manager-project-rate"><strong>{number(summary.completionPercentage, lang)}%</strong><span>{ui.completion}</span></div>
      </header>

      {!projects.length ? <div className="tech-manager-projects-state">{ui.empty}</div> : (
        <>
          <div className="tech-manager-project-picker" role="tablist" aria-label={ui.project}>
            {projects.map((project) => <button aria-selected={String(project.id) === String(projectId)} className={String(project.id) === String(projectId) ? 'active' : ''} key={project.id} onClick={() => setProjectId(String(project.id))} role="tab" type="button"><strong>{project.name}</strong><small>{project.project_code || project.projectCode}</small></button>)}
          </div>
          <div className="tech-manager-project-kpis">
            <article><span>{ui.total}</span><strong>{number(summary.total, lang)}</strong></article>
            {STAGES.map((stage) => <article key={stage}><span>{ui[stage]}</span><strong>{number(summary[stage], lang)}</strong></article>)}
          </div>
          {technicianFilter ? <p className="tech-manager-project-filter">{ui.currentPageFilter}</p> : null}
          {error ? <p className="project-form-error" role="alert">{error}</p> : null}
          {message ? <p className="tech-manager-project-message" role="status"><FiCheckCircle /> {message}</p> : null}
          {filteredSites.length ? (
            <div className="tech-manager-project-table-wrap">
              <table className="tech-manager-project-table">
                <thead><tr><th>{ui.school}</th><th>{ui.team}</th><th>{ui.stage}</th><th>{ui.technician}</th></tr></thead>
                <tbody>{filteredSites.map((site) => {
                  const execution = site.execution || {};
                  const stage = execution.stage || 'assigned';
                  const assignmentLocked = stage !== 'assigned';
                  const assignedUserId = String(execution.assigned_user_id || execution.assignedUserId || '');
                  return <tr key={site.id}>
                    <td><strong>{siteName(site)}</strong><small>{site.school_code || site.schoolCode || '—'}</small></td>
                    <td>{teamName(teamById.get(String(execution.team_id || execution.teamId)))}</td>
                    <td><span className={`project-execution-stage project-execution-stage-${stage}`}>{ui[stage]}</span></td>
                    <td>{assignmentLocked ? <div className="tech-manager-assignment-locked"><strong>{technicianByUserId.get(assignedUserId)?.name || ui.choose}</strong><small>{ui.started}</small></div> : <select aria-label={`${lang === 'ar' ? 'إسناد' : 'Assign'} ${siteName(site)}`} disabled={busySiteId === String(site.id)} value={assignedUserId} onChange={(event) => event.target.value && assign(site, event.target.value)}><option value="">{ui.choose}</option>{technicians.map((eligible) => <option key={technicianUserId(eligible)} value={technicianUserId(eligible)}>{eligible.name || eligible.technicianName || technicianUserId(eligible)}</option>)}</select>}{rowErrors[site.id] ? <p className="tech-manager-project-row-error" role="alert">{rowErrors[site.id]}</p> : null}</td>
                  </tr>;
                })}</tbody>
              </table>
            </div>
          ) : <div className="tech-manager-projects-state"><FiUsers /> {ui.noSchools}</div>}
        </>
      )}
    </section>
  );
}
