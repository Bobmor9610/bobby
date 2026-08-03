import React from 'react';
import MonitoringReportActions from './MonitoringReportActions';
import MonitoringKpiCards from './MonitoringKpiCards';

export default function MonitoringReportPanel({
  t,
  canPrintReports,
  printingFormat,
  handleDailyMonitoringExport,
  dailyMonitoringReport,
  sectionRef,
}) {
  return (
    <section className="panel ops-monitoring-report-panel ops-section-panel ops-dashboard-only" id="operations-monitoring-report" ref={sectionRef}>
      <div className="panel-header">
        <div>
          <h2>{t.monitoringReportTitle}</h2>
          <p>{t.monitoringReportHint}</p>
        </div>
        <MonitoringReportActions
          canPrintReports={canPrintReports}
          printingFormat={printingFormat}
          handleDailyMonitoringExport={handleDailyMonitoringExport}
          t={t}
        />
      </div>

      <MonitoringKpiCards dailyMonitoringReport={dailyMonitoringReport} />

      <div className="ops-monitoring-section">
        <h3>{t.monitoringTechnicians}</h3>
        {dailyMonitoringReport.technicianRows.length ? (
          <div className="ops-monitoring-table-wrap">
            <table className="ops-monitoring-table">
              <thead>
                <tr>
                  <th>{dailyMonitoringReport.labels.technician}</th>
                  <th>{dailyMonitoringReport.labels.assigned}</th>
                  <th>{dailyMonitoringReport.labels.completed}</th>
                  <th>{dailyMonitoringReport.labels.remaining}</th>
                  <th>{dailyMonitoringReport.labels.devicesRemaining}</th>
                  <th>{dailyMonitoringReport.labels.closureRate}</th>
                  <th>{dailyMonitoringReport.labels.statusFlag}</th>
                </tr>
              </thead>
              <tbody>
                {dailyMonitoringReport.technicianRows.map((row) => {
                  const statusClass =
                    row.statusFlag === dailyMonitoringReport.labels.critical
                      ? 'status-danger'
                      : row.statusFlag === dailyMonitoringReport.labels.watch
                        ? 'status-warning'
                        : 'status-success';
                  return (
                    <tr key={row.technicianId || row.technicianName}>
                      <td>{row.technicianName}</td>
                      <td>{row.assigned}</td>
                      <td>{row.completed}</td>
                      <td>{row.remaining}</td>
                      <td>{row.devicesRemaining}</td>
                      <td>{row.closureRate}</td>
                      <td><span className={`user-chip ${statusClass}`}>{row.statusFlag}</span></td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        ) : (
          <p className="muted">{dailyMonitoringReport.labels.noTechnicians}</p>
        )}
      </div>

      <div className="ops-monitoring-section">
        <h3>{t.monitoringAttention}</h3>
        {dailyMonitoringReport.attentionOrders.length ? (
          <div className="ops-monitoring-table-wrap">
            <table className="ops-monitoring-table">
              <thead>
                <tr>
                  <th>{dailyMonitoringReport.labels.reference}</th>
                  <th>{dailyMonitoringReport.labels.customer}</th>
                  <th>{dailyMonitoringReport.labels.city}</th>
                  <th>{dailyMonitoringReport.labels.orderStatus}</th>
                  <th>{dailyMonitoringReport.labels.devices}</th>
                  <th>{dailyMonitoringReport.labels.reasons}</th>
                </tr>
              </thead>
              <tbody>
                {dailyMonitoringReport.attentionOrders.map(({ order, reasons }) => (
                  <tr key={order.id}>
                    <td>{order.reference || order.id}</td>
                    <td>{order.customerName || order.customer || '-'}</td>
                    <td>{order.city || '-'}</td>
                    <td>{order.status || '-'}</td>
                    <td>{order.deviceCount || order.devices || 0}</td>
                    <td>{reasons.join(', ')}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <p className="muted">{dailyMonitoringReport.labels.noAttention}</p>
        )}
      </div>
    </section>
  );
}
