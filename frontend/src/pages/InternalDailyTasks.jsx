import React, { useCallback, useEffect, useMemo, useState } from 'react';
import toast from 'react-hot-toast';
import { Link, NavLink, useNavigate, useSearchParams } from 'react-router-dom';
import OperationsTaskFilters from '../components/operations/Tasks/OperationsTaskFilters';
import OperationsTaskList from '../components/operations/Tasks/OperationsTaskList';
import OperationsOrderDrawer from '../components/operations/Workbench/OperationsOrderDrawer';
import { useAuth } from '../context/AuthContext';
import { useLang } from '../context/LangContext';
import useOperationsReferenceData from '../hooks/useOperationsReferenceData';
import useOperationsTaskList from '../hooks/useOperationsTaskList';
import useCanonicalTaskSearch from '../hooks/useCanonicalTaskSearch';
import coreRepository from '../repositories/coreRepository';
import { exportOrdersReport, getOperationalDate } from '../utils/internalOrders';
import { fetchBoundedTaskExport } from '../utils/operations/taskExport';
import { buildTaskFilterReplacement, normalizeTaskSearchParams } from '../utils/operations/taskQuery';
import { getOperationsOrderRoute } from '../utils/operations/taskRoutes';
import { canUserManageOperationsTeams, canUserPrintTaskReports, canUserRescheduleOrders } from '../utils/workspaceAccess';
import { getWorkspaceBasePath } from '../utils/workspaceRoles';

const MOBILE_QUERY = '(max-width: 820px)';

const copy = {
  ar: {
    all: 'الكل', city: 'المدينة', customer: 'العميل', dailyHint: 'قائمة يومية محدودة بمرشحات تنفذ على الخادم.', dailyTitle: 'مهام اليوم',
    date: 'تاريخ المهام', dateFrom: 'من تاريخ', dateTo: 'إلى تاريخ', empty: 'لا توجد مهام مطابقة.', exportExcel: 'تصدير إكسل', exportPdf: 'تصدير PDF', exporting: 'جارٍ التصدير...',
    exportFailed: 'تعذر تصدير التقرير.', exportSuccess: 'تم تصدير التقرير بنجاح.', filters: 'مرشحات المهام', loadFailed: 'تعذر تحميل قائمة المهام.',
    loading: 'جارٍ تحميل المهام...', next: 'التالي', open: 'فتح الطلب', pagination: 'التنقل بين صفحات المهام', previous: 'السابق', retry: 'إعادة محاولة القائمة',
    scheduledDate: 'الموعد المجدول', search: 'البحث', searchButton: 'ابحث', searchPlaceholder: 'SO أو رقم الجوال أو اسم العميل', slaRisk: 'خطر تجاوز SLA', week: 'بداية الأسبوع',
    sort: 'الفرز', status: 'الحالة', technician: 'الفني', unassigned: 'غير معيّن', updatedAt: 'آخر تحديث',
    weeklyHint: 'فلترة كاملة للطلبات ضمن نطاق من وإلى، مع تحميل محدود ومقسّم من الخادم.', weeklyTitle: 'طلبات حسب نطاق التاريخ',
    tabs: { daily: 'اليوم', weekly: 'الأسبوع' }, dashboard: 'لوحة التحكم',
    statuses: { pending: 'جديد', scheduled: 'مجدول', in_transit: 'في الطريق', completed: 'مكتمل', canceled: 'ملغي', return_request: 'طلب استرجاع', return: 'مسترجع', suspended: 'معلق' },
  },
  en: {
    all: 'All', city: 'City', customer: 'Customer', dailyHint: 'A bounded daily list with server-side filters.', dailyTitle: 'Daily tasks',
    date: 'Task date', dateFrom: 'From date', dateTo: 'To date', empty: 'No matching tasks.', exportExcel: 'Export Excel', exportPdf: 'Export PDF', exporting: 'Exporting...',
    exportFailed: 'Unable to export report.', exportSuccess: 'Report exported successfully.', filters: 'Task filters', loadFailed: 'Unable to load the task list.',
    loading: 'Loading tasks...', next: 'Next', open: 'Open order', pagination: 'Task page navigation', previous: 'Previous', retry: 'Retry list',
    scheduledDate: 'Scheduled date', search: 'Search', searchButton: 'Search', searchPlaceholder: 'SO, phone, or customer name', slaRisk: 'SLA risk', week: 'Week start',
    sort: 'Sort', status: 'Status', technician: 'Technician', unassigned: 'Unassigned', updatedAt: 'Last update',
    weeklyHint: 'Filter all matching orders by a from/to range with bounded server-side pages.', weeklyTitle: 'Orders by date range',
    tabs: { daily: 'Daily', weekly: 'Weekly' }, dashboard: 'Dashboard',
    statuses: { pending: 'Pending', scheduled: 'Scheduled', in_transit: 'In transit', completed: 'Completed', canceled: 'Canceled', return_request: 'Return request', return: 'Returned', suspended: 'Suspended' },
  },
};

