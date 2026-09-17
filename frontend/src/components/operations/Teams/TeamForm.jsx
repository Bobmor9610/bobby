import React from 'react';
import { coverageRegionMembers, technicianCoverageOptions } from '../../../utils/technicianCoverage';
import { normalizeTeamCapacityValue, technicianStatusOptions } from '../../../utils/operations/workspace';

export default function TeamForm({
  coverageOnly,
  creating,
  editingId,
  form,
  lang,
  managerOptions,
  onCancel,
  onChange,
  onSubmit,
  onToggleCoverage,
  onUpdateCapacity,
  t,
}) {
  const field = (key, value) => onChange((current) => ({ ...current, [key]: value }));
  const isMember = form.teamRole === 'member';
  const teamRoleCopy = lang === 'ar' ? {
    label: 'دور الفني', manager: 'مدير فريق', member: 'عضو فريق',
    managerField: 'مدير الفريق التابع له', managerRequired: 'اختر مدير الفريق قبل الحفظ.', noManagers: 'لا يوجد مدراء فرق متاحون بعد',
  } : {
    label: 'Team role', manager: 'Team manager', member: 'Team member',
    managerField: 'Reports to manager', managerRequired: 'Choose a regional manager before saving.', noManagers: 'No team managers available yet',
  };
  const coverageKeys = Array.isArray(form.coverageKeys) ? form.coverageKeys : [];
  const availabilityByCoverage = form.availabilityByCoverage || {};
  const coverageCopy = lang === 'ar' ? {
    scope: 'نطاق التغطية التشغيلي',
    scopeHint: 'اختر منطقة كاملة أو مدنًا محددة منها. اختيار مدينة يلغي المنطقة الكاملة تلقائيًا لتبقى قواعد التعيين دقيقة.',
    entireRegion: 'المنطقة كاملة',
    selected: `${coverageKeys.length} نطاق محدد`,
    required: 'اختر مدينة واحدة أو منطقة واحدة على الأقل قبل الحفظ.',
  } : {
    scope: 'Operational coverage scope',
    scopeHint: 'Choose a whole region or specific cities. Selecting a city removes the whole-region choice so assignment rules stay precise.',
    entireRegion: 'Whole region',
    selected: `${coverageKeys.length} selected`,
    required: 'Choose at least one city or region before saving.',
  };
  const coverageRegions = technicianCoverageOptions.filter((item) => item.type === 'region');

  return (
    <form className="ops-team-form" onSubmit={onSubmit}>
      <div className="panel-header">
        <h3>{coverageOnly ? t.editingCoverageTeam : editingId ? t.editingTeam : t.createTeam}</h3>
        {editingId ? <button className="btn-light" type="button" onClick={onCancel}>{t.cancelEdit}</button> : null}
      </div>

      {coverageOnly ? <p className="muted">{t.editCoverageHint}</p> : (
        <div className="ops-team-form-grid">
          <label className="field"><span className="field-label">{t.firstName}</span><input className="input" value={form.firstName} onChange={(event) => field('firstName', event.target.value)} /></label>
          <label className="field"><span className="field-label">{t.lastName}</span><input className="input" value={form.lastName} onChange={(event) => field('lastName', event.target.value)} /></label>
          <label className="field"><span className="field-label">{t.email}</span><input autoComplete="email" className="input" type="email" value={form.email} onChange={(event) => field('email', event.target.value)} /></label>
          <label className="field"><span className="field-label">{t.phone}</span><input autoComplete="tel" className="input" inputMode="tel" value={form.phone} onChange={(event) => field('phone', event.target.value)} /></label>
          <label className="field"><span className="field-label">{t.password}</span><input autoComplete="new-password" className="input" name="technician-password" type="password" value={form.password} onChange={(event) => field('password', event.target.value)} /></label>
          <label className="field"><span className="field-label">{t.excelTechnicianCode}</span><input className="input" placeholder="KH-G or I-R,J-R,H-R" value={form.excelTechnicianCode} onChange={(event) => field('excelTechnicianCode', event.target.value.toUpperCase())} /></label>
          <label className="field"><span className="field-label">{t.technicianStatus}</span><select className="input" value={form.status} onChange={(event) => field('status', event.target.value)}>{technicianStatusOptions.map((item) => <option key={item.value} value={item.value}>{lang === 'ar' ? item.ar : item.en}</option>)}</select></label>
          <label className="field">
            <span className="field-label">{teamRoleCopy.label}</span>
            <select className="input" value={form.teamRole || 'manager'} onChange={(event) => onChange((current) => ({ ...current, teamRole: event.target.value, managerTechnicianId: event.target.value === 'manager' ? '' : current.managerTechnicianId }))}>
              <option value="manager">{teamRoleCopy.manager}</option>
              <option value="member">{teamRoleCopy.member}</option>
            </select>
          </label>
          {isMember ? (
            <label className="field">
              <span className="field-label">{teamRoleCopy.managerField}</span>
              <select className="input" value={form.managerTechnicianId || ''} onChange={(event) => field('managerTechnicianId', event.target.value)}>
                <option value="">—</option>
                {(managerOptions || []).map((option) => <option key={option.id} value={option.id}>{option.name}</option>)}
              </select>
              {!(managerOptions || []).length ? <small className="muted">{teamRoleCopy.noManagers}</small> : null}
            </label>
          ) : null}
        </div>
      )}

      {coverageOnly ? null : <p className="muted">{t.excelTechnicianCodeHint}</p>}
      {coverageOnly ? null : <p className="muted">{editingId ? t.passwordEditHint : t.coverageHelp}</p>}
      <fieldset className="ops-coverage-scope">
        <legend>{coverageCopy.scope}</legend>
        <div className="ops-coverage-scope-head">
          <p>{coverageCopy.scopeHint}</p>
          <span className="ops-coverage-selected-count">{coverageCopy.selected}</span>
        </div>
        <div className="ops-coverage-regions">
          {coverageRegions.map((region) => {
            const cityKeys = coverageRegionMembers[region.key] || [];
            const cities = cityKeys.map((cityKey) => technicianCoverageOptions.find((item) => item.key === cityKey)).filter(Boolean);
            const regionChecked = coverageKeys.includes(region.key);
            return (
              <section className={`ops-coverage-region${regionChecked ? ' is-selected' : ''}`} key={region.key}>
                <label className="ops-coverage-region-toggle">
                  <input checked={regionChecked} onChange={() => onToggleCoverage(region.key)} type="checkbox" />
                  <span><strong>{lang === 'ar' ? region.ar : region.en}</strong><small>{coverageCopy.entireRegion}</small></span>
                </label>
                <div className="ops-coverage-city-grid">
                  {cities.map((city) => {
                    const checked = coverageKeys.includes(city.key);
                    return (
                      <label className={`ops-coverage-option${checked ? ' active' : ''}`} key={city.key}>
                        <input checked={checked} onChange={() => onToggleCoverage(city.key)} type="checkbox" />
                        <span>{lang === 'ar' ? city.ar : city.en}</span>
                      </label>
                    );
                  })}
                </div>
              </section>
            );
          })}
        </div>
        {!coverageKeys.length ? <p className="ops-coverage-warning" role="alert">{coverageCopy.required}</p> : null}
      </fieldset>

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
                <label><input checked={Boolean(entry.isAvailable)} onChange={(event) => onUpdateCapacity(coverageKey, { isAvailable: event.target.checked })} type="checkbox" /><span>{t.areaAvailable}</span></label>
                <label><span>{t.dailyAcCapacity}</span><input className="input compact-input" inputMode="numeric" max="99" min="0" onChange={(event) => onUpdateCapacity(coverageKey, { dailyAcCapacity: normalizeTeamCapacityValue(event.target.value) })} type="number" value={entry.dailyAcCapacity} /></label>
              </section>
            );
          })}
        </div>
      ) : null}

      {coverageOnly ? null : <label className="field"><span className="field-label">{t.notes}</span><textarea className="input" rows="3" value={form.notes} onChange={(event) => field('notes', event.target.value)} /></label>}
      {!coverageOnly && isMember && !form.managerTechnicianId ? <p className="ops-coverage-warning" role="alert">{teamRoleCopy.managerRequired}</p> : null}
      <button className="btn-primary" disabled={creating || !coverageKeys.length || (!coverageOnly && isMember && !form.managerTechnicianId)} type="submit">{creating ? t.creatingTeam : editingId ? t.saveTeam : t.createTeam}</button>
    </form>
  );
}
