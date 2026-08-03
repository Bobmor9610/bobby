import React from 'react';
import {
  FiActivity,
  FiCalendar,
  FiClipboard,
  FiDownload,
  FiRefreshCw,
  FiSearch,
} from 'react-icons/fi';

export default function OperationsHeader({
  t,
  user,
  lang,
  isRTL,
  operationalDate,
  syncStatus,
  syncStatusLabel,
  lastUpdatedAt,
  formatLastUpdatedAt,
  canPrintReports,
  printingFormat,
  boardFilters,
  updateBoardFilter,
  handleQuickOrderSearch,
  handleDailyMonitoringExport,
  handleRefresh,
}) {
  return (
    <div className="ops-manager-command-top">
      <div className="ops-manager-command-copy">
        <p className="eyebrow">{t.eyebrow}</p>
        <h1>{t.title}</h1>
        <p>{t.subtitle}</p>
        <div className="ops-manager-command-meta">
          <span><FiActivity aria-hidden="true" /> {t.commandCenterHint}</span>
          <span><FiCalendar aria-hidden="true" /> {operationalDate}</span>
          <span>{user?.email}</span>
        </div>
        <form className="ops-command-search" onSubmit={handleQuickOrderSearch}>
          <label htmlFor="ops-command-search-input">{t.quickOrderSearch}</label>
          <div>
            <FiSearch aria-hidden="true" />
            <input
              id="ops-command-search-input"
              value={boardFilters.search}
              onChange={(event) => updateBoardFilter('search', event.target.value)}
              placeholder={t.quickOrderSearchPlaceholder}
            />
            <button type="submit">{t.quickOrderSearch}</button>
          </div>
        </form>
      </div>
      <div className="ops-manager-command-actions">
        <div className={`ops-sync-state status-${syncStatus}`}>
          <strong>{syncStatusLabel}</strong>
          <span>{t.lastUpdated}: {formatLastUpdatedAt(lastUpdatedAt, lang)}</span>
          <small>{t.autoRefresh}</small>
        </div>
        <button className="btn-light" type="button" onClick={handleRefresh}>
          <FiRefreshCw aria-hidden="true" /> {t.refresh}
        </button>
        {canPrintReports ? (
          <>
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
          </>
        ) : null}
      </div>
    </div>
  );
}
