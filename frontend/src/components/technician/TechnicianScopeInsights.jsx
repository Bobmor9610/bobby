import React from 'react';
import { formatTechnicianScopeDate } from '../../utils/technicianWorkspaceSections';

const fill = (template, count) => String(template).replace('{count}', count);

function scopeStats(sectionKey, copy, metrics, totals, isManager) {
  const ordersTotal = totals.orders ?? metrics.orders;
  const devicesTotal = totals.devices ?? metrics.devices;
  const stats = [
    { key: 'orders', label: copy.scopeOrders, value: ordersTotal },
    { key: 'devices', label: copy.scopeDevices, value: devicesTotal },
  ];
  if (sectionKey === 'today') {
    stats.push({ key: 'in-transit', label: copy.inTransit, value: metrics.inTransit });
    stats.push({ key: 'coordinated', label: copy.coordinated, value: metrics.coordinated });
  }
  if (sectionKey === 'tomorrow') {
    stats.push({ key: 'coordinated', label: copy.coordinated, value: metrics.coordinated });
    stats.push({ key: 'not-coordinated', label: copy.notCoordinated, value: metrics.notCoordinated, tone: metrics.notCoordinated ? 'warning' : '' });
  }
  if (sectionKey === 'week') {
    stats.push({ key: 'days', label: copy.daysWithTasks, value: totals.daysWithTasks });
    stats.push({ key: 'not-coordinated', label: copy.notCoordinated, value: metrics.notCoordinated, tone: metrics.notCoordinated ? 'warning' : '' });
  }
  if (isManager) {
    stats.push({ key: 'pending-distribution', label: copy.pendingDistribution, value: metrics.pendingDistribution, tone: metrics.pendingDistribution ? 'warning' : '' });
    if (sectionKey !== 'week') {
      stats.push({ key: 'warehouse', label: copy.warehouseNotReceived, value: metrics.warehouseNotReceived, tone: metrics.warehouseNotReceived ? 'warning' : '' });
    }
  }
  return stats;
}

export default function TechnicianScopeInsights({
  activeTechnicianIds = '',
  copy,
  isManager,
  lang,
  metrics,
  onClearTechnician,
  onOpenDay,
  onSelectTechnician,
  partial,
  sectionKey,
  teamLoad = [],
  totals = {},
  weekDays,
}) {
  const stats = scopeStats(sectionKey, copy, metrics, {
    ...totals,
    daysWithTasks: weekDays ? weekDays.days.filter((day) => day.orders > 0).length : undefined,
  }, isManager);
  const selectedIds = String(activeTechnicianIds || '').split(',').filter(Boolean);

  return <section className={`technician-scope-insights is-${sectionKey}`} data-testid="technician-scope-insights">
    <dl className="technician-scope-stats">
      {stats.map((stat) => <div className={stat.tone ? `tone-${stat.tone}` : ''} key={stat.key}>
        <dt>{stat.label}</dt>
        <dd>{stat.value == null ? '—' : stat.value}</dd>
      </div>)}
    </dl>
    {partial ? <p className="technician-scope-note">{fill(copy.partialNote, metrics.orders)}</p> : null}

    {weekDays ? <div className="technician-week-plan">
      <div className="technician-insight-head">
        <h2>{copy.weekPlan}</h2>
        <p className="muted">{copy.weekPlanHint}</p>
      </div>
      <ol>
        {weekDays.days.map((day) => <li key={day.date}>
          <button className={day.orders ? 'has-orders' : ''} onClick={() => onOpenDay(day.date)} type="button">
            <span>{formatTechnicianScopeDate(day.date, lang)}</span>
            <strong>{day.orders}</strong>
            <small>{day.devices} {copy.devicesShort}</small>
          </button>
        </li>)}
      </ol>
      {weekDays.undated ? <p className="technician-scope-note">{fill(copy.undated, weekDays.undated)}</p> : null}
    </div> : null}

    {isManager ? <div className="technician-team-load">
      <div className="technician-insight-head">
        <h2>{copy.teamLoad}</h2>
        <p className="muted">{selectedIds.length ? copy.teamFilterActive : copy.teamLoadHint}</p>
        {selectedIds.length ? <button className="btn-light" onClick={onClearTechnician} type="button">{copy.clearTechnicianFilter}</button> : null}
      </div>
      {teamLoad.length ? <ul>
        {teamLoad.map((row) => <li key={row.id}>
          <button aria-pressed={selectedIds.includes(row.id)} onClick={() => onSelectTechnician(row.id)} type="button">
            <span>{row.name}</span>
            <strong>{row.orders} {copy.ordersShort}</strong>
            <small>{row.devices} {copy.devicesShort}{row.inTransit ? ` · ${copy.inTransit}: ${row.inTransit}` : ''}</small>
          </button>
        </li>)}
      </ul> : <p className="tech-empty-state">{copy.teamLoadEmpty}</p>}
    </div> : null}
  </section>;
}
