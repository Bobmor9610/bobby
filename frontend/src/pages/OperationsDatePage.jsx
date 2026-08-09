import React, { useEffect, useMemo, useRef, useState } from 'react';
import toast from 'react-hot-toast';
import { Link } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import { useLang } from '../context/LangContext';
import coreRepository from '../repositories/coreRepository';
import {
  exportOrdersReport,
  getOrderDeviceCount,
  getOrderDisplayStatus,
  getOrderExternalStatus,
  getOperationalDate,
  getOrderSoId,
  getOrderWoId,
  isOrderOpenReturn,
  isOrderTerminalStatus,
  orderMatchesDailyTaskDate,
} from '../utils/internalOrders';
import { canUserPrintEndOfDayReports } from '../utils/workspaceAccess';
import { getWorkspaceBasePath } from '../utils/workspaceRoles';

const fetchOperationalDayOrders = async (date) =>
  coreRepository.operations.listOrdersForDateRange({
    dateFrom: date,
    dateTo: date,
    sortBy: 'scheduledDate',
    sortDir: 'asc',
    pageSize: 100,
    maxPages: 12,
  });
const OPERATIONS_DATE_REFRESH_INTERVAL_MS = 10 * 60 * 1000;

const readInitialOperationalDate = () => {
  if (typeof window === 'undefined') {
    return getOperationalDate();
  }

  const queryDate = new URLSearchParams(window.location.search).get('date');
  return /^\d{4}-\d{2}-\d{2}$/.test(String(queryDate || '').trim()) ? queryDate : getOperationalDate();
};

const percent = (value, total) => (total ? Math.round((value / total) * 100) : 0);

const upsertSummaryRow = (map, key, seed = {}) => {
  const normalizedKey = String(key || '').trim() || seed.fallback || 'Unassigned';
  if (!map.has(normalizedKey)) {
    map.set(normalizedKey, {
      key: normalizedKey,
      label: normalizedKey,
      total: 0,
      completed: 0,
      open: 0,
      canceled: 0,
      returns: 0,
      devices: 0,
      ...seed,
    });
  }
  return map.get(normalizedKey);
};

