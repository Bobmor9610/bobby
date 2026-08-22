import React, { useCallback, useEffect, useMemo, useState } from 'react';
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
    total: 'إجمالي المدارس', completion: 'نسبة الإغلاق', noSchools: 'لا توجد مدارس مسندة ضمن هذا المشروع.', started: 'بدأ التنفيذ ولا يمكن تغيير الفني من هذه الشاشة.',
  },
  en: {
    title: 'Project orders', eyebrow: 'Project execution management',
    hint: 'Projects stay separate from regular service orders. Distribute assigned schools across your team and follow persisted execution progress.',
    loading: 'Loading your team projects...', failed: 'Could not load technician manager projects.', retry: 'Retry',
    empty: 'No projects are assigned to you as a team manager yet.', project: 'Project', school: 'School', team: 'Project team',
    technician: 'Field technician', stage: 'Stage', choose: 'Choose technician', self: 'Manager handles it', saved: 'School assigned to technician.',
    assigned: 'Awaiting execution', delivered: 'Delivered', installed: 'Installed', inspected: 'Inspected', closed: 'Closed',
    total: 'Total schools', completion: 'Closure rate', noSchools: 'No schools are assigned in this project.', started: 'Execution has started; assignment is locked here.',
  },
};

const number = (value, lang) => new Intl.NumberFormat(lang === 'ar' ? 'ar-SA' : 'en-US').format(Number(value || 0));
const siteName = (site) => site.school_name || site.schoolName || site.name || site.school_code || site.id;
const teamName = (team) => team?.name || team?.team_name || team?.team_code || '—';

export default function TechnicianManagerProjects({ lang = 'en', managerTechnician, teamTechnicians = [] }) {
  const ui = copy[lang] || copy.en;
  const [projects, setProjects] = useState([]);
  const [projectId, setProjectId] = useState('');
  const [dashboard, setDashboard] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [busySiteId, setBusySiteId] = useState('');

  const loadProjects = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const rows = await coreRepository.projects.listTechnicianManaged();
      setProjects(rows);
      setProjectId((current) => String(rows.some((row) => String(row.id) === current) ? current : rows[0]?.id || ''));
    } catch (nextError) {
      setError(nextError?.response?.data?.message || nextError.message || ui.failed);
    } finally {
      setLoading(false);
    }
  }, [ui.failed]);

  const loadDashboard = useCallback(async () => {
    if (!projectId) {
      setDashboard(null);
      return;
    }
    setLoading(true);
    setError('');
    try {
      setDashboard(await coreRepository.projects.getExecution(projectId, { limit: 100 }));
    } catch (nextError) {
      setError(nextError?.response?.data?.message || nextError.message || ui.failed);
    } finally {
      setLoading(false);
    }
  }, [projectId, ui.failed]);

  useEffect(() => { void loadProjects(); }, [loadProjects]);
  useEffect(() => { void loadDashboard(); }, [loadDashboard]);

  const technicians = useMemo(() => {
    const rows = [managerTechnician, ...teamTechnicians].filter((item) => item?.userId);
    return [...new Map(rows.map((item) => [String(item.userId), item])).values()];
  }, [managerTechnician, teamTechnicians]);
  const technicianByUserId = useMemo(
    () => new Map(technicians.map((item) => [String(item.userId), item])),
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
    try {
      await coreRepository.projects.assignExecutionTechnician(Number(projectId), {
        siteId: Number(site.id),
        technicianUserId: Number(technicianUserId),
        expectedVersion: Number(execution.version),
      });
      setMessage(ui.saved);
      await loadDashboard();
    } catch (nextError) {
      setError(nextError?.response?.data?.message || nextError.message || ui.failed);
    } finally {
      setBusySiteId('');
    }
  };

  if (loading && !projects.length && !dashboard) return <div className="tech-manager-projects-state">{ui.loading}</div>;
  if (error && !projects.length) return <div className="tech-manager-projects-state"><p role="alert">{error}</p><button className="btn-primary" onClick={loadProjects} type="button"><FiRefreshCw /> {ui.retry}</button></div>;

  const summary = dashboard?.summary || {};
  const sites = dashboard?.sites || [];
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
          {error ? <p className="project-form-error" role="alert">{error}</p> : null}
          {message ? <p className="tech-manager-project-message" role="status"><FiCheckCircle /> {message}</p> : null}
          {sites.length ? (
            <div className="tech-manager-project-table-wrap">
              <table className="tech-manager-project-table">
                <thead><tr><th>{ui.school}</th><th>{ui.team}</th><th>{ui.stage}</th><th>{ui.technician}</th></tr></thead>
                <tbody>{sites.map((site) => {
                  const execution = site.execution || {};
                  const stage = execution.stage || 'assigned';
                  const assignmentLocked = stage !== 'assigned';
                  const assignedUserId = String(execution.assigned_user_id || execution.assignedUserId || '');
                  return <tr key={site.id}>
                    <td><strong>{siteName(site)}</strong><small>{site.school_code || site.schoolCode || '—'}</small></td>
                    <td>{teamName(teamById.get(String(execution.team_id || execution.teamId)))}</td>
                    <td><span className={`project-execution-stage project-execution-stage-${stage}`}>{ui[stage]}</span></td>
                    <td>{assignmentLocked ? <div className="tech-manager-assignment-locked"><strong>{technicianByUserId.get(assignedUserId)?.name || ui.choose}</strong><small>{ui.started}</small></div> : <select aria-label={`${lang === 'ar' ? 'إسناد' : 'Assign'} ${siteName(site)}`} disabled={busySiteId === String(site.id)} value={assignedUserId} onChange={(event) => event.target.value && assign(site, event.target.value)}><option value="">{ui.choose}</option>{technicians.map((technician) => <option key={technician.userId} value={technician.userId}>{String(technician.userId) === String(managerTechnician?.userId) ? ui.self : technician.name}</option>)}</select>}</td>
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
