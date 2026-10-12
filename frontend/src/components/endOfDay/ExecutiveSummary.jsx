import React from 'react';
import ManagerPerformanceCard from './ManagerPerformanceCard';

export default function ExecutiveSummary({ report = {}, lang = 'ar', selectedManagerKey, onSelectManager }) {
  const rtl = lang === 'ar';
  const workload = report.workload || {};
  const outcomes = workload.outcomes || {};
  const cohorts = workload.cohorts || {};
  const managers = report.managerPerformance || [];
  const labels = rtl ? {
    title: 'الملخص التنفيذي', total: 'حمل العمل الفعلي', completed: 'المكتمل', carry: 'مرحّل للغد', emergency: 'طارئ اليوم', backlog: 'متأخر سابق', interventions: 'مديرو الفرق المحتاجون للتدخل', quality: 'جودة البيانات', noManagers: 'لا توجد بيانات مديرين لهذا اليوم.',
  } : {
    title: 'Executive summary', total: 'Actual workload', completed: 'Completed', carry: 'Carry-forward', emergency: 'Same-day emergency', backlog: 'Prior backlog', interventions: 'Managers needing intervention', quality: 'Data quality', noManagers: 'No manager data for this day.',
  };
  return (
    <section className="panel executive-summary" dir={rtl ? 'rtl' : 'ltr'} aria-labelledby="executive-summary-title">
      <div className="panel-header">
        <div><p className="eyebrow">{rtl ? 'طبقة الإدارة العامة' : 'General management layer'}</p><h2 id="executive-summary-title">{labels.title}</h2></div>
        <span className="performance-policy-chip">v{report.policy?.version || '—'}</span>
      </div>
      <div className="executive-kpis">
        {[[labels.total, workload.total || 0], [labels.completed, outcomes.completed || 0], [labels.carry, workload.carryForward || 0], [labels.emergency, cohorts.sameDayEmergencies || 0], [labels.backlog, cohorts.priorBacklog || 0]].map(([label, value]) => <article key={label}><span>{label}</span><strong>{value}</strong></article>)}
      </div>
      <div className="executive-context">
        <span>{labels.interventions}: <strong>{report.executive?.interventionManagers?.length || 0}</strong></span>
        <span>{labels.quality}: <strong>{report.dataQuality?.unownedOrders || 0} {rtl ? 'غير مملوك' : 'unowned'}</strong></span>
      </div>
      {managers.length ? <div className="manager-card-grid">{managers.map((manager) => <ManagerPerformanceCard key={manager.managerKey} manager={manager} lang={lang} selected={selectedManagerKey === manager.managerKey} onSelect={onSelectManager} />)}</div> : <p className="muted">{labels.noManagers}</p>}
    </section>
  );
}
