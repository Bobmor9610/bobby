import React from 'react';
import PriorityActions from './PriorityActions';

export default function CommandCenter({
  activeSummaryCard,
  onPriorityAction,
  onSummaryCardClick,
  openReturnOrders,
  planningCompletedTodayOrders,
  planningInTransitTodayCount,
  planningRemainingTodayOrders,
  planningTodayUnassignedCount,
  planningTomorrowOrders,
  planningTomorrowUnassignedCount,
  planningUrgentTodayCount,
  priorityActions,
  t,
  todayCommandCenter,
}) {
  return (
    <>
      <section className="ops-planning-priority-block" id="operations-priorities" aria-label={t.todayPriorities}>
        <div className="ops-planning-priority-head">
          <div>
            <h3>{t.todayPriorities}</h3>
            <p>{t.priorityNowHint}</p>
          </div>
          <span className="user-chip">{t.commandCenterTitle}</span>
        </div>

        <PriorityActions
          onPriorityAction={onPriorityAction}
          priorityActions={priorityActions}
          t={t}
        />
      </section>

      <div className="ops-planning-summary-grid">
        <button
          className={`ops-planning-summary-card interactive-summary-card${activeSummaryCard === 'remainingToday' ? ' is-active' : ''}`}
          onClick={() => onSummaryCardClick('remainingToday')}
          type="button"
        >
          <span>{t.remainingToday}</span>
          <strong>{planningRemainingTodayOrders.length}</strong>
        </button>
        <button
          className={`ops-planning-summary-card is-alert interactive-summary-card${activeSummaryCard === 'urgentToday' ? ' is-active' : ''}`}
          onClick={() => onSummaryCardClick('urgentToday')}
          type="button"
        >
          <span>{t.urgentToday}</span>
          <strong>{planningUrgentTodayCount}</strong>
        </button>
        <button
          className={`ops-planning-summary-card interactive-summary-card${activeSummaryCard === 'inTransitToday' ? ' is-active' : ''}`}
          onClick={() => onSummaryCardClick('inTransitToday')}
          type="button"
        >
          <span>{t.inTransitToday}</span>
          <strong>{planningInTransitTodayCount}</strong>
        </button>
        <button
          className={`ops-planning-summary-card is-alert interactive-summary-card${activeSummaryCard === 'todayUnassigned' ? ' is-active' : ''}`}
          onClick={() => onSummaryCardClick('todayUnassigned')}
          type="button"
        >
          <span>{t.todayUnassigned}</span>
          <strong>{planningTodayUnassignedCount}</strong>
        </button>
        <button
          className={`ops-planning-summary-card is-alert interactive-summary-card${activeSummaryCard === 'tomorrowUnassigned' ? ' is-active' : ''}`}
          onClick={() => onSummaryCardClick('tomorrowUnassigned')}
          type="button"
        >
          <span>{t.tomorrowUnassigned}</span>
          <strong>{planningTomorrowUnassignedCount}</strong>
        </button>
        <button
          className={`ops-planning-summary-card is-completed interactive-summary-card${activeSummaryCard === 'completedToday' ? ' is-active' : ''}`}
          onClick={() => onSummaryCardClick('completedToday')}
          type="button"
        >
          <span>{t.completedOrders}</span>
          <strong>{planningCompletedTodayOrders.length}</strong>
        </button>
        <button
          className={`ops-planning-summary-card is-alert interactive-summary-card${activeSummaryCard === 'openReturns' ? ' is-active' : ''}`}
          onClick={() => onSummaryCardClick('openReturns')}
          type="button"
        >
          <span>{t.openReturns}</span>
          <strong>{openReturnOrders.length}</strong>
        </button>
      </div>
    </>
  );
}
