import React from 'react';
import { Link } from 'react-router-dom';
import CarryForwardTable from './CarryForwardTable';
import ManagerActionFields from './ManagerActionFields';
import PerformanceTrend from './PerformanceTrend';
import { DataTable, ScoreBar } from '../reportsUi';

export default function ManagerDetail({ manager, carryForward, action, onActionChange, lang = 'ar', loadingMore, onLoadMore, historyPoints = [], orderPath = (id) => `/operations-manager/orders/${encodeURIComponent(id)}` }) {
  if (!manager) return null;
  const ar = lang === 'ar';
  const managerCarry = { ...carryForward, items: (carryForward?.items || []).filter((item) => item.managerKey === manager.managerKey) };
  const awaitingReason = (Array.isArray(manager.carryForward) ? manager.carryForward : managerCarry.items).filter((item) => item.reasonCategory === 'awaiting_reason');
  return (
    <section className="panel manager-detail" aria-labelledby="manager-detail-title">
      <div className="panel-header"><div><p className="eyebrow">{ar ? 'طبقة مدير العمليات' : 'Operations management layer'}</p><h2 id="manager-detail-title">{manager.managerName}</h2></div><PerformanceTrend trend={manager.direction} points={historyPoints} lang={lang} /></div>
      <ScoreBar score={manager.score} components={manager.components} lang={lang} />
      <div className="component-score-grid">{(manager.components || []).map((component) => <article key={component.key}><span>{component.key}</span><strong>{component.score === null ? '—' : component.score}</strong><small>{component.numerator}/{component.denominator} · {component.appliedWeight}%</small></article>)}</div>
      <h3>{ar ? 'الفنيون كأدلة تنفيذ' : 'Technicians as execution evidence'}</h3>
      <div className="technician-evidence-grid">{(manager.technicians || []).map((technician) => <span key={technician.technicianId || 'unassigned'}>{technician.technicianName}: {technician.completed}/{technician.total}</span>)}</div>
      {awaitingReason.length ? (
        <DataTable
          caption={ar ? 'طلبات بانتظار سبب' : 'Orders awaiting a reason'}
          rows={awaitingReason}
          rowKey={(item) => `${item.managerKey || ''}-${item.id}`}
          columns={[
            { key: 'requestNumber', label: ar ? 'الطلب' : 'Order', render: (item) => item.requestNumber || item.id },
            { key: 'cohort', label: ar ? 'الفئة' : 'Cohort' },
            { key: 'link', label: ar ? 'فتح' : 'Open', render: (item) => <Link to={orderPath(item.id)}>{ar ? 'فتح الطلب' : 'Open order'}</Link> },
          ]}
        />
      ) : null}
      <CarryForwardTable carryForward={managerCarry} lang={lang} loading={loadingMore} onLoadMore={onLoadMore} />
      <ManagerActionFields value={action} onChange={onActionChange} lang={lang} />
    </section>
  );
}
