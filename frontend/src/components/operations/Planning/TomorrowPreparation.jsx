import React from 'react';

export default function TomorrowPreparation({ count, emptyMessage, orders, renderOrder, title, titleHint }) {
  return (
    <section className="ops-planning-column">
      <div className="ops-planning-column-head">
        <div>
          <h3>{title}</h3>
          <p>{titleHint}</p>
        </div>
        <span className="status-pill status-scheduled">{count}</span>
      </div>
      <div className="ops-planning-list">
        {orders.length ? orders.slice(0, 8).map((order) => renderOrder(order)) : <p className="muted">{emptyMessage}</p>}
      </div>
    </section>
  );
}
