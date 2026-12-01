import React, { useEffect, useRef, useState } from 'react';
import toast from 'react-hot-toast';
import { Link, useLocation } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import { useLang } from '../context/LangContext';
import coreRepository from '../repositories/coreRepository';
import { mergeManagementActions, toManagementActions } from '../utils/managementActions';
import {
  exportOrdersReport,
  getOrderDisplayStatus,
  getOperationalDate,
  getOrderSoId,
  getOrderWoId,
} from '../utils/internalOrders';
import { canUserPrintEndOfDayReports } from '../utils/workspaceAccess';
import { getWorkspaceBasePath } from '../utils/workspaceRoles';
import ExecutiveSummary from '../components/endOfDay/ExecutiveSummary';
import ManagerDetail from '../components/endOfDay/ManagerDetail';
import ActionItemsList from '../components/endOfDay/ActionItemsList';
import MonitoringOverview from '../components/endOfDay/MonitoringOverview';
import { ErrorState, Skeleton } from '../components/reportsUi';
import { printEndOfDayReport } from '../utils/endOfDayPrintReport';
import { exportEndOfDayWorkbook } from '../utils/endOfDayWorkbook';
import './OperationsDatePage.css';

const OPERATIONS_DATE_REFRESH_INTERVAL_MS = 10 * 60 * 1000;

const isValidDate = (value) => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(value || ''))) return false;
  const parsed = new Date(`${value}T00:00:00Z`);
  return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
};

const readInitialOperationalDate = () => {
  if (typeof window === 'undefined') {
    return getOperationalDate();
  }

  const queryDate = new URLSearchParams(window.location.search).get('date');
  return isValidDate(queryDate) ? queryDate : getOperationalDate();
};


const RETURN_SECTION_HASHES = ['#awaiting-reason-section', '#emergencies-section', '#action-items-section', '#executive-summary-title'];
const readInitialManagerKey = () => {
  if (typeof window === 'undefined') return '';
  return String(new URLSearchParams(window.location.search).get('manager') || '').slice(0, 80);
};

