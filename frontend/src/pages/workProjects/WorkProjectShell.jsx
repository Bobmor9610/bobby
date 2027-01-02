import React, { useCallback, useEffect, useState } from 'react';
import { Navigate, NavLink, Route, Routes, useLocation, useParams } from 'react-router-dom';
import { workProjectsApi, workProjectsErrorMessage } from '../../services/workProjectsApi';
import { PROJECT_STATUS_LABELS } from './labels';
import WorkDeliveriesPage from './WorkDeliveriesPage';
import WorkPlanBoard from './WorkPlanBoard';
import WorkSitePage from './WorkSitePage';
import WorkProjectSettings from './WorkProjectSettings';
import WorkSitesPage from './WorkSitesPage';
import WorkTeamsPage from './WorkTeamsPage';
import './workProjects.css';

// The entries of the approved mockup (screen 1) after «المواقع»; one without a route has not shipped yet.
const NAV = [['لوحة التخطيط', 'plan'], ['اليوم'], ['المشاكل والملاحظات'], ['التوريد', 'deliveries'], ['الفحص والشهادات'], ['الفرق', 'teams'], ['التقارير'], ['الإعدادات', 'settings']];
const DAY_MS = 86_400_000;

export const riyadhDate = (now = new Date()) => new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Asia/Riyadh', year: 'numeric', month: '2-digit', day: '2-digit',
}).format(now);

// Dates are YYYY-MM-DD. Both the start and the target date are working days, so total counts
// both (4 to 24 January is 21 days). day counts the start date as 1 and stays between 0 (not
// started) and total.
export function projectDay(startDate, targetDate, today) {
  if (!startDate || !targetDate) return null;
  const since = (date) => Math.round((Date.parse(date) - Date.parse(startDate)) / DAY_MS);
  const total = Math.max(since(targetDate) + 1, 1);
  return { day: Math.min(Math.max(since(today) + 1, 0), total), total };
}

function ProjectHeader({ project }) {
  const days = projectDay(project.startDate, project.targetDate, riyadhDate());
  const facts = [
    // No route returns customer names yet, so only the empty case can be worded.
    project.customerAccountId ? '' : 'العميل: غير محدد',
    `البداية ${project.startDate || '—'}`,
    `الهدف ${project.targetDate || '—'}${days ? ` (${days.total} يوم)` : ''}`,
    days ? `اليوم ${days.day} من ${days.total}` : '',
  ].filter(Boolean);
  return (
    <header className="panel work-head">
      <h1>{project.name}</h1>
      <p className="work-muted">{facts.join(' · ')}</p>
      {project.status === 'active' ? null : <span className="work-pill">{PROJECT_STATUS_LABELS[project.status] || project.status}</span>}
    </header>
  );
}

function Totals({ totals }) {
  const items = [
    ['المواقع', totals.sites],
    ['الوحدات المخططة', totals.plannedUnits],
    ['الوحدات المركبة', totals.installedUnits],
  ];
  return (
    <div className="panel work-kpis">
      {items.map(([label, value]) => (
        <div className="work-kpi" key={label}><b>{value}</b><span>{label}</span></div>
      ))}
    </div>
  );
}

export default function WorkProjectShell() {
  const { projectId } = useParams();
  const { pathname } = useLocation();
  const root = `${pathname.split('/work-projects/')[0]}/work-projects/${projectId}`;
  const [state, setState] = useState({ id: null, data: null, error: '' });

  useEffect(() => {
    let active = true;
    workProjectsApi.read(projectId)
      .then((data) => { if (active) setState({ id: projectId, data, error: '' }); })
      .catch((error) => { if (active) setState({ id: projectId, data: null, error: workProjectsErrorMessage(error) }); });
    return () => { active = false; };
  }, [projectId]);

  // Re-reads the open project without unmounting its pages. A failure keeps what is on screen.
  const reload = useCallback(async () => {
    let next;
    try {
      const data = await workProjectsApi.read(projectId);
      next = { data, reloadError: '' };
    } catch (failure) {
      next = { reloadError: workProjectsErrorMessage(failure) };
    }
    setState((previous) => (previous.id === projectId ? { ...previous, ...next } : previous));
  }, [projectId]);

  const current = state.id === projectId ? state : { data: null, error: '' };
  if (current.error) {
    return <section className="page-shell work-projects" dir="rtl"><p className="work-error" role="alert">{current.error}</p></section>;
  }
  if (!current.data) {
    return <section className="page-shell work-projects" dir="rtl"><p className="work-muted" role="status">جارٍ التحميل...</p></section>;
  }

  const { project, areas, equipmentTypes, totals } = current.data;
  return (
    <section className="page-shell work-projects work-shell" dir="rtl">
      <nav aria-label="أقسام المشروع" className="panel work-side">
        <h2>{project.name}</h2>
        <NavLink to={`${root}/home`}>الرئيسية</NavLink>
        <NavLink to={`${root}/sites`}>المواقع<small>{totals.sites}</small></NavLink>
        {NAV.map(([label, path]) => (path
          ? <NavLink key={label} to={`${root}/${path}`}>{label}</NavLink>
          : <span className="work-side-soon" key={label}>{label}<small>قريباً</small></span>))}
      </nav>
      <main className="work-main">
        <ProjectHeader project={project} />
        {current.reloadError ? <p className="work-error" role="alert">{current.reloadError}</p> : null}
        <Routes>
          <Route index element={<Navigate replace to={`${root}/plan`} />} />
          <Route path="home" element={<Totals totals={totals} />} />
          <Route path="plan" element={<WorkPlanBoard equipmentTypes={equipmentTypes} project={project} />} />
          <Route path="sites" element={<WorkSitesPage areas={areas} equipmentTypes={equipmentTypes} project={project} />} />
          <Route path="deliveries" element={<WorkDeliveriesPage equipmentTypes={equipmentTypes} project={project} />} />
          <Route path="teams" element={<WorkTeamsPage equipmentTypes={equipmentTypes} project={project} />} />
          <Route path="settings" element={<WorkProjectSettings equipmentTypes={equipmentTypes} onProjectChanged={reload} project={project} />} />
          <Route path="sites/:siteId" element={<WorkSitePage areas={areas} equipmentTypes={equipmentTypes} project={project} />} />
        </Routes>
      </main>
    </section>
  );
}
