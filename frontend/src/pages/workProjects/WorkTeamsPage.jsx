import React, { useCallback, useEffect, useState } from 'react';
import { workProjectsApi, workProjectsErrorMessage } from '../../services/workProjectsApi';
import { CAPACITY_PROBLEM, capacityOf } from './labels';
import ReasonDialog, { closeOnEscape } from './ReasonDialog';
import useWorkCommand from './useWorkCommand';
import './workProjects.css';

// An empty field means the default of the equipment type; only changed codes are sent.
function CapacityForm({ team, equipmentTypes, busy, onSave, onClose }) {
  const [start] = useState(() => Object.fromEntries(team.capacities
    .map(({ code, dailyCapacity, isOverride }) => [code, isOverride ? String(dailyCapacity) : ''])));
  const [values, setValues] = useState(start);
  const [problem, setProblem] = useState('');
  const changed = Object.keys(values).filter((code) => values[code].trim() !== start[code]);

  const submit = (event) => {
    event.preventDefault();
    const capacities = {};
    for (const code of changed) {
      const value = values[code].trim() ? capacityOf(values[code]) : null;
      if (value === undefined) { setProblem(CAPACITY_PROBLEM); return; }
      capacities[code] = value;
    }
    setProblem('');
    onSave(capacities);
  };

  return (
    <form className="work-capacity-form" noValidate onKeyDown={closeOnEscape(onClose, busy)} onSubmit={submit}>
      <p className="work-muted">اترك الحقل فارغاً لاستخدام السعة الافتراضية.</p>
      <div className="work-form-row">
        {team.capacities.map(({ code, labelAr }, index) => {
          const standard = equipmentTypes.find((type) => type.code === code)?.defaultDailyCapacity;
          return (
            <label className="work-file" key={code}>
              {labelAr}
              <input
                autoFocus={index === 0}
                inputMode="numeric"
                name={`capacity-${code}`}
                onChange={(event) => setValues({ ...values, [code]: event.target.value })}
                placeholder={standard ? `افتراضي: ${standard}` : 'افتراضي'}
                value={values[code]}
              />
            </label>
          );
        })}
      </div>
      {problem ? <p className="work-error" role="alert">{problem}</p> : null}
      <div className="work-actions">
        <button className="btn-primary" disabled={busy || !changed.length} type="submit">حفظ</button>
        <button className="btn-light" disabled={busy} onClick={onClose} type="button">رجوع</button>
      </div>
    </form>
  );
}

function TeamCard({ team, equipmentTypes, readOnly, onChanged }) {
  // null, 'capacity' or 'deactivate'.
  const [panel, setPanel] = useState(null);
  const { busy, error, run, clearError } = useWorkCommand(onChanged);
  const open = (next) => { clearError(); setPanel(next); };

  // A conflict also closes the panel: it was filled from the team as it was.
  const send = async (intent, body, call) => {
    const done = await run({ key: 'team', intent: [team.version, ...intent], body: () => ({ expectedVersion: team.version, ...body }), call });
    if (done) setPanel(null);
  };
  const setCapacities = (capacities) => send(['capacities', capacities], { capacities },
    (body, options) => workProjectsApi.updateTeam(team.id, body, options));
  const setActive = (active, reason) => send(['active', active, reason], { active, reason },
    (body, options) => workProjectsApi.setTeamActive(team.id, body, options));

  return (
    <section className="panel work-team">
      <div className="work-title-row">
        <h3>
          فريق {team.managerName}
          {team.active ? null : <span className="work-pill is-muted">غير نشط</span>}
        </h3>
        {team.managerPhone ? <a dir="ltr" href={`tel:${team.managerPhone}`}>{team.managerPhone}</a> : null}
      </div>
      {!team.active && team.deactivateReason ? <p className="work-muted">سبب التعطيل: {team.deactivateReason}</p> : null}
      {team.members.length
        ? <ul className="work-members">{team.members.map((member) => <li key={member.id}>{member.name}</li>)}</ul>
        : <p className="work-muted">لا يوجد فنيون مسجلون لهذا المدير</p>}
      <dl className="work-capacities">
        {team.capacities.map(({ code, labelAr, dailyCapacity, isOverride }) => (
          <div key={code}>
            <dt>{labelAr}</dt>
            <dd>{dailyCapacity} ({isOverride ? 'مخصص' : 'افتراضي'})</dd>
          </div>
        ))}
      </dl>
      {team.otherProjects.length
        ? <p className="work-notice">يعمل أيضاً في: {team.otherProjects.map((project) => project.name).join('، ')}</p>
        : null}
      {error && panel !== 'deactivate' ? <p className="work-error" role="alert">{error}</p> : null}
      {!readOnly && !panel ? (
        <div className="work-actions">
          <button className="btn-light" disabled={busy} onClick={() => open('capacity')} type="button">تعديل السعة</button>
          {team.active
            ? <button className="btn-light" disabled={busy} onClick={() => open('deactivate')} type="button">تعطيل</button>
            : <button className="btn-light" disabled={busy} onClick={() => setActive(true)} type="button">إعادة التفعيل</button>}
        </div>
      ) : null}
      {!readOnly && panel === 'capacity' ? (
        <CapacityForm busy={busy} equipmentTypes={equipmentTypes} onClose={() => open(null)} onSave={setCapacities} team={team} />
      ) : null}
      {!readOnly && panel === 'deactivate' ? (
        <ReasonDialog
          busy={busy}
          error={error}
          onClose={() => open(null)}
          onConfirm={(reason) => setActive(false, reason)}
          title={`تعطيل فريق ${team.managerName}`}
        />
      ) : null}
    </section>
  );
}

