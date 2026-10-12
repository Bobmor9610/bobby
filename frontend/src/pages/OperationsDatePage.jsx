import React, { useEffect, useRef, useState } from 'react';
import toast from 'react-hot-toast';
import { Link } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import { useLang } from '../context/LangContext';
import coreRepository from '../repositories/coreRepository';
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
import { printEndOfDayReport } from '../utils/endOfDayPrintReport';
import { exportEndOfDayWorkbook } from '../utils/endOfDayWorkbook';
import './OperationsDatePage.css';

const OPERATIONS_DATE_REFRESH_INTERVAL_MS = 10 * 60 * 1000;

const readInitialOperationalDate = () => {
  if (typeof window === 'undefined') {
    return getOperationalDate();
  }

  const queryDate = new URLSearchParams(window.location.search).get('date');
  return /^\d{4}-\d{2}-\d{2}$/.test(String(queryDate || '').trim()) ? queryDate : getOperationalDate();
};


const copy = {
  en: {
    eyebrow: 'End-of-day control',
    title: 'End-of-day operations report',
    subtitle: 'Review the selected operational date, verify risks, then export a clean PDF or Excel report.',
    loading: 'Loading end-of-day report...',
    backDashboard: 'Back to dashboard',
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
    reportSummary: 'Report summary',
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
    reportSummary: 'ملخص التقرير',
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
  const [loadingMore, setLoadingMore] = useState(false);
  const [loadingMoreCarryForward, setLoadingMoreCarryForward] = useState(false);
  const [operationalDate, setOperationalDateState] = useState(() => readInitialOperationalDate());
  const [draftDate, setDraftDate] = useState(() => readInitialOperationalDate());
  const [exportingFormat, setExportingFormat] = useState('');
  const [savingSnapshot, setSavingSnapshot] = useState(false);
  const [snapshots, setSnapshots] = useState([]);
  const [selectedManagerKey, setSelectedManagerKey] = useState('');
  const [managerActions, setManagerActions] = useState({});
  const loadingDayRef = useRef(false);
  const queuedDayRefreshRef = useRef(false);
  const refreshDebounceTimerRef = useRef(null);
  const rateLimitedUntilRef = useRef(0);
  const requestTokenRef = useRef(0);

  useEffect(() => {
    const load = async (silent = false) => {
      if (Date.now() < rateLimitedUntilRef.current) {
        return;
      }

      if (loadingDayRef.current) {
        queuedDayRefreshRef.current = true;
        return;
      }

      try {
        loadingDayRef.current = true;
        queuedDayRefreshRef.current = false;
        if (!silent) {
          setLoading(true);
        }
        const requestToken = requestTokenRef.current + 1;
        requestTokenRef.current = requestToken;
        const nextReport = await coreRepository.operations.getDailyReport({
          date: operationalDate,
          mode: isMonitoring ? 'monitoring' : 'end_of_day',
          limit: 40,
        });
        if (requestToken !== requestTokenRef.current) {
          return;
        }
        setReport(nextReport);
      } catch (error) {
        if (Number(error?.response?.status || 0) === 429) {
          rateLimitedUntilRef.current = Date.now() + 15000;
        }
        if (!silent) {
          toast.error(error?.response?.data?.message || error.message || 'تعذر تحميل إعدادات يوم التشغيل.');
        }
      } finally {
        loadingDayRef.current = false;
        if (!silent) {
          setLoading(false);
        }
        if (queuedDayRefreshRef.current && Date.now() >= rateLimitedUntilRef.current) {
          queuedDayRefreshRef.current = false;
          window.setTimeout(() => load(true), 800);
        }
      }
    };

    const scheduleSilentLoad = () => {
      if (refreshDebounceTimerRef.current) {
        window.clearTimeout(refreshDebounceTimerRef.current);
      }
      refreshDebounceTimerRef.current = window.setTimeout(() => {
        refreshDebounceTimerRef.current = null;
        load(true);
      }, 600);
    };
    const syncDate = (event) => {
      const nextDate = event?.detail?.date || getOperationalDate();
      setOperationalDateState(nextDate);
      setDraftDate(nextDate);
    };
    const reloadListener = () => scheduleSilentLoad();

    load();
    const intervalId = window.setInterval(() => load(true), OPERATIONS_DATE_REFRESH_INTERVAL_MS);
    window.addEventListener('operations-updated', reloadListener);
    window.addEventListener('operations-date-updated', syncDate);

    return () => {
      window.clearInterval(intervalId);
      window.removeEventListener('operations-updated', reloadListener);
      window.removeEventListener('operations-date-updated', syncDate);
      if (refreshDebounceTimerRef.current) {
        window.clearTimeout(refreshDebounceTimerRef.current);
      }
    };
  }, [isMonitoring, operationalDate]);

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

  const loadMoreIssues = async () => {
    if (!reportIssues.hasMore || !reportIssues.nextCursor || loadingMore) return;
    try {
      setLoadingMore(true);
      const nextReport = await coreRepository.operations.getDailyReport({
        date: operationalDate,
        mode: isMonitoring ? 'monitoring' : 'end_of_day',
        limit: 40,
        cursor: reportIssues.nextCursor,
      });
      setReport((current) => ({
        ...nextReport,
        issues: {
          ...nextReport.issues,
          items: [...(current?.issues?.items || []), ...(nextReport?.issues?.items || [])],
        },
      }));
    } catch (error) {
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
      if (!isMonitoring && format.startsWith('pdf-')) {
        printEndOfDayReport(exportReport, { lang: format === 'pdf-en' ? 'en' : 'ar', title: reportTitle });
      } else if (!isMonitoring && format === 'excel') {
        await exportEndOfDayWorkbook(exportReport, { lang, filename: `end-of-day-${operationalDate}-${lang}.xlsx` });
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

  const onSaveDate = () => {
    const nextDraftDate = String(draftDate || operationalDate).slice(0, 10);
    if (nextDraftDate === operationalDate) {
      toast.success(t.dateUpdated);
      return;
    }
    setOperationalDateState(nextDraftDate);
    setDraftDate(nextDraftDate);
    if (typeof window !== 'undefined') {
      const nextUrl = new URL(window.location.href);
      nextUrl.searchParams.set('date', nextDraftDate);
      window.history.replaceState({}, '', nextUrl.toString());
    }
    toast.success(t.dateUpdated);
  };

  const onSaveSnapshot = async () => {
    try {
      setSavingSnapshot(true);
      const data = await coreRepository.operations.createEndOfDaySnapshot({
        operationalDate,
        title: reportTitle,
        reportFingerprint: report.reportFingerprint,
        managementActions: Object.entries(managerActions).map(([managerKey, action]) => ({ managerTechnicianId: Number(managerKey) || null, ...action })),
      }, { idempotencyKey: window.crypto?.randomUUID?.() || '00000000-0000-4000-8000-000000000001' });
      const saved = data?.snapshot;
      if (saved?.id) {
        setSnapshots((current) => [saved, ...current.filter((item) => String(item.id) !== String(saved.id))]);
      } else {
        const items = await coreRepository.operations.listEndOfDaySnapshots({ date: operationalDate, limit: 12 });
        setSnapshots(items);
      }
      toast.success(t.snapshotSaved);
    } catch (error) {
      toast.error(error?.response?.data?.message || error.message || t.snapshotSaveError);
    } finally {
      setSavingSnapshot(false);
    }
  };

  if (loading || !report) {
    return (
      <section className="page-shell" dir={isRTL ? 'rtl' : 'ltr'}>
        <div className="panel">
          <p className="muted">{t.loading}</p>
        </div>
      </section>
    );
  }

  return (
    <section className="page-shell" dir={isRTL ? 'rtl' : 'ltr'}>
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
            <span className="user-chip">{t.roleBadges[user?.role]}</span>
          </div>
        </div>

        <div className="operations-date-panel">
          <div>
            <label htmlFor="operations-date-control">{t.date}</label>
            <input
              id="operations-date-control"
              className="input"
              type="date"
              value={draftDate}
              onChange={(event) => setDraftDate(event.target.value)}
            />
          </div>
          <button className="btn-light" type="button" onClick={onSaveDate}>
            {t.updateDate}
          </button>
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
                  <span>{t.totalOrders}: {snapshot.summary?.total || 0}</span>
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

      {isMonitoring ? null : (
        <>
          <ExecutiveSummary report={report} lang={lang} selectedManagerKey={selectedManager?.managerKey} onSelectManager={setSelectedManagerKey} />
          <ManagerDetail
            manager={selectedManager}
            carryForward={report.carryForward}
            action={managerActions[selectedManager?.managerKey] || {}}
            onActionChange={(action) => setManagerActions((current) => ({ ...current, [selectedManager.managerKey]: action }))}
            lang={lang}
            loadingMore={loadingMoreCarryForward}
            onLoadMore={loadMoreCarryForwardItems}
          />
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
            [t.totalOrders, reportSummary.total || 0],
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
