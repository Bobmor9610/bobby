import React from 'react';
import {
  FiAlertTriangle,
  FiArrowRight,
  FiClipboard,
  FiClock,
  FiMessageSquare,
  FiPlusCircle,
  FiSearch,
  FiUser,
} from 'react-icons/fi';
import { Link } from 'react-router-dom';

export default function CustomerServiceHome({
  attentionCount = 0,
  basePath = '/customer-service',
  complaintSummary = {},
  loading = false,
  onQueryChange,
  onSearch,
  query = '',
  t,
}) {
  const actions = [
    {
      id: 'new-order',
      icon: FiPlusCircle,
      title: t.homeNewOrder,
      detail: t.homeNewOrderHint,
      to: `${basePath}/new-order`,
      primary: true,
    },
    {
      id: 'new-complaint',
      icon: FiMessageSquare,
      title: t.homeNewComplaint,
      detail: t.homeNewComplaintHint,
      to: `${basePath}/complaints/new`,
    },
    {
      id: 'complaints',
      icon: FiAlertTriangle,
      title: t.homeComplaintQueue,
      detail: t.homeComplaintQueueHint,
      to: `${basePath}/complaints`,
      value: complaintSummary.open || 0,
    },
    {
      id: 'follow-up',
      icon: FiClock,
      title: t.homeFollowUp,
      detail: t.homeFollowUpHint,
      to: `${basePath}/follow-up`,
      value: attentionCount,
    },
  ];

  return (
    <section className="cs-home" aria-labelledby="customer-service-home-title">
      <header className="cs-home-hero">
        <div>
          <p className="eyebrow">{t.homeEyebrow}</p>
          <h1 id="customer-service-home-title">{t.homeTitle}</h1>
          <p className="muted">{t.homeSubtitle}</p>
        </div>
        <span className="cs-home-ready">
          <span aria-hidden="true" />
          {loading ? t.homeLoading : t.homeReady}
        </span>
      </header>

      <div className="cs-home-primary-grid">
        <form className="cs-home-search" onSubmit={onSearch}>
          <div className="cs-home-section-heading">
            <span className="cs-home-section-icon"><FiUser aria-hidden="true" /></span>
            <div>
              <h2>{t.homeCustomerFile}</h2>
              <p className="muted">{t.homeCustomerFileHint}</p>
            </div>
          </div>
          <label htmlFor="customer-service-home-search">{t.searchLabel}</label>
          <div className="cs-home-search-control">
            <FiSearch aria-hidden="true" />
            <input
              autoComplete="off"
              className="input"
              id="customer-service-home-search"
              onChange={(event) => onQueryChange(event.target.value)}
              placeholder={t.searchPlaceholder}
              value={query}
            />
            <button className="btn-primary" disabled={loading || !String(query || '').trim()} type="submit">
              {loading ? '...' : t.searchAction}
            </button>
          </div>
        </form>

        <section className="cs-home-pulse" aria-label={t.homeTodaySummary}>
          <div className="cs-home-section-heading">
            <span className="cs-home-section-icon"><FiClipboard aria-hidden="true" /></span>
            <div>
              <h2>{t.homeTodaySummary}</h2>
              <p className="muted">{t.homeTodaySummaryHint}</p>
            </div>
          </div>
          <div className="cs-home-metrics">
            <article>
              <span>{t.homeOpenComplaints}</span>
              <strong>{complaintSummary.open || 0}</strong>
            </article>
            <article className={(complaintSummary.overdue || 0) > 0 ? 'has-risk' : ''}>
              <span>{t.homeOverdue}</span>
              <strong>{complaintSummary.overdue || 0}</strong>
            </article>
            <article className={(complaintSummary.urgent || 0) > 0 ? 'has-risk' : ''}>
              <span>{t.homeUrgent}</span>
              <strong>{complaintSummary.urgent || 0}</strong>
            </article>
          </div>
        </section>
      </div>

      <section className="cs-home-actions" aria-labelledby="customer-service-actions-title">
        <div className="cs-home-actions-heading">
          <div>
            <h2 id="customer-service-actions-title">{t.homeQuickActions}</h2>
            <p className="muted">{t.homeQuickActionsHint}</p>
          </div>
        </div>
        <div className="cs-home-action-grid">
          {actions.map(({ detail, icon: Icon, id, primary, title, to, value }) => (
            <Link className={`cs-home-action${primary ? ' is-primary' : ''}`} data-home-action={id} key={id} to={to}>
              <span className="cs-home-action-icon"><Icon aria-hidden="true" /></span>
              <div>
                <span>{title}</span>
                <small>{detail}</small>
              </div>
              {value !== undefined ? <strong>{value}</strong> : <FiArrowRight className="cs-home-action-arrow" aria-hidden="true" />}
            </Link>
          ))}
        </div>
      </section>
    </section>
  );
}
