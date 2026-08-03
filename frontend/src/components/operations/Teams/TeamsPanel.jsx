import React from "react";
import { technicianCoverageOptions } from "../../../utils/technicianCoverage";
import TeamCard from "./TeamCard";
import TeamForm from "./TeamForm";

export default function TeamsPanel({ busyTeams, canManage, lang, sectionRef, t, teams }) {
  return (
    <div className="ops-side-stack">
      <section
        className="panel ops-teams-panel ops-section-panel"
        id="operations-teams"
        ref={sectionRef}
      >
        <div className="panel-header">
          <div>
            <h2>{t.teamsTitle}</h2>
            <p>{t.teamsHint}</p>
          </div>
          <span className="user-chip">
            {busyTeams} {t.busyTeams}
          </span>
        </div>
        <section className="ops-team-load-panel">
          <div className="panel-header">
            <div>
              <h3>{t.teamLoadTitle}</h3>
              <p>{t.teamLoadHint}</p>
            </div>
            <label className="ops-filter-select">
              <span>{t.filterCoverage}</span>
              <select
                className="input compact-input"
                value={teams.teamCoverageFilter}
                onChange={(e) => teams.setTeamCoverageFilter(e.target.value)}
              >
                <option value="all">{t.allCoverage}</option>
                {technicianCoverageOptions.map((item) => (
                  <option key={item.key} value={item.key}>
                    {lang === "ar" ? item.ar : item.en}
                  </option>
                ))}
              </select>
            </label>
          </div>
          <div className="ops-team-list">
            {teams.filteredTechnicianWorkloads.length ? (
              teams.filteredTechnicianWorkloads.map((technician) => (
                <TeamCard
                  canManage={canManage}
                  deletingId={teams.deletingTechnicianId}
                  key={technician.id}
                  lang={lang}
                  onAvailability={teams.handleAvailability}
                  onDelete={teams.handleDeleteTechnician}
                  onEdit={teams.startEditingTechnician}
                  t={t}
                  technician={technician}
                  updatingId={teams.updatingTechnicianId}
                />
              ))
            ) : (
              <p className="muted">{t.noTeams}</p>
            )}
          </div>
        </section>
        {canManage ? (
          <TeamForm
            creating={teams.creatingTeam}
            editingId={teams.editingTechnicianId}
            form={teams.teamForm}
            lang={lang}
            onCancel={teams.cancelEditing}
            onChange={teams.setTeamForm}
            onSubmit={teams.handleCreateTeam}
            onToggleCoverage={teams.toggleCoverage}
            onUpdateCapacity={teams.updateTeamCapacity}
            t={t}
          />
        ) : null}
      </section>
    </div>
  );
}
