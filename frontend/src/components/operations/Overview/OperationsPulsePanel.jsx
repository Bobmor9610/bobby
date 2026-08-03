import React from 'react';

export default function OperationsPulsePanel({
  t,
  operationsPulse,
  activeSummaryCard,
  handleSummaryCardClick,
  pulseCards,
  todayRemainingOrders,
  todayCompletedOrders,
  unassignedOrders,
  operationsPulseData,
  sectionRef,
}) {
  return (
    <section className="panel ops-pulse-panel ops-section-panel ops-dashboard-only" id="operations-pulse" ref={sectionRef}>
      <div className="panel-header">
        <div>
          <h2>{t.pulseTitle}</h2>
          <p>{t.pulseHint}</p>
        </div>
        <span className={`user-chip ops-pulse-status status-${operationsPulse.severity}`}>
          {operationsPulse.statusLabel}
        </span>
      </div>

      <div className="ops-pulse-grid">
        {pulseCards.map((card) => (
          <button
            key={card.key}
            className={`ops-pulse-card interactive-summary-card${card.active ? ' is-active' : ''}`}
            onClick={card.onClick}
            type="button"
          >
            <span>{card.label}</span>
            <strong>{card.value}</strong>
            <small>{card.small}</small>
          </button>
        ))}
      </div>

      <div className="ops-pulse-detail-grid">
        <div className="ops-pulse-alerts">
          <article className={`ops-pulse-focus status-${operationsPulse.severity}`}>
            <span>{t.pulseFocus}</span>
            <strong>{operationsPulse.focus}</strong>
          </article>
          {operationsPulse.alerts.length ? (
            operationsPulse.alerts.map((item) => (
              <article className="ops-pulse-alert" key={item.label}>
                <span>{item.label}</span>
                <strong>{item.value}</strong>
              </article>
            ))
          ) : (
            <p className="muted">{t.noOperationalAlerts}</p>
          )}
        </div>

        <div className="ops-pulse-teams">
          <h3>{t.topLoadedTeams}</h3>
          {operationsPulse.topLoadedTeams.length ? (
            operationsPulse.topLoadedTeams.map((technician) => (
              <article className="ops-pulse-team-row" key={`pulse-${technician.id}`}>
                <div>
                  <strong>{technician.name}</strong>
                  <span>{technician.activeOrdersCount} {t.teamTotalLoad}</span>
                </div>
                <small>{technician.todayOrdersCount} {t.today} / {technician.tomorrowOrdersCount} {t.tomorrow}</small>
              </article>
            ))
          ) : (
            <p className="muted">{t.noTeams}</p>
          )}
          <p className="muted">{t.overloadedTeamHint}</p>
        </div>
      </div>
    </section>
  );
}
