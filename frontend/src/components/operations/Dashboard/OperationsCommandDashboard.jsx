import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { FiRefreshCw, FiSearch, FiX } from 'react-icons/fi';

import { ErrorState, KpiTile, SectionHeader, Skeleton } from '../../reportsUi';
import OperationsGlobalSearch from '../OperationsGlobalSearch';
import DashboardLink from './DashboardLink';
import DashboardTrends from './DashboardTrends';
import SeverityMark from './SeverityMark';
import OperationsWorkspaceSwitcher from './OperationsWorkspaceSwitcher';
import TodayFlow from './TodayFlow';
import { useAuth } from '../../../context/AuthContext';
import { useLang } from '../../../context/LangContext';
import useOperationsDashboardView from '../../../hooks/useOperationsDashboardView';
import useOperationsGlobalSearch from '../../../hooks/useOperationsGlobalSearch';
import { isValidIsoDate, riyadhToday } from '../../../utils/performancePeriods';
import {
  COUNTER_ORDER,
  QUEUE_LONG,
  QUEUE_VISIBLE,
  closeCountdown,
  dashboardCopy,
  durationText,
  isNumber,
  listLinkState,
  operationsBasePath,
  riyadhTime,
  splitQueueText,
  targetHref,
  teamDisplayName,
} from '../../../utils/operationsDashboard';
import './operationsDashboard.css';

const SYNC_TONE = { fresh: 'ok', late: 'watch', needs_review: 'risk', unknown: 'neutral' };
const CLOSE_TONE = { open: 'neutral', close_due: 'risk', closed: 'ok', unknown: 'neutral' };
const TEAM_METRICS = ['orders', 'completed', 'atRisk', 'noPickupSignal', 'late'];
const SECTION_KEYS = ['orders', 'facts', 'command', 'trends', 'dayClose'];


function sectionProblems(sectionStatus = {}) {
  return SECTION_KEYS.filter((key) => sectionStatus?.[key] && sectionStatus[key] !== 'ok').map((key) => ({ key, state: sectionStatus[key] }));
}

function SectionNote({ status, name, t }) {
  if (!status || status === 'ok') return null;
  return <p className="ops-section-note" role="note"><SeverityMark severity="warning" t={t} /> {`${name}: ${t.sectionState[status] || status}`}</p>;
}

function NowTile({ counter, role, t, linkState, rememberFocus }) {
  const labelKey = counter.key === 'at_risk' && counter.phase === 'awaiting_pickup' ? 'awaiting_pickup' : counter.key;
  const labels = t.counters[labelKey] || { label: counter.key, short: counter.key, hint: '' };
  const value = isNumber(counter.value) ? counter.value : null;
  const severity = value === null ? 'unknown' : value === 0 ? 'none' : (counter.severity || 'info');
  const shown = value === null ? t.unavailableValue : value;
  const href = targetHref(counter.target, { role });
  const tile = (
    <>
      <KpiTile
        label={<><span className="ops-label-full">{labels.label}</span><span className="ops-label-short" aria-hidden="true">{labels.short}</span></>}
        value={shown}
        hint={labels.hint}
        testId={`counter-value-${counter.key}`}
      />
      {severity !== 'none' ? <SeverityMark severity={severity} t={t} /> : null}
    </>
  );
  // Collapsed on phones (height budget), open on wider screens.
  const breakdownOpen = typeof window === 'undefined' || typeof window.matchMedia !== 'function' || !window.matchMedia('(max-width: 640px)').matches;
  const breakdown = counter.key === 'zamil_return' && counter.breakdown && typeof counter.breakdown.overdue === 'object' ? counter.breakdown : null;
  return (
    <li className={`ops-now-tile is-${severity}${value === 0 ? ' is-zero' : ''}`} data-counter={counter.key} data-phase={counter.phase || counter.key}>
      {href ? (
        <Link
          aria-label={t.tileAria(shown, labels.label, severity === 'none' ? '' : t.severity[severity])}
          className="ops-now-tile__link"
          data-testid={`counter-${counter.key}`}
          id={`ops-focus-counter-${counter.key}`}
          onClick={() => rememberFocus?.(`ops-focus-counter-${counter.key}`)}
          state={listLinkState(linkState, { id: `ops-focus-counter-${counter.key}`, target: counter.target, count: value })}
          to={href}
        >
          {tile}
        </Link>
      ) : <div className="ops-now-tile__link" data-testid={`counter-${counter.key}`}>{tile}</div>}
      {breakdown ? (
        <details className="ops-now-tile__breakdown" open={breakdownOpen}>
          <summary>{t.breakdown}</summary>
          <span>{t.overdue}</span>{' '}
          <DashboardLink id="ops-focus-counter-return-overdue" onNavigate={rememberFocus} target={breakdown.overdue.target} role={role} state={linkState} ariaLabel={`${breakdown.overdue.value} ${t.overdue}`} testId="counter-return-overdue">{breakdown.overdue.value}</DashboardLink>
          <span aria-hidden="true"> · </span>
          <span>{t.dueSoon}</span>{' '}
          <DashboardLink id="ops-focus-counter-return-due-soon" onNavigate={rememberFocus} target={breakdown.dueSoon.target} role={role} state={linkState} ariaLabel={`${breakdown.dueSoon.value} ${t.dueSoon}`} testId="counter-return-due-soon">{breakdown.dueSoon.value}</DashboardLink>
        </details>
      ) : null}
    </li>
  );
}

