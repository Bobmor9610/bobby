import React, { useCallback, useEffect, useState } from 'react';
import { FiAlertTriangle, FiClock, FiKey, FiRefreshCw } from 'react-icons/fi';
import { useLang } from '../context/LangContext';
import coreRepository from '../repositories/coreRepository';
import { getOrderSoId } from '../utils/internalOrders';

export const CLOSURE_STALE_HOURS = 2;

const copyByLanguage = {
  en: {
    title: 'Closure monitor',
    hint: 'Orders waiting for the customer OTP. Reconcile reads the live Zamil status and aligns RentIT without sending anything to Zamil.',
    refresh: 'Refresh',
    loading: 'Loading...',
    loadError: 'Could not load stuck closures.',
    empty: 'No order is waiting for an OTP.',
    total: 'Waiting for OTP',
    completedWithoutOtp: 'Marked completed without OTP',
    stale: `Waiting over ${CLOSURE_STALE_HOURS} hours`,
    technician: 'Technician',
    status: 'RentIT status',
    since: 'Requested',
    reconcile: 'Reconcile with Zamil',
    reconciling: 'Reconciling...',
    outcomes: {
      close: 'Zamil completed it; the order was closed.',
      reopen_awaiting_otp: 'Zamil still waits for the OTP; the order was reopened for the technician.',
      reset_request: 'Zamil is no longer installed; the OTP request was cleared.',
      report_canceled: 'The order is canceled in Zamil. Cancel it in RentIT through the cancel flow.',
      in_sync: 'Already matches Zamil. Follow up with the technician and customer.',
    },
    reconcileFailed: 'Could not reconcile with Zamil.',
  },
  ar: {
    title: 'مراقبة الإغلاق',
    hint: 'الطلبات التي تنتظر رمز العميل. المطابقة تقرأ حالة الزامل الحية وتصحح RentIT دون إرسال أي شيء إلى الزامل.',
    refresh: 'تحديث',
    loading: 'جارٍ التحميل...',
    loadError: 'تعذر تحميل الإغلاقات العالقة.',
    empty: 'لا يوجد طلب ينتظر رمز OTP.',
    total: 'بانتظار الرمز',
    completedWithoutOtp: 'مكتمل محلياً دون رمز',
    stale: `ينتظر أكثر من ${CLOSURE_STALE_HOURS} ساعة`,
    technician: 'الفني',
    status: 'الحالة في RentIT',
    since: 'وقت طلب الرمز',
    reconcile: 'مطابقة مع الزامل',
    reconciling: 'جارٍ المطابقة...',
    outcomes: {
      close: 'الطلب مكتمل لدى الزامل فأُغلق محلياً.',
      reopen_awaiting_otp: 'الزامل ما زال ينتظر الرمز، فأُعيد فتح الطلب للفني.',
      reset_request: 'الطلب لم يعد «تم التركيب» لدى الزامل، فأُلغي طلب الرمز.',
      report_canceled: 'الطلب ملغى لدى الزامل. ألغِه في RentIT عبر مسار الإلغاء.',
      in_sync: 'مطابق للزامل. تابع مع الفني والعميل.',
    },
    reconcileFailed: 'تعذرت المطابقة مع الزامل.',
  },
};

export const getClosureMonitorFlags = (order = {}, nowMs = Date.now()) => {
  const requestedMs = Date.parse(order.zamilCloseRequestedAt || '');
  return {
    completedWithoutOtp: String(order.status || '').trim() === 'completed',
    stale: Number.isFinite(requestedMs) && nowMs - requestedMs > CLOSURE_STALE_HOURS * 60 * 60 * 1000,
  };
};

const formatSince = (value) => String(value || '').slice(0, 16).replace('T', ' ') || '—';

