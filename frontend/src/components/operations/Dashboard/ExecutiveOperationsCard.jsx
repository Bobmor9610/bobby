import React from 'react';
import { Link } from 'react-router-dom';
import { ErrorState, Skeleton } from '../../reportsUi';
import DashboardLink from './DashboardLink';
import SeverityMark from './SeverityMark';
import useOperationsDashboardView from '../../../hooks/useOperationsDashboardView';
import { dashboardCopy, executiveCopy, isNumber, riyadhTime, targetHref } from '../../../utils/operationsDashboard';
import './operationsDashboard.css';

// The owner's short view on the admin home page (2026-12-01 design, section 2; proposal section 3):
// day status, team score (provisional before the close, saved after), the top three risks, the
// close state and a link into the full dashboard. Admin only; any other role renders nothing.
export default function ExecutiveOperationsCard({ role, lang = 'ar' }) {
  const isAdmin = role === 'admin';
  const language = lang === 'en' ? 'en' : 'ar';
  const t = executiveCopy(language);
  const d = dashboardCopy(language);
  const query = useOperationsDashboardView({ view: 'executive', enabled: isAdmin });
  if (!isAdmin || query.status === 403) return null;
  const executive = query.data?.executive || null;

  if (!executive) {
    return (
      <section className="reports-ui ops-exec-card" aria-labelledby="ops-exec-title" dir={language === 'ar' ? 'rtl' : 'ltr'} data-testid="executive-card">
        <h2 id="ops-exec-title">{t.title}</h2>
        {query.loading || !query.error
          ? <div role="status"><Skeleton lines={3} /></div>
          : <ErrorState message={t.loadFailed} requestId={query.requestId} onRetry={query.refresh} lang={language} />}
      </section>
    );
  }

  const score = executive.teamScore || {};
  const scoreState = score.state || 'unavailable';
  const hasScore = isNumber(score.score) && (scoreState === 'provisional' || scoreState === 'saved');
  const dayClose = executive.dayClose || {};
  const targets = executive.targets || {};
  const closeTime = dayClose.closedAtRiyadh?.time || riyadhTime(dayClose.closedAt);
  const lastRead = riyadhTime(query.lastSuccessAt ? new Date(query.lastSuccessAt).toISOString() : query.data?.asOf) || '—';
  return (
    <section className="reports-ui ops-exec-card" aria-labelledby="ops-exec-title" dir={language === 'ar' ? 'rtl' : 'ltr'} data-testid="executive-card">
      <div className="ops-exec-card__status">
        <h2 id="ops-exec-title">{t.title}</h2>
        <span className={`ops-exec-card__state is-${executive.status}`} data-testid="executive-status">
          <SeverityMark severity={executive.status === 'needs_intervention' ? 'critical' : executive.status === 'under_watch' ? 'warning' : executive.status === 'stable' ? 'none' : 'unknown'} t={d} />
          {' '}{t.status[executive.status] || executive.status}
        </span>
        <span data-testid="executive-score">
          {`${t.teamScore} `}
          <DashboardLink target={targets.score} role={role} ariaLabel={`${t.teamScore} ${hasScore ? score.score : t.scoreState[scoreState]}`}>
            {hasScore ? `${score.score}/100` : t.scoreState[scoreState]}
          </DashboardLink>
          {hasScore ? <span className="ops-muted">{` · ${t.scoreState[scoreState]}`}</span> : null}
        </span>
        {query.error ? (
          <p className="ops-banner ops-banner--stale" role="status" data-testid="executive-stale">
            <span>{t.stale(lastRead)}</span>
            <button className="ops-button-link" onClick={query.refresh} type="button">{t.retry}</button>
          </p>
        ) : null}
      </div>
      <div>
        <h3>{t.topRisks}</h3>
        {(executive.topCategories || []).length ? (
          <ul className="ops-exec-card__risks" data-testid="executive-risks">
            {executive.topCategories.slice(0, 3).map((risk) => {
              // Before 13:00 an at-risk group is still "awaiting pickup".
              const labelKey = risk.key === 'at_risk' && risk.phase === 'awaiting_pickup' ? 'awaiting_pickup' : risk.key;
              const label = d.counters[labelKey]?.label || risk.key;
              return (
                <li key={risk.key}>
                  <DashboardLink target={risk.target} role={role} ariaLabel={`${risk.value} ${label}`} testId={`executive-risk-${risk.key}`}>{risk.value}</DashboardLink>
                  {' '}<span>{label}</span>
                </li>
              );
            })}
          </ul>
        ) : <p className="ops-muted">{t.noRisks}</p>}
      </div>
      <div className="ops-exec-card__close">
        <h3>{t.close}</h3>
        <span data-testid="executive-close">
          {d.dayCloseStates[dayClose.state] || dayClose.state || d.dayCloseStates.unknown}
          {closeTime && dayClose.closedAt ? ` · ${closeTime}` : ''}
          {isNumber(dayClose.awaitingReason) ? (
            <>
              {' · '}
              <DashboardLink target={dayClose.targets?.awaitingReason} role={role} ariaLabel={t.awaiting(dayClose.awaitingReason)}>{dayClose.awaitingReason}</DashboardLink>
              {` ${d.awaitingReason}`}
            </>
          ) : null}
        </span>
        <Link className="btn-primary" data-testid="executive-open-dashboard" to={targetHref(targets.dashboard || { kind: 'dashboard' }, { role })}>{t.openDashboard}</Link>
      </div>
    </section>
  );
}