function ActionQueue({ items = [], total = 0, mode, onMode, role, lang, t, returnTo, sectionNote, listTarget, linkState, rememberFocus }) {
  const expanded = mode === 'all' || mode === 'full';
  const long = items.length > QUEUE_LONG;
  const limit = !expanded ? QUEUE_VISIBLE : long && mode !== 'full' ? QUEUE_LONG : items.length;
  const visible = items.slice(0, limit);
  const rest = Math.max(0, items.length - QUEUE_VISIBLE);
  const allCount = Math.max(items.length, isNumber(total) ? total : 0);
  const allHref = targetHref(listTarget, { role });
  return (
    <section className="ops-panel ops-queue" aria-labelledby="ops-queue-title">
      <SectionHeader id="ops-queue-title" title={t.queueTitle} subtitle={t.queueSubtitle} />
      {sectionNote}
      {visible.length ? (
        <ol className="ops-queue__list" id="ops-queue-list" data-testid="action-queue">
          {visible.map((item) => {
            const { reference, rest: sentence } = splitQueueText(item, lang);
            const focusId = `ops-focus-queue-${item.orderId}`;
            const itemMode = item.rank > QUEUE_LONG ? 'full' : item.rank > QUEUE_VISIBLE ? 'all' : '';
            const itemReturnTo = `${returnTo.path}${returnTo.search(itemMode)}#${focusId}`;
            return (
              <li className={`ops-queue__item is-${item.category}`} data-rank={item.rank} key={`${item.orderId}-${item.category}`}>
                <span className="ops-queue__rank" aria-hidden="true">{item.rank}</span>
                <Link
                  className="ops-queue__link"
                  title={`${t.categories[item.category] || item.category} · ${reference}${sentence ? `: ${sentence}` : ''}`}
                  data-testid={`queue-item-${item.orderId}`}
                  id={focusId}
                  state={{ from: 'operations-dashboard', returnTo: itemReturnTo }}
                  to={targetHref(item.target, { role })}
                >
                  <span className={`ops-queue__tag ops-queue__tag--${item.category}`}>{t.categories[item.category] || item.category}</span>
                  <span className="ops-queue__text"><bdi dir="ltr" className="ops-so">{reference}</bdi>{sentence ? <>{': '}{sentence}</> : null}</span>
                </Link>
              </li>
            );
          })}
        </ol>
      ) : <p className="ops-muted">{t.queueEmpty}</p>}
      <div className="ops-queue__foot">
        {items.length > QUEUE_VISIBLE ? (
          <button aria-controls="ops-queue-list" aria-expanded={expanded ? 'true' : 'false'} className="ops-button-link" data-testid="queue-toggle" onClick={() => onMode(expanded ? '' : 'all')} type="button">
            {expanded ? t.queueLess : t.queueMore(rest)}
          </button>
        ) : null}
        {expanded && long && mode !== 'full' ? (
          <button className="ops-button-link" data-testid="queue-show-all" onClick={() => onMode('full')} type="button">{t.queueShowAll(items.length)}</button>
        ) : null}
        {total > visible.length && total > items.length ? <span className="ops-muted">{t.queueShowing(visible.length, total)}</span> : null}
        {allHref ? (
          <Link
            className="ops-button-link ops-queue__all"
            data-testid="queue-all-link"
            id="ops-focus-queue-all"
            onClick={() => rememberFocus?.('ops-focus-queue-all')}
            state={listLinkState(linkState, { id: 'ops-focus-queue-all', target: listTarget, count: allCount })}
            to={allHref}
          >
            {t.queueAllOrders}
          </Link>
        ) : null}
      </div>
    </section>
  );
}

