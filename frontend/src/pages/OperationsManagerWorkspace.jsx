import { collectOrderExport, orderExportErrorMessage } from '../utils/orderExportPages';
import { getManualAssignmentReasonOptions, getManualAssignmentReasonPlaceholder } from '../constants/manualAssignmentReasons';
import React, { useCallback, useEffect, useMemo, useState } from 'react';

import toast from 'react-hot-toast';
import { Link, useLocation, useNavigate } from 'react-router-dom';

import {
  FiAlertTriangle,
  FiBell,
  FiCalendar,
  FiDownload,
  FiFileText,
  FiRefreshCw,
  FiUsers,
} from 'react-icons/fi';

import OrderBoardFilterBar from '../components/OrderBoardFilterBar';
import OperationsGlobalSearch from '../components/operations/OperationsGlobalSearch';
import OperationsAnalyticsPanel from '../components/operations/Analytics/OperationsAnalyticsPanel';
import AssignmentReviewPanel from '../components/operations/Assignment/AssignmentReviewPanel';
import OrdersAttentionPanel from '../components/operations/Assignment/OrdersAttentionPanel';
import OpenSiteIssuesPanel from '../components/operations/Assignment/OpenSiteIssuesPanel';
import ZamilExportReconcilePanel from '../components/operations/Assignment/ZamilExportReconcilePanel';
import AssignmentPoliciesPanel, { getAssignmentPoliciesCopy } from '../components/operations/Assignment/AssignmentPoliciesPanel';
import AssignmentSettingsPanel, { AssignmentRunLogPanel } from '../components/operations/Assignment/AssignmentSettingsPanel';
import { ASSIGNMENT_SECTION_TABS, readAssignmentSectionTab } from '../utils/assignmentSectionTabs';
import TeamsPanel from '../components/operations/Teams/TeamsPanel';
import OperationsOrderDrawer from '../components/operations/Workbench/OperationsOrderDrawer';
import OperationsWorkbench from '../components/operations/Workbench/OperationsWorkbench';
import OperationsTaskFilters from '../components/operations/Tasks/OperationsTaskFilters';
import OperationsTaskList from '../components/operations/Tasks/OperationsTaskList';
import OperationsCommandDashboard from '../components/operations/Dashboard/OperationsCommandDashboard';
import DashboardCategoryOrders from '../components/operations/Dashboard/DashboardCategoryOrders';
import OperationsWorkspaceSwitcher from '../components/operations/Dashboard/OperationsWorkspaceSwitcher';
import { ActionDialog } from '../components/ui';

import { useAuth } from '../context/AuthContext';
import { useLang } from '../context/LangContext';
import useAssignmentReview from '../hooks/useAssignmentReview';
import useOperationsNavigation from '../hooks/useOperationsNavigation';
import useOperationsTeams from '../hooks/useOperationsTeams';
import useOperationsWorkspaceData from '../hooks/useOperationsWorkspaceData';
import useOperationsAnalyticsData from '../hooks/useOperationsAnalyticsData';
import useOperationsGlobalSearch from '../hooks/useOperationsGlobalSearch';
import useOperationsTaskList from '../hooks/useOperationsTaskList';
import useOperationsReferenceData from '../hooks/useOperationsReferenceData';

import coreRepository from '../repositories/coreRepository';

import {
  getOperationalDate,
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
  getOperationsOrderReference,
  suggestTechniciansForOrder,
} from '../utils/operations/workspace';
import {
  doesTechnicianCoverCity,
  normalizeTechnicianCoverageKey,
} from '../utils/technicianCoverage';
import { canUserManageOperationsTeams, canUserRescheduleOrders } from '../utils/workspaceAccess';
import { createOperationsEventOrigin } from '../utils/operations/events';
import { buildTaskListParams } from '../utils/operations/taskQuery';
import {
  exportTechnicianDispatchExcel,
  exportTechnicianDispatchPdf,
} from '../utils/technicianDispatchExport';
import { getWorkspaceBasePath } from '../utils/workspaceRoles';
import { canSeeOperationsDashboard, operationsBasePath, readCategoryFilter, readWorkspaceKey } from '../utils/operationsDashboard';

import copy from '../constants/operationsWorkspaceCopy';

const createBoardFilters = createOrderBoardFilters;

