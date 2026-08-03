import { useCallback, useEffect, useRef } from 'react';
import { createOrderBoardFilters } from '../utils/orderBoardFilters';
import {
  isOrderOpenReturn,
  orderMatchesDailyTaskDate,
} from '../utils/internalOrders';

export default function useOperationsSearchAutoOpen({
  filteredBoardOrders,
  focusOrderDetails,
  loading,
  navigate,
  openOrderInAssignments,
  operationalDate,
  operationsWorkspacePath,
  scrollToOpsSection,
  setActiveSummaryCard,
  setBoardFilters,
  tomorrowDate,
  trimmedBoardSearch,
  workspaceView,
}) {
  const lastSearchAutoOpenRef = useRef('');
  const handleQuickOrderSearch = useCallback((event) => {
    event.preventDefault();
    setActiveSummaryCard('');
    setBoardFilters((current) => ({ ...current, search: String(current.search || '').trim() }));
    scrollToOpsSection('assignments');
  }, [scrollToOpsSection, setActiveSummaryCard, setBoardFilters]);

  const buildSearchOpenFilters = useCallback((order) => {
    const nextFilters = { ...createOrderBoardFilters(), search: trimmedBoardSearch };
    if (orderMatchesDailyTaskDate(order, operationalDate)) {
      nextFilters.date = operationalDate;
      nextFilters.quickView = String(order.status || '').trim() === 'completed' ? 'completedToday' : 'remainingToday';
    } else if (orderMatchesDailyTaskDate(order, tomorrowDate)) {
      nextFilters.date = tomorrowDate;
    }
    return nextFilters;
  }, [operationalDate, tomorrowDate, trimmedBoardSearch]);

  useEffect(() => {
    if (loading || !trimmedBoardSearch || filteredBoardOrders.length !== 1) {
      if (!trimmedBoardSearch) lastSearchAutoOpenRef.current = '';
      return;
    }
    const order = filteredBoardOrders[0];
    const autoOpenKey = `${trimmedBoardSearch}::${order.id}`;
    if (lastSearchAutoOpenRef.current === autoOpenKey) return;
    lastSearchAutoOpenRef.current = autoOpenKey;
    setActiveSummaryCard('');

    if (isOrderOpenReturn(order)) {
      setBoardFilters({ ...createOrderBoardFilters(), search: trimmedBoardSearch, returnSla: 'open' });
      if (workspaceView !== 'returns') navigate(`${operationsWorkspacePath}/returns`);
      focusOrderDetails(order, 'operations-returns');
      return;
    }
    if (workspaceView === 'returns' || workspaceView === 'teams') navigate(operationsWorkspacePath);
    openOrderInAssignments(order, buildSearchOpenFilters(order), 'operations-planning');
  }, [buildSearchOpenFilters, filteredBoardOrders, focusOrderDetails, loading, navigate, openOrderInAssignments, operationsWorkspacePath, setActiveSummaryCard, setBoardFilters, trimmedBoardSearch, workspaceView]);

  return { handleQuickOrderSearch };
}
