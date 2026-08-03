import React from 'react';

export default function CompletedTodayList({
  completedDisplayLimit,
  count,
  emptyMessage,
  onCompletedDisplayLimitChange,
  orders,
  renderOrder,
  title,
  titleHint,
  visibleOrders,
}) {
  return (
    <section className="ops-planning-column ops-planning-completed-column">
      <div className="ops-planning-column-head">
        <div>
          <h3>{title}</h3>
          <p>{titleHint}</p>
        </div>
        <span className="status-pill status-completed">{count}</span>
      </div>
      <div className="ops-planning-list">
        {orders.length ? visibleOrders.map((order) => renderOrder(order)) : <p className="muted">{emptyMessage}</p>}
      </div>
      {orders.length > visibleOrders.length ? (
        <button className="btn-light ops-show-more-button" type="button" onClick={() => onCompletedDisplayLimitChange((current) => current + 8)}>
          {`Show more - Showing ${visibleOrders.length} of ${orders.length}`}
        </button>
      ) : null}
    </section>
  );
}