function TeamCards({ teams = [], role, lang, t, linkState, sectionNote, rememberFocus }) {
  return (
    <section className="ops-panel ops-teams" aria-labelledby="ops-teams-title">
      <SectionHeader id="ops-teams-title" title={t.teamsTitle} subtitle={t.teamsSubtitle} />
      {sectionNote}
      {teams.length ? (
        <ul className="ops-team-grid">
          {teams.map((team) => {
            const name = teamDisplayName(team, lang);
            return (
              <li className={`ops-team-card${team.teamKey === 'unowned' ? ' is-unowned' : ''}`} data-team={team.teamKey} key={team.teamKey}>
                <h3 className="ops-team-card__title">
                  <Link
                    aria-label={t.teamOpenAria(name, isNumber(team.orders) ? team.orders : 0)}
                    className="ops-team-card__link"
                    data-testid={`team-${team.teamKey}-open`}
                    id={`ops-focus-team-${team.teamKey}-open`}
                    onClick={() => rememberFocus?.(`ops-focus-team-${team.teamKey}-open`)}
                    state={listLinkState({ ...linkState, teamName: name }, { id: `ops-focus-team-${team.teamKey}-open`, target: team.targets?.orders, count: isNumber(team.orders) ? team.orders : null })}
                    to={targetHref(team.targets?.orders, { role }) || '#'}
                  >
                    <span className="ops-team-card__name">{name}</span>
                    <span className="ops-team-card__cta" aria-hidden="true">{t.teamOpen}<span className="ops-team-card__arrow">{lang === 'ar' ? '←' : '→'}</span></span>
                  </Link>
                </h3>
                <dl>
                  {TEAM_METRICS.map((metric) => (
                    <div className="ops-team-card__metric" key={metric}>
                      <dt>{t.teamMetrics[metric]}</dt>
                      <dd>
                        <DashboardLink
                          ariaLabel={t.teamAria(team[metric] ?? 0, t.teamMetrics[metric], name)}
                          id={`ops-focus-team-${team.teamKey}-${metric}`}
                          onNavigate={rememberFocus}
                          role={role}
                          state={{ ...linkState, teamName: name }}
                          target={team.targets?.[metric]}
                          testId={`team-${team.teamKey}-${metric}`}
                        >
                          {isNumber(team[metric]) ? team[metric] : '—'}
                        </DashboardLink>
                      </dd>
                    </div>
                  ))}
                </dl>
              </li>
            );
          })}
        </ul>
      ) : <p className="ops-muted">{t.teamsEmpty}</p>}
    </section>
  );
}

function DayCloseReadiness({ dayClose, role, t, sectionNote }) {
  if (!dayClose) return null;
  const targets = dayClose.targets || {};
  const time = dayClose.closedAtRiyadh?.time || riyadhTime(dayClose.closedAt);
  return (
    <section className="ops-panel ops-day-close" aria-labelledby="ops-day-close-title">
      <SectionHeader id="ops-day-close-title" title={t.dayCloseTitle} />
      {sectionNote}
      <dl className="ops-day-close__grid">
        <div>
          <dt>{t.awaitingReason}</dt>
          <dd><DashboardLink target={targets.awaitingReason} role={role} ariaLabel={`${dayClose.awaitingReason ?? '—'} ${t.awaitingReason}`} testId="day-close-awaiting">{isNumber(dayClose.awaitingReason) ? dayClose.awaitingReason : '—'}</DashboardLink></dd>
        </div>
        <div>
          <dt>{t.openFollowUps}</dt>
          <dd><DashboardLink target={targets.openFollowUps} role={role} ariaLabel={`${dayClose.openFollowUps ?? '—'} ${t.openFollowUps}`} testId="day-close-follow-ups">{isNumber(dayClose.openFollowUps) ? dayClose.openFollowUps : '—'}</DashboardLink></dd>
        </div>
        <div>
          <dt>{t.closeState}</dt>
          <dd data-testid="day-close-state" data-state={dayClose.state}>
            {t.dayCloseStates[dayClose.state] || dayClose.state}
            {dayClose.closedAt ? <small className="ops-muted"> {t.closedBy(dayClose.closedBy?.name, time)}</small> : null}
          </dd>
        </div>
      </dl>
      {targets.report ? <Link className="btn-primary ops-day-close__report" to={targetHref(targets.report, { role })}>{t.openReport}</Link> : null}
    </section>
  );
}

