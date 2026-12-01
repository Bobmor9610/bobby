import React from 'react';
import { Link } from 'react-router-dom';
import AddReasonAction from './AddReasonAction';
import { DataTable, EmptyState, KpiTile, SectionHeader } from '../reportsUi';

// Daily monitoring content from the same calculation as the end-of-day report
// (2026-11-29 design, 6.2): workload and outcomes, orders awaiting a reason and
// same-day emergencies that are still open.
const COPY = {
  ar: {
    title: 'متابعة اليوم', subtitle: 'من نفس حساب تقرير نهاية اليوم',
    total: 'حمل العمل الفعلي', completed: 'المكتمل', open: 'مفتوح', canceled: 'ملغي', deferred: 'مؤجل', awaiting: 'بانتظار سبب', emergencies: 'طارئ اليوم',
    awaitingTitle: 'طلبات بانتظار سبب', noAwaiting: 'لا توجد طلبات بانتظار سبب.',
    emergencyTitle: 'طوارئ اليوم غير المكتملة', noEmergency: 'لا توجد طوارئ مفتوحة لهذا اليوم.',
    reason: 'السبب', order: 'الطلب', manager: 'مدير الفريق', outcome: 'الحالة', risks: 'المخاطر', open_link: 'فتح', openOrder: 'فتح الطلب',
    outcomes: { open: 'مفتوح', canceled: 'ملغي', deferred: 'مؤجل', awaiting_reason: 'بانتظار سبب', returned: 'مسترجع', refunded: 'مسترد', other_terminal: 'مغلق' },
    riskLabels: { overdue_return: 'استرجاع متأخر', sla_exceeded: 'تجاوز SLA', status_mismatch: 'عدم تطابق الحالة', unassigned: 'غير مسند', missing_schedule: 'بلا موعد', awaiting_reason: 'بانتظار سبب' },
  },
  en: {
    title: 'Today at a glance', subtitle: 'From the same calculation as the end-of-day report',
    total: 'Actual workload', completed: 'Completed', open: 'Open', canceled: 'Canceled', deferred: 'Deferred', awaiting: 'Awaiting reason', emergencies: 'Same-day emergencies',
    awaitingTitle: 'Orders awaiting a reason', noAwaiting: 'No orders are awaiting a reason.',
    emergencyTitle: 'Same-day emergencies not yet completed', noEmergency: 'No open same-day emergencies for this day.',
    reason: 'Reason', order: 'Order', manager: 'Manager', outcome: 'Status', risks: 'Risks', open_link: 'Open', openOrder: 'Open order',
    outcomes: { open: 'Open', canceled: 'Canceled', deferred: 'Deferred', awaiting_reason: 'Awaiting reason', returned: 'Returned', refunded: 'Refunded', other_terminal: 'Closed' },
    riskLabels: { overdue_return: 'Overdue return', sla_exceeded: 'SLA exceeded', status_mismatch: 'Status mismatch', unassigned: 'Unassigned', missing_schedule: 'Missing schedule', awaiting_reason: 'Awaiting reason' },
  },
};

export function monitoringLists(report = {}) {
  const items = (report.managerPerformance || []).flatMap((manager) => (manager.carryForward || []).map((item) => ({
    ...item,
    managerKey: manager.managerKey,
    managerName: manager.managerName,
  })));
  return {
    awaitingReason: items.filter((item) => item.outcome === 'awaiting_reason' || item.reasonCategory === 'awaiting_reason'),
    sameDayEmergencies: items.filter((item) => item.cohort === 'same_day_emergency'),
  };
}

export default function MonitoringOverview({ report = {}, lang = 'ar', returnTo = '', orderPath = (id) => `/operations-manager/orders/${encodeURIComponent(id)}` }) {
  const t = COPY[lang === 'en' ? 'en' : 'ar'];
  const workload = report.workload || {};
  const outcomes = workload.outcomes || {};
  const { awaitingReason, sameDayEmergencies } = monitoringLists(report);
  const buildColumns = (sectionId) => [
    { key: 'requestNumber', sortable: true, sortValue: (item) => item.requestNumber || item.id, label: t.order, render: (item) => item.requestNumber || item.id },
    { key: 'managerName', sortable: true, sortValue: (item) => item.managerName || '', label: t.manager, render: (item) => item.managerName || '—' },
    { key: 'outcome', sortable: true, sortValue: (item) => t.outcomes[item.outcome] || item.outcome || '', label: t.outcome, render: (item) => t.outcomes[item.outcome] || item.outcome || '—' },
    { key: 'risks', label: t.risks, render: (item) => (item.risks || []).map((risk) => t.riskLabels[risk] || risk).join(' · ') || '—' },
    { key: 'link', label: t.open_link, render: (item) => <Link to={orderPath(item.id)} state={returnTo ? { from: 'daily-monitoring', returnTo: `${returnTo}#${sectionId}` } : undefined}>{t.openOrder}</Link> },
  ];
  const columns = buildColumns('emergencies-section');
  const awaitingColumns = [...buildColumns('awaiting-reason-section'), { key: 'addReason', label: t.reason, render: (item) => <AddReasonAction order={item} lang={lang} /> }];
  const rowKey = (item) => `${item.managerKey || ''}-${item.id}`;
  return (
    <section className="panel monitoring-overview" aria-labelledby="monitoring-overview-title">
      <SectionHeader id="monitoring-overview-title" title={t.title} subtitle={t.subtitle} />
      <div className="r-kpi-grid">
        <KpiTile label={t.total} value={workload.total || 0} testId="workload-total" />
        <KpiTile label={t.completed} value={outcomes.completed || 0} />
        <KpiTile label={t.open} value={outcomes.open || 0} />
        <KpiTile label={t.canceled} value={outcomes.canceled || 0} />
        <KpiTile label={t.deferred} value={outcomes.deferred || 0} />
        <KpiTile label={t.awaiting} value={outcomes.awaitingReason || 0} />
        <KpiTile label={t.emergencies} value={workload.cohorts?.sameDayEmergencies || 0} />
      </div>
      <div id="awaiting-reason-section">
        {awaitingReason.length
          ? <DataTable caption={t.awaitingTitle} lang={lang} rows={awaitingReason} rowKey={rowKey} columns={awaitingColumns} />
          : <><h3>{t.awaitingTitle}</h3><EmptyState message={t.noAwaiting} /></>}
      </div>
      <div id="emergencies-section">
        {sameDayEmergencies.length
          ? <DataTable caption={t.emergencyTitle} lang={lang} rows={sameDayEmergencies} rowKey={rowKey} columns={columns} />
          : <><h3>{t.emergencyTitle}</h3><EmptyState message={t.noEmergency} /></>}
      </div>
    </section>
  );
}
