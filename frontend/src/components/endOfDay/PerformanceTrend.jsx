import React from 'react';
import { Sparkline } from '../reportsUi';

const labels = {
  ar: { improving: 'تحسن', declining: 'تراجع', stable: 'مستقر', insufficient_history: 'سجل غير كافٍ' },
  en: { improving: 'Improving', declining: 'Declining', stable: 'Stable', insufficient_history: 'Insufficient history' },
};

export default function PerformanceTrend({ trend = {}, points = [], lang = 'ar' }) {
  const direction = trend.direction || 'insufficient_history';
  return (
    <div className={`performance-trend performance-trend--${direction}`} aria-label={`${labels[lang]?.[direction] || direction}${trend.delta === null || trend.delta === undefined ? '' : ` ${trend.delta > 0 ? '+' : ''}${trend.delta}`}`}>
      <span aria-hidden="true">{direction === 'improving' ? '↗' : direction === 'declining' ? '↘' : direction === 'stable' ? '→' : '—'}</span>
      <strong>{labels[lang]?.[direction] || direction}</strong>
      <Sparkline points={points} lang={lang === 'en' ? 'en' : 'ar'} />
    </div>
  );
}
