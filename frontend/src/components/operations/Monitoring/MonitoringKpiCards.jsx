import React from 'react';

export default function MonitoringKpiCards({ dailyMonitoringReport }) {
  return (
    <div className="ops-monitoring-kpi-grid">
      <article className="ops-pulse-card">
        <span>{dailyMonitoringReport.labels.totalToday}</span>
        <strong>{dailyMonitoringReport.kpi.totalToday}</strong>
      </article>
      <article className="ops-pulse-card">
        <span>{dailyMonitoringReport.labels.completedToday}</span>
        <strong>{dailyMonitoringReport.kpi.completedToday}</strong>
      </article>
      <article className="ops-pulse-card">
        <span>{dailyMonitoringReport.labels.remainingToday}</span>
        <strong>{dailyMonitoringReport.kpi.remainingToday}</strong>
      </article>
      <article className="ops-pulse-card">
        <span>{dailyMonitoringReport.labels.progressRate}</span>
        <strong>{dailyMonitoringReport.kpi.progressRate}%</strong>
      </article>
      <article className="ops-pulse-card">
        <span>{dailyMonitoringReport.labels.assignmentRate}</span>
        <strong>{dailyMonitoringReport.kpi.assignmentRate}%</strong>
      </article>
      <article className="ops-pulse-card">
        <span>{dailyMonitoringReport.labels.slaCompliance}</span>
        <strong>{dailyMonitoringReport.kpi.slaRate}%</strong>
      </article>
      <article className="ops-pulse-card">
        <span>{dailyMonitoringReport.labels.unassignedOpen}</span>
        <strong>{dailyMonitoringReport.kpi.unassignedOpen}</strong>
      </article>
      <article className="ops-pulse-card">
        <span>{dailyMonitoringReport.labels.urgentOpen}</span>
        <strong>{dailyMonitoringReport.kpi.urgentOpen}</strong>
      </article>
    </div>
  );
}
