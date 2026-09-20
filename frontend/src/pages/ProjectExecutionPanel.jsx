import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { FiCheckCircle, FiRefreshCw, FiUsers } from 'react-icons/fi';
import coreRepository from '../repositories/coreRepository';
import { PROJECT_STAGES, STAGE_LABELS, equipmentLines, executionTeamId, localizedLabel } from '../utils/projectExecution';

const copy = {
  en: {
    title: 'School assignment queue', eyebrow: 'Execution control', hint: 'Create project teams and assign schools. Stage decisions are handled in the audited inspection and closure queue.',
    loading: 'Loading execution queue...', failed: 'Could not load execution queue.', retry: 'Retry', completion: 'Closure rate', installedToday: 'Installed today',
    teams: 'Project teams', createTeam: 'Create team', teamCode: 'Team code', teamName: 'Team name', area: 'Area', save: 'Save team', members: 'Technician team members',
    schools: 'Schools awaiting execution', search: 'Search school name or code', city: 'City code', allStages: 'All stages', allTeams: 'All teams', apply: 'Apply filters',
    select: 'Select', school: 'School', stage: 'Stage', team: 'Team', devices: 'Devices', details: 'Open school', noTeam: 'No team', allAreas: 'All areas', assignSelected: 'Assign selected',
    noSchools: 'No matching schools.', saved: 'Change saved.', requiredTeam: 'Select a team and at least one unassigned school.', alreadyAssigned: 'Only unassigned or assigned schools can be selected.',
  },
  ar: {
    title: 'قائمة إسناد المدارس', eyebrow: 'التحكم بالتنفيذ', hint: 'أنشئ فرق المشروع ووزع المدارس. قرارات المراحل تتم من قائمة الفحص والإغلاق المسجلة للتدقيق.',
    loading: 'جارٍ تحميل قائمة التنفيذ...', failed: 'تعذر تحميل قائمة التنفيذ.', retry: 'إعادة المحاولة', completion: 'نسبة الإغلاق', installedToday: 'مركّب اليوم',
    teams: 'فرق المشروع', createTeam: 'إنشاء فريق', teamCode: 'كود الفريق', teamName: 'اسم الفريق', area: 'المنطقة', save: 'حفظ الفريق', members: 'أعضاء الفريق الفنيون',
    schools: 'المدارس بانتظار التنفيذ', search: 'ابحث باسم أو كود المدرسة', city: 'كود المدينة', allStages: 'كل المراحل', allTeams: 'كل الفرق', apply: 'تطبيق المرشحات',
    select: 'تحديد', school: 'المدرسة', stage: 'المرحلة', team: 'الفريق', devices: 'الأجهزة', details: 'فتح المدرسة', noTeam: 'بدون فريق', allAreas: 'كل المناطق', assignSelected: 'توزيع المحدد',
    noSchools: 'لا توجد مدارس مطابقة.', saved: 'تم حفظ التغيير.', requiredTeam: 'اختر فريقًا ومدرسة غير موزعة واحدة على الأقل.', alreadyAssigned: 'يمكن تحديد المدارس غير الموزعة أو الموزعة لفريق فقط.',
  },
};

const number = (value, lang) => new Intl.NumberFormat(lang === 'ar' ? 'ar-SA' : 'en-US').format(Number(value || 0));
const siteName = (site) => site.name || site.school_name || site.schoolName || site.site_code || site.school_code || site.id;
const cityLabel = (site, lang) => {
  const city = site.city || {};
  return lang === 'ar' ? (city.nameAr || city.nameEn || city.code || '') : (city.nameEn || city.nameAr || city.code || '');
};
const teamName = (team) => team ? (team.name || team.team_name || team.team_code || team.id) : '';

