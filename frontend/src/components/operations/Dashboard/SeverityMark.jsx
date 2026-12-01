import React from 'react';

const SEVERITY_ICON = {
  critical: 'M8 2l6.5 11.5h-13z',
  warning: 'M8 1.5l6.5 6.5-6.5 6.5-6.5-6.5z',
  info: 'M8 2.5a5.5 5.5 0 1 0 0 11a5.5 5.5 0 1 0 0-11z',
  unknown: 'M5.5 6a2.5 2.5 0 1 1 3.5 2.3c-.6.3-1 .8-1 1.5v.7M8 12.5v.5',
  none: 'M4 8h8',
};

// Severity as a shape plus a word: colour is never the only signal. Shared by the dashboard and
// the admin executive card (a small module, so /admin does not load the whole dashboard).
export default function SeverityMark({ severity = 'none', t }) {
  const key = SEVERITY_ICON[severity] ? severity : 'unknown';
  return (
    <span className={`ops-sev ops-sev--${key}`} data-severity={key}>
      <svg aria-hidden="true" viewBox="0 0 16 16" width="12" height="12"><path d={SEVERITY_ICON[key]} fill={key === 'critical' || key === 'warning' ? 'currentColor' : 'none'} stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" /></svg>
      <span className="ops-sev__text">{t.severity[key]}</span>
    </span>
  );
}
