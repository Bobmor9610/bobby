import React from 'react';
import PerformanceTrend from './PerformanceTrend';

const statusCopy = {
  ar: { on_track: 'على المسار', watch: 'تحت المتابعة', intervention_required: 'يتطلب تدخلاً', insufficient_data: 'بيانات غير كافية' },
  en: { on_track: 'On track', watch: 'Watch', intervention_required: 'Intervention required', insufficient_data: 'Insufficient data' },
};

export default function ManagerPerformanceCard({ manager, lang = 'ar', selected = false, onSelect }) {
  const score = manager.score === null || manager.score === undefined ? '—' : manager.score;
  return (
    <button className={`manager-performance-card manager-performance-card--${manager.label}${selected ? ' is-selected' : ''}`} type="button" onClick={() => onSelect?.(manager.managerKey)} aria-pressed={selected}>
      <div className="manager-performance-card__head">
        <span>{manager.managerName}</span>
        <strong>{score}<small>/100</small></strong>
      </div>
      <span className="performance-status">{statusCopy[lang]?.[manager.label] || manager.label}</span>
      <PerformanceTrend trend={manager.direction} lang={lang} />
      <small>{lang === 'ar' ? 'الثقة' : 'Confidence'}: {manager.confidence}</small>
    </button>
  );
}
