import React from 'react';
import { technicianCoverageOptions } from '../../../utils/technicianCoverage';
import { normalizeTeamCapacityValue, technicianStatusOptions } from '../../../utils/operations/workspace';

export default function TeamForm({
  creating,
  editingId,
  form,
  lang,
  onCancel,
  onChange,
  onSubmit,
  onToggleCoverage,
  onUpdateCapacity,
  t,
}) {
  const field = (key, value) => onChange((current) => ({ ...current, [key]: value }));
  const coverageKeys = Array.isArray(form.coverageKeys) ? form.coverageKeys : [];
  const availabilityByCoverage = form.availabilityByCoverage || {};

  return (
    <form className="ops-team-form" onSubmit={onSubmit}>
      <div className="panel-header">
        <h3>{editingId ? t.editingTeam : t.createTeam}</h3>
        {editingId ? (
          <button className="btn-light" type="button" onClick={onCancel}>
            {t.cancelEdit}
          </button>
        ) : null}
      </div>
      <div className="ops-team-form-grid">
        <input className="input" placeholder={t.firstName} value={form.firstName} onChange={(e) => field('firstName', e.target.value)} />
        <input className="input" placeholder={t.lastName} value={form.lastName} onChange={(e) => field('lastName', e.target.value)} />
        <input className="input" placeholder={t.email} value={form.email} onChange={(e) => field('email', e.target.value)} />
        <input className="input" placeholder={t.phone} value={form.phone} onChange={(e) => field('phone', e.target.value)} />
        <input autoComplete="new-password" className="input" name="technician-password" placeholder={t.password} type="password" value={form.password} onChange={(e) => field('password', e.target.value)} />
        <input className="input" placeholder="KH-G or I-R,J-R,H-R" value={form.excelTechnicianCode} onChange={(e) => field('excelTechnicianCode', e.target.value.toUpperCase())} />
        <select className="input" value={form.status} onChange={(e) => field('status', e.target.value)}>
          {technicianStatusOptions.map((item) => (
            <option key={item.value} value={item.value}>
              {lang === 'ar' ? item.ar : item.en}
            </option>
          ))}
        </select>
      </div>
      <p className="muted">{t.excelTechnicianCodeHint}</p>
      <p className="muted">{editingId ? t.passwordEditHint : t.coverageHelp}</p>
      <div className="ops-coverage-grid">
        {technicianCoverageOptions.map((item) => {
          const checked = coverageKeys.includes(item.key);
          return (
            <label className={`ops-coverage-option${checked ? ' active' : ''}`} key={item.key}>
              <input checked={checked} onChange={() => onToggleCoverage(item.key)} type="checkbox" />
              <span>{lang === 'ar' ? item.ar : item.en}</span>
            </label>
          );
        })}
      </div>
      <p className="muted">{t.teamCapacityHint}</p>
      {coverageKeys.length ? (
        <div className="ops-team-capacity-grid">
          {coverageKeys.map((coverageKey) => {
            const option = technicianCoverageOptions.find((item) => item.key === coverageKey);
            const entry = availabilityByCoverage[coverageKey] || {
              isAvailable: String(form.status || 'available') === 'available',
              dailyAcCapacity: 0,
            };
            return (
              <section className="ops-team-capacity-row" key={coverageKey}>
                <strong>{lang === 'ar' ? option?.ar || coverageKey : option?.en || coverageKey}</strong>
                <label>
                  <input
                    checked={Boolean(entry.isAvailable)}
                    onChange={(event) => onUpdateCapacity(coverageKey, { isAvailable: event.target.checked })}
                    type="checkbox"
                  />
                  <span>{t.areaAvailable}</span>
                </label>
                <label>
                  <span>{t.dailyAcCapacity}</span>
                  <input
                    className="input compact-input"
                    inputMode="numeric"
                    max="99"
                    min="0"
                    onChange={(event) => onUpdateCapacity(coverageKey, { dailyAcCapacity: normalizeTeamCapacityValue(event.target.value) })}
                    type="number"
                    value={entry.dailyAcCapacity}
                  />
                </label>
              </section>
            );
          })}
        </div>
      ) : null}
      <textarea className="input" placeholder={t.notes} rows="3" value={form.notes} onChange={(e) => field('notes', e.target.value)} />
      <button className="btn-primary" disabled={creating} type="submit">
        {creating ? t.creatingTeam : editingId ? t.saveTeam : t.createTeam}
      </button>
    </form>
  );
}
