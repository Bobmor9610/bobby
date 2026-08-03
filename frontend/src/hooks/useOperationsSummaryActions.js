import { useCallback } from 'react';
import { createOrderBoardFilters } from '../utils/orderBoardFilters';
import { getSummaryCardFilters, getSummaryTargetOrder } from '../utils/operations/summary';

export default function useOperationsSummaryActions({
  focusOrderDetails,
  navigate,
  openReturnOrders,
  operationalDate,
  operationsWorkspacePath,
  planningCompletedTodayOrders,
  planningRemainingTodayOrders,
  planningTodayOrders,
  planningTomorrowOrders,
  scrollToOpsSection,
  setActiveSummaryCard,
  setBoardFilters,
  tomorrowDate,
}) {
  const getTargetOrder = useCallback((cardKey) => getSummaryTargetOrder(cardKey, {
    openReturnOrders,
    planningCompletedTodayOrders,
    planningRemainingTodayOrders,
    planningTodayOrders,
    planningTomorrowOrders,
  }), [openReturnOrders, planningCompletedTodayOrders, planningRemainingTodayOrders, planningTodayOrders, planningTomorrowOrders]);

  const openOrderInAssignments = useCallback((order, nextFilters, sectionId = 'assignments') => {
    setBoardFilters(nextFilters);
    focusOrderDetails(order, sectionId);
  }, [focusOrderDetails, setBoardFilters]);

  const handleSummaryCardClick = useCallback((cardKey) => {
    const targetOrder = getTargetOrder(cardKey);
    const nextFilters = getSummaryCardFilters(cardKey, operationalDate, tomorrowDate, createOrderBoardFilters);
    setActiveSummaryCard(cardKey);

    if (cardKey === 'availableTeams') {
      scrollToOpsSection('operations-teams');
      return;
    }
    if (cardKey === 'openReturns') {
      setBoardFilters(nextFilters);
      navigate(`${operationsWorkspacePath}/returns`);
      focusOrderDetails(targetOrder, 'operations-returns');
      return;
    }
    if (cardKey in {
      today: 1, remainingToday: 1, completedToday: 1, urgentToday: 1, inTransitToday: 1,
      todayUnassigned: 1, tomorrowUnassigned: 1, schedulingGaps: 1, slaRisk: 1,
      tomorrow: 1, tomorrowDevices: 1, unassigned: 1,
    }) {
      openOrderInAssignments(targetOrder, nextFilters);
    }
  }, [focusOrderDetails, getTargetOrder, navigate, openOrderInAssignments, operationalDate, operationsWorkspacePath, scrollToOpsSection, setActiveSummaryCard, setBoardFilters, tomorrowDate]);

  return { getSummaryTargetOrder: getTargetOrder, handleSummaryCardClick, openOrderInAssignments };
}