function useCompactLayout() {
  const [compact, setCompact] = useState(() => typeof window !== 'undefined' && typeof window.matchMedia === 'function' && window.matchMedia(MOBILE_QUERY).matches);
  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return undefined;
    const query = window.matchMedia(MOBILE_QUERY);
    const sync = () => setCompact(query.matches);
    sync();
    query.addEventListener?.('change', sync);
    return () => query.removeEventListener?.('change', sync);
  }, []);
  return compact;
}

export function InternalTaskPlanner({ mode = 'daily' }) {
  const { user } = useAuth();
  const { isRTL, lang } = useLang();
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const rawSearch = searchParams.toString();
  const operationalDate = getOperationalDate();
  const t = copy[lang] || copy.en;
  const compact = useCompactLayout();
  const workspaceBasePath = getWorkspaceBasePath(user?.role);
  const normalized = useMemo(
    () => normalizeTaskSearchParams(mode, rawSearch, operationalDate),
    [mode, operationalDate, rawSearch]
  );
  const filterState = normalized.state;
  const canonicalSearch = normalized.canonicalSearch;
  const needsCanonicalReplace = normalized.changed;
  const taskQuery = useOperationsTaskList(filterState);
  const references = useOperationsReferenceData();
  const [selectedOrder, setSelectedOrder] = useState(null);
  const [exportingFormat, setExportingFormat] = useState('');
  const canExport = canUserPrintTaskReports(user);
  const exportActiveDate = filterState.activeDate;
  const exportDateFrom = filterState.dateFrom;
  const exportDateTo = filterState.dateTo;
  const exportSortBy = filterState.sortBy;
  const exportSortDir = filterState.sortDir;
  const exportStatus = filterState.status;
  const exportTechnician = filterState.technician;
  const exportCity = filterState.city;
  const exportSlaRisk = filterState.slaRisk;
  const exportSearch = filterState.search;

  useCanonicalTaskSearch({ canonicalSearch, changed: needsCanonicalReplace, rawSearch, replace: setSearchParams });

  const replaceFilter = useCallback((name, value) => {
    setSearchParams(buildTaskFilterReplacement({ canonicalSearch, mode, name, operationalDate, value }), { replace: true });
  }, [canonicalSearch, mode, operationalDate, setSearchParams]);

  const submitFilters = useCallback((nextValue) => {
    setSearchParams(buildTaskFilterReplacement({
      canonicalSearch,
      mode,
      name: 'search',
      operationalDate,
      value: nextValue.search,
    }), { replace: true });
  }, [canonicalSearch, mode, operationalDate, setSearchParams]);

  const navigateOrder = useCallback((order) => {
    navigate(getOperationsOrderRoute(user?.role, order.id), { state: { order } });
  }, [navigate, user?.role]);

  const exportReport = useCallback(async (format) => {
    try {
      setExportingFormat(format);
      const exportState = {
        activeDate: exportActiveDate,
        dateFrom: exportDateFrom,
        dateTo: exportDateTo,
        city: exportCity,
        search: exportSearch,
        slaRisk: exportSlaRisk,
        sortBy: exportSortBy,
        sortDir: exportSortDir,
        status: exportStatus,
        technician: exportTechnician,
      };
      const reportOrders = await fetchBoundedTaskExport(coreRepository, exportState);
      await exportOrdersReport({ orders: reportOrders, lang, scopeLabel: `${mode}-tasks`, fileDate: exportDateFrom || exportActiveDate, format });
      toast.success(t.exportSuccess);
    } catch (error) {
      toast.error(error?.message || t.exportFailed);
    } finally {
      setExportingFormat('');
    }
  }, [exportActiveDate, exportCity, exportDateFrom, exportDateTo, exportSearch, exportSlaRisk, exportSortBy, exportSortDir, exportStatus, exportTechnician, lang, mode, t.exportFailed, t.exportSuccess]);

  return (
    <section className="page-shell daily-tasks-page operations-task-page" dir={isRTL ? 'rtl' : 'ltr'}>
      <div className="section-heading operations-task-page-head">
        <div>
          <p className="eyebrow">{mode === 'weekly' ? t.weeklyTitle : t.dailyTitle}</p>
          <h1>{mode === 'weekly' ? t.weeklyTitle : t.dailyTitle}</h1>
          <p className="section-subtitle">{mode === 'weekly' ? t.weeklyHint : t.dailyHint}</p>
        </div>
        <div className="dashboard-toolbar-links print-hidden">
          <Link className="btn-light" to={workspaceBasePath}>{t.dashboard}</Link>
          {canExport ? (
            <>
              <button className="btn-primary" disabled={Boolean(exportingFormat)} type="button" onClick={() => exportReport('pdf')}>{exportingFormat === 'pdf' ? t.exporting : t.exportPdf}</button>
              <button className="btn-secondary" disabled={Boolean(exportingFormat)} type="button" onClick={() => exportReport('excel')}>{exportingFormat === 'excel' ? t.exporting : t.exportExcel}</button>
            </>
          ) : null}
        </div>
      </div>
      <nav className="planning-tabs print-hidden" aria-label={t.filters}>
        <NavLink className={({ isActive }) => isActive ? 'active' : ''} to={`${workspaceBasePath}/daily`}>{t.tabs.daily}</NavLink>
        <NavLink className={({ isActive }) => isActive ? 'active' : ''} to={`${workspaceBasePath}/weekly`}>{t.tabs.weekly}</NavLink>
      </nav>
      <section className="panel operations-task-filter-panel">
        <OperationsTaskFilters areas={references.areas} labels={t} lang={lang} onChange={replaceFilter} onSubmit={submitFilters} technicians={references.technicians} value={filterState} />
      </section>
      <OperationsTaskList
        compact={compact}
        error={taskQuery.error}
        hasMore={taskQuery.hasMore}
        isRTL={isRTL}
        labels={t}
        lang={lang}
        loading={taskQuery.loading}
        onNavigateOrder={navigateOrder}
        onNext={taskQuery.nextPage}
        onOpenOrder={setSelectedOrder}
        onPrevious={taskQuery.previousPage}
        onRetry={taskQuery.retry}
        orders={taskQuery.orders}
        previousAvailable={taskQuery.previousAvailable}
      />
      <OperationsOrderDrawer
        canManageAssignment={canUserManageOperationsTeams(user)}
        canReschedule={canUserRescheduleOrders(user)}
        isRTL={isRTL}
        lang={lang}
        onClose={() => setSelectedOrder(null)}
        onMutationOrigin={taskQuery.suppressUpdateOrigin}
        onOrderUpdated={(after, before) => {
          taskQuery.applyMutation(before, after);
          setSelectedOrder(after);
        }}
        open={Boolean(selectedOrder)}
        order={selectedOrder}
      />
    </section>
  );
}

export default function InternalDailyTasks() {
  return <InternalTaskPlanner mode="daily" />;
}
