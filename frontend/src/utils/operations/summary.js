import { getOrderExceedSLA, isOrderTerminalStatus } from '../internalOrders';

export const getSummaryTargetOrder = (cardKey, groups) => {
  const {
    openReturnOrders = [],
    planningCompletedTodayOrders = [],
    planningRemainingTodayOrders = [],
    planningTodayOrders = [],
    planningTomorrowOrders = [],
  } = groups;
  const activeTodayTomorrow = [...planningTodayOrders, ...planningTomorrowOrders]
    .filter((order) => !isOrderTerminalStatus(order.status));

  const targets = {
    today: () => planningTodayOrders[0],
    remainingToday: () => planningRemainingTodayOrders[0],
    completedToday: () => planningCompletedTodayOrders[0],
    urgentToday: () => planningRemainingTodayOrders.find((order) => String(order.priority || '').trim() === 'urgent'),
    inTransitToday: () => planningRemainingTodayOrders.find((order) => String(order.status || '').trim() === 'in_transit'),
    todayUnassigned: () => planningRemainingTodayOrders.find((order) => !order.technicianId),
    tomorrowUnassigned: () => planningTomorrowOrders.find((order) => !order.technicianId),
    schedulingGaps: () => activeTodayTomorrow.find((order) => !String(order.scheduledDate || '').trim()),
    slaRisk: () => planningRemainingTodayOrders.find((order) => getOrderExceedSLA(order) === 'Yes'),
    tomorrow: () => planningTomorrowOrders[0],
    tomorrowDevices: () => planningTomorrowOrders[0],
    unassigned: () => activeTodayTomorrow.find((order) => !order.technicianId),
    openReturns: () => openReturnOrders[0],
  };

  return targets[cardKey]?.() || null;
};

export const getSummaryCardFilters = (cardKey, operationalDate, tomorrowDate, createFilters) => {
  const base = createFilters();
  const filters = {
    today: { ...base, date: operationalDate },
    remainingToday: { ...base, date: operationalDate, quickView: 'remainingToday' },
    completedToday: { ...base, date: operationalDate, quickView: 'completedToday' },
    urgentToday: { ...base, date: operationalDate, quickView: 'urgentToday' },
    inTransitToday: { ...base, date: operationalDate, quickView: 'inTransitToday' },
    todayUnassigned: { ...base, date: operationalDate, quickView: 'unassigned' },
    tomorrowUnassigned: { ...base, date: tomorrowDate, quickView: 'unassigned' },
    schedulingGaps: { ...base, quickView: 'schedulingGaps' },
    slaRisk: { ...base, date: operationalDate, sla: 'exceed' },
    tomorrow: { ...base, date: tomorrowDate },
    tomorrowDevices: { ...base, date: tomorrowDate },
    unassigned: { ...base, quickView: 'unassigned' },
    openReturns: { ...base, returnSla: 'open' },
  };
  return filters[cardKey] || base;
};
