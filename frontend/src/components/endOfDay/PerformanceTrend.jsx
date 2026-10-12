import React from 'react';

const labels = {
  ar: { improving: 'تحسن', declining: 'تراجع', stable: 'مستقر', insufficient_history: 'سجل غير كافٍ' },
  en: { improving: 'Improving', declining: 'Declining', stable: 'Stable', insufficient_history: 'Insufficient history' },
};

export default function PerformanceTrend({ trend = {}, lang = 'ar' }) {
  const direction = trend.direction || 'insufficient_history';
  const points = Array.isArray(trend.points) ? trend.points : [];
  return (
    <div className={`performance-trend performance-trend--${direction}`} aria-label={`${labels[lang]?.[direction] || direction}${trend.delta === null || trend.delta === undefined ? '' : ` ${trend.delta > 0 ? '+' : ''}${trend.delta}`}`}>
      <span aria-hidden="true">{direction === 'improving' ? '↗' : direction === 'declining' ? '↘' : direction === 'stable' ? '→' : '—'}</span>
      <strong>{labels[lang]?.[direction] || direction}</strong>
      {points.length ? <small>{points.map((point) => point.score).join(' · ')}</small> : null}
    </div>
  );
}