const allOrdersCopy = {
  ar: {
    eyebrow: 'إدارة الطلبات', title: 'جميع الطلبات', hint: 'قائمة خادمية محدودة تشمل كل المصادر والتواريخ، مع فلاتر مركبة ومتعددة الاختيار.',
    filters: 'فلاتر جميع الطلبات', all: 'الكل', allStatuses: 'كل الحالات', allTechnicians: 'كل الفنيين', allCities: 'كل المدن',
    allAssignments: 'كل حالات الإسناد', allAcTypes: 'كل أنواع المكيفات', allSources: 'كل المصادر', status: 'الحالة', technician: 'الفني', city: 'المدينة', source: 'مصدر الطلب',
    assignment: 'الإسناد', acType: 'نوع المكيف', warehouseReceipt: 'استلام المستودع', allWarehouseStates: 'كل حالات الاستلام',
    warehouseReceived: 'تم الاستلام', warehouseNotReceived: 'لم يتم الاستلام', unassigned: 'غير مسند', search: 'بحث الطلبات',
    searchPlaceholder: 'رقم SO أو WO أو الجوال', searchButton: 'ابحث', applyFilters: 'تطبيق الفلاتر', dateFrom: 'من تاريخ', dateTo: 'إلى تاريخ', sort: 'الترتيب', scheduledDate: 'تاريخ المهمة', updatedAt: 'آخر تحديث', devices: 'عدد المكيفات',
    customer: 'العميل', slaRisk: 'مخاطر SLA', loading: 'جارٍ تحميل الطلبات...', empty: 'لا توجد طلبات تطابق الفلاتر.',
    loadFailed: 'تعذر تحميل قائمة الطلبات.', retry: 'إعادة المحاولة', pagination: 'صفحات الطلبات', previous: 'السابق', next: 'التالي', open: 'فتح الطلب',
    exportTitle: 'تصدير جدول جميع الطلبات', exportHint: 'يُصدّر جميع الطلبات المطابقة للفلاتر المطبقة، وليس الصفحة الحالية فقط.', exportExcel: 'تصدير إكسل', exportPdf: 'تصدير PDF', exporting: 'جارٍ تجهيز الملف...', exportSuccess: 'تم تصدير جدول الطلبات.', exportEmpty: 'لا توجد طلبات مطابقة لتصديرها.', exportFailed: 'تعذر تصدير جدول الطلبات.',
    statuses: { pending: 'قيد الانتظار', scheduled: 'مجدول', in_transit: 'في الطريق', completed: 'مكتمل', canceled: 'ملغي', return_request: 'طلب استرجاع', return: 'استرجاع', suspended: 'معلق' },
  },
  en: {
    eyebrow: 'Order management', title: 'All orders', hint: 'A bounded server list across all sources and dates with composable multi-select filters.',
    filters: 'All-order filters', all: 'All', allStatuses: 'All statuses', allTechnicians: 'All technicians', allCities: 'All cities',
    allAssignments: 'All assignment states', allAcTypes: 'All AC types', allSources: 'All sources', status: 'Status', technician: 'Technician', city: 'City', source: 'Order source',
    assignment: 'Assignment', acType: 'AC type', warehouseReceipt: 'Warehouse receipt', allWarehouseStates: 'All receipt states',
    warehouseReceived: 'Received', warehouseNotReceived: 'Not received', unassigned: 'Unassigned', search: 'Search orders',
    searchPlaceholder: 'SO, WO, or phone', searchButton: 'Search', applyFilters: 'Apply filters', dateFrom: 'From date', dateTo: 'To date', sort: 'Sort', scheduledDate: 'Task date', updatedAt: 'Updated', devices: 'Devices',
    customer: 'Customer', slaRisk: 'SLA risk', loading: 'Loading orders...', empty: 'No orders match these filters.',
    loadFailed: 'Could not load orders.', retry: 'Retry', pagination: 'Order pages', previous: 'Previous', next: 'Next', open: 'Open order',
    exportTitle: 'Export all-orders schedule', exportHint: 'Exports every order matching the applied filters, not only the current page.', exportExcel: 'Export Excel', exportPdf: 'Export PDF', exporting: 'Preparing file...', exportSuccess: 'Order schedule exported.', exportEmpty: 'There are no matching orders to export.', exportFailed: 'Could not export the order schedule.',
    statuses: { pending: 'Pending', scheduled: 'Scheduled', in_transit: 'In transit', completed: 'Completed', canceled: 'Canceled', return_request: 'Return request', return: 'Return', suspended: 'Suspended' },
  },
};

const customerServiceOrdersCopy = {
  ar: {
    ...allOrdersCopy.ar,
    eyebrow: 'طلبات الإدخال اليدوي',
    title: 'طلبات خدمة العملاء',
    hint: 'قائمة مستقلة للطلبات المنشأة يدويًا من مساحة خدمة العملاء، مع استبعاد طلبات مزامنة الزامل.',
    filters: 'فلاتر طلبات خدمة العملاء',
    exportTitle: 'تصدير طلبات خدمة العملاء',
    exportHint: 'يصدّر كل الطلبات اليدوية المطابقة للفلاتر المطبقة، وليس الصفحة الحالية فقط.',
  },
  en: {
    ...allOrdersCopy.en,
    eyebrow: 'Manual intake orders',
    title: 'Customer service orders',
    hint: 'A dedicated server-filtered list for orders created manually in the customer-service workspace, excluding Zamil synchronization orders.',
    filters: 'Customer-service order filters',
    exportTitle: 'Export customer-service orders',
    exportHint: 'Exports every manually created order matching the applied filters, not only the current page.',
  },
};

