import React from 'react';
import { Link } from 'react-router-dom';
import { SectionHeader, Sparkline } from '../../reportsUi';
import { isNumber, targetHref } from '../../../utils/operationsDashboard';

const WINDOWS = ['7', '30'];

function CountLine({ values, label, lang }) {
  const width = 96;
  const height = 28;
  const known = values.map((value, index) => ({ value, index })).filter((point) => isNumber(point.value));
  if (known.length < 2) return null;
  const max = Math.max(1, ...known.map((point) => point.value));
  const step = values.length > 1 ? width / (values.length - 1) : 0;
  const x = (index) => (lang === 'en' ? index * step : width - index * step);
  const y = (value) => height - 3 - (value / max) * (height - 6);
  return (
    <svg className="r-sparkline" viewBox={`-3 0 ${width + 6} ${height}`} width={width} height={height} role="img" aria-label={label}>
      <polyline fill="none" stroke="currentColor" strokeWidth="1.5" points={known.map((point) => `${x(point.index)},${y(point.value)}`).join(' ')} />
    </svg>
  );
}

const percent = (ratio) => (ratio && isNumber(ratio.value) ? `${Math.round(ratio.value * 10) / 10}%` : null);

// Trend figures are period or day aggregates, not order lists (API.md, operations dashboard: the
// trend exception). The numbers are plain text; a separate, differently styled link opens the page
// that explains them, with a caption saying so.
function Details({ target, role, caption, t, testId }) {
  const href = targetHref(target, { role });
  return (
    <p className="ops-details">
      <span>{caption}</span>
      {href ? <Link className="ops-details-link" data-testid={testId} to={href}>{t.viewDetails}</Link> : null}
    </p>
  );
}

function Ratio({ label, ratio, t, testId }) {
  const value = percent(ratio);
  return (
    <div className="ops-trend__metric">
      <dt>{label}</dt>
      <dd>
        {value === null ? <span className="ops-muted">{t.notAvailable}</span> : <span className="ops-num is-plain" data-testid={testId}>{value}</span>}
        {value !== null ? <small className="ops-muted"> {t.ratio(ratio.numerator, ratio.denominator)}</small> : null}
      </dd>
    </div>
  );
}

