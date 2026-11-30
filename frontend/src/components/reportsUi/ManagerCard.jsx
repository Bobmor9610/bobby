import React from 'react';
import StatusBadge from './StatusBadge';
import Sparkline from './Sparkline';

const DIRECTION = {
  ar: { improving: 'يتحسن', stable: 'مستقر', declining: 'يتراجع', insufficient_history: 'تاريخ غير كافٍ' },
  en: { improving: 'Improving', stable: 'Stable', declining: 'Declining', insufficient_history: 'Insufficient history' },
};
const CONFIDENCE = { ar: { high: 'ثقة عالية', medium: 'ثقة متوسطة', low: 'ثقة منخفضة' }, en: { high: 'High confidence', medium: 'Medium confidence', low: 'Low confidence' } };

export default function ManagerCard({ manager, selected = false, onSelect, lang = 'ar', historyPoints = [] }) {
  const language = lang === 'en' ? 'en' : 'ar';
  const direction = manager.direction?.direction || 'insufficient_history';
  return (
    <button type="button" className={`r-manager-card${selected ? ' is-selected' : ''}`} aria-pressed={selected ? 'true' : 'false'} onClick={() => onSelect?.(manager.managerKey)}>
      <span className="r-manager-card__head">
        <span className="r-manager-card__name">{manager.managerName}</span>
        <StatusBadge label={manager.label} lang={language} />
      </span>
      <span className="r-manager-card__score"><strong>{manager.score ?? '—'}</strong><span>/100</span></span>
      <span className="r-manager-card__trend">
        <Sparkline points={historyPoints} lang={language} />
        <span>{DIRECTION[language][direction]}</span>
      </span>
      <span className="r-manager-card__meta">{CONFIDENCE[language][manager.confidence] || ''}</span>
    </button>
  );
}