const copy = {
  en: {
    eyebrow: 'End-of-day control',
    title: 'End-of-day operations report',
    subtitle: 'Review the selected operational date, verify risks, then export a clean PDF or Excel report.',
    loading: 'Loading end-of-day report...',
    backDashboard: 'Back to dashboard',
    performancePeriods: 'Weekly and monthly performance',
    date: 'Operational date',
    updateDate: 'Load date',
    exportDayPdf: 'Export PDF report',
    exportDayPdfAr: 'Arabic PDF',
    exportDayPdfEn: 'English PDF',
    exportDayExcel: 'Export Excel report',
    saveSnapshot: 'Save end-of-day snapshot',
    savingSnapshot: 'Saving...',
    hint: 'Select any operational date to rebuild its end-of-day view from the loaded order source. Saving a snapshot creates a fixed archive copy without changing order statuses or moving the operating date.',
    dateUpdated: 'Report date loaded.',
    dayExported: 'Current day reports exported.',
    snapshotSaved: 'End-of-day snapshot saved.',
    snapshotSaveError: 'Unable to save end-of-day snapshot.',
    savedSnapshots: 'Saved snapshots',
    noSnapshots: 'No saved snapshots for this date yet.',
    reportSummary: 'Scheduled orders summary',
    scheduledOrders: 'Orders scheduled for this date',
    technicianSummary: 'Technician closure',
    citySummary: 'City workload',
    statusSummary: 'Status distribution',
    attentionTitle: 'Items to review before closing',
    noAttention: 'No high-priority review items for this date.',
    totalOrders: 'Total orders',
    completedOrders: 'Completed',
    openOrders: 'Still open',
    canceledOrders: 'Canceled',
    completionRate: 'Completion rate',
    totalDevices: 'Devices',
    unassignedOrders: 'Unassigned',
    openReturns: 'Open returns',
    rowName: 'Name',
    total: 'Total',
    open: 'Open',
    returns: 'Returns',
    devices: 'Devices',
    order: 'Order',
    customer: 'Customer',
    city: 'City',
    status: 'Status',
    technician: 'Technician',
    reason: 'Reason',
    noOrders: 'No orders were found for this date.',
    printRestricted: 'Printing and closing the day are only available to the approved account.',
    roleBadges: {
      admin: 'Admin',
      operations_manager: 'Operations manager',
    },
  },
  ar: {
    eyebrow: 'إقفال نهاية اليوم',
    title: 'تقرير نهاية اليوم التشغيلي',
    subtitle: 'راجع تاريخ التشغيل المحدد، تحقق من المخاطر، ثم صدّر تقرير PDF أو Excel واضح.',
    loading: 'جارٍ تحميل تقرير نهاية اليوم...',
    backDashboard: 'العودة إلى اللوحة',
    performancePeriods: 'الأداء الأسبوعي والشهري',
    date: 'تاريخ التشغيل',
    updateDate: 'تحميل التاريخ',
    exportDayPdf: 'تصدير تقرير PDF',
    exportDayPdfAr: 'PDF عربي',
    exportDayPdfEn: 'PDF إنجليزي',
    exportDayExcel: 'تصدير تقرير إكسل',
    saveSnapshot: 'حفظ لقطة تقرير نهاية اليوم',
    savingSnapshot: 'جارٍ الحفظ...',
    hint: 'اختر أي تاريخ تشغيل لإعادة بناء تقرير نهاية اليوم من مصدر الطلبات المحمل. حفظ اللقطة ينشئ نسخة أرشيف ثابتة بدون تغيير حالات الطلبات أو نقل تاريخ التشغيل.',
    dateUpdated: 'تم تحميل تاريخ التقرير.',
    dayExported: 'تم تصدير تقارير اليوم الحالي.',
    snapshotSaved: 'تم حفظ لقطة تقرير نهاية اليوم.',
    snapshotSaveError: 'تعذر حفظ لقطة تقرير نهاية اليوم.',
    savedSnapshots: 'اللقطات المحفوظة',
    noSnapshots: 'لا توجد لقطات محفوظة لهذا التاريخ حتى الآن.',
    reportSummary: 'ملخص الطلبات المجدولة',
    scheduledOrders: 'الطلبات المجدولة لهذا التاريخ',
    technicianSummary: 'إغلاق الفنيين',
    citySummary: 'حمل المدن',
    statusSummary: 'توزيع الحالات',
    attentionTitle: 'نقاط يجب مراجعتها قبل الإقفال',
    noAttention: 'لا توجد نقاط عالية الأولوية لهذا التاريخ.',
    totalOrders: 'إجمالي الطلبات',
    completedOrders: 'مكتمل',
    openOrders: 'ما زال مفتوح',
    canceledOrders: 'ملغي',
    completionRate: 'نسبة الإنجاز',
    totalDevices: 'الأجهزة',
    unassignedOrders: 'غير مسند',
    openReturns: 'مسترجعات مفتوحة',
    rowName: 'الاسم',
    total: 'الإجمالي',
    open: 'مفتوح',
    returns: 'استرجاع',
    devices: 'أجهزة',
    order: 'الطلب',
    customer: 'العميل',
    city: 'المدينة',
    status: 'الحالة',
    technician: 'الفني',
    reason: 'السبب',
    noOrders: 'لا توجد طلبات لهذا التاريخ.',
    printRestricted: 'طباعة وإغلاق اليوم متاحان فقط للحساب المعتمد.',
    roleBadges: {
      admin: 'الإدارة',
      operations_manager: 'مدير العمليات',
    },
  },
};

