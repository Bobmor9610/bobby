import React from 'react';
import {
  FiActivity,
  FiAlertTriangle,
  FiCalendar,
  FiCheckCircle,
  FiRefreshCw,
  FiTool,
  FiTrendingUp,
  FiUsers,
} from 'react-icons/fi';

const iconMap = {
  calendar: FiCalendar,
  activity: FiActivity,
  checkCircle: FiCheckCircle,
  trendingUp: FiTrendingUp,
  tool: FiTool,
  users: FiUsers,
  alertTriangle: FiAlertTriangle,
  refreshCw: FiRefreshCw,
};

export default function OperationsSummaryCards({ cards }) {
  return (
    <div className="ops-summary-grid">
      {cards.map((card) => {
        const Icon = iconMap[card.icon] || FiActivity;
        return (
          <button
            key={card.key}
            className={`analytics-kpi-card ops-summary-card interactive-summary-card${card.active ? ' is-active' : ''}${card.tone ? ` ${card.tone}` : ''}`}
            onClick={card.onClick}
            type="button"
          >
            <Icon aria-hidden="true" />
            <span>{card.label}</span>
            <strong>{card.value}</strong>
          </button>
        );
      })}
    </div>
  );
}
