import React from 'react';
import CopySoIdButton from '../../CopySoIdButton';
import CommandCenter from './CommandCenter';
import CompletedTodayList from './CompletedTodayList';
import TodayExecutionQueue from './TodayExecutionQueue';
import TomorrowPreparation from './TomorrowPreparation';
import { orderStatusTone } from '../../../utils/orderStatusTone';

export default function PlanningPanel({
  activeSummaryCard,
  completedDisplayLimit,
  createBoardFilters,
  getOrderDeviceCount,
  getOrderDisplayStatus,
  getOperationsOrderReference,
  lang,
  onCompletedDisplayLimitChange,
  onPriorityAction,
  onSummaryCardClick,
  operationalDate,
  openOrderInAssignments,
  openReturnOrders,
  planningCompletedTodayOrders,
  planningInTransitTodayCount,
  planningRemainingTodayOrders,
  planningTodayUnassignedCount,
  planningTomorrowOrders,
  planningTomorrowUnassignedCount,
  planningUrgentTodayCount,
  priorityActions,
  sectionRef,
  t,
  todayCommandCenter,
  tomorrowDate,
  visiblePlanningCompletedOrders,
}) {
  const renderPlanningRow = (order, options = {}) => {
    const completedAt = String(order.completedAt || order.updatedAt || '').slice(0, 16).replace('T', ' ');
    const planningFilters =
      options.scope === 'tomorrow'
        ? { ...createBoardFilters(), date: tomorrowDate }
        : options.scope === 'completed'
          ? { ...createBoardFilters(), date: operationalDate, quickView: 'completedToday' }
          : { ...createBoardFilters(), date: operationalDate, quickView: 'remainingToday' };
    const openPlanningOrder = () => openOrderInAssignments(order, planningFilters);

    return (
      <article
        className={`ops-planning-row${order.status === 'completed' ? ' is-completed' : ''}`}
        id={`ops-order-${order.id}`}
        key={`${options.scope || 'planning'}-${order.id}`}
        onClick={openPlanningOrder}
        onKeyDown={(event) => {
          if (event.key === 'Enter' || event.key === ' ') {
            event.preventDefault();
            openPlanningOrder();
          }
        }}
        role="button"
        tabIndex={0}
      >
        <div className="ops-planning-row-main">
          <strong>{getOperationsOrderReference(order)}</strong>
          <span>{order.customerName || '—'}</span>
          <small>{[order.city, order.district].filter(Boolean).join(' - ') || '—'}</small>
        </div>
        <div className="ops-planning-row-detail">
          <span>{t.devices}: {getOrderDeviceCount(order)}</span>
          <span>{t.assignedTo}: {order.technicianId ? order.technicianName || '—' : t.unassigned}</span>
          {options.showCompletionTime ? <span>{t.completionTime}: {completedAt || '—'}</span> : null}
          <CopySoIdButton lang={lang} order={order} />
        </div>
        <span className={`status-pill status-${order.status}`} data-tone={orderStatusTone(order)}>{getOrderDisplayStatus(order, lang)}</span>
      </article>
    );
  };

  return (
    <section className="panel ops-planning-panel ops-section-panel ops-dashboard-only" id="operations-planning" ref={sectionRef}>
      <div className="panel-header">
        <div>
          <h2>{t.planningTitle}</h2>
          <p>{t.planningHint}</p>
        </div>
        <span className="user-chip">{operationalDate}</span>
      </div>

      <CommandCenter
        activeSummaryCard={activeSummaryCard}
        onPriorityAction={onPriorityAction}
        onSummaryCardClick={onSummaryCardClick}
        openReturnOrders={openReturnOrders}
        planningCompletedTodayOrders={planningCompletedTodayOrders}
        planningInTransitTodayCount={planningInTransitTodayCount}
        planningRemainingTodayOrders={planningRemainingTodayOrders}
        planningTodayUnassignedCount={planningTodayUnassignedCount}
        planningTomorrowOrders={planningTomorrowOrders}
        planningTomorrowUnassignedCount={planningTomorrowUnassignedCount}
        planningUrgentTodayCount={planningUrgentTodayCount}
        priorityActions={priorityActions}
        t={t}
        todayCommandCenter={todayCommandCenter}
      />

      <div className="ops-planning-columns">
        <TodayExecutionQueue
          count={planningRemainingTodayOrders.length}
          emptyMessage={t.planningNoExecution}
          orders={planningRemainingTodayOrders}
          renderOrder={(order) => renderPlanningRow(order, { scope: 'execution' })}
          t={t}
          title={t.executionQueue}
          titleHint={t.executionQueueHint}
        />

        <TomorrowPreparation
          count={planningTomorrowOrders.length}
          emptyMessage={t.planningNoTomorrow}
          orders={planningTomorrowOrders}
          renderOrder={(order) => renderPlanningRow(order, { scope: 'tomorrow' })}
          t={t}
          title={t.tomorrowPreparation}
          titleHint={t.tomorrowPreparationHint}
        />

        <CompletedTodayList
          completedDisplayLimit={completedDisplayLimit}
          count={planningCompletedTodayOrders.length}
          emptyMessage={t.planningNoCompleted}
          onCompletedDisplayLimitChange={onCompletedDisplayLimitChange}
          orders={planningCompletedTodayOrders}
          renderOrder={(order) => renderPlanningRow(order, { scope: 'completed', showCompletionTime: true })}
          t={t}
          title={t.completedTracking}
          titleHint={t.completedTrackingHint}
          visibleOrders={visiblePlanningCompletedOrders}
        />
      </div>
    </section>
  );
}
