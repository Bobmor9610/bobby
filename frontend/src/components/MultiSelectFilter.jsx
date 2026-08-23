import React, { useMemo } from 'react';

const normalizeValues = (value) => Array.from(new Set(
  (Array.isArray(value) ? value : String(value || '').split(','))
    .map((item) => String(item || '').trim())
    .filter(Boolean)
));

export default function MultiSelectFilter({ allLabel, label, onChange, options = [], value = '' }) {
  const selected = useMemo(() => normalizeValues(value), [value]);
  const selectedSet = useMemo(() => new Set(selected), [selected]);
  const summary = selected.length ? `${label} (${selected.length})` : allLabel;

  const toggle = (optionValue) => {
    const next = selectedSet.has(optionValue)
      ? selected.filter((item) => item !== optionValue)
      : [...selected, optionValue];
    onChange(next.join(','));
  };

  return (
    <details className="multi-select-filter">
      <summary className="input" aria-label={label}>{summary}</summary>
      <div className="multi-select-filter-menu">
        <button className="multi-select-filter-clear" type="button" onClick={() => onChange('')}>{allLabel}</button>
        {options.map((option) => {
          const normalized = typeof option === 'object'
            ? { value: String(option.value), label: option.label || option.value }
            : { value: String(option), label: option };
          return (
            <label key={normalized.value}>
              <input
                checked={selectedSet.has(normalized.value)}
                type="checkbox"
                onChange={() => toggle(normalized.value)}
              />
              <span>{normalized.label}</span>
            </label>
          );
        })}
      </div>
    </details>
  );
}
