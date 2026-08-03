import React from 'react';

export default function PriorityActions({ onPriorityAction, priorityActions, t }) {
  return (
    <section className="ops-priority-panel" aria-label={t.priorityNowTitle}>
      <div className="ops-priority-panel-head">
        <div>
          <span>{t.priorityNowTitle}</span>
          <p>{t.commandCenterHint}</p>
        </div>
        <strong>{priorityActions.length || 0}</strong>
      </div>
      {priorityActions.length ? (
        <div className="ops-priority-list">
          {priorityActions.map((item) => {
            const Icon = item.icon;
            return (
              <button
                className={`ops-priority-item tone-${item.tone}`}
                key={item.key}
                onClick={() => onPriorityAction(item.actionKey)}
                type="button"
              >
                <Icon aria-hidden="true" />
                <span>{item.label}</span>
                <strong>{item.value}</strong>
                <small>{t.priorityAction}</small>
              </button>
            );
          })}
        </div>
      ) : (
        <p className="ops-priority-empty">{t.priorityNowEmpty}</p>
      )}
    </section>
  );
}
