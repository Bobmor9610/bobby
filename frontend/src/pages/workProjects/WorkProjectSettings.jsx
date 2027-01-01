import React, { useState } from 'react';
import { READINESS_LABELS, workProjectsApi } from '../../services/workProjectsApi';
import { CAPACITY_PROBLEM, capacityOf } from './labels';
import { closeOnEscape } from './ReasonDialog';
import useWorkCommand from './useWorkCommand';
import './workProjects.css';

const DERIVED = ['ac_delivered', 'no_blocking_issue'];
const NO_EDITS = Object.freeze({ mandatory: {}, capacities: {} });
export const EMPTY_MANDATORY_WARNING = 'بدون شروط إلزامية ستصبح كل المواقع المفتوحة "جاهز" فوراً. هل أنت متأكد؟';

// The mandatory readiness conditions and the default daily capacities of one project (design §12.2).
// Only the edits are held, so a reloaded project shows through wherever nothing was typed.
export default function WorkProjectSettings({ project, equipmentTypes, onProjectChanged }) {
  const [edits, setEdits] = useState(NO_EDITS);
  const [problem, setProblem] = useState('');
  const [saved, setSaved] = useState(false);
  const [confirmEmpty, setConfirmEmpty] = useState(null);
  const { busy, error, run, clearError } = useWorkCommand(onProjectChanged);
  const readOnly = project.status !== 'active';

  const current = project.readinessMandatory || [];
  const isMandatory = (key) => edits.mandatory[key] ?? current.includes(key);
  const capacityText = (type) => edits.capacities[type.code] ?? String(type.defaultDailyCapacity);

  const keys = Object.keys(READINESS_LABELS);
  const mandatory = keys.filter(isMandatory);
  const mandatoryChanged = keys.some((key) => isMandatory(key) !== current.includes(key));
  const changedTypes = equipmentTypes.filter((type) => capacityText(type).trim() !== String(type.defaultDailyCapacity));

  const edit = (group, key, value) => {
    setProblem('');
    setSaved(false);
    setConfirmEmpty(null);
    clearError();
    setEdits((previous) => ({ ...previous, [group]: { ...previous[group], [key]: value } }));
  };

  // With no mandatory condition every open site counts as ready, so that save is confirmed first.
  const save = (event) => {
    event.preventDefault();
    const capacities = {};
    for (const type of changedTypes) {
      const value = capacityOf(capacityText(type));
      if (value === undefined) { setProblem(CAPACITY_PROBLEM); return; }
      capacities[type.code] = value;
    }
    setProblem('');
    setSaved(false);
    if (mandatoryChanged && !mandatory.length) { setConfirmEmpty(capacities); return; }
    commit(capacities);
  };

  const commit = async (capacities) => {
    setConfirmEmpty(null);
    const changes = {
      ...(mandatoryChanged ? { readinessMandatory: mandatory } : {}),
      ...(changedTypes.length ? { capacities } : {}),
    };
    const done = await run({
      key: 'settings',
      intent: [project.version, changes],
      body: () => ({ expectedVersion: project.version, ...changes }),
      call: (body, options) => workProjectsApi.updateSettings(project.id, body, options),
    });
    // After a conflict the edits go too: they were made against the old settings.
    if (done) setEdits(NO_EDITS);
    if (done?.result) setSaved(true);
  };

  return (
    <form className="work-sites" noValidate onSubmit={save}>
      <header className="panel work-title-row"><h2>الإعدادات</h2></header>
      <section className="panel">
        <fieldset className="work-fieldset">
          <legend>الشروط الإلزامية للجاهزية</legend>
          {keys.map((key) => (
            <label className="work-check" key={key}>
              <input
                checked={isMandatory(key)}
                disabled={readOnly || busy}
                name={key}
                onChange={(event) => edit('mandatory', key, event.target.checked)}
                type="checkbox"
              />
              {READINESS_LABELS[key]}{DERIVED.includes(key) ? ' (يُحسب تلقائياً)' : ''}
            </label>
          ))}
        </fieldset>
      </section>
      <section className="panel">
        <fieldset className="work-fieldset">
          <legend>السعة اليومية الافتراضية (وحدة في اليوم لكل فريق)</legend>
          <div className="work-form-row">
            {equipmentTypes.map((type) => (
              <label className="work-file" key={type.code}>
                {type.labelAr}
                <input
                  disabled={readOnly || busy}
                  inputMode="numeric"
                  name={`capacity-${type.code}`}
                  onChange={(event) => edit('capacities', type.code, event.target.value)}
                  value={capacityText(type)}
                />
              </label>
            ))}
          </div>
        </fieldset>
      </section>
      {problem || error ? <p className="work-error" role="alert">{problem || error}</p> : null}
      {saved ? <p className="work-notice" role="status">تم الحفظ.</p> : null}
      {confirmEmpty ? (
        <div aria-label="تأكيد الحفظ بدون شروط إلزامية" className="panel work-dialog"
          onKeyDown={closeOnEscape(() => setConfirmEmpty(null), busy)} role="alertdialog">
          <p>{EMPTY_MANDATORY_WARNING}</p>
          <div className="work-actions">
            <button autoFocus className="btn-primary" disabled={busy} onClick={() => commit(confirmEmpty)} type="button">نعم، احفظ</button>
            <button className="btn-light" disabled={busy} onClick={() => setConfirmEmpty(null)} type="button">رجوع</button>
          </div>
        </div>
      ) : null}
      {readOnly ? null : (
        <div className="work-actions">
          <button className="btn-primary" disabled={busy || !(mandatoryChanged || changedTypes.length)} type="submit">حفظ</button>
        </div>
      )}
    </form>
  );
}
