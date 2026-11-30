import React from 'react';
import { ManagerCard } from '../reportsUi';

export default function ManagerPerformanceCard({ manager, lang = 'ar', selected = false, onSelect, historyPoints = [] }) {
  return <ManagerCard manager={manager} selected={selected} onSelect={onSelect} lang={lang} historyPoints={historyPoints} />;
}
