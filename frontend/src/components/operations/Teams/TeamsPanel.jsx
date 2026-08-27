import React, { useState } from 'react';
import { technicianCoverageOptions } from '../../../utils/technicianCoverage';
import TeamCard from './TeamCard';
import TeamForm from './TeamForm';

export default function TeamsPanel({ busyTeams, canManage, lang, sectionRef, t, teams }) {
  const [formOpen, setFormOpen] = useState(false);
  const beginEdit = (technician) => {
    teams.startEditingTechnician(technician);
    setFormOpen(true);
  };
  const closeForm = () => {
    teams.cancelEditing();
    setFormOpen(false);
  };
  const summaryItems = [
    [t.totalTeams, teams.teamSummary.total],
    [t.availableTeamsSummary, teams.teamSummary.available],
    [t.busyTeamsSummary, teams.teamSummary.busy],
    [t.todayOrdersSummary, teams.teamSummary.todayOrders],
    [t.todayDevicesSummary, teams.teamSummary.todayDevices],
  ];

  return (
    <div className="ops-side-stack">
      <section className="panel ops-teams-panel ops-section-panel" id="operations-teams" ref={sectionRef}>
        <div className="panel-header">
          <div><h2>{t.teamsTitle}</h2><p>{t.teamsHint}</p></div>
          <span className="user-chip">{busyTeams} {t.busyTeams}</span>
        </div>

        <section className="ops-team-load-panel">
          <div className="ops-team-summary-grid" aria-label={t.teamSummaryTitle}>
            {summaryItems.map(([label, value]) => <div key={label}><span>{label}</span><strong>{value}</strong></div>)}
          </div>

          <div className="panel-header">
            <div><h3>{t.teamLoadTitle}</h3><p>{t.teamLoadHint}</p></div>
          </div>

          <div className="ops-team-toolbar">
            <label className="ops-filter-select ops-team-search-field">
              <span>{t.searchTeams}</span>
              <input className="input compact-input" onChange={(event) => teams.setTeamSearch(event.target.value)} placeholder={t.searchTeamsPlaceholder} type="search" value={teams.teamSearch} />
            </label>
            <label className="ops-filter-select">
              <span>{t.filterTeamStatus}</span>
              <select className="input compact-input" value={teams.teamStatusFilter} onChange={(event) => teams.setTeamStatusFilter(event.target.value)}>
                <option value="all">{t.allTeamStatuses}</option>
                <option value="available">{t.teamAvailable}</option>
                <option value="busy">{t.teamBusy}</option>
              </select>
            </label>
            <label className="ops-filter-select">
              <span>{t.filterCoverage}</span>
              <select className="input compact-input" value={teams.teamCoverageFilter} onChange={(event) => teams.setTeamCoverageFilter(event.target.value)}>
                <option value="all">{t.allCoverage}</option>
                {technicianCoverageOptions.map((item) => <option key={item.key} value={item.key}>{lang === 'ar' ? item.ar : item.en}</option>)}
              </select>
            </label>
          </div>

          <div className="ops-team-list">
            {teams.filteredTechnicianWorkloads.length ? teams.filteredTechnicianWorkloads.map((technician) => (
              <TeamCard
                canManage={canManage}
                deletingId={teams.deletingTechnicianId}
                key={technician.id}
                lang={lang}
                onAvailability={teams.handleAvailability}
                onDelete={teams.handleDeleteTechnician}
                onEdit={beginEdit}
                t={t}
                technician={technician}
                updatingId={teams.updatingTechnicianId}
              />
            )) : <p className="muted ops-team-empty-state">{t.noTeams}</p>}
          </div>
        </section>

        {canManage ? (
          <section className="ops-team-form-shell">
            <button className="btn-secondary ops-team-form-toggle" onClick={() => formOpen ? closeForm() : setFormOpen(true)} type="button">
              {formOpen ? t.hideTeamForm : t.addTeam}
            </button>
            {formOpen ? (
              <TeamForm
                creating={teams.creatingTeam}
                editingId={teams.editingTechnicianId}
                form={teams.teamForm}
                lang={lang}
                onCancel={closeForm}
                onChange={teams.setTeamForm}
                onSubmit={teams.handleCreateTeam}
                onToggleCoverage={teams.toggleCoverage}
                onUpdateCapacity={teams.updateTeamCapacity}
                t={t}
              />
            ) : null}
          </section>
        ) : null}
      </section>
    </div>
  );
}
