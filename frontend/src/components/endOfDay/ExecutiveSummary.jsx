import React from 'react';
import { EmptyState, KpiTile, SectionHeader } from '../reportsUi';
import ManagerPerformanceCard from './ManagerPerformanceCard';
import { ClosePunctualityCard, DayCloseBadge } from './DayClosePanel';

export default function ExecutiveSummary({ report = {}, lang = 'ar', selectedManagerKey, onSelectManager, historyByManager = () => [] }) {
  const rtl = lang === 'ar';
  const workload = report.workload || {};
  const outcomes = workload.outcomes || {};
  const cohorts = workload.cohorts || {};
  const managers = report.managerPerformance || [];
  const labels = rtl ? {
    title: 'الملخص التنفيذي', total: 'حمل العمل الفعلي', completed: 'المكتمل', carry: 'مرحّل للغد', emergency: 'طارئ اليوم', backlog: 'متأخر سابق', interventions: 'مديرو الفرق المحتاجون للتدخل', quality: 'جودة البيانات', noManagers: 'لا توجد بيانات مديرين لهذا اليوم.', awaiting: 'بانتظار سبب', unowned: 'غير مملوك',
  } : {
    title: 'Executive summary', total: 'Actual workload', completed: 'Completed', carry: 'Carry-forward', emergency: 'Same-day emergency', backlog: 'Prior backlog', interventions: 'Managers needing intervention', quality: 'Data quality', noManagers: 'No manager data for this day.', awaiting: 'Awaiting reason', unowned: 'unowned',
  };
  const awaiting = outcomes.awaitingReason || 0;
  // Policy v3 day-close fields: present on an end-of-day response (null + dayCloseError on failure).
  const hasDayClose = report.dayClose !== undefined || Boolean(report.dayCloseError);
  return (
    <section className="panel executive-summary" dir={rtl ? 'rtl' : 'ltr'} aria-labelledby="executive-summary-title">
      <SectionHeader id="executive-summary-title" title={labels.title} subtitle={`v${report.policy?.version || '—'}`}
        actions={hasDayClose ? <DayCloseBadge dayClose={report.dayClose} error={report.dayCloseError} operationalDate={report.operationalDate} lang={lang} /> : null} />
      <div className="r-kpi-grid">
        <KpiTile label={labels.total} value={workload.total || 0} />
        <KpiTile label={labels.completed} value={outcomes.completed || 0} />
        <KpiTile label={labels.carry} value={workload.carryForward || 0} hint={awaiting ? `${labels.awaiting}: ${awaiting}` : ''} />
        <KpiTile label={labels.interventions} value={report.executive?.interventionManagers?.length || 0} />
      </div>
      <div className="executive-context">
        <span>{labels.emergency}: <strong>{cohorts.sameDayEmergencies || 0}</strong></span>
        <span>{labels.backlog}: <strong>{cohorts.priorBacklog || 0}</strong></span>
        <span>{labels.quality}: <strong>{report.dataQuality?.unownedOrders || 0} {labels.unowned}</strong></span>
      </div>
      {hasDayClose ? <ClosePunctualityCard punctuality={report.closePunctuality} error={report.dayCloseError} lang={lang} /> : null}
      {managers.length
        ? <div className="r-manager-grid">{managers.map((manager) => <ManagerPerformanceCard key={manager.managerKey} manager={manager} lang={lang} selected={selectedManagerKey === manager.managerKey} onSelect={onSelectManager} historyPoints={historyByManager(manager.managerKey)} />)}</div>
        : <EmptyState message={labels.noManagers} />}
    </section>
  );
}