const createDashboardTaskState = (activeDate) => ({
  activeDate,
  city: 'all',
  cursor: '',
  search: '',
  slaRisk: false,
  sortBy: 'scheduledDate',
  sortDir: 'asc',
  status: 'all',
  technician: 'all',
});

export async function settleDashboardMutation({
  after,
  applyTaskMutation,
  before,
  getOrderById,
  invalidateAnalytics,
  retryTask,
}) {
  try {
    let action = applyTaskMutation(before, after);
    if (action === 'uncertain') {
      const reconciled = await getOrderById(after?.id || before?.id);
      action = applyTaskMutation(before, reconciled);
      if (action === 'uncertain') await retryTask();
    }
    return action;
  } finally {
    invalidateAnalytics();
  }
}

function WorkspaceBar({ role, current, lang }) {
  if (!canSeeOperationsDashboard(role)) return null;
  return (
    <div className="reports-ui ops-workspace-bar">
      <OperationsWorkspaceSwitcher current={current} lang={lang} role={role} />
    </div>
  );
}

// The former dashboard home: aggregate analytics with a bounded work queue. Since the 2026-12-01
// operations dashboard it is the "analytics" workspace tab (nothing removed).
function OperationsAnalyticsWorkspace() {
  const { user } = useAuth();
  const { lang, isRTL } = useLang();
  const t = copy[lang] || copy.en;
  const operationalDate = getOperationalDate();
  const [taskState, setTaskState] = useState(() => createDashboardTaskState(operationalDate));
  const [selectedOrderId, setSelectedOrderId] = useState('');
  const [selectedOrderSnapshot, setSelectedOrderSnapshot] = useState(null);
  const [updatingOrderId, setUpdatingOrderId] = useState('');
  const analyticsQuery = useOperationsAnalyticsData({
    dateFrom: operationalDate,
    dateTo: operationalDate,
  }, { enabled: true });
  const workbenchQuery = useOperationsTaskList(taskState, { enabled: true });
  const globalSearch = useOperationsGlobalSearch();
  const analyticsInvalidate = analyticsQuery.invalidate;
  const suppressAnalyticsUpdate = analyticsQuery.suppressUpdateOrigin;
  const applyWorkbenchMutation = workbenchQuery.applyMutation;
  const retryWorkbench = workbenchQuery.retry;
  const suppressWorkbenchUpdate = workbenchQuery.suppressUpdateOrigin;
  const selectedOrder = useMemo(
    () => workbenchQuery.orders.find((order) => String(order.id) === selectedOrderId)
      || (String(selectedOrderSnapshot?.id || '') === selectedOrderId ? selectedOrderSnapshot : null),
    [selectedOrderId, selectedOrderSnapshot, workbenchQuery.orders]
  );

  const showCriticalOrders = useCallback(() => {
    setTaskState((current) => current.slaRisk ? current : { ...current, cursor: '', slaRisk: true });
  }, []);
  const openOrder = useCallback((order) => {
    setSelectedOrderSnapshot(order || null);
    setSelectedOrderId(String(order?.id || ''));
  }, []);
  const closeOrder = useCallback(() => {
    setSelectedOrderId('');
    setSelectedOrderSnapshot(null);
  }, []);
  const handleReturnPhaseChange = useCallback(async (orderId, returnPhase, reason) => {
    const before = workbenchQuery.orders.find((order) => String(order.id) === String(orderId));
    const eventOriginToken = createOperationsEventOrigin();
    suppressWorkbenchUpdate(eventOriginToken);
    suppressAnalyticsUpdate(eventOriginToken);
    try {
      setUpdatingOrderId(String(orderId));
      const data = await coreRepository.orders.updateReturnPhase(orderId, returnPhase, reason, { eventOriginToken });
      const after = data?.order;
      await settleDashboardMutation({
        after,
        applyTaskMutation: applyWorkbenchMutation,
        before,
        getOrderById: coreRepository.operations.getOrderById,
        invalidateAnalytics: analyticsInvalidate,
        retryTask: retryWorkbench,
      });
      if (returnPhase !== 'open') closeOrder();
      toast.success(t.statusSaved);
    } catch (error) {
      toast.error(error?.response?.data?.message || error.message || t.statusUpdateError);
    } finally {
      setUpdatingOrderId('');
    }
  }, [analyticsInvalidate, applyWorkbenchMutation, closeOrder, retryWorkbench, suppressAnalyticsUpdate, suppressWorkbenchUpdate, t.statusSaved, t.statusUpdateError, workbenchQuery.orders]);
  const handleAssignmentUpdated = useCallback(async (after, before) => {
    const action = applyWorkbenchMutation(before, after);
    if (action === 'uncertain') await retryWorkbench();
    analyticsInvalidate();
  }, [analyticsInvalidate, applyWorkbenchMutation, retryWorkbench]);
  const suppressAssignmentOrigin = useCallback((originToken) => {
    suppressWorkbenchUpdate(originToken);
    suppressAnalyticsUpdate(originToken);
  }, [suppressAnalyticsUpdate, suppressWorkbenchUpdate]);

  return (
    <section className="page-shell operations-manager-shell ops-view-dashboard ops-view-analytics" dir={isRTL ? 'rtl' : 'ltr'}>
      <WorkspaceBar current="analytics" lang={lang} role={user?.role} />
      <header className="panel ops-dashboard-header">
        <div>
          <p className="eyebrow">{lang === 'ar' ? 'التحليلات' : 'Analytics'}</p>
          <h1>{lang === 'ar' ? 'التحكم والتحليل' : 'Control and analytics'}</h1>
          <p className="muted">{lang === 'ar' ? 'بيانات مجمعة وقائمة عمل محدودة من الخادم.' : 'Aggregate insight with a bounded server-side work queue.'}</p>
        </div>
        <button className="btn-light" type="button" onClick={() => { analyticsQuery.retry(); workbenchQuery.retry(); }}>
          <FiRefreshCw aria-hidden="true" />
          {t.refresh}
        </button>
      </header>

      <OperationsGlobalSearch
        error={globalSearch.error}
        hasSearched={globalSearch.hasSearched}
        lang={lang}
        loading={globalSearch.loading}
        onClear={globalSearch.clearSearch}
        onOpenOrder={openOrder}
        onPageChange={globalSearch.runSearch}
        onQueryChange={globalSearch.setQuery}
        onSubmit={globalSearch.handleSubmit}
        query={globalSearch.query}
        result={globalSearch.result}
      />

      <OperationsAnalyticsPanel
        analytics={analyticsQuery.analytics}
        error={analyticsQuery.error}
        lang={lang}
        loading={analyticsQuery.loading}
        onCriticalSelect={showCriticalOrders}
        onRetry={analyticsQuery.retry}
        t={t}
      />

      <OperationsWorkbench
        hasMore={workbenchQuery.hasMore}
        lang={lang}
        loadingMore={workbenchQuery.loading}
        onLoadMore={workbenchQuery.nextPage}
        onOpenOrder={openOrder}
        orders={workbenchQuery.orders}
      />

      <OperationsOrderDrawer
        canManageAssignment={canUserManageOperationsTeams(user)}
        canReschedule={canUserRescheduleOrders(user)}
        isRTL={isRTL}
        lang={lang}
        onClose={closeOrder}
        onMutationOrigin={suppressAssignmentOrigin}
        onReturnPhaseChange={handleReturnPhaseChange}
        onOrderUpdated={handleAssignmentUpdated}
        open={Boolean(selectedOrder)}
        order={selectedOrder}
        updating={Boolean(updatingOrderId && updatingOrderId === selectedOrderId)}
      />
    </section>
  );
}

