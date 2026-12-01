import React from 'react';
import { Link } from 'react-router-dom';
import AddReasonAction from './AddReasonAction';
import CarryForwardTable from './CarryForwardTable';
import ManagerActionFields from './ManagerActionFields';
import PerformanceTrend from './PerformanceTrend';
import { DataTable, ScoreBar } from '../reportsUi';
import { componentName, findComponent, reasonClassText } from '../../utils/dayCloseCopy';

export const AWAITING_REASON_SECTION_ID = 'awaiting-reason-section';

export default function ManagerDetail({ manager, carryForward, action, onActionChange, lang = 'ar', loadingMore, onLoadMore, historyPoints = [], returnTo = '', orderPath = (id) => `/operations-manager/orders/${encodeURIComponent(id)}` }) {
  if (!manager) return null;
  const ar = lang === 'ar';
  const managerCarry = { ...carryForward, items: (carryForward?.items || []).filter((item) => item.managerKey === manager.managerKey) };
  const awaitingReason = (Array.isArray(manager.carryForward) ? manager.carryForward : managerCarry.items).filter((item) => item.reasonCategory === 'awaiting_reason');
  // Policy v3 evidence: carry-forward points per order and late closures (completed at/after 22:00).
  const carryEvidence = findComponent(manager, 'carry_forward_discipline')?.evidence || [];
  const lateClosures = findComponent(manager, 'closure_quality')?.lateClosures || [];
  return (
    <section className="panel manager-detail" aria-labelledby="manager-detail-title">
      <div className="panel-header"><div><p className="eyebrow">{ar ? 'طبقة مدير العمليات' : 'Operations management layer'}</p><h2 id="manager-detail-title">{manager.managerName}</h2></div><PerformanceTrend trend={manager.direction} points={historyPoints} lang={lang} /></div>
      <ScoreBar score={manager.score} components={manager.components} lang={lang} />
      <div className="component-score-grid">{(manager.components || []).map((component) => <article key={component.key}><span>{componentName(component.key, lang)}</span><strong>{component.score === null ? '—' : component.score}</strong><small>{component.numerator}/{component.denominator} · {component.appliedWeight}%</small></article>)}</div>
      <h3>{ar ? 'الفنيون كأدلة تنفيذ' : 'Technicians as execution evidence'}</h3>
      <div className="technician-evidence-grid">{(manager.technicians || []).map((technician) => <span key={technician.technicianId || 'unassigned'}>{technician.technicianName}: {technician.completed}/{technician.total}</span>)}</div>
      {carryEvidence.length ? (
        <DataTable
          caption={ar ? 'انضباط الترحيل: نقاط كل طلب مرحّل' : 'Carry-forward discipline: points per carried order'}
          rows={carryEvidence}
          lang={lang}
          rowKey={(item) => `carry-${item.id}`}
          columns={[
            { key: 'requestNumber', sortable: true, sortValue: (item) => item.requestNumber || item.id, label: ar ? 'الطلب' : 'Order', render: (item) => item.requestNumber || item.id },
            { key: 'reasonClass', sortable: true, sortValue: (item) => reasonClassText(item.reasonClass, lang), label: ar ? 'فئة السبب' : 'Reason category', render: (item) => reasonClassText(item.reasonClass, lang) },
            { key: 'priorBacklog', label: ar ? 'متأخر سابق' : 'Prior backlog', render: (item) => {
              if (!item.priorBacklog) return '—';
              // A customer reason carries no backlog surcharge.
              return item.reasonClass === 'customer_reason' ? (ar ? 'نعم' : 'Yes') : (ar ? 'نعم (+0.5)' : 'Yes (+0.5)');
            } },
            { key: 'points', sortable: true, label: ar ? 'النقاط' : 'Points', numeric: true },
          ]}
        />
      ) : null}
      {lateClosures.length ? (
        <DataTable
          caption={ar ? 'جودة الإغلاق: طلبات أُغلقت بعد 22:00' : 'Closure quality: orders closed after 22:00'}
          rows={lateClosures}
          lang={lang}
          rowKey={(item) => `late-${item.id}`}
          columns={[
            { key: 'requestNumber', sortable: true, sortValue: (item) => item.requestNumber || item.id, label: ar ? 'الطلب' : 'Order', render: (item) => item.requestNumber || item.id },
            { key: 'completedAtRiyadh', sortable: true, label: ar ? 'وقت الإغلاق (الرياض)' : 'Closed at (Riyadh)', numeric: true },
          ]}
        />
      ) : null}
      {awaitingReason.length ? (
        <div id={AWAITING_REASON_SECTION_ID}>
        <DataTable
          caption={ar ? 'طلبات بانتظار سبب' : 'Orders awaiting a reason'}
          rows={awaitingReason}
          lang={lang}
          rowKey={(item) => `${item.managerKey || ''}-${item.id}`}
          columns={[
            { key: 'requestNumber', sortable: true, sortValue: (item) => item.requestNumber || item.id, label: ar ? 'الطلب' : 'Order', render: (item) => item.requestNumber || item.id },
            { key: 'cohort', sortable: true, label: ar ? 'الفئة' : 'Cohort' },
            { key: 'link', label: ar ? 'فتح' : 'Open', render: (item) => <Link to={orderPath(item.id)} state={returnTo ? { from: 'daily-report', returnTo: `${returnTo}#${AWAITING_REASON_SECTION_ID}` } : undefined}>{ar ? 'فتح الطلب' : 'Open order'}</Link> },
            { key: 'addReason', label: ar ? 'السبب' : 'Reason', render: (item) => <AddReasonAction order={item} lang={lang} /> },
          ]}
        />
        </div>
      ) : null}
      <CarryForwardTable carryForward={managerCarry} lang={lang} loading={loadingMore} onLoadMore={onLoadMore} />
      <ManagerActionFields value={action} onChange={onActionChange} lang={lang} />
    </section>
  );
}