function AddTeam({ projectId, onChanged, onClose }) {
  const [managers, setManagers] = useState(null);
  const [loadError, setLoadError] = useState('');
  const [chosen, setChosen] = useState('');
  const { busy, error, run } = useWorkCommand(onChanged);

  useEffect(() => {
    let active = true;
    workProjectsApi.teamCandidates(projectId)
      .then((result) => { if (active) setManagers(result.managers || []); })
      .catch((failure) => { if (active) setLoadError(workProjectsErrorMessage(failure)); });
    return () => { active = false; };
  }, [projectId]);

  const submit = async (event) => {
    event.preventDefault();
    const managerTechnicianId = Number(chosen);
    const done = await run({
      key: 'add',
      intent: [managerTechnicianId],
      body: () => ({ managerTechnicianId }),
      call: (body, options) => workProjectsApi.addTeam(projectId, body, options),
    });
    if (done?.result) onClose();
  };

  return (
    <form className="panel work-capacity-form" onKeyDown={closeOnEscape(onClose, busy)} onSubmit={submit}>
      <label className="work-file">
        مدير الفنيين
        <select autoFocus disabled={!managers} name="managerTechnicianId" onChange={(event) => setChosen(event.target.value)} value={chosen}>
          <option value="">{managers ? 'اختر المدير' : 'جارٍ التحميل...'}</option>
          {(managers || []).map(({ technicianId, name, zone, memberCount, inProject }) => (
            <option disabled={inProject} key={technicianId} value={technicianId}>
              {[name, zone, `${memberCount} فني`, inProject ? 'مضاف' : ''].filter(Boolean).join(' · ')}
            </option>
          ))}
        </select>
      </label>
      {loadError || error ? <p className="work-error" role="alert">{loadError || error}</p> : null}
      <div className="work-actions">
        <button className="btn-primary" disabled={busy || !chosen} type="submit">إضافة</button>
        <button className="btn-light" disabled={busy} onClick={onClose} type="button">رجوع</button>
      </div>
    </form>
  );
}

// The technician-manager teams of a project (design §6). Members are read live, never copied.
export default function WorkTeamsPage({ project, equipmentTypes }) {
  const [teams, setTeams] = useState(null);
  const [error, setError] = useState('');
  const [adding, setAdding] = useState(false);
  const readOnly = project.status !== 'active';

  const load = useCallback(async () => {
    try {
      const result = await workProjectsApi.listTeams(project.id);
      setTeams(result.teams || []);
      setError('');
    } catch (failure) {
      setError(workProjectsErrorMessage(failure));
    }
  }, [project.id]);

  useEffect(() => { load(); }, [load]);

  // One list, so a card keeps its state when it moves to the inactive end.
  const ordered = [...(teams || [])].sort((a, b) => Number(b.active) - Number(a.active));

  return (
    <div className="work-sites">
      <header className="panel work-title-row">
        <h2>الفرق</h2>
        {!readOnly && !adding ? <button className="btn-primary" onClick={() => setAdding(true)} type="button">إضافة فريق</button> : null}
      </header>
      {adding && !readOnly ? <AddTeam onChanged={load} onClose={() => setAdding(false)} projectId={project.id} /> : null}
      {error ? <p className="work-error" role="alert">{error}</p> : null}
      {!teams && !error ? <p className="work-muted" role="status">جارٍ التحميل...</p> : null}
      {teams && !teams.length ? <p className="work-muted">لا توجد فرق بعد.</p> : null}
      {ordered.map((team) => (
        <TeamCard equipmentTypes={equipmentTypes} key={team.id} onChanged={load} readOnly={readOnly} team={team} />
      ))}
    </div>
  );
}
