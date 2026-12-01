import React from 'react';
import { SectionHeader } from '../../reportsUi';
import DashboardLink from './DashboardLink';
import { hourLabel, isNumber } from '../../../utils/operationsDashboard';

const WIDTH = 320;
const HEIGHT = 120;
const PAD = 14;

const sum = (hours, key) => hours.reduce((total, hour) => total + (Number(hour[key]) || 0), 0);

// The visible hour window: every hour with a value plus the current hour, at least 08:00–18:00.
export function flowHourRange(hours = [], currentHour = null) {
  const active = hours.filter((hour) => (hour.planned || hour.started || hour.completed)).map((hour) => hour.hour);
  if (isNumber(currentHour)) active.push(currentHour);
  const first = Math.min(8, ...active);
  const last = Math.max(18, ...active);
  return { first: Math.max(0, first), last: Math.min(23, last) };
}

function FlowChart({ rows, currentHour, lang, t }) {
  const max = Math.max(1, ...rows.flatMap((row) => [row.planned, row.started, row.completed].map((value) => Number(value) || 0)));
  const step = rows.length > 1 ? (WIDTH - PAD * 2) / (rows.length - 1) : 0;
  // Time runs in the reading direction: right to left in Arabic.
  const x = (index) => (lang === 'en' ? PAD + index * step : WIDTH - PAD - index * step);
  const y = (value) => HEIGHT - PAD - ((Number(value) || 0) / max) * (HEIGHT - PAD * 2);
  const line = (key) => rows.map((row, index) => `${x(index)},${y(row[key])}`).join(' ');
  const currentIndex = rows.findIndex((row) => row.hour === currentHour);
  const label = t.flowAria(sum(rows, 'planned'), sum(rows, 'started'), sum(rows, 'completed'));
  return (
    <figure className="ops-flow__figure">
      <svg className="ops-flow__chart" viewBox={`0 0 ${WIDTH} ${HEIGHT}`} role="img" aria-label={label} preserveAspectRatio="none">
        <line className="ops-flow__axis" x1={PAD} x2={WIDTH - PAD} y1={HEIGHT - PAD} y2={HEIGHT - PAD} />
        {currentIndex >= 0 ? (
          <line className="ops-flow__now" data-testid="flow-current-hour" x1={x(currentIndex)} x2={x(currentIndex)} y1={PAD / 2} y2={HEIGHT - PAD}>
            <title>{`${t.currentHour} ${hourLabel(currentHour)}`}</title>
          </line>
        ) : null}
        <polyline className="ops-flow__line ops-flow__line--planned" data-series="planned" points={line('planned')} />
        <polyline className="ops-flow__line ops-flow__line--started" data-series="started" points={line('started')} />
        <polyline className="ops-flow__line ops-flow__line--completed" data-series="completed" points={line('completed')} />
        {rows.map((row, index) => (
          <rect className="ops-flow__marker" key={row.hour} x={x(index) - 2} y={y(row.completed) - 2} width="4" height="4" />
        ))}
      </svg>
      <figcaption className="ops-flow__legend">
        <span><svg aria-hidden="true" width="22" height="6"><line x1="0" x2="22" y1="3" y2="3" className="ops-flow__line ops-flow__line--planned" /></svg>{t.planned}</span>
        <span><svg aria-hidden="true" width="22" height="6"><line x1="0" x2="22" y1="3" y2="3" className="ops-flow__line ops-flow__line--started" /></svg>{t.started}</span>
        <span><svg aria-hidden="true" width="22" height="6"><line x1="0" x2="22" y1="3" y2="3" className="ops-flow__line ops-flow__line--completed" /><rect x="9" y="1" width="4" height="4" className="ops-flow__marker" /></svg>{t.completed}</span>
        <span className="ops-flow__range">{`${hourLabel(rows[0]?.hour ?? 0)} – ${hourLabel(rows[rows.length - 1]?.hour ?? 23)}`}</span>
      </figcaption>
    </figure>
  );
}

export default function TodayFlow({ flow, role, lang = 'ar', t, linkState, rememberFocus, sectionNote = null }) {
  const hours = Array.isArray(flow?.hours) ? flow.hours : [];
  const { first, last } = flowHourRange(hours, flow?.currentHour);
  const byHour = new Map(hours.map((hour) => [hour.hour, hour]));
  const rows = [];
  for (let hour = first; hour <= last; hour += 1) {
    rows.push(byHour.get(hour) || { hour, planned: 0, started: 0, completed: 0, targets: {} });
  }
  const unscheduled = flow?.unscheduledTime || null;
  return (
    <section className="ops-panel ops-flow" aria-labelledby="ops-flow-title">
      <SectionHeader id="ops-flow-title" title={t.flowTitle} subtitle={t.flowSubtitle} />
      {sectionNote}
      {hours.length ? <FlowChart rows={rows} currentHour={flow?.currentHour} lang={lang} t={t} /> : <p className="ops-muted">{t.flowEmpty}</p>}
      {unscheduled ? (
        <p className="ops-flow__unscheduled">
          <span>{t.unscheduled}</span>{' '}
          <DashboardLink id="ops-focus-flow-unscheduled" onNavigate={rememberFocus} target={unscheduled.target} role={role} state={linkState} ariaLabel={`${unscheduled.planned} ${t.unscheduled}`} testId="flow-unscheduled">
            {unscheduled.planned}
          </DashboardLink>
        </p>
      ) : null}
      {hours.length ? (
        <details className="ops-flow__table-wrap">
          <summary>{t.flowTable}</summary>
          <div className="r-table-wrap">
            <table className="r-table ops-flow__table">
              <caption className="sr-only">{t.flowTable}</caption>
              <thead><tr><th scope="col">{t.hour}</th><th scope="col" className="is-numeric">{t.planned}</th><th scope="col" className="is-numeric">{t.started}</th><th scope="col" className="is-numeric">{t.completed}</th></tr></thead>
              <tbody>
                {rows.map((row) => (
                  <tr key={row.hour} className={row.hour === flow?.currentHour ? 'is-current' : ''}>
                    <th scope="row" data-label={t.hour}>{hourLabel(row.hour)}</th>
                    {['planned', 'started', 'completed'].map((key) => (
                      <td className="is-numeric" data-label={t[key]} key={key}>
                        <DashboardLink id={`ops-focus-flow-${key}-${row.hour}`} onNavigate={rememberFocus} target={row.targets?.[key]} role={role} state={linkState} ariaLabel={`${row[key] || 0} ${t[key]} ${hourLabel(row.hour)}`} testId={`flow-${key}-${row.hour}`}>
                          {row[key] || 0}
                        </DashboardLink>
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </details>
      ) : null}
    </section>
  );
}
