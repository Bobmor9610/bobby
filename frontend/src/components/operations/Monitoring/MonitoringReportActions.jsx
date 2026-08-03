import React from 'react';
import { FiClipboard, FiDownload } from 'react-icons/fi';

export default function MonitoringReportActions({
  canPrintReports,
  printingFormat,
  handleDailyMonitoringExport,
  t,
}) {
  if (!canPrintReports) {
    return null;
  }

  return (
    <div className="panel-header-actions">
      <button
        className="btn-light"
        disabled={Boolean(printingFormat)}
        type="button"
        onClick={() => handleDailyMonitoringExport('excel')}
      >
        <FiDownload aria-hidden="true" /> {printingFormat === 'excel' ? '...' : t.monitoringReportExcel}
      </button>
      <button
        className="btn-primary"
        disabled={Boolean(printingFormat)}
        type="button"
        onClick={() => handleDailyMonitoringExport('pdf')}
      >
        <FiClipboard aria-hidden="true" /> {printingFormat === 'pdf' ? '...' : t.monitoringReportPdf}
      </button>
    </div>
  );
}
