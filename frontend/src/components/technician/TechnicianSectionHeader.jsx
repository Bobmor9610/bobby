import React from 'react';
import { FiCalendar } from 'react-icons/fi';

export default function TechnicianSectionHeader({ children, eyebrow, rangeLabel, rangeValue, sectionKey, subtitle, title }) {
  return <header className="technician-page-header" data-section={sectionKey}>
    <div className="technician-page-heading">
      <p className="eyebrow">{eyebrow}</p>
      <h1>{title}</h1>
      {subtitle ? <p className="muted">{subtitle}</p> : null}
    </div>
    {rangeLabel ? <p className="technician-scope-chip" data-testid="technician-scope-range">
      <FiCalendar aria-hidden="true" />
      <strong>{rangeLabel}</strong>
      {rangeValue ? <bdi dir="ltr">{rangeValue}</bdi> : null}
    </p> : null}
    {children ? <div className="technician-page-header-tools">{children}</div> : null}
  </header>;
}