// The sticky command bar sits under the app's top bar: its measured height (0 when the bar is
// missing or not pinned) becomes --ops-sticky-top, kept current through resizes and wrapping.
export function useTopBarOffset(selector = '.ds-topbar') {
  const [offset, setOffset] = useState(0);
  useEffect(() => {
    if (typeof document === 'undefined') return undefined;
    const bar = document.querySelector(selector);
    if (!bar) return undefined;
    const measure = () => {
      const position = window.getComputedStyle(bar).position;
      const pinned = position === 'sticky' || position === 'fixed';
      setOffset(pinned ? Math.ceil(bar.getBoundingClientRect().height) : 0);
    };
    measure();
    const observer = typeof ResizeObserver === 'function' ? new ResizeObserver(measure) : null;
    observer?.observe(bar);
    window.addEventListener('resize', measure);
    return () => {
      observer?.disconnect();
      window.removeEventListener('resize', measure);
    };
  }, [selector]);
  return offset;
}

function useClock(intervalMs = 30000) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), intervalMs);
    return () => window.clearInterval(timer);
  }, [intervalMs]);
  return now;
}

// The operations manager's home (2026-12-01 design, section 5): decide, act, understand.
export default function OperationsCommandDashboard() {
  const { user } = useAuth();
  const { lang, isRTL } = useLang();
  const language = lang === 'en' ? 'en' : 'ar';
  const t = dashboardCopy(language);
  const role = user?.role;
  const location = useLocation();
  const navigate = useNavigate();
  const params = useMemo(() => new URLSearchParams(location.search || ''), [location.search]);
  const today = riyadhToday();
  const requestedDate = params.get('date');
  const date = isValidIsoDate(requestedDate) && requestedDate <= today ? requestedDate : '';
  const queueParam = params.get('queue');
  const queueMode = queueParam === 'full' ? 'full' : queueParam === 'all' ? 'all' : '';
  const windowKey = params.get('window') === '30' ? '30' : '7';
  const opsBase = operationsBasePath(role);
  const query = useOperationsDashboardView({ view: 'operations', date });
  const data = query.data;
  const now = useClock();
  const globalSearch = useOperationsGlobalSearch();
  const [searchOpen, setSearchOpen] = useState(false);
  const focusRestoredRef = useRef(false);
  const topOffset = useTopBarOffset();
  const rootStyle = useMemo(() => ({ '--ops-sticky-top': `${topOffset}px` }), [topOffset]);

  const updateParams = useCallback((patch) => {
    const next = new URLSearchParams(location.search || '');
    Object.entries(patch).forEach(([key, value]) => (value ? next.set(key, value) : next.delete(key)));
    const search = next.toString();
    navigate({ pathname: location.pathname, search: search ? `?${search}` : '' }, { replace: true });
  }, [location.pathname, location.search, navigate]);

  // Coming back from an order restores the date, queue expansion and focus (the hash names the link).
  useEffect(() => {
    if (focusRestoredRef.current || !data || typeof document === 'undefined') return;
    const hash = String(location.hash || '');
    if (!hash.startsWith('#ops-focus-')) return;
    const element = document.getElementById(hash.slice(1));
    if (!element) return;
    focusRestoredRef.current = true;
    const folded = element.closest?.('details');
    if (folded && !folded.open) folded.open = true;
    element.scrollIntoView?.({ block: 'center' });
    element.focus?.();
  }, [data, location.hash]);

  const returnTo = useMemo(() => ({
    path: location.pathname,
    search: (mode) => {
      const next = new URLSearchParams();
      if (date) next.set('date', date);
      const effective = mode === 'full' || queueMode === 'full' ? 'full' : mode || queueMode;
      if (effective) next.set('queue', effective);
      if (windowKey !== '7') next.set('window', windowKey);
      const text = next.toString();
      return text ? `?${text}` : '';
    },
  }), [date, location.pathname, queueMode, windowKey]);
  const linkState = useMemo(() => ({ from: 'operations-dashboard', returnTo: `${returnTo.path}${returnTo.search('')}` }), [returnTo]);

  // A number opens its list as a new history entry; the current entry first records the link, so
  // the browser back button returns to the same date, queue state and focused number.
  const rememberFocus = useCallback((id) => {
    if (!id) return;
    focusRestoredRef.current = true;
    navigate({ pathname: location.pathname, search: location.search, hash: `#${id}` }, { replace: true });
  }, [location.pathname, location.search, navigate]);

  const openSearchOrder = useCallback((order) => {
    if (!order?.id) return;
    navigate(`${opsBase}/orders/${encodeURIComponent(order.id)}`, { state: { from: 'operations-dashboard', returnTo: `${returnTo.path}${returnTo.search('')}`, order } });
  }, [navigate, opsBase, returnTo]);

  const command = data?.command || null;
  const countdown = closeCountdown(command, now);
  const syncState = command?.syncState || 'unknown';
  const sectionStatus = data?.sectionStatus || {};
  const problems = sectionProblems(sectionStatus);
  const ordersNote = <SectionNote status={sectionStatus.orders} name={t.sections.orders} t={t} />;
  const countersByKey = new Map((data?.counters || []).map((counter) => [counter.key, counter]));
  const counters = COUNTER_ORDER.map((key) => countersByKey.get(key)).filter(Boolean);
  const isPastDate = Boolean(date && date < today);
  const updatedTime = riyadhTime(query.lastSuccessAt ? new Date(query.lastSuccessAt).toISOString() : data?.asOf);
  const closeText = countdown.state === 'open'
    ? t.close.open(durationText(countdown.minutes, language))
    : countdown.state === 'close_due'
      ? t.close.close_due
      : countdown.state === 'closed'
        ? t.close.closed(riyadhTime(countdown.closedAt))
        : t.close.unknown;

  const header = (
    <header className={`ops-command${globalSearch.hasSearched ? ' has-results' : ''}${searchOpen ? ' is-search-open' : ''}`} data-testid="command-bar">
      <div className="ops-command__row">
        <div className="ops-command__title">
          <p className="ops-eyebrow">{t.eyebrow}</p>
          <h1>{t.title}</h1>
        </div>
        <OperationsWorkspaceSwitcher role={role} current="dashboard" lang={language} />
        <div className="ops-command__actions">
          <button aria-expanded={searchOpen ? 'true' : 'false'} aria-controls="ops-command-search" className="ops-icon-button ops-command__search-toggle" onClick={() => setSearchOpen((value) => !value)} type="button">
            {searchOpen ? <FiX aria-hidden="true" /> : <FiSearch aria-hidden="true" />}<span className="sr-only">{searchOpen ? t.searchClose : t.searchToggle}</span>
          </button>
          <button className="ops-icon-button" disabled={query.refreshing} onClick={query.refresh} type="button" data-testid="dashboard-refresh">
            <FiRefreshCw aria-hidden="true" /><span className="sr-only">{query.refreshing ? t.refreshing : t.refresh}</span>
          </button>
        </div>
      </div>
      <div className="ops-command__line">
      <div className="ops-command__status">
        <DashboardLink target={command?.targets?.sync} role={role} className={`ops-chip ops-chip--${SYNC_TONE[syncState] || 'neutral'}`} testId="sync-health" title={t.sync.label}>
          <SeverityMark severity={syncState === 'fresh' ? 'none' : syncState === 'late' ? 'warning' : syncState === 'needs_review' ? 'critical' : 'unknown'} t={t} />
          <span className="ops-chip__full">{`${t.sync[syncState] || t.sync.unknown}${isNumber(command?.minutesSinceSync) ? ` · ${t.sync.since(durationText(command.minutesSinceSync, language))}` : ''}`}</span>
          <span className="ops-chip__short" aria-hidden="true">{isNumber(command?.minutesSinceSync) ? durationText(command.minutesSinceSync, language) : (t.sync[syncState] || t.sync.unknown)}</span>
        </DashboardLink>
        <DashboardLink target={command?.targets?.close} role={role} className={`ops-chip ops-chip--${CLOSE_TONE[countdown.state]}`} testId="close-countdown" title={t.close.label}>
          <span className="ops-chip__full" data-state={countdown.state}>{closeText}</span>
          <span className="ops-chip__short" aria-hidden="true">{countdown.state === 'open' ? `${t.close.short} ${durationText(countdown.minutes, language)}` : closeText}</span>
        </DashboardLink>
        <label className="ops-command__date">
          <span className="sr-only">{t.dateLabel}</span>
          <input max={today} onChange={(event) => updateParams({ date: event.target.value && event.target.value !== today ? event.target.value : '' })} type="date" value={date || today} aria-label={t.dateLabel} />
        </label>
        {updatedTime ? <span className="ops-muted ops-command__updated">{t.updated(updatedTime)}</span> : null}
      </div>
      <div className="ops-command__search" id="ops-command-search">
        <OperationsGlobalSearch
          compact
          error={globalSearch.error}
          hasSearched={globalSearch.hasSearched}
          lang={language}
          loading={globalSearch.loading}
          onClear={globalSearch.clearSearch}
          onOpenOrder={openSearchOrder}
          onPageChange={globalSearch.runSearch}
          onQueryChange={globalSearch.setQuery}
          onSubmit={globalSearch.handleSubmit}
          query={globalSearch.query}
          result={globalSearch.result}
        />
      </div>
      </div>
      <SectionNote status={sectionStatus.command} name={t.sections.command} t={t} />
    </header>
  );

  if (!data) {
    return (
      <section className="page-shell reports-ui ops-dashboard" dir={isRTL ? 'rtl' : 'ltr'} aria-busy={query.loading ? 'true' : 'false'} style={rootStyle}>
        {header}
        <div className="ops-panel">
          {query.loading || !query.error
            ? <div role="status" data-testid="dashboard-skeleton"><span className="sr-only">{t.loading}</span><Skeleton lines={8} /></div>
            : <ErrorState message={t.loadFailed} requestId={query.requestId} onRetry={query.refresh} lang={language} retryLabel={t.retry} />}
        </div>
      </section>
    );
  }

  return (
    <section className="page-shell reports-ui ops-dashboard" dir={isRTL ? 'rtl' : 'ltr'} aria-busy={query.refreshing ? 'true' : 'false'} style={rootStyle}>
      {header}

      {query.error ? (
        <div className="ops-banner ops-banner--stale" role="status" data-testid="refresh-failed">
          <span>{t.refreshFailed(updatedTime || '—')}</span>
          {query.requestId ? <code>{query.requestId}</code> : null}
          <button className="ops-button-link" onClick={query.refresh} type="button">{t.retry}</button>
        </div>
      ) : null}
      {problems.length ? (
        <div className="ops-banner ops-banner--partial" role="status" data-testid="section-problems">
          <strong>{t.sectionProblem}:</strong>{' '}
          {problems.map((problem) => `${t.sections[problem.key]} (${t.sectionState[problem.state] || problem.state})`).join(language === 'ar' ? '، ' : ', ')}
        </div>
      ) : null}
      {isPastDate ? <p className="ops-banner ops-banner--past" role="note">{t.pastDateNote}</p> : null}

      <section className="ops-now" aria-labelledby="ops-now-title">
        <h2 className="sr-only" id="ops-now-title">{t.nowTitle}</h2>
        <ul className="ops-now__grid" data-testid="now-strip">
          {counters.map((counter) => <NowTile counter={counter} key={counter.key} linkState={linkState} rememberFocus={rememberFocus} role={role} t={t} />)}
        </ul>
      </section>

      <div className="ops-main-grid">
        <ActionQueue
          items={data.actionQueue || []}
          lang={language}
          linkState={linkState}
          listTarget={{ kind: 'orders', category: 'action_needed', date: data.date, asOf: data.asOf }}
          mode={queueMode}
          onMode={(mode) => updateParams({ queue: mode })}
          rememberFocus={rememberFocus}
          returnTo={returnTo}
          role={role}
          sectionNote={ordersNote}
          t={t}
          total={data.actionQueueTotal ?? (data.actionQueue || []).length}
        />
        <TodayFlow flow={data.flow} lang={language} linkState={linkState} rememberFocus={rememberFocus} role={role} sectionNote={ordersNote} t={t} />
      </div>

      <TeamCards lang={language} linkState={linkState} rememberFocus={rememberFocus} role={role} sectionNote={ordersNote} t={t} teams={data.teams || []} />

      <DashboardTrends
        lang={language}
        onWindowChange={(key) => updateParams({ window: key === '7' ? '' : key })}
        role={role}
        sectionNote={<SectionNote status={sectionStatus.trends} name={t.sections.trends} t={t} />}
        t={t}
        trends={data.trends}
        windowKey={windowKey}
      />

      <DayCloseReadiness
        dayClose={data.dayClose}
        role={role}
        sectionNote={<SectionNote status={sectionStatus.dayClose} name={t.sections.dayClose} t={t} />}
        t={t}
      />
    </section>
  );
}
