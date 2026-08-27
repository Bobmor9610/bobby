import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { FiCheckCircle, FiRefreshCw, FiTruck, FiUploadCloud, FiUsers } from 'react-icons/fi';
import coreRepository from '../repositories/coreRepository';

const STAGES = ['unassigned', 'assigned', 'delivered', 'installed', 'inspected', 'closed'];
const NEXT_STAGE = { assigned: 'delivered', delivered: 'installed', installed: 'inspected', inspected: 'closed' };

const copy = {
  ar: {
    title: 'لوحة تحكم تنفيذ المدارس', eyebrow: 'التنفيذ الحقيقي', hint: 'التوزيع والتسليم والتركيب والفحص والإغلاق محسوبة من السجل التنفيذي المحفوظ فقط.',
    loading: 'جارٍ تحميل دورة التنفيذ...', failed: 'تعذر تحميل دورة التنفيذ.', retry: 'إعادة المحاولة', completion: 'نسبة الإغلاق',
    unassigned: 'غير موزع', assigned: 'موزع', delivered: 'تم التسليم', installed: 'تم التركيب', inspected: 'تم الفحص', closed: 'مغلق',
    teams: 'فرق المشروع', createTeam: 'إنشاء فريق', teamCode: 'كود الفريق', teamName: 'اسم الفريق', area: 'المنطقة', save: 'حفظ الفريق',
    schools: 'المدارس والتنفيذ', search: 'ابحث باسم أو كود المدرسة', allStages: 'كل المراحل', allTeams: 'كل الفرق', apply: 'تطبيق المرشحات',
    select: 'تحديد', school: 'المدرسة', stage: 'المرحلة', team: 'الفريق', action: 'الإجراء', noTeam: 'بدون فريق', assignSelected: 'توزيع المحدد',
    next: 'نقل إلى', evidence: 'دليل المرحلة', publicNote: 'ملاحظة تظهر للعميل', internalNote: 'ملاحظة داخلية', clientVisible: 'إظهار الدليل للعميل',
    submitStage: 'حفظ المرحلة والدليل', chooseFiles: 'اختر 1 إلى 5 ملفات (صور أو PDF)', noSchools: 'لا توجد مدارس مطابقة.', saved: 'تم حفظ التغيير.', requiredTeam: 'اختر فريقًا ومدرسة واحدة على الأقل.', requiredEvidence: 'أرفق دليلًا واحدًا على الأقل.', members: 'أعضاء الفريق الفنيون',
  },
  en: {
    title: 'School execution control', eyebrow: 'Real execution', hint: 'Assignment, delivery, installation, inspection, and closure are calculated only from persisted execution records.',
    loading: 'Loading execution lifecycle...', failed: 'Could not load execution lifecycle.', retry: 'Retry', completion: 'Closure rate',
    unassigned: 'Unassigned', assigned: 'Assigned', delivered: 'Delivered', installed: 'Installed', inspected: 'Inspected', closed: 'Closed',
    teams: 'Project teams', createTeam: 'Create team', teamCode: 'Team code', teamName: 'Team name', area: 'Area', save: 'Save team',
    schools: 'Schools and execution', search: 'Search school name or code', allStages: 'All stages', allTeams: 'All teams', apply: 'Apply filters',
    select: 'Select', school: 'School', stage: 'Stage', team: 'Team', action: 'Action', noTeam: 'No team', assignSelected: 'Assign selected',
    next: 'Move to', evidence: 'Stage evidence', publicNote: 'Customer-visible note', internalNote: 'Internal note', clientVisible: 'Show evidence to customer',
    submitStage: 'Save stage and evidence', chooseFiles: 'Choose 1 to 5 image or PDF files', noSchools: 'No matching schools.', saved: 'Change saved.', requiredTeam: 'Select a team and at least one school.', requiredEvidence: 'Attach at least one evidence file.', members: 'Technician team members',
  },
};

const number = (value, lang) => new Intl.NumberFormat(lang === 'ar' ? 'ar-SA' : 'en-US').format(Number(value || 0));
const siteName = (site) => site.school_name || site.schoolName || site.name || site.school_code || site.id;
const teamName = (team) => team ? (team.name || team.team_name || team.team_code || team.id) : '';

