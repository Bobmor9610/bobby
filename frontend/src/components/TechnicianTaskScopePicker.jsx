import React from 'react';

const scopeKeys = ['today', 'tomorrow', 'week', 'custom'];

export default function TechnicianTaskScopePicker({
  customDate,
  labels,
  onCustomDateChange,
  onScopeChange,
  scope,
}) {
  return (
    <section className="technician-task-scope" aria-label={labels.taskRange}>
      <div className="technician-task-scope-options" role="group" aria-label={labels.taskRange}>
        {scopeKeys.map((key) => (
          <button
            aria-pressed={scope === key}
            className={scope === key ? 'is-active' : ''}
            key={key}
            onClick={() => onScopeChange(key)}
            type="button"
          >
            {key === 'custom' ? labels.customDate : labels[key]}
          </button>
        ))}
      </div>
      {scope === 'custom' ? (
        <label className="technician-task-custom-date">
          <span>{labels.customDate}</span>
          <input
            className="input"
            onChange={(event) => onCustomDateChange(event.target.value)}
            type="date"
            value={customDate}
          />
        </label>
      ) : null}
    </section>
  );
}