function OperationsAllOrdersWorkspace({ intakeMode = 'all' }) {
  const { user } = useAuth();
  const { lang, isRTL } = useLang();
  const location = useLocation();
  const manualIntakeOnly = intakeMode === 'customer_service';
  // The list behind a dashboard number (?category=&date=&team=&hour=&asOf=), admin and operations manager only.
  const categoryFilter = !manualIntakeOnly && canSeeOperationsDashboard(user?.role) ? readCategoryFilter(location.search) : null;
  const copySet = manualIntakeOnly ? customerServiceOrdersCopy : allOrdersCopy;
  const labels = copySet[lang] || copySet.en;
  const [filters, setFilters] = useState(() => ({
    mode: 'all', activeDate: '', dateFrom: '', dateTo: '', cursor: '', search: '', status: 'all',
    technician: 'all', technicianIds: '', city: 'all', cities: '', sources: '', acTypes: '', warehouseReceipt: '',
    importMethods: manualIntakeOnly ? 'manual' : '',
    slaRisk: false, sortBy: 'scheduledDate', sortDir: 'desc',
  }));
  const [selectedOrder, setSelectedOrder] = useState(null);
  const [exportingFormat, setExportingFormat] = useState('');
  const ordersQuery = useOperationsTaskList(filters, { enabled: !categoryFilter });
  const references = useOperationsReferenceData({ enabled: !categoryFilter });

  const changeFilter = useCallback((name, value) => {
    setFilters((current) => ({ ...current, [name]: value, cursor: '' }));
  }, []);
  const submitFilters = useCallback((next) => {
    setFilters((current) => ({ ...current, ...next, cursor: '' }));
  }, []);
  const openOrder = useCallback((order) => setSelectedOrder(order || null), []);
  const closeOrder = useCallback(() => setSelectedOrder(null), []);
  const handleOrderUpdated = useCallback(async (after, before) => {
    const action = ordersQuery.applyMutation(before, after);
    if (action === 'uncertain') await ordersQuery.retry();
    setSelectedOrder(after || null);
  }, [ordersQuery]);
  const exportAllOrders = useCallback(async (format) => {
    try {
      setExportingFormat(format);
      const orders = await collectOrderExport({
        fetchPage: ({ cursor }) => coreRepository.operations.listTaskPage(buildTaskListParams({ ...filters, cursor })),
      });
      if (!orders.length) throw new Error(labels.exportEmpty);
      const fileDate = filters.dateFrom && filters.dateTo
        ? `${filters.dateFrom}-to-${filters.dateTo}`
        : getOperationalDate();
      const options = {
        orders,
        lang,
        fileDate,
        filePrefix: manualIntakeOnly ? 'customer-service-orders' : 'operations-orders',
        reportTitle: manualIntakeOnly
          ? (lang === 'ar' ? 'جدول طلبات خدمة العملاء' : 'Customer service order schedule')
          : (lang === 'ar' ? 'جدول جميع طلبات العمليات' : 'Operations all-orders schedule'),
        sheetName: manualIntakeOnly
          ? (lang === 'ar' ? 'طلبات خدمة العملاء' : 'Customer service orders')
          : (lang === 'ar' ? 'جميع الطلبات' : 'All orders'),
      };
      if (format === 'pdf') await exportTechnicianDispatchPdf(options);
      else await exportTechnicianDispatchExcel(options);
      toast.success(labels.exportSuccess);
    } catch (error) {
      toast.error(orderExportErrorMessage(error, lang, labels.exportFailed));
    } finally {
      setExportingFormat('');
    }
  }, [filters, labels, lang, manualIntakeOnly]);

  return (
    <section className="page-shell operations-manager-shell ops-view-all-orders" dir={isRTL ? 'rtl' : 'ltr'}>
      {manualIntakeOnly ? null : <WorkspaceBar current="orders" lang={lang} role={user?.role} />}
      {categoryFilter ? (
        <DashboardCategoryOrders
          basePath={operationsBasePath(user?.role)}
          filter={categoryFilter}
          isRTL={isRTL}
          labels={labels}
          lang={lang}
          onOpenOrder={openOrder}
          teamName={typeof location.state?.teamName === 'string' ? location.state.teamName : ''}
        />
      ) : (
      <>
      <header className="panel ops-dashboard-header">
        <div><p className="eyebrow">{labels.eyebrow}</p><h1>{labels.title}</h1><p className="muted">{labels.hint}</p></div>
        <button className="btn-light" type="button" onClick={ordersQuery.retry}><FiRefreshCw aria-hidden="true" />{labels.retry}</button>
      </header>
      <section className="panel operations-export-panel" aria-label={labels.exportTitle}>
        <div><p className="eyebrow">{labels.eyebrow}</p><h2>{labels.exportTitle}</h2><p className="muted">{labels.exportHint}</p></div>
        <div className="helper-actions operations-export-buttons">
          <button className="btn-light" disabled={Boolean(exportingFormat)} onClick={() => exportAllOrders('excel')} type="button"><FiFileText aria-hidden="true" />{exportingFormat === 'excel' ? labels.exporting : labels.exportExcel}</button>
          <button className="btn-primary" disabled={Boolean(exportingFormat)} onClick={() => exportAllOrders('pdf')} type="button"><FiDownload aria-hidden="true" />{exportingFormat === 'pdf' ? labels.exporting : labels.exportPdf}</button>
        </div>
      </section>
      <section className="panel operations-all-orders-filters">
        {user?.role === 'admin' && user?.systemAuthorities?.includes('system_owner') && <label>
          {lang === 'ar' ? 'عرض الطلبات' : 'Order visibility'}
          <select aria-label={lang === 'ar' ? 'عرض الطلبات' : 'Order visibility'} value={filters.archive || 'active'} onChange={(event) => changeFilter('archive', event.target.value)}>
            <option value="active">{lang === 'ar' ? 'غير المؤرشفة' : 'Not archived'}</option>
            <option value="only">{lang === 'ar' ? 'المؤرشفة' : 'Archived'}</option>
          </select>
        </label>}
        <OperationsTaskFilters
          areas={references.areas}
          cities={references.cities}
          deferred
          deviceTypes={references.deviceTypes}
          labels={labels}
          lang={lang}
          onChange={changeFilter}
          onSubmit={submitFilters}
          technicians={references.technicians}
          orderSources={references.orderSources}
          value={filters}
        />
      </section>
      <OperationsTaskList
        error={ordersQuery.error || references.error}
        hasMore={ordersQuery.hasMore}
        isRTL={isRTL}
        labels={labels}
        lang={lang}
        loading={ordersQuery.loading}
        onNext={ordersQuery.nextPage}
        onOpenOrder={openOrder}
        onPrevious={ordersQuery.previousPage}
        onRetry={() => { ordersQuery.retry(); references.retry(); }}
        orders={ordersQuery.orders}
        previousAvailable={ordersQuery.previousAvailable}
      />
      </>
      )}
      <OperationsOrderDrawer
        canManageAssignment={canUserManageOperationsTeams(user)}
        canReschedule={canUserRescheduleOrders(user)}
        isRTL={isRTL}
        lang={lang}
        onClose={closeOrder}
        onOrderUpdated={handleOrderUpdated}
        open={Boolean(selectedOrder)}
        order={selectedOrder}
      />
    </section>
  );
}