export default function ClosureMonitorPage() {
  const { lang } = useLang();
  const copy = copyByLanguage[lang] || copyByLanguage.en;
  const [state, setState] = useState({ orders: [], loading: true, error: null });
  const [busyOrderId, setBusyOrderId] = useState('');
  const [results, setResults] = useState({});

  const load = useCallback(async () => {
    setState((current) => ({ ...current, loading: true, error: null }));
    try {
      const data = await coreRepository.operations.getClosureMonitor();
      setState({ orders: data.orders, loading: false, error: null });
    } catch (error) {
      setState((current) => ({ ...current, loading: false, error }));
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const reconcile = async (order) => {
    setBusyOrderId(String(order.id));
    try {
      const data = await coreRepository.operations.reconcileClosure(order.id);
      setResults((current) => ({ ...current, [order.id]: { kind: 'ok', message: copy.outcomes[data?.outcome] || data?.outcome } }));
      await load();
    } catch (error) {
      const message = error?.response?.data?.message || copy.reconcileFailed;
      setResults((current) => ({ ...current, [order.id]: { kind: 'error', message } }));
    } finally {
      setBusyOrderId('');
    }
  };

  const nowMs = Date.now();
  const flagged = state.orders.map((order) => ({ order, flags: getClosureMonitorFlags(order, nowMs) }));
  const completedWithoutOtpCount = flagged.filter((entry) => entry.flags.completedWithoutOtp).length;
  const staleCount = flagged.filter((entry) => entry.flags.stale).length;
  // Reconciled rows leave the queue on reload; keep their outcome visible until the next refresh.
  const resolvedResults = Object.entries(results).filter(([id]) => !state.orders.some((order) => String(order.id) === id));

  return (
    <section className="page-shell closure-monitor" dir={lang === 'ar' ? 'rtl' : 'ltr'}>
      <header className="panel closure-monitor-head">
        <div>
          <h1>{copy.title}</h1>
          <p className="muted">{copy.hint}</p>
        </div>
        <button className="btn-light" disabled={state.loading} onClick={load} type="button">
          <FiRefreshCw aria-hidden="true" /> {state.loading ? copy.loading : copy.refresh}
        </button>
      </header>

      <div className="closure-monitor-summary">
        <div><FiKey aria-hidden="true" /><span>{copy.total}</span><strong>{state.orders.length}</strong></div>
        <div className="tone-danger"><FiAlertTriangle aria-hidden="true" /><span>{copy.completedWithoutOtp}</span><strong>{completedWithoutOtpCount}</strong></div>
        <div className="tone-warning"><FiClock aria-hidden="true" /><span>{copy.stale}</span><strong>{staleCount}</strong></div>
      </div>

      {state.error ? <div className="technician-order-alert" role="alert">{copy.loadError}</div> : null}

      {resolvedResults.map(([id, result]) => (
        <div className={result.kind === 'error' ? 'closure-feedback-error' : 'closure-feedback-success'} key={`resolved-${id}`} role="status">
          <strong>#{id}</strong> <span>{result.message}</span>
        </div>
      ))}

      {!state.loading && !state.error && !state.orders.length ? <div className="tech-empty-state">{copy.empty}</div> : null}

      <div className="closure-monitor-list">
        {flagged.map(({ order, flags }) => {
          const result = results[order.id];
          return (
            <article className={`closure-center-row${flags.completedWithoutOtp ? ' tone-danger' : flags.stale ? ' tone-otp' : ''}`} key={order.id}>
              <div className="closure-center-row-main">
                <strong className="closure-center-reference">{getOrderSoId(order) || order.requestNumber || order.id}</strong>
                <span>{order.customerName || '—'}</span>
                <div className="closure-center-meta">
                  <span>{copy.technician}: {order.technicianName || '—'}</span>
                  <span>{copy.status}: {order.status || '—'}</span>
                  <span>{copy.since}: {formatSince(order.zamilCloseRequestedAt)}</span>
                </div>
                {flags.completedWithoutOtp || flags.stale ? (
                  <div className="closure-center-meta">
                    {flags.completedWithoutOtp ? <span className="status-badge danger">{copy.completedWithoutOtp}</span> : null}
                    {flags.stale ? <span className="status-badge pending">{copy.stale}</span> : null}
                  </div>
                ) : null}
                {result ? (
                  <p className={result.kind === 'error' ? 'closure-feedback-error' : 'closure-feedback-success'} role="status">{result.message}</p>
                ) : null}
              </div>
              <div className="closure-center-row-actions">
                <button className="btn-primary" disabled={Boolean(busyOrderId)} onClick={() => reconcile(order)} type="button">
                  <FiRefreshCw aria-hidden="true" />
                  {busyOrderId === String(order.id) ? copy.reconciling : copy.reconcile}
                </button>
              </div>
            </article>
          );
        })}
      </div>
    </section>
  );
}
