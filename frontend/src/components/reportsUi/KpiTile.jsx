import React from 'react';

export default function KpiTile({ label, value, delta = null, hint = '', testId }) {
  return (
    <div className="r-kpi">
      <span className="r-kpi__label">{label}</span>
      <strong className="r-kpi__value" data-testid={testId}>{value}</strong>
      {delta !== null && <span className={`r-kpi__delta ${delta > 0 ? 'is-up' : delta < 0 ? 'is-down' : ''}`}>{delta > 0 ? `+${delta}` : delta}</span>}
      {hint && <span className="r-kpi__hint">{hint}</span>}
    </div>
  );
}
