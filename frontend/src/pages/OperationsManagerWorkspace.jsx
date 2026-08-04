import React, { useCallback, useEffect, useMemo, useState } from 'react';

import toast from 'react-hot-toast';
import { Link, useLocation, useNavigate } from 'react-router-dom';

import {
  FiAlertTriangle,
  FiBell,
  FiCalendar,
  FiRefreshCw,
  FiUsers,
} from 'react-icons/fi';

import OrderBoardFilterBar from '../components/OrderBoardFilterBar';
import OperationsAnalyticsPanel from '../components/operations/Analytics/OperationsAnalyticsPanel';
import AssignmentReviewPanel from '../components/operations/Assignment/AssignmentReviewPanel';
import MonitoringReportPanel from '../components/operations/Monitoring/MonitoringReportPanel';
import OperationsHeader from '../components/operations/Overview/OperationsHeader';
import OperationsPulsePanel from '../components/operations/Overview/OperationsPulsePanel';
import OperationsSummaryCards from '../components/operations/Overview/OperationsSummaryCards';
import QuickSectionsNav from '../components/operations/Overview/QuickSectionsNav';
import TeamsPanel from '../components/operations/Teams/TeamsPanel';
import OperationsOrderDrawer from '../components/operations/Workbench/OperationsOrderDrawer';
import OperationsWorkbench from '../components/operations/Workbench/OperationsWorkbench';
import { ActionDialog } from '../components/ui';

import { useAuth } from '../context/AuthContext';
import { useLang } from '../context/LangContext';
import useAssignmentReview from '../hooks/useAssignmentReview';
import useOperationsMonitoringReport from '../hooks/useOperationsMonitoringReport';
import useOperationsNavigation from '../hooks/useOperationsNavigation';
import useOperationsOverview from '../hooks/useOperationsOverview';
import useOperationsPlanning from '../hooks/useOperationsPlanning';
import useOperationsSummaryActions from '../hooks/useOperationsSummaryActions';
import useOperationsTeams from '../hooks/useOperationsTeams';
import useOperationsWorkspaceData from '../hooks/useOperationsWorkspaceData';

import coreRepository from '../repositories/coreRepository';
import { orderSourceService } from '../services/api';

import { exportDailyMonitoringReport } from '../utils/dailyMonitoringReport';
import {
  getOperationalDate,
  getOrderDeviceCount,
  getOrderDisplayStatus,
  isOrderOpenReturn,
  getOrderReturnDaysRemaining,
  isOrderCanceledStatus,
  isOrderTerminalStatus,
  orderMatchesDailyTaskDate,
  nextDateString,
} from '../utils/internalOrders';
import {
  applyOrderBoardFilters,
  buildOrderFilterOptions,
  createOrderBoardFilters,
} from '../utils/orderBoardFilters';
import {
  buildTechnicianAssignmentAreas,
  buildAssignableTechniciansByCity,
  compareTasksForMobile,
  formatLastUpdatedAt,
  getOperationsOrderReference,
  suggestTechniciansForOrder,
} from '../utils/operations/workspace';
import { canRunOrderLookup, rankOrderLookupResults } from '../utils/orderLookup';
import {
  doesTechnicianCoverCity,
  normalizeTechnicianCoverageKey,
} from '../utils/technicianCoverage';
import { canUserManageOperationsTeams, canUserPrintTaskReports } from '../utils/workspaceAccess';
import { getWorkspaceBasePath } from '../utils/workspaceRoles';

import copy from '../constants/operationsWorkspaceCopy';

const createBoardFilters = createOrderBoardFilters;