const buildEndOfDaySnapshot = (orders = [], lang = 'ar') => {
  const technicianMap = new Map();
  const cityMap = new Map();
  const statusMap = new Map();
  let completed = 0;
  let canceled = 0;
  let open = 0;
  let unassigned = 0;
  let returnOpen = 0;
  let devices = 0;

  orders.forEach((order) => {
    const status = String(order.status || '').trim().toLowerCase();
    const displayStatus = getOrderDisplayStatus(order, lang);
    const isCompleted = status === 'completed';
    const isCanceled = status === 'canceled' || status === 'cancelled';
    const isOpen = !isOrderTerminalStatus(status);
    const hasReturn = isOrderOpenReturn(order);
    const orderDevices = getOrderDeviceCount(order);
    const technician = String(order.technicianName || order.excelTechnicianCode || order.importedExcelCode || '').trim();
    const city = String(order.city || '').trim() || (lang === 'ar' ? 'مدينة غير محددة' : 'Unspecified city');

    completed += isCompleted ? 1 : 0;
    canceled += isCanceled ? 1 : 0;
    open += isOpen ? 1 : 0;
    unassigned += technician ? 0 : 1;
    returnOpen += hasReturn ? 1 : 0;
    devices += orderDevices;

    const technicianRow = upsertSummaryRow(technicianMap, technician, {
      label: technician || (lang === 'ar' ? 'غير مسند' : 'Unassigned'),
    });
    const cityRow = upsertSummaryRow(cityMap, city);
    const statusRow = upsertSummaryRow(statusMap, displayStatus);

    [technicianRow, cityRow, statusRow].forEach((row) => {
      row.total += 1;
      row.completed += isCompleted ? 1 : 0;
      row.canceled += isCanceled ? 1 : 0;
      row.open += isOpen ? 1 : 0;
      row.returns += hasReturn ? 1 : 0;
      row.devices += orderDevices;
    });
  });

  const sortRows = (rows) => rows.sort((left, right) => {
    const openDiff = Number(right.open || 0) - Number(left.open || 0);
    if (openDiff) return openDiff;
    const totalDiff = Number(right.total || 0) - Number(left.total || 0);
    if (totalDiff) return totalDiff;
    return String(left.label || '').localeCompare(String(right.label || ''), lang === 'ar' ? 'ar' : 'en');
  });

  const attentionOrders = orders
    .filter((order) => {
      const externalStatus = getOrderExternalStatus(order).toLowerCase();
      return (
        !isOrderTerminalStatus(order.status)
        || isOrderOpenReturn(order)
        || !String(order.technicianName || '').trim()
        || externalStatus.includes('return')
        || externalStatus.includes('cancel')
      );
    })
    .slice()
    .sort((left, right) => {
      const leftScore = (isOrderOpenReturn(left) ? 10 : 0) + (!left.technicianName ? 5 : 0);
      const rightScore = (isOrderOpenReturn(right) ? 10 : 0) + (!right.technicianName ? 5 : 0);
      return rightScore - leftScore;
    })
    .slice(0, 24);

  return {
    total: orders.length,
    completed,
    canceled,
    open,
    unassigned,
    returnOpen,
    devices,
    completionRate: percent(completed, orders.length),
    technicianRows: sortRows(Array.from(technicianMap.values())).slice(0, 18),
    cityRows: sortRows(Array.from(cityMap.values())).slice(0, 18),
    statusRows: sortRows(Array.from(statusMap.values())),
    attentionOrders,
  };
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

export default function OperationsDatePage() {
  const { user } = useAuth();
  const { lang, isRTL } = useLang();
  const t = copy[lang] || copy.en;
  const workspaceBasePath = getWorkspaceBasePath(user?.role);
  const canPrintReports = canUserPrintEndOfDayReports(user);
  const [loading, setLoading] = useState(true);
  const [orders, setOrders] = useState([]);
  const [operationalDate, setOperationalDateState] = useState(() => readInitialOperationalDate());
  const [draftDate, setDraftDate] = useState(() => readInitialOperationalDate());
  const [exportingFormat, setExportingFormat] = useState('');
  const [savingSnapshot, setSavingSnapshot] = useState(false);
  const [snapshots, setSnapshots] = useState([]);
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
        const dayOrders = await fetchOperationalDayOrders(operationalDate);
        if (requestToken !== requestTokenRef.current) {
          return;
        }
        setOrders(dayOrders);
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
  }, [operationalDate]);

  useEffect(() => {
    let cancelled = false;
    const loadSnapshots = async () => {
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
  }, [operationalDate]);

  const reportOrders = useMemo(() => orders.slice(), [orders]);
  const dailyOrders = useMemo(
    () => reportOrders.filter((order) => orderMatchesDailyTaskDate(order, operationalDate)),
    [operationalDate, reportOrders]
  );
  const reportSnapshot = useMemo(() => buildEndOfDaySnapshot(dailyOrders, lang), [dailyOrders, lang]);
  const reportTitle = `${t.title} - ${operationalDate}`;

  const exportCurrentDay = async (format, showToast = true) => {
    try {
      setExportingFormat(format);
      await exportOrdersReport({
        orders: dailyOrders,
        lang,
        scopeLabel: 'end-of-day-report',
        fileDate: operationalDate,
        format,
        reportTitle,
      });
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
      });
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
    <section className="page-shell" dir={isRTL ? 'rtl' : 'ltr'}>
      <div className="section-heading">
        <p className="eyebrow">{t.eyebrow}</p>
        <h1>{t.title}</h1>
        <p className="section-subtitle">{t.subtitle}</p>
      </div>

      <section className="panel">
        <div className="panel-header">
          <div>
            <h2>{t.title}</h2>
            <p>{t.hint}</p>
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
              <button className="btn-secondary" disabled={Boolean(exportingFormat)} type="button" onClick={() => exportCurrentDay('pdf')}>
                {exportingFormat === 'pdf' ? '...' : t.exportDayPdf}
              </button>
              <button className="btn-secondary" disabled={Boolean(exportingFormat)} type="button" onClick={() => exportCurrentDay('excel')}>
                {exportingFormat === 'excel' ? '...' : t.exportDayExcel}
              </button>
              <button className="btn-primary" disabled={Boolean(exportingFormat) || savingSnapshot} type="button" onClick={onSaveSnapshot}>
                {savingSnapshot ? t.savingSnapshot : t.saveSnapshot}
              </button>
            </>
          ) : null}
          <p className="muted">{t.hint}</p>
          {canPrintReports ? null : (
            <p className="muted">{t.printRestricted}</p>
          )}
        </div>
      </section>

      <section className="panel operations-end-day-panel">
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
      </section>

      <section className="panel operations-end-day-panel">
        <div className="panel-header">
          <div>
            <h2>{t.reportSummary}</h2>
            <p>{operationalDate}</p>
          </div>
          <span className="user-chip">{reportSnapshot.total}</span>
        </div>

        <div className="operations-end-day-kpis">
          {[
            [t.totalOrders, reportSnapshot.total],
            [t.completedOrders, reportSnapshot.completed],
            [t.openOrders, reportSnapshot.open],
            [t.canceledOrders, reportSnapshot.canceled],
            [t.completionRate, `${reportSnapshot.completionRate}%`],
            [t.totalDevices, reportSnapshot.devices],
            [t.unassignedOrders, reportSnapshot.unassigned],
            [t.openReturns, reportSnapshot.returnOpen],
          ].map(([label, value]) => (
            <article className="operations-end-day-kpi" key={label}>
              <span>{label}</span>
              <strong>{value}</strong>
            </article>
          ))}
        </div>

        {reportSnapshot.total ? (
          <div className="operations-end-day-grid">
            <SummaryTable title={t.technicianSummary} rows={reportSnapshot.technicianRows} t={t} />
            <SummaryTable title={t.citySummary} rows={reportSnapshot.cityRows} t={t} />
            <SummaryTable title={t.statusSummary} rows={reportSnapshot.statusRows} t={t} />
          </div>
        ) : (
          <p className="muted">{t.noOrders}</p>
        )}
      </section>

      <section className="panel operations-end-day-panel">
        <div className="panel-header">
          <div>
            <h2>{t.attentionTitle}</h2>
            <p>{t.hint}</p>
          </div>
          <span className="user-chip">{reportSnapshot.attentionOrders.length}</span>
        </div>
        {reportSnapshot.attentionOrders.length ? (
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
                {reportSnapshot.attentionOrders.map((order) => {
                  const reasons = [
                    !isOrderTerminalStatus(order.status) ? t.openOrders : '',
                    !String(order.technicianName || '').trim() ? t.unassignedOrders : '',
                    isOrderOpenReturn(order) ? t.openReturns : '',
                    getOrderExternalStatus(order) ? getOrderExternalStatus(order) : '',
                  ].filter(Boolean);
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
