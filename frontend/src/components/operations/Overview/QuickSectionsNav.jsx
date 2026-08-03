import React from 'react';
import { FiActivity, FiBarChart2, FiFileText, FiGrid, FiTrendingUp } from 'react-icons/fi';

export default function QuickSectionsNav({ t }) {
  return (
    <nav className="ops-section-nav" aria-label={t.quickSections}>
      <a href="#operations-overview"><FiBarChart2 aria-hidden="true" /> {t.overviewSection}</a>
      <a href="#operations-analytics"><FiTrendingUp aria-hidden="true" /> {t.analyticsSection}</a>
      <a href="#operations-workbench"><FiGrid aria-hidden="true" /> {t.workbenchTitle || 'Workbench'}</a>
      <a href="#operations-monitoring-report"><FiFileText aria-hidden="true" /> {t.monitoringReportTitle}</a>
      <a href="#operations-pulse"><FiActivity aria-hidden="true" /> {t.pulseSection}</a>
    </nav>
  );
}