export default function DashboardTrends({ trends, role, lang = 'ar', t, windowKey = '7', onWindowChange, sectionNote = null }) {
  const window = trends?.windows?.[windowKey] || null;
  const targets = window?.targets || {};
  const periodTarget = windowKey === '30' ? targets.monthly : targets.weekly;
  const points = (Array.isArray(trends?.points) ? trends.points : [])
    .filter((point) => !window || (point.date >= window.fromDate && point.date <= window.toDate))
    .slice()
    .sort((left, right) => String(left.date).localeCompare(String(right.date)));
  const completionPoints = points.map((point) => ({
    operationalDate: point.date,
    source: point.source === 'unavailable' || !(Number(point.total) > 0) ? 'unavailable' : point.source === 'live' ? 'live' : 'snapshot',
    score: Number(point.total) > 0 ? Math.round((Number(point.completed) / Number(point.total)) * 1000) / 10 : null,
  }));
  const returns = Array.isArray(window?.returns) ? window.returns : [];
  const latestReturn = returns.slice().reverse().find((day) => isNumber(day.open) || isNumber(day.overdue)) || null;
  const reasons = Array.isArray(window?.carryForwardReasons) ? window.carryForwardReasons : [];
  const cities = window?.delayedCities;
  const periodCaption = windowKey === '30' ? t.detailsCaptionMonth : t.detailsCaptionWeek;

  return (
    <section className="ops-panel ops-trends" aria-labelledby="ops-trends-title">
      <SectionHeader
        id="ops-trends-title"
        title={t.trendsTitle}
        subtitle={t.trendsSubtitle}
        actions={(
          <div className="ops-switch" role="group" aria-label={t.windowGroup}>
            {WINDOWS.map((key) => (
              <button aria-pressed={windowKey === key ? 'true' : 'false'} key={key} onClick={() => onWindowChange?.(key)} type="button">{t.window(key)}</button>
            ))}
          </div>
        )}
      />
      {sectionNote}
      {!window ? <p className="ops-muted">{t.notAvailable}</p> : (
        <div className="ops-trends__grid">
          <div className="ops-trend">
            <dl className="ops-trend--rates">
              <Ratio label={t.completion} ratio={window.completion} t={t} testId="trend-completion" />
              <Ratio label={t.carryForward} ratio={window.carryForward} t={t} testId="trend-carry-forward" />
              <div className="ops-trend__metric">
                <dt className="sr-only">{t.completion}</dt>
                <dd><Sparkline points={completionPoints} lang={lang} /></dd>
              </div>
            </dl>
            <p className="ops-muted ops-trend__days">{t.daysAvailable(window.daysAvailable ?? 0)}</p>
            <Details target={periodTarget} role={role} caption={periodCaption} t={t} testId="trend-rates-details" />
          </div>

          <div className="ops-trend">
            <h3>{t.reasons}</h3>
            {reasons.length ? (
              <ul className="ops-trend__list" data-testid="trend-reasons">
                {reasons.map((reason) => (
                  <li key={reason.key}>
                    <span>{t.reasonNames[reason.key] || reason.key}</span>
                    <span className="ops-num is-plain">{reason.value}</span>
                  </li>
                ))}
              </ul>
            ) : <p className="ops-muted">{t.notAvailable}</p>}
            <Details target={periodTarget} role={role} caption={periodCaption} t={t} testId="trend-reasons-details" />
          </div>

          <div className="ops-trend">
            <h3>{t.delayedCities}</h3>
            {Array.isArray(cities) && cities.length ? (
              <ul className="ops-trend__list" data-testid="delayed-cities">
                {cities.map((city) => (
                  <li key={city.city}>
                    <span>{city.city}</span>
                    <span className="ops-num is-plain" title={t.citiesNoList}>{city.lateOrders}</span>
                  </li>
                ))}
              </ul>
            ) : <p className="ops-muted">{t.notAvailable}</p>}
            {Array.isArray(cities) && cities.length ? <p className="ops-muted ops-caption">{t.citiesNoList}</p> : null}
          </div>

          <div className="ops-trend">
            <h3>{t.returnsTrend}</h3>
            {latestReturn ? (
              <>
                <CountLine values={returns.map((day) => day.open)} label={`${t.returnsTrend}: ${returns.map((day) => (isNumber(day.open) ? day.open : '—')).join(', ')}`} lang={lang} />
                <ul className="ops-trend__list" data-testid="trend-returns">
                  <li>
                    <span>{`${t.returnsOpen} (${latestReturn.date})`}</span>
                    <span className="ops-num is-plain">{isNumber(latestReturn.open) ? latestReturn.open : '—'}</span>
                  </li>
                  <li>
                    <span>{t.returnsOverdue}</span>
                    <span className="ops-num is-plain">{isNumber(latestReturn.overdue) ? latestReturn.overdue : '—'}</span>
                  </li>
                </ul>
                <Details target={{ kind: 'daily_report', date: latestReturn.date }} role={role} caption={t.detailsCaptionDay} t={t} testId="trend-returns-details" />
              </>
            ) : <p className="ops-muted">{t.notAvailable}</p>}
          </div>
        </div>
      )}
      <p className="ops-trends__links">
        {targets.weekly ? <Link className="btn-light" to={targetHref(targets.weekly, { role })}>{t.weekly}</Link> : null}
        {targets.monthly ? <Link className="btn-light" to={targetHref(targets.monthly, { role })}>{t.monthly}</Link> : null}
        {targets.report ? <Link className="btn-light" to={targetHref(targets.report, { role })}>{t.endOfDayReport}</Link> : null}
      </p>
    </section>
  );
}