export default function OperationsManagerWorkspace() {
  const { user } = useAuth();
  const { lang, isRTL } = useLang();
  const location = useLocation();
  const navigate = useNavigate();
  const t = copy[lang] || copy.en;
  const workspaceBasePath = getWorkspaceBasePath(user?.role);
  const operationsWorkspacePath = user?.role === 'admin' ? `${workspaceBasePath}/operations` : workspaceBasePath;
  const canPrintReports = canUserPrintTaskReports(user);
  const canManageTeams = canUserManageOperationsTeams(user);
  const workspaceView = location.pathname.endsWith('/assignments')
    ? 'assignments'
    : location.pathname.endsWith('/teams')
      ? 'teams'
      : location.pathname.endsWith('/returns')
        ? 'returns'
        : location.pathname.endsWith('/follow-up')
          ? 'follow-up'
          : 'dashboard';
  const isDashboardView = workspaceView === 'dashboard';
  const isFollowUpView = workspaceView === 'follow-up';
  const [printingFormat, setPrintingFormat] = useState('');
  const [updatingOrderId, setUpdatingOrderId] = useState('');
  const [boardFilters, setBoardFilters] = useState(() => createBoardFilters());
  const [activeSummaryCard, setActiveSummaryCard] = useState('');
  const [isCompactViewport, setIsCompactViewport] = useState(false);
  const [activeMobileSection, setActiveMobileSection] = useState('today');
  const [announcementForm, setAnnouncementForm] = useState({ title: '', message: '' });
  const [pendingAssignment, setPendingAssignment] = useState(null);
  const [sendingAnnouncement, setSendingAnnouncement] = useState(false);
  const [selectedWorkbenchOrderId, setSelectedWorkbenchOrderId] = useState('');
  const [lookupQuery, setLookupQuery] = useState('');
  const [lookupResults, setLookupResults] = useState([]);
  const [lookupLoading, setLookupLoading] = useState(false);
  const [lookupSearched, setLookupSearched] = useState(false);
  const [lookupMessage, setLookupMessage] = useState('');
  const operationalDate = getOperationalDate();
  const tomorrowDate = nextDateString(operationalDate);
  const ordersPageSize = isCompactViewport ? 80 : 140;
  const {
    assignmentReviewQueue,
    dashboard,
    lastUpdatedAt,
    load,
    loading,
    setDashboard,
    setRateLimitedFor,
    syncStatus,
  } = useOperationsWorkspaceData({ lang, operationalDate, ordersPageSize, tomorrowDate });

  useEffect(() => {
    if (typeof window === 'undefined') {
      return undefined;
    }

    const mediaQuery = window.matchMedia('(max-width: 860px)');
    const applyViewportMode = () => {
      const compact = Boolean(mediaQuery.matches);
      setIsCompactViewport(compact);
    };

    applyViewportMode();
    mediaQuery.addEventListener?.('change', applyViewportMode);
    return () => mediaQuery.removeEventListener?.('change', applyViewportMode);
  }, []);


  const { focusOrderDetails, registerSectionNode, scrollToOpsSection } = useOperationsNavigation({
    boardFilters,
    hash: location.hash,
    loading,
    pathname: location.pathname,
    workspaceView,
  });

  const orders = useMemo(() => dashboard?.orders || [], [dashboard]);
  const technicians = useMemo(() => dashboard?.technicians || [], [dashboard]);
  const technicianAssignmentAreas = useMemo(
    () => buildTechnicianAssignmentAreas(technicians, orders),
    [orders, technicians]
  );
  const taskCardDataByOrderId = useMemo(() => {
    const technicianById = new Map(technicians.map((technician) => [String(technician.id), technician]));
    const assignableTechniciansByCity = buildAssignableTechniciansByCity(orders, technicians);
    return new Map(orders.map((order) => {
      const cityKey = normalizeTechnicianCoverageKey(order.city) || String(order.city || '').trim();
      const assignableTechnicians = assignableTechniciansByCity.get(cityKey);
      const assignedTechnician = technicianById.get(String(order.technicianId || ''));
      const assignedOutsideCoverage = Boolean(
        assignedTechnician && !doesTechnicianCoverCity(assignedTechnician.coverageKeys || assignedTechnician.zone, order.city)
      );
      const assignmentSuggestions = order.technicianId
        ? []
        : suggestTechniciansForOrder(order, assignableTechnicians, technicianAssignmentAreas, t).slice(0, 3);
      return [String(order.id), {
        assignableTechnicians,
        assignmentSuggestions,
        assignedOutsideCoverage,
        assignedTechnician: assignedTechnician || null,
      }];
    }));
  }, [orders, t, technicianAssignmentAreas, technicians]);
  const filterOptions = useMemo(
    () => buildOrderFilterOptions(orders, boardFilters),
    [boardFilters, orders]
  );
  const filteredBoardOrders = useMemo(
    () => applyOrderBoardFilters(orders, boardFilters, { operationalDate, tomorrowDate }),
    [boardFilters, operationalDate, orders, tomorrowDate]
  );
  const openReturnOrders = useMemo(
    () => orders.filter((order) => isOrderOpenReturn(order)).sort((left, right) => {
      const leftDays = getOrderReturnDaysRemaining(left) ?? 999;
      const rightDays = getOrderReturnDaysRemaining(right) ?? 999;
      return leftDays - rightDays;
    }),
    [orders]
  );
  const returnBoardFilters = useMemo(
    () => ({
      ...boardFilters,
      status: 'all',
      quickView: 'all',
      returnSla: 'all',
    }),
    [boardFilters]
  );
  const returnPanelOrders = useMemo(() => {
    return applyOrderBoardFilters(openReturnOrders, returnBoardFilters, { operationalDate, tomorrowDate });
  }, [openReturnOrders, operationalDate, returnBoardFilters, tomorrowDate]);
  const todayOrders = useMemo(
    () =>
      filteredBoardOrders
        .filter((order) => orderMatchesDailyTaskDate(order, operationalDate) && !isOrderCanceledStatus(order.status))
        .slice()
        .sort(compareTasksForMobile),
    [filteredBoardOrders, operationalDate]
  );
  const tomorrowOrders = useMemo(
    () =>
      filteredBoardOrders
        .filter((order) => orderMatchesDailyTaskDate(order, tomorrowDate) && !isOrderCanceledStatus(order.status))
        .slice()
        .sort(compareTasksForMobile),
    [filteredBoardOrders, tomorrowDate]
  );
  const operationalFollowUpItems = useMemo(() => {
    const itemsByOrderId = new Map();
    const addItem = (order, reason, tone = 'watch', rank = 50) => {
      if (!order?.id) return;
      const key = String(order.id);
      const current = itemsByOrderId.get(key);
      if (current && current.rank <= rank) return;
      itemsByOrderId.set(key, { order, reason, tone, rank });
    };

    todayOrders.forEach((order) => {
      if (isOrderTerminalStatus(order.status) || isOrderCanceledStatus(order.status)) return;
      const status = String(order.status || '').trim().toLowerCase();
      if (!order.technicianId) {
        addItem(order, t.followUpReasonUnassignedToday, 'critical', 10);
      } else if (status === 'suspended') {
        addItem(order, t.followUpReasonSuspended, 'critical', 12);
      } else if (status === 'pending') {
        addItem(order, t.followUpReasonPendingToday, 'watch', 20);
      } else if (status === 'in_transit') {
        addItem(order, t.followUpReasonInTransit, 'active', 35);
      }
    });

    tomorrowOrders.forEach((order) => {
      if (!order.technicianId && !isOrderTerminalStatus(order.status) && !isOrderCanceledStatus(order.status)) {
        addItem(order, t.followUpReasonUnassignedTomorrow, 'watch', 45);
      }
    });

    openReturnOrders.forEach((order) => {
      const remainingDays = getOrderReturnDaysRemaining(order);
      const overdue = Number.isFinite(Number(remainingDays)) && Number(remainingDays) <= 0;
      addItem(order, overdue ? t.followUpReasonOverdueReturn : t.followUpReasonReturn, overdue ? 'critical' : 'watch', overdue ? 8 : 40);
    });

    return Array.from(itemsByOrderId.values())
      .sort((left, right) => left.rank - right.rank || String(left.order.scheduledDate || left.order.preferredDate || '').localeCompare(String(right.order.scheduledDate || right.order.preferredDate || '')))
      .slice(0, 60);
  }, [
    openReturnOrders,
    t.followUpReasonInTransit,
    t.followUpReasonOverdueReturn,
    t.followUpReasonPendingToday,
    t.followUpReasonReturn,
    t.followUpReasonSuspended,
    t.followUpReasonUnassignedToday,
    t.followUpReasonUnassignedTomorrow,
    todayOrders,
    tomorrowOrders,
  ]);
  const tomorrowDevices = useMemo(() => tomorrowOrders.reduce((sum, order) => sum + getOrderDeviceCount(order), 0), [tomorrowOrders]);
  const todayCompletedOrders = useMemo(() => todayOrders.filter((order) => order.status === 'completed'), [todayOrders]);
  const todayRemainingOrders = useMemo(
    () => todayOrders.filter((order) => !isOrderTerminalStatus(order.status)),
    [todayOrders]
  );
  const availableTeams = useMemo(() => technicians.filter((item) => item.status === 'available').length, [technicians]);
  const busyTeams = useMemo(() => technicians.filter((item) => item.status === 'busy').length, [technicians]);
  const unassignedOrders = useMemo(
    () => [...todayOrders, ...tomorrowOrders].filter((order) => !order.technicianId).length,
    [todayOrders, tomorrowOrders]
  );
  const todayUnassignedCount = useMemo(() => todayOrders.filter((order) => !order.technicianId).length, [todayOrders]);
  const selectedWorkbenchOrder = useMemo(
    () => orders.find((order) => String(order.id) === String(selectedWorkbenchOrderId)) || null,
    [orders, selectedWorkbenchOrderId]
  );
  const replaceOrder = useCallback((updatedOrder) => {
    if (!updatedOrder?.id) return;
    setDashboard((current) => current ? {
      ...current,
      orders: (current.orders || []).map((order) => String(order.id) === String(updatedOrder.id) ? updatedOrder : order),
    } : current);
  }, [setDashboard]);
  const executeAssignOrder = useCallback(async (orderId, technicianId, options = {}) => {
    const order = orders.find((item) => String(item.id) === String(orderId));
    const technician = technicians.find((item) => String(item.id) === String(technicianId));
    if (technicianId && order && technician && !doesTechnicianCoverCity(technician.coverageKeys || technician.zone, order.city)) {
      toast.error(t.assignmentOutsideCoverage);
      return false;
    }
    try {
      setUpdatingOrderId(String(orderId));
      const data = await coreRepository.orders.update(orderId, { technicianId: technicianId || null });
      replaceOrder(data?.order);
      if (!options.silentSuccess) {
        toast.success(t.assignmentSaved);
      }
      return true;
    } catch (error) {
      toast.error(error?.response?.data?.message || error.message || t.assignmentUpdateError);
      return false;
    } finally {
      setUpdatingOrderId('');
    }
  }, [orders, replaceOrder, t.assignmentOutsideCoverage, t.assignmentSaved, t.assignmentUpdateError, technicians]);

  const handleAssignOrder = useCallback((orderId, technicianId, options = {}) => {
    const order = orders.find((item) => String(item.id) === String(orderId));
    const technician = technicians.find((item) => String(item.id) === String(technicianId));
    if (!technicianId) {
      return executeAssignOrder(orderId, technicianId, options);
    }
    if (technician && order && !doesTechnicianCoverCity(technician.coverageKeys || technician.zone, order.city)) {
      toast.error(t.assignmentOutsideCoverage);
      return false;
    }
    setPendingAssignment({
      orderId,
      technicianId,
      options,
      orderReference: order ? getOperationsOrderReference(order) : String(orderId),
      technicianName: technician?.name || t.unassigned,
    });
    return false;
  }, [executeAssignOrder, orders, t.assignmentOutsideCoverage, t.unassigned, technicians]);

  const cancelPendingAssignment = useCallback(() => {
    setPendingAssignment(null);
  }, []);

  const confirmPendingAssignment = useCallback(async () => {
    if (!pendingAssignment) return;
    const nextAssignment = pendingAssignment;
    const assigned = await executeAssignOrder(nextAssignment.orderId, nextAssignment.technicianId, nextAssignment.options);
    if (assigned) {
      setPendingAssignment(null);
    }
  }, [executeAssignOrder, pendingAssignment]);


  const {
    assignmentReviewAcceptEligibleCount,
    assignmentReviewOrders,
    assignmentReviewReasonLabels,
    assignmentSettings,
    assignmentSettingsLoading,
    autoAssignmentPreview,
    handleAcceptReviewOrder,
    handlePreviewAutoAssignment,
    handleRematchReviewCodes,
    handleRunAutoAssignment,
    previewingAutoAssignment,
    rematchingReviewCodes,
    runningAutoAssignment,
    setShowAllAssignmentReview,
    showAllAssignmentReview,
  } = useAssignmentReview({
    assignmentReviewQueue,
    handleAssignOrder,
    lang,
    operationalDate,
    setRateLimitedFor,
    t,
    technicians,
    todayOrders,
    tomorrowOrders,
  });

  const operationsActivityEvents = useMemo(
    () =>
      orders
        .flatMap((order) =>
          (Array.isArray(order.auditLog) ? order.auditLog : []).map((entry, index) => ({
            id: `${order.id}-${entry.id || index}`,
            order,
            entry,
            createdAt: entry.createdAt || entry.timestamp || entry.time || order.updatedAt || '',
          }))
        )
        .sort((left, right) => String(right.createdAt || '').localeCompare(String(left.createdAt || '')))
        .slice(0, 30),
    [orders]
  );
  const shouldShowAssignmentsPanel = workspaceView !== 'teams' && workspaceView !== 'returns' && workspaceView !== 'follow-up' && (!isCompactViewport || activeMobileSection !== 'teams');
  const shouldShowReturnsPanel = workspaceView === 'returns';
  const shouldShowTeamsPanel = workspaceView !== 'returns' && workspaceView !== 'follow-up' && (workspaceView === 'teams' || !isCompactViewport || activeMobileSection === 'teams');
  const shouldShowActivityLog = isDashboardView && !loading;
  const teams = useOperationsTeams({ lang, orders, setDashboard, t, technicians, todayOrders, tomorrowOrders });
  const { technicianWorkloads } = teams;
  const {
    operationsPulse,
  } = useOperationsPlanning({
    assignmentReviewOrders,
    includePlanning: false,
    operationalDate,
    orders,
    openReturnOrders,
    technicianWorkloads,
    technicians,
    todayCompletedOrders,
    todayOrders,
    todayRemainingOrders,
    tomorrowOrders,
    tomorrowDate,
    t,
    unassignedOrders,
  });
  const dailyMonitoringReport = useOperationsMonitoringReport({
    orders,
    technicians,
    operationalDate,
    lang,
  });
  const syncStatusLabel =
    syncStatus === 'syncing' ? t.syncing : syncStatus === 'error' ? t.syncError : syncStatus === 'synced' ? t.synced : t.refresh;

  const handleRefresh = useCallback(async () => {
    if (!['admin', 'operations_manager'].includes(user?.role)) {
      window.dispatchEvent(new CustomEvent('operations-updated'));
      return;
    }

    const loadingToast = toast.loading(lang === 'ar' ? 'جارٍ تحديث طلبات زامل...' : 'Syncing Zamil orders...');
    try {
      const response = await orderSourceService.sync('zamil');
      toast.success(response.data?.sync?.message || (lang === 'ar' ? 'تم بدء مزامنة زامل.' : 'Zamil sync started.'), { id: loadingToast });
      await load(true);
      window.dispatchEvent(new CustomEvent('operations-updated'));
    } catch (error) {
      toast.error(error?.response?.data?.message || error.message || (lang === 'ar' ? 'تعذر تحديث زامل. تم تحديث البيانات المحلية فقط.' : 'Unable to sync Zamil. Refreshed local data only.'), { id: loadingToast });
      await load(true);
    }
  }, [lang, load, user?.role]);

  const handleReturnPhaseChange = useCallback(async (orderId, returnPhase, reason) => {
    try {
      setUpdatingOrderId(String(orderId));
      const data = await coreRepository.orders.updateReturnPhase(orderId, returnPhase, reason);
      replaceOrder(data?.order);
      if (returnPhase !== 'open') {
        setSelectedWorkbenchOrderId('');
      }
      toast.success(t.statusSaved);
    } catch (error) {
      toast.error(error?.response?.data?.message || error.message || t.statusUpdateError);
    } finally {
      setUpdatingOrderId('');
    }
  }, [replaceOrder, t.statusSaved, t.statusUpdateError]);
  const handleDailyMonitoringExport = async (format) => {
    try {
      setPrintingFormat(format);
      await exportDailyMonitoringReport({
        orders,
        technicians,
        operationalDate,
        lang,
        format,
      });
      toast.success(t.monitoringExported);
    } catch (error) {
      toast.error(error?.message || t.monitoringExportError);
    } finally {
      setPrintingFormat('');
    }
  };

  const handleSendAnnouncement = async (event) => {
    event.preventDefault();
    const title = announcementForm.title.trim() || t.announcementTitlePlaceholder;
    const message = announcementForm.message.trim();
    if (!message) {
      toast.error(t.announcementBodyRequired);
      return;
    }

    try {
      setSendingAnnouncement(true);
      await coreRepository.operations.sendAnnouncement({ title, message });
      setAnnouncementForm({ title: '', message: '' });
      toast.success(t.announcementSent);
      window.dispatchEvent(new CustomEvent('operations-updated'));
    } catch (error) {
      toast.error(error?.response?.data?.message || error.message || t.announcementBodyRequired);
    } finally {
      setSendingAnnouncement(false);
    }
  };

  const updateBoardFilter = (key, value) => {
    setActiveSummaryCard('');
    setBoardFilters((current) => {
      const next = { ...current, [key]: value };
      if (key === 'city' && value !== current.city) {
        next.district = 'all';
      }
      return next;
    });
  };

  const { handleSummaryCardClick } = useOperationsSummaryActions({
    focusOrderDetails,
    navigate,
    openReturnOrders,
    operationalDate,
    operationsWorkspacePath,
    planningCompletedTodayOrders: todayCompletedOrders,
    planningRemainingTodayOrders: todayRemainingOrders,
    planningTodayOrders: todayOrders,
    planningTomorrowOrders: tomorrowOrders,
    scrollToOpsSection,
    setActiveSummaryCard,
    setBoardFilters,
    tomorrowDate,
  });
  const { summaryCards, pulseCards } = useOperationsOverview({
    todayOrders,
    todayRemainingOrders,
    todayCompletedOrders,
    tomorrowOrders,
    tomorrowDevices,
    availableTeams,
    unassignedOrders,
    openReturnOrders,
    operationsPulse,
    activeSummaryCard,
    handleSummaryCardClick,
    t,
  });

  const handleWorkbenchOpenOrder = useCallback((order) => {
    if (!order?.id) return;
    setSelectedWorkbenchOrderId(String(order.id));
  }, []);

  const handleLookupSelect = useCallback((order) => {
    if (!order?.id) return;
    setDashboard((current) => {
      const currentOrders = current?.orders || [];
      const ordersById = new Map(currentOrders.map((item) => [String(item.id), item]));
      ordersById.set(String(order.id), order);
      return { ...(current || {}), orders: Array.from(ordersById.values()) };
    });
    setSelectedWorkbenchOrderId(String(order.id));
    setLookupResults([]);
    setLookupSearched(false);
  }, [setDashboard]);

  const handleOrderLookup = useCallback(async (event) => {
    event.preventDefault();
    const query = lookupQuery.trim();
    setLookupMessage('');
    if (!canRunOrderLookup(query)) {
      setLookupResults([]);
      setLookupSearched(false);
      setLookupMessage(t.orderLookupMinChars);
      return;
    }
    try {
      setLookupLoading(true);
      setLookupSearched(false);
      const response = await coreRepository.orders.list({
        search: query,
        page: 1,
        pageSize: 20,
        includeTotal: false,
        sortBy: 'updatedAt',
        sortDir: 'desc',
      });
      const results = rankOrderLookupResults(response.orders || [], query).slice(0, 20);
      setLookupResults(results);
      setLookupSearched(true);
      if (results.length === 1) handleLookupSelect(results[0]);
    } catch (error) {
      setLookupResults([]);
      setLookupSearched(false);
      setLookupMessage(error?.response?.data?.message || error.message || t.orderLookupError);
    } finally {
      setLookupLoading(false);
    }
  }, [handleLookupSelect, lookupQuery, t.orderLookupError, t.orderLookupMinChars]);

  if (loading) {
    return (
      <section className="page-shell" dir={isRTL ? 'rtl' : 'ltr'}>
        <div className="panel">
          <p className="muted">{t.loading}</p>
        </div>
      </section>
    );
  }

  return (
    <section className={`page-shell operations-manager-shell ops-view-${workspaceView}`} dir={isRTL ? 'rtl' : 'ltr'}>
      {isDashboardView ? (
        <>
          <section className="ops-manager-command" id="operations-overview" ref={(node) => registerSectionNode('operations-overview', node)}>
            <OperationsHeader
              t={t}
              user={user}
              lang={lang}
              isRTL={isRTL}
              operationalDate={operationalDate}
              syncStatus={syncStatus}
              syncStatusLabel={syncStatusLabel}
              lastUpdatedAt={lastUpdatedAt}
              formatLastUpdatedAt={formatLastUpdatedAt}
              canPrintReports={canPrintReports}
              printingFormat={printingFormat}
              lookup={{
                loading: lookupLoading,
                message: lookupMessage,
                onQueryChange: (value) => {
                  setLookupQuery(value);
                  setLookupMessage('');
                  setLookupResults([]);
                  setLookupSearched(false);
                },
                onSelect: handleLookupSelect,
                onSubmit: handleOrderLookup,
                query: lookupQuery,
                results: lookupResults,
                searched: lookupSearched,
              }}
              handleDailyMonitoringExport={handleDailyMonitoringExport}
              handleRefresh={handleRefresh}
            />

            <OperationsSummaryCards cards={summaryCards} />
          </section>

          <QuickSectionsNav t={t} />

          <OperationsAnalyticsPanel
            t={t}
            filters={boardFilters}
            filterOptions={filterOptions}
            lang={lang}
            onFilterChange={updateBoardFilter}
            onResetFilters={() => setBoardFilters(createBoardFilters())}
            operationalDate={operationalDate}
            orders={filteredBoardOrders}
            tomorrowDate={tomorrowDate}
          />

          <OperationsWorkbench
            lang={lang}
            onOpenOrder={handleWorkbenchOpenOrder}
            orders={filteredBoardOrders}
          />

          <OperationsPulsePanel
            t={t}
            operationsPulse={operationsPulse}
            activeSummaryCard={activeSummaryCard}
            handleSummaryCardClick={handleSummaryCardClick}
            pulseCards={pulseCards}
            sectionRef={(node) => registerSectionNode('operations-pulse', node)}
          />

          <MonitoringReportPanel
            t={t}
            canPrintReports={canPrintReports}
            printingFormat={printingFormat}
            handleDailyMonitoringExport={handleDailyMonitoringExport}
            dailyMonitoringReport={dailyMonitoringReport}
            sectionRef={(node) => registerSectionNode('operations-monitoring-report', node)}
          />

          <section className="panel ops-mobile-quick-panel ops-dashboard-only">
            <div className="panel-header">
              <div>
                <h2>{t.quickSections}</h2>
                <p>{t.mobileQuickHint}</p>
              </div>
            </div>
            <div className="ops-quick-grid">
              <button
                className={`ops-quick-card${activeMobileSection === 'today' ? ' is-active' : ''}`}
                type="button"
                onClick={() => setActiveMobileSection('today')}
              >
                <strong>{todayOrders.length}</strong>
                <span>{t.jumpToday}</span>
              </button>
              <button
                className={`ops-quick-card${activeMobileSection === 'tomorrow' ? ' is-active' : ''}`}
                type="button"
                onClick={() => setActiveMobileSection('tomorrow')}
              >
                <strong>{tomorrowOrders.length}</strong>
                <span>{t.jumpTomorrow}</span>
              </button>
              <button
                className={`ops-quick-card${activeMobileSection === 'teams' ? ' is-active' : ''}`}
                type="button"
                onClick={() => setActiveMobileSection('teams')}
              >
                <strong>{technicians.length}</strong>
                <span>{t.jumpTeams}</span>
              </button>
              <article className="ops-quick-card muted">
                <strong>{todayUnassignedCount}</strong>
                <span>{t.todayUnassigned}</span>
              </article>
              <article className="ops-quick-card muted">
                <strong>{availableTeams}</strong>
                <span>{t.availableTeams}</span>
              </article>
            </div>
            <p className="muted ops-device-mode-note">{isCompactViewport ? t.smartViewMobile : t.smartViewDesktop}</p>
          </section>
        </>
      ) : null}

      {isFollowUpView ? (
        <section className="panel ops-follow-up-panel ops-section-panel">
          <div className="panel-header">
            <div>
              <h2>{t.followUpTitle}</h2>
              <p>{t.followUpHint}</p>
            </div>
            <button className="btn-light" type="button" onClick={() => load(true)}>
              <FiRefreshCw aria-hidden="true" />
              {syncStatusLabel}
            </button>
          </div>

          <div className="ops-follow-up-summary">
            <article>
              <FiAlertTriangle aria-hidden="true" />
              <span>{t.followUpAttentionQueue}</span>
              <strong>{operationalFollowUpItems.length}</strong>
            </article>
            <article>
              <FiUsers aria-hidden="true" />
              <span>{t.followUpAssignmentQueue}</span>
              <strong>{assignmentReviewOrders.length}</strong>
            </article>
            <article>
              <FiRefreshCw aria-hidden="true" />
              <span>{t.followUpReturnsQueue}</span>
              <strong>{openReturnOrders.length}</strong>
            </article>
          </div>

          <div className="ops-follow-up-grid">
            <section className="ops-follow-up-section">
              <div className="ops-assignment-review-head">
                <div>
                  <h3>{t.followUpAttentionQueue}</h3>
                  <p>{t.showingOrders(Math.min(operationalFollowUpItems.length, 60), operationalFollowUpItems.length)}</p>
                </div>
              </div>
              {operationalFollowUpItems.length ? (
                <div className="ops-follow-up-list">
                  {operationalFollowUpItems.map(({ order, reason, tone }) => (
                    <article className={`ops-follow-up-row tone-${tone}`} key={`ops-follow-${order.id}`}>
                      <div>
                        <strong>{getOperationsOrderReference(order)}</strong>
                        <span>{order.customerName || order.phone || '—'}</span>
                      </div>
                      <p>{reason}</p>
                      <small>
                        {[getOrderDisplayStatus(order, lang), order.technicianName || t.unassigned, order.city, order.scheduledDate || order.preferredDate]
                          .filter(Boolean)
                          .join(' · ')}
                      </small>
                      <button className="btn-secondary" type="button" onClick={() => handleWorkbenchOpenOrder(order)}>
                        {t.followUpOpenOrder}
                      </button>
                    </article>
                  ))}
                </div>
              ) : (
                <p className="muted ops-inline-note">{t.followUpEmpty}</p>
              )}
            </section>

            <aside className="ops-follow-up-side">
              <section className="ops-follow-up-section">
                <div className="ops-assignment-review-head">
                  <div>
                    <h3>{t.followUpAssignmentQueue}</h3>
                    <p>{t.assignmentReviewSubtitle}</p>
                  </div>
                  <Link className="btn-light" to={`${operationsWorkspacePath}/assignments`}>
                    {t.priorityAction}
                  </Link>
                </div>
                {assignmentReviewOrders.slice(0, 8).length ? (
                  <div className="ops-follow-up-compact-list">
                    {assignmentReviewOrders.slice(0, 8).map((order) => (
                      <button key={`follow-assignment-${order.id}`} type="button" onClick={() => handleWorkbenchOpenOrder(order)}>
                        <strong>{getOperationsOrderReference(order)}</strong>
                        <span>{[order.customerName, order.city].filter(Boolean).join(' · ') || '—'}</span>
                      </button>
                    ))}
                  </div>
                ) : (
                  <p className="muted ops-inline-note">{t.assignmentReviewEmpty}</p>
                )}
              </section>

              <section className="ops-follow-up-section">
                <div className="ops-assignment-review-head">
                  <div>
                    <h3>{t.followUpReturnsQueue}</h3>
                    <p>{t.returnsHint}</p>
                  </div>
                  <Link className="btn-light" to={`${operationsWorkspacePath}/returns`}>
                    {t.priorityAction}
                  </Link>
                </div>
                {openReturnOrders.slice(0, 8).length ? (
                  <div className="ops-follow-up-compact-list">
                    {openReturnOrders.slice(0, 8).map((order) => (
                      <button key={`follow-return-${order.id}`} type="button" onClick={() => handleWorkbenchOpenOrder(order)}>
                        <strong>{getOperationsOrderReference(order)}</strong>
                        <span>{[order.customerName, getOrderDisplayStatus(order, lang)].filter(Boolean).join(' · ')}</span>
                      </button>
                    ))}
                  </div>
                ) : (
                  <p className="muted ops-inline-note">{t.returnsEmpty}</p>
                )}
              </section>
            </aside>
          </div>
        </section>
      ) : null}

      <div className="ops-manager-grid">
        {shouldShowReturnsPanel ? (
          <OperationsWorkbench
            dashboardOnly={false}
            defaultView="returns"
            enabledViews={['returns']}
            hint={t.returnsHint}
            lang={lang}
            onOpenOrder={handleWorkbenchOpenOrder}
            orders={returnPanelOrders}
            sectionId="operations-returns"
            title={t.returnsTitle}
          />
        ) : null}

        {shouldShowAssignmentsPanel ? (
        <section className="panel ops-assignments-panel ops-section-panel" id="assignments" ref={(node) => registerSectionNode('assignments', node)}>
          <div className="panel-header">
            <div>
              <h2>{t.assignmentsTitle}</h2>
              <p>{t.assignmentHint}</p>
            </div>
            <div className="ops-assignment-toolbar">
              <span className="user-chip">{operationalDate}</span>
            </div>
          </div>

          <section className="ops-assignment-route-panel" aria-label={t.taskBoardTitle}>
            <div className="ops-assignment-route-head">
              <div>
                <h3>{t.taskBoardTitle}</h3>
                <p>{t.taskBoardHint}</p>
              </div>
            </div>
            <div className="ops-assignment-route-grid">
              <Link className="ops-assignment-route-card tone-today" to={`${workspaceBasePath}/daily?date=${operationalDate}`}>
                <FiCalendar aria-hidden="true" />
                <span>{t.openTodayTasks}</span>
                <strong>{todayRemainingOrders.length}</strong>
                <small>{operationalDate}</small>
              </Link>
              <Link className="ops-assignment-route-card tone-tomorrow" to={`${workspaceBasePath}/daily?date=${tomorrowDate}`}>
                <FiCalendar aria-hidden="true" />
                <span>{t.openTomorrowTasks}</span>
                <strong>{tomorrowOrders.length}</strong>
                <small>{tomorrowDate}</small>
              </Link>
              {workspaceView === 'assignments' ? (
                <>
                  <Link className="ops-assignment-route-card tone-teams" to={`${operationsWorkspacePath}/teams`}>
                    <FiUsers aria-hidden="true" />
                    <span>{t.openTeamsBoard}</span>
                    <strong>{technicians.length}</strong>
                    <small>{availableTeams} {t.availableTeams}</small>
                  </Link>
                  <Link className="ops-assignment-route-card tone-returns" to={`${operationsWorkspacePath}/returns`}>
                    <FiRefreshCw aria-hidden="true" />
                    <span>{t.openReturnsBoard}</span>
                    <strong>{openReturnOrders.length}</strong>
                    <small>{t.openReturns}</small>
                  </Link>
                </>
              ) : null}
            </div>
          </section>

          <AssignmentReviewPanel
            eligibleCount={assignmentReviewAcceptEligibleCount}
            autoAssignmentPreview={autoAssignmentPreview}
            assignmentSettings={assignmentSettings}
            assignmentSettingsLoading={assignmentSettingsLoading}
            assignmentSettingsPath={user?.role === 'admin' ? '/admin/settings#admin-settings-assignment' : ''}
            handleAccept={handleAcceptReviewOrder}
            handleAssign={handleAssignOrder}
            handlePreviewAutoAssignment={handlePreviewAutoAssignment}
            handleRematch={handleRematchReviewCodes}
            handleRunAutoAssignment={handleRunAutoAssignment}
            lang={lang}
            orders={assignmentReviewOrders}
            previewingAutoAssignment={previewingAutoAssignment}
            reasonLabels={assignmentReviewReasonLabels}
            rematching={rematchingReviewCodes}
            runningAutoAssignment={runningAutoAssignment}
            sectionRef={(node) => registerSectionNode('assignment-review', node)}
            setShowAll={setShowAllAssignmentReview}
            showAll={showAllAssignmentReview}
            t={t}
            taskCardDataByOrderId={taskCardDataByOrderId}
            technicianAssignmentAreas={technicianAssignmentAreas}
            technicians={technicians}
            updatingOrderId={updatingOrderId}
            workspaceView={workspaceView}
          />

          <section className="ops-assignment-review-panel ops-announcement-panel">
            <div className="ops-assignment-review-head">
              <div>
                <h3>{t.announcementsTitle}</h3>
                <p>{t.announcementsSubtitle}</p>
              </div>
              <span className="status-pill status-info">
                <FiBell aria-hidden="true" />
              </span>
            </div>
            <form className="ops-announcement-form" onSubmit={handleSendAnnouncement}>
              <label className="field">
                <span className="field-label">{t.announcementTitleLabel}</span>
                <input
                  className="input"
                  placeholder={t.announcementTitlePlaceholder}
                  value={announcementForm.title}
                  onChange={(event) => setAnnouncementForm((current) => ({ ...current, title: event.target.value }))}
                />
              </label>
              <label className="field">
                <span className="field-label">{t.announcementBodyLabel}</span>
                <textarea
                  className="input"
                  placeholder={t.announcementBodyPlaceholder}
                  rows={3}
                  value={announcementForm.message}
                  onChange={(event) => setAnnouncementForm((current) => ({ ...current, message: event.target.value }))}
                />
              </label>
              <div className="helper-actions">
                <button className="btn-secondary" disabled={sendingAnnouncement} type="submit">
                  <FiBell aria-hidden="true" />
                  {sendingAnnouncement ? t.sendingAnnouncement : t.sendAnnouncement}
                </button>
              </div>
            </form>
          </section>

          <OrderBoardFilterBar
            filters={boardFilters}
            filterOptions={filterOptions}
            lang={lang}
            onFilterChange={updateBoardFilter}
            onReset={() => {
              setActiveSummaryCard('');
              setBoardFilters(createBoardFilters());
            }}
            operationalDate={operationalDate}
            tomorrowDate={tomorrowDate}
            title={t.boardFilters}
          />
        </section>
        ) : null}

        {shouldShowTeamsPanel ? (
          <TeamsPanel busyTeams={busyTeams} canManage={canManageTeams} lang={lang} sectionRef={(node) => registerSectionNode('operations-teams', node)} t={t} teams={teams} />
        ) : null}
      </div>

      {shouldShowActivityLog ? (
        <section className="panel ops-activity-log-panel ops-section-panel" id="operations-activity-log" ref={(node) => registerSectionNode('operations-activity-log', node)}>
          <div className="ops-assignment-review-head">
            <div>
              <h2>{t.activityLogTitle}</h2>
              <p>{t.activityLogSubtitle}</p>
            </div>
            <span className="status-pill status-info">{operationsActivityEvents.length}</span>
          </div>
          {operationsActivityEvents.length ? (
            <div className="ops-activity-log-list">
              {operationsActivityEvents.map(({ id, order, entry, createdAt }) => (
                <article className="ops-activity-log-row" key={id}>
                  <div>
                    <strong>{getOperationsOrderReference(order)}</strong>
                    <span>{order.customerName || '—'}</span>
                  </div>
                  <p>{entry.message || entry.label || entry.type || '—'}</p>
                  <small>{[entry.actor, String(createdAt || '').slice(0, 16).replace('T', ' ')].filter(Boolean).join(' · ') || '—'}</small>
                </article>
              ))}
            </div>
          ) : (
            <p className="muted ops-inline-note">{t.activityLogEmpty}</p>
          )}
        </section>
      ) : null}

      {isDashboardView ? (
      <section className="panel ops-quick-links-panel">
        <div className="panel-header">
          <div>
            <h2>{t.quickLinksTitle}</h2>
            <p>{t.quickLinksHint}</p>
          </div>
          <div className="helper-actions">
            <Link className="btn-light" to={`${workspaceBasePath}/daily`}>{t.today}</Link>
            <Link className="btn-light" to={`${workspaceBasePath}/weekly`}>{t.weeklyLink}</Link>
          </div>
        </div>
      </section>
      ) : null}

      <OperationsOrderDrawer
        isRTL={isRTL}
        lang={lang}
        onClose={() => setSelectedWorkbenchOrderId('')}
        onReturnPhaseChange={handleReturnPhaseChange}
        order={selectedWorkbenchOrder}
        updating={Boolean(updatingOrderId && String(updatingOrderId) === String(selectedWorkbenchOrder?.id || ''))}
      />

      <ActionDialog
        cancelLabel={t.assignmentConfirmCancel}
        confirmLabel={t.assignmentConfirmSubmit}
        description={
          pendingAssignment
            ? t.assignmentConfirmDescription({
                order: pendingAssignment.orderReference,
                technician: pendingAssignment.technicianName,
              })
            : ''
        }
        loading={Boolean(pendingAssignment && updatingOrderId === String(pendingAssignment.orderId))}
        onCancel={cancelPendingAssignment}
        onConfirm={confirmPendingAssignment}
        open={Boolean(pendingAssignment)}
        title={t.assignmentConfirmTitle}
      />
    </section>
  );
}