export default function OperationsDatePage({ mode = 'end_of_day' }) {
  const { user } = useAuth();
  const { lang, isRTL } = useLang();
  const t = copy[lang] || copy.en;
  const workspaceBasePath = getWorkspaceBasePath(user?.role);
  const canPrintReports = canUserPrintEndOfDayReports(user);
  const isMonitoring = mode === 'monitoring';
  const [loading, setLoading] = useState(true);
  const [report, setReport] = useState(null);
  const [lastLoadedAt, setLastLoadedAt] = useState('');
  const [loadingMore, setLoadingMore] = useState(false);
  const [loadingMoreCarryForward, setLoadingMoreCarryForward] = useState(false);
  const [operationalDate, setOperationalDateState] = useState(() => readInitialOperationalDate());
  const [draftDate, setDraftDate] = useState(() => readInitialOperationalDate());
  const [exportingFormat, setExportingFormat] = useState('');
  const [savingSnapshot, setSavingSnapshot] = useState(false);
  const [snapshots, setSnapshots] = useState([]);
  const [loadError, setLoadError] = useState('');
  const [reloadVersion, setReloadVersion] = useState(0);
  const [selectedManagerKey, setSelectedManagerKey] = useState(readInitialManagerKey);
  const scrolledToAwaitingRef = useRef(false);
  const [managerActions, setManagerActions] = useState({});
  const requestTokenRef = useRef(0);
  const location = useLocation();
  const routeDate = new URLSearchParams(location?.search || '').get('date');

  // A navigation to this page with another ?date= (e.g. a day-close notification clicked while the
  // report is already open) switches the shown date; the component is not remounted.
  useEffect(() => {
    if (!isValidDate(routeDate)) return;
    setOperationalDateState((current) => (current === routeDate ? current : routeDate));
    setDraftDate((current) => (current === routeDate ? current : routeDate));
  }, [routeDate]);

  useEffect(() => {
    let disposed = false;
    let inFlight = false;
    let queued = false;
    let debounceTimer;
    let retryTimer;
    let controller;
    let rateLimitedUntil = 0;
    setReport(null);
    setLastLoadedAt('');
    setLoadingMore(false);
    setLoadError('');
    const load = async (silent = false) => {
      if (disposed || Date.now() < rateLimitedUntil) return;
      if (inFlight) { queued = true; return; }
      inFlight = true;
      requestTokenRef.current += 1;
      queued = false;
      controller = new AbortController();
      if (!silent) setLoading(true);
      try {
        const nextReport = await coreRepository.operations.getDailyReport({
          date: operationalDate,
          mode: isMonitoring ? 'monitoring' : 'end_of_day',
          limit: 40,
        }, { signal: controller.signal, timeout: 30000 });
        if (disposed) return;
        if (!nextReport) throw new Error('Invalid daily report response');
        setReport(nextReport);
        setLastLoadedAt(new Date().toISOString());
        setLoadError('');
      } catch (error) {
        if (disposed) return;
        if (Number(error?.response?.status || 0) === 429) rateLimitedUntil = Date.now() + 15000;
        setLoadError(error?.response?.data?.message || error.message || (lang === 'ar' ? 'تعذر تحميل التقرير.' : 'Unable to load report.'));
      } finally {
        inFlight = false;
        if (!disposed) {
          setLoading(false);
          if (queued) retryTimer = window.setTimeout(() => load(true), Math.max(800, rateLimitedUntil - Date.now()));
        }
      }
    };
    const scheduleSilentLoad = () => {
      window.clearTimeout(debounceTimer);
      debounceTimer = window.setTimeout(() => load(true), 600);
    };
    const reloadListener = () => scheduleSilentLoad();

    load();
    const intervalId = window.setInterval(() => load(true), OPERATIONS_DATE_REFRESH_INTERVAL_MS);
    window.addEventListener('operations-updated', reloadListener);
    window.addEventListener('operations-date-updated', reloadListener);

    return () => {
      window.clearInterval(intervalId);
      window.removeEventListener('operations-updated', reloadListener);
      window.removeEventListener('operations-date-updated', reloadListener);
      disposed = true;
      controller?.abort();
      requestTokenRef.current += 1;
      window.clearTimeout(debounceTimer);
      window.clearTimeout(retryTimer);
    };
  }, [isMonitoring, operationalDate, reloadVersion, lang]);

  useEffect(() => {
    let cancelled = false;
    const loadSnapshots = async () => {
      if (isMonitoring) {
        setSnapshots([]);
        return;
      }
      try {
        const items = await coreRepository.operations.listEndOfDaySnapshots({ date: operationalDate, limit: 12 });
        if (!cancelled) {
          setSnapshots(items);
        }
      } catch {
        if (!cancelled) {
          setSnapshots([]);
        }
      }
    };

    loadSnapshots();
    return () => {
      cancelled = true;
    };
  }, [isMonitoring, operationalDate]);

  const reportSummary = report?.summary || {};
  const reportIssues = report?.issues || { total: 0, items: [], hasMore: false, nextCursor: '' };
  const pageTitle = isMonitoring
    ? (lang === 'ar' ? 'تقرير متابعة اليوم' : 'Daily monitoring report')
    : t.title;
  const pageSubtitle = isMonitoring
    ? (lang === 'ar' ? 'متابعة لحظية لمخاطر مهام اليوم فقط، دون إقفال اليوم.' : 'Live risk follow-up for today only, without closing the day.')
    : t.subtitle;
  const pageHint = isMonitoring
    ? (lang === 'ar' ? 'يعرض الطلبات التي تحتاج تدخلاً فعليًا؛ الطلب المفتوح المنتظم يبقى في قائمة مهام اليوم.' : 'Shows tasks that need intervention; healthy open work remains in the daily task list.')
    : t.hint;
  const attentionTitle = isMonitoring
    ? (lang === 'ar' ? 'طلبات تحتاج متابعة الآن' : 'Tasks needing attention now')
    : t.attentionTitle;
  const reportTitle = `${pageTitle} - ${operationalDate}`;
  const selectedManager = (report?.managerPerformance || []).find((manager) => manager.managerKey === selectedManagerKey)
    || report?.managerPerformance?.[0]
    || null;

  useEffect(() => {
    if (!selectedManagerKey && report?.managerPerformance?.[0]?.managerKey) setSelectedManagerKey(report.managerPerformance[0].managerKey);
  }, [report, selectedManagerKey]);

  // Coming back from an order opened in the report: the date and manager come from the query
  // string, and the section the order was opened from is scrolled into view once the report has rendered.
  useEffect(() => {
    if (scrolledToAwaitingRef.current || loading || !report || typeof window === 'undefined') return;
    if (!RETURN_SECTION_HASHES.includes(window.location.hash)) return;
    const section = document.getElementById(window.location.hash.slice(1));
    if (!section) return;
    scrolledToAwaitingRef.current = true;
    section.scrollIntoView?.({ block: 'start' });
  }, [report, loading]);

  const loadMoreIssues = async () => {
    if (!reportIssues.hasMore || !reportIssues.nextCursor || loadingMore) return;
    const requestToken = requestTokenRef.current;
    try {
      setLoadingMore(true);
      const nextReport = await coreRepository.operations.getDailyReport({
        date: operationalDate,
        mode: isMonitoring ? 'monitoring' : 'end_of_day',
        limit: 40,
        cursor: reportIssues.nextCursor,
      });
      if (requestToken !== requestTokenRef.current) return;
      setReport((current) => ({
        ...nextReport,
        issues: {
          ...nextReport.issues,
          items: [...(current?.issues?.items || []), ...(nextReport?.issues?.items || [])],
        },
      }));
    } catch (error) {
      if (requestToken !== requestTokenRef.current) return;
      toast.error(error?.response?.data?.message || error?.message || (lang === 'ar' ? 'تعذر تحميل بقية النقاط.' : 'Unable to load more items.'));
    } finally {
      setLoadingMore(false);
    }
  };

  const loadMoreCarryForwardItems = async () => {
    const currentCarry = report?.carryForward;
    if (!currentCarry?.hasMore || !currentCarry.nextCursor || loadingMoreCarryForward) return;
    try {
      setLoadingMoreCarryForward(true);
      const nextReport = await coreRepository.operations.getDailyReport({ date: operationalDate, mode: isMonitoring ? 'monitoring' : 'end_of_day', limit: 40, carryForwardCursor: currentCarry.nextCursor });
      setReport((current) => ({ ...nextReport, carryForward: { ...nextReport.carryForward, items: [...(current?.carryForward?.items || []), ...(nextReport?.carryForward?.items || [])] } }));
    } catch (error) {
      toast.error(error?.response?.data?.message || error?.message || (lang === 'ar' ? 'تعذر تحميل الأعمال المرحلة.' : 'Unable to load carry-forward work.'));
    } finally {
      setLoadingMoreCarryForward(false);
    }
  };

  const exportCurrentDay = async (format, showToast = true) => {
    try {
      setExportingFormat(format);
      const exportReport = await coreRepository.operations.getDailyReport({
        date: operationalDate,
        mode: isMonitoring ? 'monitoring' : 'end_of_day',
        limit: 100,
        includeOrders: true,
      });
      const reportWithActions = { ...exportReport, managementActions: mergeManagementActions(snapshots[0]?.managementActions, managerActions), actionItems: exportReport?.actionItems || [] };
      if (!isMonitoring && format.startsWith('pdf-')) {
        printEndOfDayReport(reportWithActions, { lang: format === 'pdf-en' ? 'en' : 'ar', title: reportTitle });
      } else if (!isMonitoring && format === 'excel') {
        await exportEndOfDayWorkbook(reportWithActions, { lang, filename: `end-of-day-${operationalDate}-${lang}.xlsx` });
      } else {
        await exportOrdersReport({ orders: exportReport?.orders || [], lang, scopeLabel: 'daily-monitoring-report', fileDate: operationalDate, format, reportTitle });
      }
      if (showToast) {
        toast.success(t.dayExported);
      }
      return true;
    } catch (error) {
      toast.error(error?.message || (lang === 'ar' ? 'تعذر تصدير تقارير اليوم.' : 'Unable to export day reports.'));
      return false;
    } finally {
      setExportingFormat('');
    }
  };

  const selectReportDate = (nextDate) => {
    if (!isValidDate(nextDate)) {
      toast.error(lang === 'ar' ? 'اختر تاريخًا صحيحًا.' : 'Choose a valid date.');
      return;
    }
    if (nextDate === operationalDate) setReloadVersion((value) => value + 1);
    setOperationalDateState(nextDate);
    setDraftDate(nextDate);
    const nextUrl = new URL(window.location.href);
    nextUrl.searchParams.set('date', nextDate);
    window.history.replaceState({}, '', nextUrl.toString());
  };
  const onSaveDate = () => selectReportDate(draftDate);
  const moveReportDate = (days) => {
    const date = new Date(`${operationalDate}T00:00:00Z`);
    date.setUTCDate(date.getUTCDate() + days);
    selectReportDate(date.toISOString().slice(0, 10));
  };

  const onSaveSnapshot = async () => {
    try {
      setSavingSnapshot(true);
      const data = await coreRepository.operations.createEndOfDaySnapshot({
        operationalDate,
        title: reportTitle,
        reportFingerprint: report.reportFingerprint,
        managementActions: toManagementActions(managerActions),
      }, { idempotencyKey: window.crypto?.randomUUID?.() || '00000000-0000-4000-8000-000000000001' });
      const saved = data?.snapshot;
      if (saved?.id) {
        setSnapshots((current) => [saved, ...current.filter((item) => String(item.id) !== String(saved.id))]);
      } else {
        const items = await coreRepository.operations.listEndOfDaySnapshots({ date: operationalDate, limit: 12 });
        setSnapshots(items);
      }
      toast.success(t.snapshotSaved);
      // The first close of the day changes the day-close badge; re-read it from the Worker.
      if (['pending', 'not_closed'].includes(report?.dayClose?.status)) setReloadVersion((value) => value + 1);
    } catch (error) {
      toast.error(error?.response?.data?.message || error.message || t.snapshotSaveError);
    } finally {
      setSavingSnapshot(false);
    }
  };

  const updatedIso = (() => {
    const candidate = report?.generatedAt || lastLoadedAt;
    const parsed = candidate ? new Date(candidate) : null;
    return parsed && Number.isFinite(parsed.getTime()) ? parsed.toISOString() : '';
  })();
  const updatedTime = updatedIso
    ? new Intl.DateTimeFormat(lang === 'ar' ? 'ar-SA-u-nu-latn' : 'en-GB', { timeZone: 'Asia/Riyadh', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(new Date(updatedIso))
    : '';
  const lastUpdated = updatedIso ? (
    <p className="muted operations-last-updated">
      <time dateTime={updatedIso}>{lang === 'ar' ? `آخر تحديث: ${updatedTime}` : `Last updated: ${updatedTime}`}</time>
    </p>
  ) : null;

  const dateControls = (
    <section className="panel" aria-label={t.date}>
      <div className="operations-date-panel">
        <div>
          <label htmlFor="operations-date-control">{t.date}</label>
          <input id="operations-date-control" className="input" type="date" value={draftDate}
            onChange={(event) => setDraftDate(event.target.value)} />
        </div>
        <button className="btn-light" type="button" onClick={onSaveDate} disabled={!isValidDate(draftDate)}>{t.updateDate}</button>
        <button className="btn-light" type="button" onClick={() => moveReportDate(-1)}>{lang === 'ar' ? 'اليوم السابق' : 'Previous day'}</button>
        <button className="btn-light" type="button" onClick={() => selectReportDate(getOperationalDate())}>{lang === 'ar' ? 'اليوم الحالي' : 'Today'}</button>
        <button className="btn-light" type="button" onClick={() => moveReportDate(1)}>{lang === 'ar' ? 'اليوم التالي' : 'Next day'}</button>
      </div>
      {lastUpdated}
      <p className="muted">{lang === 'ar'
        ? 'اختر أي تاريخ لعرض طلباته وإحصاءاته. التقرير يعكس البيانات الحالية لذلك التاريخ؛ اللقطات المحفوظة توثّق حالة التقرير وقت الحفظ.'
        : 'Choose any date to review its orders and totals. Reports use current records for that date; saved snapshots preserve the report at save time.'}</p>
    </section>
  );

  const errorPanel = loadError ? (
    <div className="panel">
      <ErrorState message={loadError} lang={lang} onRetry={() => setReloadVersion((value) => value + 1)} />
      {report ? <p className="muted">{lang === 'ar' ? 'فشل التحديث؛ البيانات المعروضة من آخر تحميل ناجح.' : 'Refresh failed; showing the last successful report.'}</p> : null}
    </div>
  ) : null;

  if (loading || !report) {
    return (
      <section className="page-shell reports-ui" dir={isRTL ? 'rtl' : 'ltr'}>
        {dateControls}
        <div className="panel">
          {loading ? <div role="status"><span className="sr-only">{t.loading}</span><Skeleton lines={6} /></div> : errorPanel}
        </div>
      </section>
    );
  }

  const historyByManager = (managerKey) => (report.history?.points || []).map((point) => ({
    operationalDate: point.operationalDate,
    source: point.source,
    policyVersion: point.policyVersion ?? null,
    score: point.managers?.[managerKey] ?? null,
  }));
  const missingExplanations = (report.managerPerformance || [])
    .filter((manager) => !String(managerActions[manager.managerKey]?.explanation || '').trim())
    .map((manager) => manager.managerName);
  // Follow-ups whose manager has no work in today's report would otherwise never be shown (6.1).
  const reportManagerKeys = new Set((report.managerPerformance || []).map((manager) => manager.managerKey));
  const absentManagerActionItems = (report.actionItems || [])
    .filter((item) => item.status === 'open' && !reportManagerKeys.has(item.managerKey));
  const closeActionItem = async (id, note = '') => {
    try {
      await coreRepository.operations.closeEndOfDayActionItem(id, { note });
    } catch (error) {
      toast.error(error?.response?.data?.message || error?.message || (lang === 'ar' ? 'تعذر إغلاق الإجراء.' : 'Unable to close the action.'));
    }
  };
  const returnTo = `${window.location.pathname}?date=${encodeURIComponent(operationalDate)}${!isMonitoring && selectedManager?.managerKey ? `&manager=${encodeURIComponent(selectedManager.managerKey)}` : ''}`;
  const orderPath = (id) => (user?.role === 'admin'
    ? `/admin/operations/orders/${encodeURIComponent(id)}`
    : `${workspaceBasePath}/orders/${encodeURIComponent(id)}`);

  return (
    <section className="page-shell reports-ui" dir={isRTL ? 'rtl' : 'ltr'}>
      {dateControls}
      {errorPanel}
      <div className="section-heading">
        <p className="eyebrow">{isMonitoring ? (lang === 'ar' ? 'المتابعة اليومية' : 'Daily follow-up') : t.eyebrow}</p>
        <h1>{pageTitle}</h1>
        <p className="section-subtitle">{pageSubtitle}</p>
      </div>

      <section className="panel">
        <div className="panel-header">
          <div>
            <h2>{pageTitle}</h2>
            <p>{pageHint}</p>
          </div>
          <div className="helper-actions">
            <Link className="btn-light" to={workspaceBasePath}>
              {t.backDashboard}
            </Link>
            <Link className="btn-light" to={`${workspaceBasePath}/performance`}>
              {t.performancePeriods}
            </Link>
            <span className="user-chip">{t.roleBadges[user?.role]}</span>
          </div>
        </div>

        <div className="operations-date-panel">
          {canPrintReports ? (
            <>
              {isMonitoring ? <button className="btn-secondary" disabled={Boolean(exportingFormat)} type="button" onClick={() => exportCurrentDay('pdf')}>{exportingFormat === 'pdf' ? '...' : t.exportDayPdf}</button> : <>
                <button className="btn-secondary" disabled={Boolean(exportingFormat)} type="button" onClick={() => exportCurrentDay('pdf-ar')}>{exportingFormat === 'pdf-ar' ? '...' : t.exportDayPdfAr}</button>
                <button className="btn-secondary" disabled={Boolean(exportingFormat)} type="button" onClick={() => exportCurrentDay('pdf-en')}>{exportingFormat === 'pdf-en' ? '...' : t.exportDayPdfEn}</button>
              </>}
              <button className="btn-secondary" disabled={Boolean(exportingFormat)} type="button" onClick={() => exportCurrentDay('excel')}>
                {exportingFormat === 'excel' ? '...' : t.exportDayExcel}
              </button>
              {isMonitoring ? null : (
                <button className="btn-primary" disabled={Boolean(exportingFormat) || savingSnapshot} type="button" onClick={onSaveSnapshot}>
                  {savingSnapshot ? t.savingSnapshot : t.saveSnapshot}
                </button>
              )}
              {isMonitoring || !missingExplanations.length ? null : (
                <p className="muted" role="status">{lang === 'ar' ? 'لم يُكتب تفسير لـ: ' : 'No explanation yet for: '}{missingExplanations.join(lang === 'ar' ? '، ' : ', ')}</p>
              )}
            </>
          ) : null}
          <p className="muted">{pageHint}</p>
          {canPrintReports ? null : (
            <p className="muted">{t.printRestricted}</p>
          )}
        </div>
      </section>

      {isMonitoring ? null : <section className="panel operations-end-day-panel">
        <div className="panel-header">
          <div>
            <h2>{t.savedSnapshots}</h2>
            <p>{operationalDate}</p>
          </div>
          <span className="user-chip">{snapshots.length}</span>
        </div>
        {snapshots.length ? (
          <div className="operations-snapshot-list">
            {snapshots.map((snapshot) => (
              <article className="operations-snapshot-item" key={snapshot.id}>
                <div>
                  <strong>{snapshot.title || reportTitle}</strong>
                  <span>{snapshot.createdAt || '—'} · {snapshot.createdByEmail || snapshot.createdByRole || '—'}</span>
                </div>
                <div className="operations-snapshot-metrics">
                  <span>{t.scheduledOrders}: {snapshot.summary?.total || 0}</span>
                  <span>{t.completedOrders}: {snapshot.summary?.completed || 0}</span>
                  <span>{t.openOrders}: {snapshot.summary?.open || 0}</span>
                  <span>{t.openReturns}: {snapshot.summary?.returnOpen || 0}</span>
                </div>
              </article>
            ))}
          </div>
        ) : (
          <p className="muted">{t.noSnapshots}</p>
        )}
      </section>}

      {isMonitoring ? <MonitoringOverview report={report} lang={lang} returnTo={returnTo} orderPath={orderPath} /> : null}

      {isMonitoring ? null : (
        <>
          <ExecutiveSummary report={report} lang={lang} selectedManagerKey={selectedManager?.managerKey} onSelectManager={setSelectedManagerKey} historyByManager={historyByManager} />
          <ManagerDetail
            manager={selectedManager}
            carryForward={report.carryForward}
            action={managerActions[selectedManager?.managerKey] || {}}
            onActionChange={(action) => setManagerActions((current) => ({ ...current, [selectedManager.managerKey]: action }))}
            lang={lang}
            loadingMore={loadingMoreCarryForward}
            onLoadMore={loadMoreCarryForwardItems}
            historyPoints={historyByManager(selectedManager?.managerKey)}
            returnTo={returnTo}
            orderPath={orderPath}
          />
          {report.actionItemsError ? (
            <ErrorState
              message={lang === 'ar' ? 'تعذر تحميل إجراءات المتابعة.' : 'Unable to load follow-up actions.'}
              lang={lang}
              onRetry={() => setReloadVersion((value) => value + 1)}
            />
          ) : (
            <div id="action-items-section">
              <ActionItemsList
                lang={lang}
                items={(report.actionItems || []).filter((item) => item.managerKey === selectedManager?.managerKey)}
                onClose={closeActionItem}
              />
              {absentManagerActionItems.length ? (
                <section className="panel absent-manager-actions" data-testid="absent-manager-actions">
                  <ActionItemsList
                    lang={lang}
                    showManager
                    title={lang === 'ar' ? 'متابعات مفتوحة لمديرين غير موجودين في تقرير اليوم' : "Open follow-ups for managers not in today's report"}
                    items={absentManagerActionItems}
                    onClose={closeActionItem}
                  />
                </section>
              ) : null}
            </div>
          )}
        </>
      )}

      <section className="panel operations-end-day-panel">
        <div className="panel-header">
          <div>
            <h2>{t.reportSummary}</h2>
            <p>{operationalDate}</p>
          </div>
          <span className="user-chip">{reportSummary.total || 0}</span>
        </div>

        <div className="operations-end-day-kpis">
          {[
            [t.scheduledOrders, reportSummary.total || 0],
            [t.completedOrders, reportSummary.completed || 0],
            [t.openOrders, reportSummary.open || 0],
            [t.canceledOrders, reportSummary.canceled || 0],
            [t.completionRate, `${reportSummary.completionRate || 0}%`],
            [t.totalDevices, reportSummary.devices || 0],
            [t.unassignedOrders, reportSummary.unassigned || 0],
            [t.openReturns, reportSummary.returnOpen || 0],
          ].map(([label, value]) => (
            <article className="operations-end-day-kpi" key={label}>
              <span>{label}</span>
              <strong>{value}</strong>
            </article>
          ))}
        </div>

        {reportSummary.total ? (
          <div className="operations-end-day-grid">
            <SummaryTable title={t.technicianSummary} rows={report.technicianRows || []} t={t} />
            <SummaryTable title={t.citySummary} rows={report.cityRows || []} t={t} />
            <SummaryTable title={t.statusSummary} rows={report.statusRows || []} t={t} />
          </div>
        ) : (
          <p className="muted">{t.noOrders}</p>
        )}
      </section>

      <section className="panel operations-end-day-panel">
        <div className="panel-header">
          <div>
            <h2>{attentionTitle}</h2>
            <p>{pageHint}</p>
          </div>
          <span className="user-chip">{reportIssues.total}</span>
        </div>
        {reportIssues.items.length ? (
          <div className="operations-end-day-table-wrap">
            <table className="operations-end-day-table">
              <thead>
                <tr>
                  <th>{t.order}</th>
                  <th>{t.customer}</th>
                  <th>{t.city}</th>
                  <th>{t.status}</th>
                  <th>{t.technician}</th>
                  <th>{t.reason}</th>
                </tr>
              </thead>
              <tbody>
                {reportIssues.items.map((order) => {
                  const reasonLabels = {
                    open: t.openOrders,
                    unassigned: t.unassignedOrders,
                    delayed_or_suspended: lang === 'ar' ? 'متأخر أو معلّق' : 'Delayed or suspended',
                    urgent: lang === 'ar' ? 'عاجل' : 'Urgent',
                    sla_exceeded: lang === 'ar' ? 'تجاوز SLA' : 'SLA exceeded',
                    open_return: t.openReturns,
                    overdue_return: lang === 'ar' ? 'استرجاع متأخر' : 'Overdue return',
                    status_mismatch: lang === 'ar' ? 'عدم تطابق الحالة' : 'Status mismatch',
                    external_closure_pending: lang === 'ar' ? 'الإغلاق الخارجي غير مكتمل' : 'External closure pending',
                    missing_schedule: lang === 'ar' ? 'بلا موعد' : 'Missing schedule',
                  };
                  const reasons = (order.reasons || []).map((reason) => reasonLabels[reason] || reason);
                  return (
                    <tr key={order.id || getOrderSoId(order) || getOrderWoId(order)}>
                      <td>{[getOrderSoId(order), getOrderWoId(order)].filter(Boolean).join(' / ') || order.requestNumber || order.id}</td>
                      <td>{order.customerName || order.customer_name || '—'}</td>
                      <td>{order.city || '—'}</td>
                      <td>{getOrderDisplayStatus(order, lang)}</td>
                      <td>{order.technicianName || '—'}</td>
                      <td>{reasons.join(' · ') || '—'}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        ) : (
          <p className="muted">{t.noAttention}</p>
        )}
        {reportIssues.hasMore ? (
          <div className="helper-actions">
            <button className="btn-light" type="button" disabled={loadingMore} onClick={loadMoreIssues}>
              {loadingMore ? '...' : (lang === 'ar' ? 'تحميل المزيد' : 'Load more')}
            </button>
            <span className="muted">{reportIssues.items.length} / {reportIssues.total}</span>
          </div>
        ) : null}
      </section>
    </section>
  );
}

function SummaryTable({ title, rows, t }) {
  return (
    <div className="operations-end-day-summary">
      <h3>{title}</h3>
      <div className="operations-end-day-table-wrap">
        <table className="operations-end-day-table">
          <thead>
            <tr>
              <th>{t.rowName}</th>
              <th>{t.total}</th>
              <th>{t.completedOrders}</th>
              <th>{t.open}</th>
              <th>{t.returns}</th>
              <th>{t.devices}</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={row.key}>
                <td>{row.label}</td>
                <td>{row.total}</td>
                <td>{row.completed}</td>
                <td>{row.open}</td>
                <td>{row.returns}</td>
                <td>{row.devices}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