function OperationsPanelWorkspace({ view }) {
  const { user } = useAuth();
  const { lang, isRTL } = useLang();
  const ordersPath = `${operationsBasePath(user?.role)}/orders`;
  return (
    <section className={`page-shell operations-manager-shell ops-view-${view}`} dir={isRTL ? 'rtl' : 'ltr'}>
      <WorkspaceBar current={view} lang={lang} role={user?.role} />
      {view === 'site-issues'
        ? <OpenSiteIssuesPanel lang={lang} ordersPath={ordersPath} />
        : <ZamilExportReconcilePanel lang={lang} ordersPath={ordersPath} />}
    </section>
  );
}

export default function OperationsManagerWorkspace() {
  const location = useLocation();
  const isCustomerServiceOrders = location.pathname.endsWith('/customer-service-orders')
    || location.pathname === '/customer-service/orders';
  if (isCustomerServiceOrders) {
    return <OperationsAllOrdersWorkspace key="customer-service-orders" intakeMode="customer_service" />;
  }
  const workspace = readWorkspaceKey(location.pathname);
  if (workspace === 'orders') return <OperationsAllOrdersWorkspace key="all-orders" />;
  if (workspace === 'analytics') return <OperationsAnalyticsWorkspace />;
  if (workspace === 'site-issues' || workspace === 'zamil-reconcile') return <OperationsPanelWorkspace key={workspace} view={workspace} />;
  if (['assignments', 'teams', 'returns', 'follow-up'].includes(workspace)) return <OperationsLegacyWorkspace />;
  return <OperationsCommandDashboard />;
}

