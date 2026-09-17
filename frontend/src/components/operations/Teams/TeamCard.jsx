import React from 'react';
import { formatSaudiPhoneDisplay } from '../../../services/api';
import { getTechnicianCoverageLabel, getTechnicianCoverageLabels } from '../../../utils/technicianCoverage';
import { getTeamLoadTone, technicianStatusOptions } from '../../../utils/operations/workspace';

export default function TeamCard({ canManage, deletingId, lang, onAvailability, onDelete, onEdit, onEditCoverage, onOpenTechnician, t, technician, updatingId }) {
  const status = technicianStatusOptions.find((item) => item.value === (technician.status || 'available'));
  const canOpenProfile = typeof onOpenTechnician === 'function';
  const coverageKeys = Array.isArray(technician.coverageKeys) ? technician.coverageKeys : [technician.zone].filter(Boolean);
  const loadItems = [
    [t.teamTodayLoad, technician.todayOrdersCount],
    [t.teamTodayDevices, technician.todayDevicesCount],
    [t.teamTomorrowLoad, technician.tomorrowOrdersCount],
    [t.teamTomorrowDevices, technician.tomorrowDevicesCount],
    [t.teamTotalLoad, technician.activeOrdersCount],
  ];

  return (
    <article className={`ops-team-card status-${technician.status || 'available'} load-${getTeamLoadTone(technician)}`}>
      <div className="ops-team-card-main">
        <div className="ops-team-card-head">
          <div className="ops-team-identity">
            {canOpenProfile ? (
              <strong><button className="ops-team-name-link" onClick={() => onOpenTechnician(technician)} type="button">{technician.name}</button></strong>
            ) : <strong>{technician.name}</strong>}
            <div className="ops-team-status-row">
              <span className="ops-team-excel-chip">
                {technician.managerTechnicianId ? (
                  <>
                    {t.teamMemberRole}
                    {technician.managerName ? (
                      <>
                        {' · '}{t.managedByRegionalManager}:{' '}
                        {canOpenProfile ? (
                          <button className="ops-team-name-link" onClick={() => onOpenTechnician({ id: technician.managerTechnicianId, name: technician.managerName })} type="button">{technician.managerName}</button>
                        ) : technician.managerName}
                      </>
                    ) : null}
                  </>
                ) : t.regionalManagerRole}
              </span>
              <span className={`ops-team-status-pill ${technician.status || 'available'}`}>{lang === 'ar' ? status?.ar : status?.en}</span>
              {technician.excelTechnicianCode ? <span className="ops-team-excel-chip">{t.excelTechnicianCode}: {technician.excelTechnicianCode}</span> : null}
            </div>
          </div>
          <select
            aria-label={`${t.technicianStatus}: ${technician.name}`}
            className="input compact-input ops-team-status-select"
            disabled={!canManage || updatingId === String(technician.id)}
            value={technician.status || 'available'}
            onChange={(event) => onAvailability(technician.id, event.target.value)}
          >
            {technicianStatusOptions.map((item) => <option key={item.value} value={item.value}>{lang === 'ar' ? item.ar : item.en}</option>)}
          </select>
        </div>

        <div className="ops-team-coverage-block">
          <p>{t.coveredCities}</p>
          <div className="ops-team-coverage-list">
            {getTechnicianCoverageLabels(technician.coverageKeys || technician.zone, lang).map((label) => <span className="ops-team-coverage-chip" key={`${technician.id}-${label}`}>{label}</span>)}
          </div>
        </div>

        <div className="ops-team-area-availability">
          <p>{t.areaAvailability}</p>
          <div className="ops-team-area-list">
            {coverageKeys.map((key) => {
              const area = technician.coverageAvailability?.[key] || {};
              const available = area.isAvailable !== undefined ? Boolean(area.isAvailable) : String(technician.status || 'available') === 'available';
              return (
                <span className={`ops-team-area-chip${available ? ' is-available' : ' is-busy'}`} key={`${technician.id}-${key}-availability`}>
                  <strong>{getTechnicianCoverageLabel(key, lang)}</strong>
                  <small>{available ? t.areaAvailable : t.areaBusy} · {Number(area.dailyAcCapacity || 0)} {t.dailyAcCapacity}</small>
                </span>
              );
            })}
          </div>
        </div>
        <small className="ops-team-contact-line">{formatSaudiPhoneDisplay(technician.phone) || technician.email || '—'}</small>
      </div>

      <div className="ops-team-load-grid">
        {loadItems.map(([label, value]) => <div key={label}><span>{label}</span><strong>{value}</strong></div>)}
      </div>

      {canManage ? (
        <div className="ops-team-card-actions">
          <button className="btn-light" type="button" onClick={() => onEdit(technician)}>{t.editTeam}</button>
          {typeof onEditCoverage === 'function' ? (
            <button className="btn-light" type="button" onClick={() => onEditCoverage(technician)}>{t.editCoverage}</button>
          ) : null}
          <button className="btn-danger ops-team-delete-action" disabled={deletingId === String(technician.id)} type="button" onClick={() => onDelete(technician.id)}>
            {deletingId === String(technician.id) ? t.deletingTeam : t.deleteTeam}
          </button>
        </div>
      ) : null}
    </article>
  );
}
