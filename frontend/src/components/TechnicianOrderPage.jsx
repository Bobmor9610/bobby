import React from 'react';

export default function TechnicianOrderPage({ actions, backLabel, children, eyebrow, onBack, status, subtitle, title }) {
  return (
    <div className="technician-order-page">
      <header className="technician-order-page-header">
        <button className="btn-light technician-order-page-back" onClick={onBack} type="button">{backLabel}</button>
        <div className="technician-order-page-title">
          <p className="eyebrow">{eyebrow}</p>
          <h1>{title}</h1>
          <p className="muted">{subtitle}</p>
        </div>
        <span className="status-badge info technician-order-page-status">{status}</span>
        <div className="technician-order-page-actions">{actions}</div>
      </header>
      <main className="technician-order-page-content">{children}</main>
    </div>
  );
}