function OperationsLegacyWorkspace() {
  const { user } = useAuth();
  const { lang, isRTL } = useLang();
  const location = useLocation();
  const navigate = useNavigate();
  const t = copy[lang] || copy.en;
  const workspaceBasePath = getWorkspaceBasePath(user?.role);
  const operationsWorkspacePath = user?.role === 'admin' ? `${workspaceBasePath}/operations` : workspaceBasePath;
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
  const isFollowUpView = workspaceView === 'follow-up';
  const [updatingOrderId, setUpdatingOrderId] = useState('');
  const [boardFilters, setBoardFilters] = useState(() => createBoardFilters());
  const [isCompactViewport, setIsCompactViewport] = useState(false);
  const [announcementForm, setAnnouncementForm] = useState({ title: '', message: '' });
  const [pendingAssignment, setPendingAssignment] = useState(null);
  const [sendingAnnouncement, setSendingAnnouncement] = useState(false);
  const [selectedWorkbenchOrderId, setSelectedWorkbenchOrderId] = useState('');
  const operationalDate = getOperationalDate();
  const tomorrowDate = nextDateString(operationalDate);
  const ordersPageSize = isCompactViewport ? 80 : 100;
  const {
    assignmentReviewQueue,
    dashboard,
    load,
    loading,
    setDashboard,
    setRateLimitedFor,
    suppressUpdateOrigin,
    syncStatus,
  } = useOperationsWorkspaceData({ lang, operationalDate, ordersPageSize, tomorrowDate, workspaceView });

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


  const { registerSectionNode } = useOperationsNavigation({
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
  const todayRemainingOrders = useMemo(
    () => todayOrders.filter((order) => !isOrderTerminalStatus(order.status)),
    [todayOrders]
  );
  const availableTeams = useMemo(() => technicians.filter((item) => item.status === 'available').length, [technicians]);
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
  const busyTeams = useMemo(() => technicians.filter((item) => item.status === 'busy').length, [technicians]);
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
      const eventOriginToken = createOperationsEventOrigin();
      suppressUpdateOrigin(eventOriginToken);
      const data = await coreRepository.orders.update(
        orderId,
        { technicianId: technicianId || null, assignmentReason: options.assignmentReason },
        { eventOriginToken }
      );
      replaceOrder(data?.order);
      if (!options.silentSuccess) {
        toast.success(t.assignmentSaved);
      }
      return true;
    } catch (error) {
      toast.error(error?.response?.data?.message || error?.message || t.assignmentUpdateError);
      return false;
    } finally {
      setUpdatingOrderId('');
    }
  }, [orders, replaceOrder, suppressUpdateOrigin, t.assignmentOutsideCoverage, t.assignmentSaved, t.assignmentUpdateError, technicians]);

  const handleAssignOrder = useCallback((orderId, technicianId, options = {}) => {
    const order = orders.find((item) => String(item.id) === String(orderId));
    const technician = technicians.find((item) => String(item.id) === String(technicianId));
    if (technician && order && !doesTechnicianCoverCity(technician.coverageKeys || technician.zone, order.city)) {
      toast.error(t.assignmentOutsideCoverage);
      return false;
    }
    setPendingAssignment({
      orderId,
      technicianId,
      options,
      orderReference: order ? getOperationsOrderReference(order) : String(orderId),
      previousTechnicianName: order?.technicianName || t.unassigned,
      technicianName: technician?.name || t.unassigned,
    });
    return false;
  }, [orders, t.assignmentOutsideCoverage, t.unassigned, technicians]);

  const cancelPendingAssignment = useCallback(() => {
    setPendingAssignment(null);
  }, []);

  const confirmPendingAssignment = useCallback(async (assignmentReason) => {
    if (String(assignmentReason || "").trim().length < 10 || String(assignmentReason || "").trim().length > 1000) {
      toast.error(lang === "ar" ? "اكتب سببًا من 10 إلى 1000 حرف" : "Enter a reason of 10 to 1000 characters");
      return;
    }
    if (!pendingAssignment) return;
    const nextAssignment = pendingAssignment;
    const assigned = await executeAssignOrder(nextAssignment.orderId, nextAssignment.technicianId, { ...nextAssignment.options, assignmentReason });
    if (assigned) {
      setPendingAssignment(null);
    }
  }, [executeAssignOrder, lang, pendingAssignment]);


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
    policyModeEnabled,
    previewingAutoAssignment,
    refreshAssignmentSettings,
    rematchingReviewCodes,
    runningAutoAssignment,
    setShowAllAssignmentReview,
    showAllAssignmentReview,
  } = useAssignmentReview({
    assignmentReviewQueue,
    enabled: workspaceView === 'assignments',
    handleAssignOrder,
    lang,
    operationalDate,
    setRateLimitedFor,
    t,
    technicians,
    todayOrders,
    tomorrowOrders,
  });

  const shouldShowAssignmentsPanel = workspaceView === 'assignments';
  const assignmentTab = readAssignmentSectionTab(location.search);
  const [hasUnsavedAssignmentPolicy, setHasUnsavedAssignmentPolicy] = useState(false);
  const openAssignmentTab = useCallback((tab) => {
    if (tab === assignmentTab) return;
    if (assignmentTab === 'policies' && hasUnsavedAssignmentPolicy
      && !window.confirm(getAssignmentPoliciesCopy(lang).discardConfirm)) return;
    navigate({ pathname: location.pathname, search: tab === 'orders' ? '' : `?tab=${tab}` });
  }, [assignmentTab, hasUnsavedAssignmentPolicy, lang, location.pathname, navigate]);
  const shouldShowReturnsPanel = workspaceView === 'returns';
  const shouldShowTeamsPanel = workspaceView === 'teams';
  const teams = useOperationsTeams({ enabled: workspaceView === 'teams', lang, orders, setDashboard, t, technicians, todayOrders, tomorrowOrders });
  const openTechnicianFile = useCallback((technicianRef) => {
    const id = technicianRef?.id;
    if (!id) return;
    const technician = teams.technicianWorkloads.find((item) => String(item.id) === String(id)) || technicianRef;
    navigate(`${workspaceBasePath}/technician-file/${id}`, { state: { technician, operationalDate } });
  }, [navigate, operationalDate, teams.technicianWorkloads, workspaceBasePath]);
  const syncStatusLabel =
    syncStatus === 'syncing' ? t.syncing : syncStatus === 'error' ? t.syncError : syncStatus === 'synced' ? t.synced : t.refresh;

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
    setBoardFilters((current) => {
      const next = { ...current, [key]: value };
      if (key === 'city' && value !== current.city) {
        next.district = 'all';
      }
      return next;
    });
  };

  const handleWorkbenchOpenOrder = useCallback((order) => {
    if (!order?.id) return;
    setSelectedWorkbenchOrderId(String(order.id));
  }, []);

  if (loading && !(workspaceView === 'assignments' && (dashboard || hasUnsavedAssignmentPolicy))) {
    return (
      <section className="page-shell" dir={isRTL ? 'rtl' : 'ltr'}>
        <WorkspaceBar current={workspaceView} lang={lang} role={user?.role} />
        <div className="panel">
          <p className="muted">{t.loading}</p>
        </div>
      </section>
    );
  }

  return (
    <section aria-busy={loading} className={`page-shell operations-manager-shell ops-view-${workspaceView}`} dir={isRTL ? 'rtl' : 'ltr'}>
      <WorkspaceBar current={workspaceView} lang={lang} role={user?.role} />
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

          <OrdersAttentionPanel lang={lang} ordersPath={`${operationsWorkspacePath}/orders`} />
          <OpenSiteIssuesPanel lang={lang} ordersPath={`${operationsWorkspacePath}/orders`} />
          <ZamilExportReconcilePanel lang={lang} ordersPath={`${operationsWorkspacePath}/orders`} />

          <nav className="assignment-section-tabs" aria-label={t.assignmentsTitle} role="tablist">
            {ASSIGNMENT_SECTION_TABS.map((tab) => (
              <button
                aria-selected={assignmentTab === tab}
                className={assignmentTab === tab ? 'active' : ''}
                key={tab}
                onClick={() => openAssignmentTab(tab)}
                role="tab"
                type="button"
              >
                {t.assignmentSectionTabs[tab]}
              </button>
            ))}
          </nav>

          {assignmentTab === 'policies' ? (
            <AssignmentPoliciesPanel initialDate={operationalDate} lang={lang} onDirtyChange={setHasUnsavedAssignmentPolicy} />
          ) : null}
          {assignmentTab === 'settings' ? <AssignmentSettingsPanel lang={lang} onSaved={refreshAssignmentSettings} /> : null}
          {assignmentTab === 'runs' ? <AssignmentRunLogPanel lang={lang} /> : null}

          {assignmentTab === 'orders' ? (
          <>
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
            assignmentSettingsPath={`${location.pathname}?tab=settings`}
            handleAccept={handleAcceptReviewOrder}
            handleAssign={handleAssignOrder}
            handlePreviewAutoAssignment={handlePreviewAutoAssignment}
            handleRematch={handleRematchReviewCodes}
            handleRunAutoAssignment={handleRunAutoAssignment}
            lang={lang}
            policyModeEnabled={policyModeEnabled}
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
              setBoardFilters(createBoardFilters());
            }}
            operationalDate={operationalDate}
            tomorrowDate={tomorrowDate}
            title={t.boardFilters}
          />
          </>
          ) : null}
        </section>
        ) : null}

        {shouldShowTeamsPanel ? (
          <TeamsPanel busyTeams={busyTeams} canManage={canManageTeams} lang={lang} onOpenTechnician={openTechnicianFile} sectionRef={(node) => registerSectionNode('operations-teams', node)} t={t} teams={teams} />
        ) : null}
      </div>

      <OperationsOrderDrawer
        canManageAssignment={canManageTeams}
        canReschedule={canUserRescheduleOrders(user)}
        isRTL={isRTL}
        lang={lang}
        onClose={() => setSelectedWorkbenchOrderId('')}
        onMutationOrigin={suppressUpdateOrigin}
        onReturnPhaseChange={handleReturnPhaseChange}
        onOrderUpdated={replaceOrder}
        open={Boolean(selectedWorkbenchOrder)}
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
                previousTechnician: pendingAssignment.previousTechnicianName,
                technician: pendingAssignment.technicianName,
              })
            : ''
        }
        loading={Boolean(pendingAssignment && updatingOrderId === String(pendingAssignment.orderId))}
        onCancel={cancelPendingAssignment}
        onConfirm={confirmPendingAssignment}
        open={Boolean(pendingAssignment)}
        title={t.assignmentConfirmTitle}
        withInput
        inputOptions={getManualAssignmentReasonOptions(lang)}
        inputPlaceholder={getManualAssignmentReasonPlaceholder(lang)}
        inputLabel={lang === "ar" ? "سبب الإسناد اليدوي (يشمل السماح بتجاوز الحدود التلقائية)" : "Manual assignment reason (allows exceeding automatic limits)"}
      />
    </section>
  );
}