export default function ProjectExecutionPanel({ projectId, lang = 'en' }) {
  const ui = copy[lang] || copy.en;
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [filters, setFilters] = useState({ q: '', stage: '', teamId: '' });
  const [appliedFilters, setAppliedFilters] = useState({ limit: 100 });
  const [selected, setSelected] = useState([]);
  const [assignmentTeamId, setAssignmentTeamId] = useState('');
  const [teamForm, setTeamForm] = useState({ teamCode: '', name: '', projectAreaId: '', memberUserIds: [] });
  const [transition, setTransition] = useState(null);
  const [files, setFiles] = useState([]);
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
    if (!assignmentTeamId || !selected.length) { setError(ui.requiredTeam); return; }
    const assignments = sites.filter((site) => selected.includes(Number(site.id))).map((site) => ({ siteId: Number(site.id), expectedVersion: Number(site.execution?.version || 0) }));
    const ok = await mutate(() => coreRepository.projects.assignExecutionSites(projectId, { teamId: Number(assignmentTeamId), assignments }));
    if (ok) setSelected([]);
  };

  const submitTransition = async (event) => {
    event.preventDefault();
    if (!files.length) { setError(ui.requiredEvidence); return; }
    const ok = await mutate(() => coreRepository.projects.transitionExecutionSite(projectId, {
      siteId: Number(transition.site.id), expectedVersion: Number(transition.site.execution.version), nextStage: transition.nextStage,
      publicNote: transition.publicNote, internalNote: transition.internalNote, visibility: transition.clientVisible ? 'client' : 'internal',
      evidenceKind: transition.nextStage === 'closed' ? 'closure_document' : transition.nextStage === 'inspected' ? 'inspection_report' : 'stage_proof', evidence: files,
    }));
    if (ok) { setTransition(null); setFiles([]); }
  };

  if (loading && !data) return <section className="project-panel project-execution" role="status">{ui.loading}</section>;
  if (error && !data) return <section className="project-panel project-execution"><p role="alert">{error}</p><button type="button" onClick={load}><FiRefreshCw /> {ui.retry}</button></section>;
  const summary = data?.summary || {};

  return (
    <section className="project-execution" dir={lang === 'ar' ? 'rtl' : 'ltr'}>
      <header className="project-panel project-execution-header">
        <div><p>{ui.eyebrow}</p><h2>{ui.title}</h2><span>{ui.hint}</span></div>
        <div className="project-execution-rate"><strong>{number(summary.completionPercentage, lang)}%</strong><span>{ui.completion}</span></div>
      </header>
      <div className="project-execution-kpis">
        {STAGES.map((stage) => <article className="project-panel" key={stage}><span>{ui[stage]}</span><strong>{number(summary[stage], lang)}</strong></article>)}
      </div>
      {error ? <p className="project-form-error" role="alert">{error}</p> : null}
      {message ? <p className="project-execution-message" role="status"><FiCheckCircle /> {message}</p> : null}

      <div className="project-execution-layout">
        <form className="project-panel project-execution-team-form" onSubmit={createTeam}>
          <div className="project-panel-title"><FiUsers /><h3>{ui.createTeam}</h3></div>
          <label><span>{ui.teamCode}</span><input required value={teamForm.teamCode} onChange={(e) => setTeamForm({ ...teamForm, teamCode: e.target.value })} /></label>
          <label><span>{ui.teamName}</span><input required value={teamForm.name} onChange={(e) => setTeamForm({ ...teamForm, name: e.target.value })} /></label>
          <label><span>{ui.area}</span><select value={teamForm.projectAreaId} onChange={(e) => setTeamForm({ ...teamForm, projectAreaId: e.target.value })}><option value="">—</option>{(data?.areas || []).map((area) => <option key={area.id} value={area.id}>{area.name}</option>)}</select></label>
          <label><span>{ui.members}</span><select multiple value={teamForm.memberUserIds.map(String)} onChange={(e) => setTeamForm({ ...teamForm, memberUserIds: Array.from(e.target.selectedOptions, (option) => Number(option.value)) })}>{(data?.eligibleTechnicians || []).map((technician) => <option key={technician.id} value={technician.id}>{technician.name} — {technician.email}</option>)}</select></label>
          <button disabled={busy} type="submit">{ui.save}</button>
        </form>
        <section className="project-panel project-execution-teams">
          <div className="project-panel-title"><FiUsers /><h3>{ui.teams}</h3></div>
          {teams.map((team) => <article key={team.id}><strong>{teamName(team)}</strong><span>{team.team_code || team.teamCode}</span></article>)}
        </section>
      </div>

      <section className="project-panel project-execution-schools">
        <div className="project-section-heading"><div><p>{ui.eyebrow}</p><h3>{ui.schools}</h3></div></div>
        <form className="project-execution-filters" onSubmit={(event) => { event.preventDefault(); setAppliedFilters({ limit: 100, q: filters.q, stage: filters.stage, teamId: filters.teamId || undefined }); }}>
          <input aria-label={ui.search} placeholder={ui.search} value={filters.q} onChange={(e) => setFilters({ ...filters, q: e.target.value })} />
          <select aria-label={ui.stage} value={filters.stage} onChange={(e) => setFilters({ ...filters, stage: e.target.value })}><option value="">{ui.allStages}</option>{STAGES.map((stage) => <option key={stage} value={stage}>{ui[stage]}</option>)}</select>
          <select aria-label={ui.team} value={filters.teamId} onChange={(e) => setFilters({ ...filters, teamId: e.target.value })}><option value="">{ui.allTeams}</option>{teams.map((team) => <option key={team.id} value={team.id}>{teamName(team)}</option>)}</select>
          <button type="submit">{ui.apply}</button>
        </form>
        <div className="project-execution-assignment">
          <select aria-label={ui.team} value={assignmentTeamId} onChange={(e) => setAssignmentTeamId(e.target.value)}><option value="">{ui.noTeam}</option>{teams.map((team) => <option key={team.id} value={team.id}>{teamName(team)}</option>)}</select>
          <button disabled={busy || !selected.length} type="button" onClick={assign}><FiUsers /> {ui.assignSelected} ({number(selected.length, lang)})</button>
        </div>
        {sites.length ? <div className="project-table-wrap"><table className="project-plan-table"><thead><tr><th>{ui.select}</th><th>{ui.school}</th><th>{ui.area}</th><th>{ui.stage}</th><th>{ui.team}</th><th>{ui.action}</th></tr></thead><tbody>
          {sites.map((site) => { const stage = site.execution?.stage || 'unassigned'; const nextStage = NEXT_STAGE[stage]; return <tr key={site.id}>
            <td><input aria-label={`${ui.select} ${siteName(site)}`} type="checkbox" checked={selected.includes(Number(site.id))} onChange={(e) => setSelected((current) => e.target.checked ? [...current, Number(site.id)] : current.filter((id) => id !== Number(site.id)))} /></td>
            <td><strong>{siteName(site)}</strong><small>{site.school_code || site.schoolCode}</small></td><td>{site.area?.name || site.area_name || '—'}</td><td><span className={`project-execution-stage project-execution-stage-${stage}`}>{ui[stage]}</span></td><td>{teamName(teamById.get(Number(site.execution?.team_id || site.execution?.teamId))) || ui.noTeam}</td>
            <td>{nextStage ? <button disabled={busy} type="button" onClick={() => { setFiles([]); setTransition({ site, nextStage, publicNote: '', internalNote: '', clientVisible: true }); }}><FiTruck /> {ui.next} {ui[nextStage]}</button> : <FiCheckCircle />}</td>
          </tr>; })}
        </tbody></table></div> : <p className="project-muted">{ui.noSchools}</p>}
      </section>

      {transition ? <form className="project-panel project-execution-transition" onSubmit={submitTransition}>
        <div className="project-section-heading"><div><p>{siteName(transition.site)}</p><h3>{ui.next} {ui[transition.nextStage]}</h3></div><button type="button" onClick={() => setTransition(null)}>×</button></div>
        <label><span>{ui.publicNote}</span><textarea maxLength="2000" value={transition.publicNote} onChange={(e) => setTransition({ ...transition, publicNote: e.target.value })} /></label>
        <label><span>{ui.internalNote}</span><textarea maxLength="4000" value={transition.internalNote} onChange={(e) => setTransition({ ...transition, internalNote: e.target.value })} /></label>
        <label className="project-execution-file"><span><FiUploadCloud /> {ui.chooseFiles}</span><input accept="image/jpeg,image/png,image/webp,application/pdf" multiple required type="file" onChange={(e) => setFiles(Array.from(e.target.files || []).slice(0, 5))} /></label>
        <label className="project-execution-check"><input checked={transition.clientVisible} type="checkbox" onChange={(e) => setTransition({ ...transition, clientVisible: e.target.checked })} /> {ui.clientVisible}</label>
        <button disabled={busy} type="submit">{ui.submitStage}</button>
      </form> : null}
    </section>
  );
}