export default function ProjectExecutionPanel({ lang = 'en', projectId, projectPath = `/admin/projects/${projectId}` }) {
  const ui = copy[lang] || copy.en;
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [filters, setFilters] = useState({ q: '', areaId: '', stage: '', teamId: '', cityCode: '' });
  const [appliedFilters, setAppliedFilters] = useState({ limit: 100 });
  const [selected, setSelected] = useState([]);
  const [assignmentTeamId, setAssignmentTeamId] = useState('');
  const [scheduledDate, setScheduledDate] = useState('');
  const [teamForm, setTeamForm] = useState({ teamCode: '', name: '', projectAreaId: '', memberUserIds: [] });
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    setLoading(true); setError('');
    try { setData(await coreRepository.projects.getExecution(projectId, appliedFilters)); }
    catch (nextError) { setError(nextError?.response?.data?.message || ui.failed); }
    finally { setLoading(false); }
  }, [appliedFilters, projectId, ui.failed]);
  useEffect(() => { void load(); }, [load]);

  const teams = useMemo(() => data?.teams || [], [data?.teams]);
  const sites = useMemo(() => data?.sites || [], [data?.sites]);
  const teamById = useMemo(() => new Map(teams.map((team) => [Number(team.id), team])), [teams]);

  const mutate = async (operation) => {
    setBusy(true); setError(''); setMessage('');
    try { await operation(); setMessage(ui.saved); await load(); return true; }
    catch (nextError) { setError(nextError?.response?.data?.message || nextError.message || ui.failed); return false; }
    finally { setBusy(false); }
  };

  const createTeam = async (event) => {
    event.preventDefault();
    const memberUserIds = teamForm.memberUserIds.map(Number).filter((value) => Number.isInteger(value) && value > 0);
    const ok = await mutate(() => coreRepository.projects.upsertExecutionTeam(projectId, {
      teamCode: teamForm.teamCode, name: teamForm.name, projectAreaId: teamForm.projectAreaId ? Number(teamForm.projectAreaId) : null,
      expectedVersion: 0, status: 'active', memberUserIds, leadUserId: memberUserIds[0] || null,
    }));
    if (ok) setTeamForm({ teamCode: '', name: '', projectAreaId: '', memberUserIds: [] });
  };

  const assign = async () => {
    const assignments = sites.filter((site) => selected.includes(Number(site.id)) && (!site.execution || ['unassigned', 'assigned'].includes(site.execution.stage)))
      .map((site) => ({ siteId: Number(site.id), expectedVersion: Number(site.execution?.version || 0) }));
    if (!assignmentTeamId || !assignments.length) { setError(ui.requiredTeam); return; }
    if (!scheduledDate) { setError(lang === 'ar' ? 'اختر موعد تركيب المدارس المحددة.' : 'Choose an installation date for the selected schools.'); return; }
    const ok = await mutate(() => coreRepository.projects.assignExecutionSites(projectId, { teamId: Number(assignmentTeamId), scheduledInstallationDate: scheduledDate, assignments }));
    if (ok) setSelected([]);
  };

  if (loading && !data) return <section className="project-panel project-execution" role="status">{ui.loading}</section>;
  if (error && !data) return <section className="project-panel project-execution"><p role="alert">{error}</p><button type="button" onClick={load}><FiRefreshCw /> {ui.retry}</button></section>;
  const summary = data?.summary || {};
  const stageItems = PROJECT_STAGES.filter((stage) => stage !== 'correction_required');

  const toggle = (site, checked) => setSelected((current) => checked ? [...current, Number(site.id)] : current.filter((id) => id !== Number(site.id)));
  const deviceCount = (site) => number(equipmentLines(site).reduce((sum, line) => sum + line.baseline, 0), lang);
  const detailsPath = (site) => `${projectPath}/schools/${site.id}`;

  return <section className="project-execution" dir={lang === 'ar' ? 'rtl' : 'ltr'}>
    <header className="project-panel project-execution-header"><div><p>{ui.eyebrow}</p><h2>{ui.title}</h2><span>{ui.hint}</span></div><div className="project-execution-rate"><strong>{number(summary.completionPercentage, lang)}%</strong><span>{ui.completion}</span></div></header>
    <div className="project-execution-kpis"><article className="project-panel" key="installed-today"><span>{ui.installedToday}</span><strong>{number(data?.installedToday || 0, lang)}</strong></article>{stageItems.map((stage) => <article className="project-panel" key={stage}><span>{localizedLabel(STAGE_LABELS, stage, lang)}</span><strong>{number(summary[stage], lang)}</strong></article>)}</div>
    {error ? <p className="project-form-error" role="alert">{error}</p> : null}
    {message ? <p className="project-execution-message" role="status"><FiCheckCircle /> {message}</p> : null}

    <div className="project-execution-layout">
      <form className="project-panel project-execution-team-form" onSubmit={createTeam}>
        <div className="project-panel-title"><FiUsers /><h3>{ui.createTeam}</h3></div>
        <label><span>{ui.teamCode}</span><input required value={teamForm.teamCode} onChange={(event) => setTeamForm({ ...teamForm, teamCode: event.target.value })} /></label>
        <label><span>{ui.teamName}</span><input required value={teamForm.name} onChange={(event) => setTeamForm({ ...teamForm, name: event.target.value })} /></label>
        <label><span>{ui.area}</span><select value={teamForm.projectAreaId} onChange={(event) => setTeamForm({ ...teamForm, projectAreaId: event.target.value })}><option value="">—</option>{(data?.areas || []).map((area) => <option key={area.id} value={area.id}>{area.name}</option>)}</select></label>
        <label><span>{ui.members}</span><select multiple value={teamForm.memberUserIds.map(String)} onChange={(event) => setTeamForm({ ...teamForm, memberUserIds: Array.from(event.target.selectedOptions, (option) => Number(option.value)) })}>{(data?.eligibleTechnicians || []).map((technician) => <option key={technician.id} value={technician.id}>{technician.name} — {technician.email}</option>)}</select></label>
        <button disabled={busy} type="submit">{ui.save}</button>
      </form>
      <section className="project-panel project-execution-teams"><div className="project-panel-title"><FiUsers /><h3>{ui.teams}</h3></div>{teams.map((team) => <article key={team.id}><strong>{teamName(team)}</strong><span>{team.team_code || team.teamCode}</span></article>)}</section>
    </div>

    <section className="project-panel project-execution-schools">
      <div className="project-section-heading"><div><p>{ui.eyebrow}</p><h3>{ui.schools}</h3></div></div>
      <form className="project-execution-filters" onSubmit={(event) => { event.preventDefault(); setSelected([]); setAppliedFilters({ limit: 100, q: filters.q, areaId: filters.areaId || undefined, stage: filters.stage, teamId: filters.teamId || undefined, cityCode: filters.cityCode.trim().toLowerCase() || undefined }); }}>
        <input aria-label={ui.search} placeholder={ui.search} value={filters.q} onChange={(event) => setFilters({ ...filters, q: event.target.value })} />
        <input aria-label={ui.city} placeholder={ui.city} value={filters.cityCode} onChange={(event) => setFilters({ ...filters, cityCode: event.target.value })} />
        <select aria-label={ui.allAreas} value={filters.areaId} onChange={(event) => setFilters({ ...filters, areaId: event.target.value })}><option value="">{ui.allAreas}</option>{(data?.areas || []).map((area) => <option key={area.id} value={area.id}>{area.name}</option>)}</select>
        <select aria-label={ui.stage} value={filters.stage} onChange={(event) => setFilters({ ...filters, stage: event.target.value })}><option value="">{ui.allStages}</option>{PROJECT_STAGES.map((stage) => <option key={stage} value={stage}>{localizedLabel(STAGE_LABELS, stage, lang)}</option>)}</select>
        <select aria-label={ui.team} value={filters.teamId} onChange={(event) => setFilters({ ...filters, teamId: event.target.value })}><option value="">{ui.allTeams}</option>{teams.map((team) => <option key={team.id} value={team.id}>{teamName(team)}</option>)}</select>
        <button type="submit">{ui.apply}</button>
      </form>
      <div className="project-execution-assignment"><select aria-label={ui.team} value={assignmentTeamId} onChange={(event) => setAssignmentTeamId(event.target.value)}><option value="">{ui.noTeam}</option>{teams.map((team) => <option key={team.id} value={team.id}>{teamName(team)}</option>)}</select><label>{lang === 'ar' ? 'موعد تركيب المدارس المحددة' : 'Installation date for selected schools'}<input type="date" required value={scheduledDate} onChange={(event) => setScheduledDate(event.target.value)} /></label><button disabled={busy || !selected.length} type="button" onClick={assign}><FiUsers /> {ui.assignSelected} ({number(selected.length, lang)})</button></div>
      {sites.length ? <>
        <div className="project-table-wrap project-execution-desktop-table"><table className="project-plan-table"><thead><tr><th>{ui.select}</th><th>{ui.school}</th><th>{ui.area}</th><th>{ui.stage}</th><th>{ui.team}</th><th>{ui.devices}</th><th>{ui.details}</th></tr></thead><tbody>{sites.map((site) => { const stage = site.execution?.stage || 'unassigned'; const team = teamById.get(executionTeamId(site)); return <tr key={site.id}><td>{['unassigned', 'assigned'].includes(stage) ? <input aria-label={`${ui.select} ${siteName(site)}`} checked={selected.includes(Number(site.id))} type="checkbox" onChange={(event) => toggle(site, event.target.checked)} /> : '—'}</td><td><strong>{siteName(site)}</strong><small>{site.site_code || site.school_code}</small><small>{cityLabel(site, lang)}</small>{site.educationOffice ? <small>{site.educationOffice}</small> : null}</td><td>{site.area?.name || site.area_name || '—'}</td><td><span className={`project-execution-stage project-execution-stage-${stage}`}>{localizedLabel(STAGE_LABELS, stage, lang)}</span></td><td>{teamName(team) || ui.noTeam}</td><td>{deviceCount(site)}</td><td><Link className="project-row-link" to={detailsPath(site)}>{ui.details}</Link></td></tr>; })}</tbody></table></div>
        <div className="project-execution-mobile-list">{sites.map((site) => { const stage = site.execution?.stage || 'unassigned'; const team = teamById.get(executionTeamId(site)); return <article className="project-execution-school-card" key={site.id}><header><div><small>{site.site_code || site.school_code}</small><strong>{siteName(site)}</strong><small>{cityLabel(site, lang)}</small>{site.educationOffice ? <small>{site.educationOffice}</small> : null}</div><span className={`project-execution-stage project-execution-stage-${stage}`}>{localizedLabel(STAGE_LABELS, stage, lang)}</span></header><dl><div><dt>{ui.area}</dt><dd>{site.area?.name || site.area_name || '—'}</dd></div><div><dt>{ui.team}</dt><dd>{teamName(team) || ui.noTeam}</dd></div><div><dt>{ui.devices}</dt><dd>{deviceCount(site)}</dd></div></dl><footer>{['unassigned', 'assigned'].includes(stage) ? <label><input aria-label={`${ui.select} ${siteName(site)}`} checked={selected.includes(Number(site.id))} type="checkbox" onChange={(event) => toggle(site, event.target.checked)} /> {ui.select}</label> : <span>{ui.alreadyAssigned}</span>}<Link to={detailsPath(site)}>{ui.details}</Link></footer></article>; })}</div>
      </> : <p className="project-muted">{ui.noSchools}</p>}
    </section>
  </section>;
}
