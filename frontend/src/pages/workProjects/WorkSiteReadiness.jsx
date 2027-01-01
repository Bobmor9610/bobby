import React, { useState } from 'react';
import { READINESS_LABELS, READINESS_STATE_LABELS, workProjectsApi } from '../../services/workProjectsApi';
import { riyadhTime } from './labels';
import ReasonDialog from './ReasonDialog';
import useWorkCommand from './useWorkCommand';
import './workProjects.css';

const STATE_TONES = Object.freeze({ not_checked: 'is-muted', ok: 'is-ok', missing: 'is-bad', n_a: 'is-info' });
const SET_STATES = ['ok', 'missing', 'n_a'];
const DERIVED_NOTES = Object.freeze({ ac_delivered: 'يُحسب من التوريد', no_blocking_issue: 'يُحسب من العوائق' });

const labels = (keys) => keys.map((key) => READINESS_LABELS[key] || key).join('، ');

// The eight conditions of one site (design §12.2). The server decides what is ready.
export default function WorkSiteReadiness({ projectId, site, readiness, canOverride, readOnly = false, onChanged }) {
  const [asking, setAsking] = useState(false);
  const { busy, error, run, clearError } = useWorkCommand(onChanged);
  const { conditions = [], ready, missing = [], unchecked = [], override } = readiness;

  const set = (key, state) => run({
    key: 'readiness',
    intent: [site.id, key, state],
    body: () => ({ [key]: state }),
    call: (values, options) => workProjectsApi.setReadiness(projectId, [site.id], values, '', options),
  });

  const setOverride = async (reason) => {
    const done = await run({
      key: 'override',
      intent: [site.id, reason],
      body: () => reason,
      call: (value, options) => workProjectsApi.setReadinessOverride(site.id, value, options),
    });
    if (done) setAsking(false);
  };

  return (
    <section className="panel work-readiness">
      <h3>الجاهزية</h3>
      <div className="work-readiness-summary">
        {ready ? <span>جاهز</span> : null}
        {!ready && missing.length ? <div>ينقصه: {labels(missing)}</div> : null}
        {!ready && unchecked.length ? <div>لم يُفحص: {labels(unchecked)}</div> : null}
      </div>
      {override ? (
        <p className="work-notice">
          تجاوز: {override.reason}
          <span> · {override.byName} · <span dir="ltr">{riyadhTime(override.at)}</span></span>
        </p>
      ) : null}
      <ul>
        {conditions.map(({ key, state, source, mandatory, note }) => (
          <li key={key}>
            <b>{READINESS_LABELS[key] || key}</b>
            <span className={`work-pill ${STATE_TONES[state] || ''}`}>{READINESS_STATE_LABELS[state] || state}</span>
            {mandatory ? <small className="work-muted">إلزامي</small> : null}
            {note ? <small className="work-muted">{note}</small> : null}
            {source === 'derived' ? <small className="work-muted">{DERIVED_NOTES[key]}</small> : null}
            {source !== 'derived' && !readOnly ? (
              <div aria-label={READINESS_LABELS[key]} className="work-actions" role="group">
                {SET_STATES.map((value) => (
                  <button aria-pressed={state === value} className="btn-light" disabled={busy} key={value} onClick={() => set(key, value)} type="button">
                    {READINESS_STATE_LABELS[value]}
                  </button>
                ))}
              </div>
            ) : null}
          </li>
        ))}
      </ul>
      {error && !asking ? <p className="work-error" role="alert">{error}</p> : null}
      {canOverride && !readOnly && !asking ? (
        <div className="work-actions">
          <button className="btn-light" disabled={busy} onClick={() => { clearError(); setAsking(true); }} type="button">تجاوز بسبب</button>
          {override ? <button className="btn-light" disabled={busy} onClick={() => setOverride(null)} type="button">إلغاء التجاوز</button> : null}
        </div>
      ) : null}
      {asking && !readOnly ? (
        <ReasonDialog
          busy={busy}
          error={error}
          intro={<p>يُعد الموقع جاهزاً رغم الشروط الناقصة، حتى تلغي التجاوز.</p>}
          onClose={() => { clearError(); setAsking(false); }}
          onConfirm={setOverride}
          title="تجاوز الجاهزية"
        />
      ) : null}
    </section>
  );
}
