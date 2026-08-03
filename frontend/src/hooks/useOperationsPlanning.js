import { useMemo } from 'react';
import { FiActivity, FiAlertTriangle, FiUserCheck, FiUsers } from 'react-icons/fi';
import {
  getOrderDeviceCount,
  getOrderExceedSLA,
  isOrderCanceledStatus,
  isOrderClosedStatus,
  isOrderTerminalStatus,
  orderMatchesDailyTaskDate,
} from '../utils/internalOrders';
import { compareTasksForMobile } from '../utils/operations/workspace';

export default function useOperationsPlanning({
  assignmentReviewOrders = [],
  includePlanning = true,
  operationalDate,
  orders = [],
  technicianWorkloads = [],
  technicians = [],
  todayCompletedOrders = [],
  todayOrders = [],
  todayRemainingOrders = [],
  tomorrowOrders = [],
  tomorrowDate,
  t = {},
  unassignedOrders = 0,
  completedDisplayLimit = 8,
}) {
  const planningTodayOrders = useMemo(
    () => includePlanning
      ?
      orders
        .filter((order) => orderMatchesDailyTaskDate(order, operationalDate) && !isOrderCanceledStatus(order.status))
        .slice()
        .sort(compareTasksForMobile)
      : todayOrders,
    [includePlanning, operationalDate, orders, todayOrders]
  );

  const planningTomorrowOrders = useMemo(
    () => includePlanning
      ?
      orders
        .filter((order) => orderMatchesDailyTaskDate(order, tomorrowDate) && !isOrderCanceledStatus(order.status))
        .slice()
        .sort(compareTasksForMobile)
      : tomorrowOrders,
    [includePlanning, orders, tomorrowDate, tomorrowOrders]
  );

  const planningRemainingTodayOrders = useMemo(
    () => includePlanning
      ? planningTodayOrders.filter((order) => order.status !== 'completed')
      : todayRemainingOrders,
    [includePlanning, planningTodayOrders, todayRemainingOrders]
  );

  const planningCompletedTodayOrders = useMemo(
    () => includePlanning
      ?
      planningTodayOrders
        .filter((order) => order.status === 'completed')
        .slice()
        .sort((left, right) => String(right.completedAt || right.updatedAt || '').localeCompare(String(left.completedAt || left.updatedAt || '')))
      : todayCompletedOrders,
    [includePlanning, planningTodayOrders, todayCompletedOrders]
  );

  const planningUrgentTodayCount = useMemo(
    () => includePlanning ? planningRemainingTodayOrders.filter((order) => order.priority === 'urgent').length : 0,
    [includePlanning, planningRemainingTodayOrders]
  );

  const planningInTransitTodayCount = useMemo(
    () => includePlanning ? planningRemainingTodayOrders.filter((order) => order.status === 'in_transit').length : 0,
    [includePlanning, planningRemainingTodayOrders]
  );

  const planningTodayUnassignedCount = useMemo(
    () => includePlanning ? planningRemainingTodayOrders.filter((order) => !order.technicianId).length : 0,
    [includePlanning, planningRemainingTodayOrders]
  );

  const planningTomorrowUnassignedCount = useMemo(
    () => includePlanning ? planningTomorrowOrders.filter((order) => !order.technicianId).length : 0,
    [includePlanning, planningTomorrowOrders]
  );

  const visiblePlanningCompletedOrders = useMemo(
    () => includePlanning ? planningCompletedTodayOrders.slice(0, completedDisplayLimit) : [],
    [completedDisplayLimit, includePlanning, planningCompletedTodayOrders]
  );

  const todayCommandCenter = useMemo(() => {
    if (!includePlanning) {
      return {
        delayed: 0,
        distribution: [],
        otherTechnicians: 0,
        open: 0,
        returned: 0,
        slaRisk: 0,
        urgent: 0,
        unassigned: 0,
      };
    }
    const isReturned = (order) =>
      [order.status, getOrderExceedSLA(order)].some((status) => String(status || '').trim().toLowerCase() === 'returned');
    const isDelayed = (order) =>
      ['delayed', 'suspended'].includes(String(order.status || '').trim().toLowerCase()) || getOrderExceedSLA(order) === 'Yes';
    const openOrders = todayOrders.filter(
      (order) => !isOrderTerminalStatus(order.status) && !isReturned(order)
    );
    const technicianDistribution = Array.from(
      openOrders.reduce((result, order) => {
        const label = order.technicianName || t.unassigned;
        result.set(label, (result.get(label) || 0) + 1);
        return result;
      }, new Map())
    )
      .map(([name, count]) => ({ name, count }))
      .sort((left, right) => right.count - left.count);

    return {
      delayed: openOrders.filter(isDelayed).length,
      distribution: technicianDistribution.slice(0, 5),
      otherTechnicians: technicianDistribution.slice(5).reduce((sum, item) => sum + item.count, 0),
      open: openOrders.length,
      returned: todayOrders.filter(isReturned).length,
      slaRisk: openOrders.filter((order) => getOrderExceedSLA(order) === 'Yes').length,
      urgent: openOrders.filter((order) => String(order.priority || '').trim() === 'urgent').length,
      unassigned: openOrders.filter((order) => !order.technicianId).length,
    };
  }, [includePlanning, t.unassigned, todayOrders]);

  const priorityActions = useMemo(() => {
    if (!includePlanning) return [];
    const overloadedTeamsCount = technicianWorkloads.filter(
      (technician) => technician.todayOrdersCount >= 6 || technician.todayDevicesCount >= 18 || technician.activeOrdersCount >= 12
    ).length;
    const items = [
      {
        key: 'assignment-review',
        label: t.priorityReviewAssignments,
        value: assignmentReviewOrders.length,
        tone: 'danger',
        icon: FiAlertTriangle,
        actionKey: 'assignment-review',
      },
      {
        key: 'unassigned',
        label: t.priorityUnassigned,
        value: todayCommandCenter.unassigned,
        tone: 'danger',
        icon: FiUserCheck,
        actionKey: 'unassigned',
      },
      {
        key: 'sla-risk',
        label: t.prioritySlaRisk,
        value: todayCommandCenter.slaRisk,
        tone: 'warning',
        icon: FiActivity,
        actionKey: 'sla-risk',
      },
      {
        key: 'team-load',
        label: t.priorityTeamLoad,
        value: overloadedTeamsCount,
        tone: 'watch',
        icon: FiUsers,
        actionKey: 'team-load',
      },
    ];

    return items.filter((item) => Number(item.value) > 0).slice(0, 5);
  }, [
    assignmentReviewOrders.length,
    t,
    includePlanning,
    technicianWorkloads,
    todayCommandCenter.slaRisk,
    todayCommandCenter.unassigned,
  ]);

  const operationsPulse = useMemo(() => {
    const boardOrders = [...todayOrders, ...tomorrowOrders];
    const executableOrders = boardOrders.filter((order) => !isOrderClosedStatus(order.status));
    const assignedCount = executableOrders.filter((order) => order.technicianId).length;
    const schedulingGaps = executableOrders.filter(
      (order) => !String(order.scheduledDate || '').trim() && !isOrderClosedStatus(order.status)
    ).length;
    const remainingDevices = todayRemainingOrders.reduce((sum, order) => sum + getOrderDeviceCount(order), 0);
    const completionRate = todayOrders.length ? Math.round((todayCompletedOrders.length / todayOrders.length) * 100) : 100;
    const assignmentRate = executableOrders.length ? Math.round((assignedCount / executableOrders.length) * 100) : 100;
    const executionReadiness = executableOrders.length
      ? Math.round(((executableOrders.length - unassignedOrders - schedulingGaps) / executableOrders.length) * 100)
      : 100;
    const overloadedTeams = technicianWorkloads.filter(
      (technician) => technician.todayOrdersCount >= 6 || technician.todayDevicesCount >= 18 || technician.activeOrdersCount >= 12
    );
    const topLoadedTeams = technicianWorkloads
      .filter((technician) => technician.activeOrdersCount > 0)
      .slice(0, 3);
    const alerts = [
      { label: t.unassignedOrders, value: unassignedOrders },
      { label: t.assignmentReviewTitle, value: assignmentReviewOrders.length },
      { label: t.ordersWithoutSchedule, value: schedulingGaps },
      { label: t.overloadedTeams, value: overloadedTeams.length },
    ].filter((item) => Number(item.value) > 0);
    const severity =
      unassignedOrders > 0 || schedulingGaps > 0 || assignmentReviewOrders.length > 0 || overloadedTeams.length > 0
        ? 'critical'
        : todayRemainingOrders.length > 0 || tomorrowOrders.length > 0
          ? 'watch'
          : 'healthy';
    const statusLabel = severity === 'critical' ? t.pulseCritical : severity === 'watch' ? t.pulseWatch : t.pulseHealthy;
    const focus =
      assignmentReviewOrders.length > 0
        ? t.assignmentReviewTitle
        : unassignedOrders > 0
          ? t.unassignedOrders
          : schedulingGaps > 0
            ? t.ordersWithoutSchedule
            : overloadedTeams.length > 0
              ? t.overloadedTeams
              : todayRemainingOrders.length > 0
                ? t.remainingToday
                : t.noOperationalAlerts;

    return {
      statusLabel,
      severity,
      focus,
      assignmentRate,
      completionRate,
      executionReadiness: Math.max(0, executionReadiness),
      remainingDevices,
      schedulingGaps,
      topLoadedTeams,
      alerts,
    };
  }, [
    assignmentReviewOrders.length,
    t,
    technicianWorkloads,
    todayCompletedOrders.length,
    todayOrders,
    todayRemainingOrders,
    tomorrowOrders,
    unassignedOrders,
  ]);

  return {
    planningCompletedTodayOrders,
    planningInTransitTodayCount,
    planningRemainingTodayOrders,
    planningTodayOrders,
    planningTodayUnassignedCount,
    planningTomorrowOrders,
    planningTomorrowUnassignedCount,
    planningUrgentTodayCount,
    priorityActions,
    operationsPulse,
    todayCommandCenter,
    visiblePlanningCompletedOrders,
  };
}
