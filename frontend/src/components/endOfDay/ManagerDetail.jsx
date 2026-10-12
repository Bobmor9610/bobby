import React from 'react';
import CarryForwardTable from './CarryForwardTable';
import ManagerActionFields from './ManagerActionFields';
import PerformanceTrend from './PerformanceTrend';

export default function ManagerDetail({ manager, carryForward, action, onActionChange, lang = 'ar', loadingMore, onLoadMore }) {
  if (!manager) return null;
  const ar = lang === 'ar';
  const managerCarry = { ...carryForward, items: (carryForward?.items || []).filter((item) => item.managerKey === manager.managerKey) };
  return (
    <section className="panel manager-detail" aria-labelledby="manager-detail-title">
      <div className="panel-header"><div><p className="eyebrow">{ar ? 'طبقة مدير العمليات' : 'Operations management layer'}</p><h2 id="manager-detail-title">{manager.managerName}</h2></div><PerformanceTrend trend={manager.direction} lang={lang} /></div>
      <div className="component-score-grid">{(manager.components || []).map((component) => <article key={component.key}><span>{component.key}</span><strong>{component.score === null ? '—' : component.score}</strong><small>{component.numerator}/{component.denominator} · {component.appliedWeight}%</small></article>)}</div>
      <h3>{ar ? 'الفنيون كأدلة تنفيذ' : 'Technicians as execution evidence'}</h3>
      <div className="technician-evidence-grid">{(manager.technicians || []).map((technician) => <span key={technician.technicianId || 'unassigned'}>{technician.technicianName}: {technician.completed}/{technician.total}</span>)}</div>
      <CarryForwardTable carryForward={managerCarry} lang={lang} loading={loadingMore} onLoadMore={onLoadMore} />
      <ManagerActionFields value={action} onChange={onActionChange} lang={lang} />
    </section>
  );
}
