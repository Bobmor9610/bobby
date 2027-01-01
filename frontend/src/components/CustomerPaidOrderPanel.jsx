import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import coreRepository from '../repositories/coreRepository';
import awRepository from '../repositories/awV2Repository';
import ReasonDialog from '../pages/workProjects/ReasonDialog';
import '../pages/workProjects/workProjects.css';
import {
  createCommandKeys, customerPaidCreatePath, customerPaidErrorMessage, customerPaidOrderPath, customerPaidOrdersApi as api,
  CUSTOMER_PAID_SOURCE, CUSTOMER_PAID_WRITE_ROLES, isCustomerPaidOrder,
} from '../services/customerPaidOrdersApi';
import { isDeliveryOnlyTaskOrder } from '../utils/internalOrders';
import { awV2Status } from '../utils/awV2';
import { formatSar } from '../utils/awMoneyText';

const DEAD_REQUEST = ['canceled_before_payment', 'canceled_refunded'];
// The roles that may read the accounting detail of a request (the only read that carries invoice references).
const INVOICE_ROLES = ['admin', 'accountant'];

export const isPaidInstallationSource = (order) => order?.status === 'completed' && !isCustomerPaidOrder(order)
  && isDeliveryOnlyTaskOrder(order);

const paymentState = (data) => {
  if (data.order.status === 'canceled') return 'ملغي';
  return data.paymentCleared ? 'مدفوع' : 'بانتظار الدفع';
};

// The paid orders created from a delivery order. The API has no list by source, so: the paid orders with the source's
// phone, then keep those whose record names this source. A paid order saved with another phone is not found.
async function listPaidOrdersOf(source) {
  const search = String(source.phone || '').replace(/\s/g, '');
  if (search.length < 2) return [];
  const { orders = [] } = await coreRepository.orders.list({ sources: CUSTOMER_PAID_SOURCE, search, limit: 50 });
  const reads = await Promise.all(orders.filter(isCustomerPaidOrder).map((order) => api.read(order.id)));
  return reads.filter((data) => String(data.order.sourceOrderId) === String(source.id));
}

function SourceSection({ order, role }) {
  const [enabled, setEnabled] = useState(false);
  const [linked, setLinked] = useState([]);
  const [error, setError] = useState('');
  useEffect(() => {
    let live = true;
    setEnabled(false); setLinked([]); setError('');
    api.status().then(async (status) => {
      if (!live || !status?.enabled) return;
      setEnabled(true);
      try {
        const list = await listPaidOrdersOf(order);
        if (live) setLinked(list);
      } catch (loadError) {
        if (live) setError(customerPaidErrorMessage(loadError));
      }
    }).catch(() => {});
    return () => { live = false; };
    // The order object changes identity on each refresh; only another order needs a new read.
  }, [order.id]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!enabled) return null;
  return (
    <section className="panel" data-testid="cpo-panel" dir="rtl">
      <h2>التركيب المدفوع</h2>
      {error ? <p className="work-error" role="alert">{error}</p> : null}
      {linked.length ? (
        <ul>{linked.map((data) => (
          <li key={data.order.id}>
            <Link to={customerPaidOrderPath(role, data.order.id)}>{data.order.requestNumber}</Link>
            {' · '}{formatSar(data.totals?.gross, 'ar')}{' · '}{paymentState(data)}
          </li>
        ))}</ul>
      ) : null}
      <Link className="btn-primary" to={customerPaidCreatePath(role, order.id)}>طلب تركيب مدفوع</Link>
    </section>
  );
}

function PaidOrderSection({ order, role }) {
  const [data, setData] = useState(null);
  const [invoices, setInvoices] = useState([]);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [canceling, setCanceling] = useState(false);
  const keys = useRef(null);
  if (!keys.current) keys.current = createCommandKeys();
  const inFlight = useRef(false);
  const mounted = useRef(true);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);

  const load = useCallback(async () => {
    try {
      const status = await api.status();
      if (!status?.enabled) return;
      const next = await api.read(order.id);
      if (!mounted.current) return;
      setData(next);
      let recorded = next.request?.externalInvoices;
      if (!recorded && next.request?.id && INVOICE_ROLES.includes(role)) {
        recorded = await awRepository.getAccounting(next.request.id).then((detail) => detail?.externalInvoices, () => []);
      }
      if (mounted.current) setInvoices((recorded || []).filter((invoice) => invoice.kind === 'invoice'));
    } catch (loadError) {
      if (mounted.current) setError(customerPaidErrorMessage(loadError));
    }
  }, [order.id, role]);
  // Assigning a technician on the same page changes what may be done here.
  useEffect(() => { load(); }, [load, order.technicianId, order.status]);

  const run = async (name, body, send) => {
    if (inFlight.current) return;
    inFlight.current = true; setBusy(true); setError('');
    try {
      await send(keys.current.keyFor(name, body));
      keys.current.done(name);
      if (mounted.current) setCanceling(false);
      await load();
    } catch (commandError) {
      if (mounted.current) setError(customerPaidErrorMessage(commandError));
      if (commandError?.response?.status === 409) await load();
    } finally {
      inFlight.current = false;
      if (mounted.current) setBusy(false);
    }
  };

  if (!data) return error ? <p className="work-error" role="alert">{error}</p> : null;

  const { request } = data;
  const id = data.order.id;
  const open = !['canceled', 'completed'].includes(data.order.status);
  const liveRequest = Boolean(request) && !DEAD_REQUEST.includes(request.status);
  const beforeSubmit = open && !liveRequest;

  const cancel = (reason) => {
    if (reason.length < 3) { setError('اكتب سببًا من 3 أحرف على الأقل.'); return; }
    run('cancel', [id, reason], (key) => api.cancel(id, reason, key));
  };

  return (
    <section className="panel" data-testid="cpo-panel" dir="rtl">
      <h2>تركيب مدفوع · {data.order.requestNumber}</h2>
      <p><strong>{paymentState(data)}</strong></p>
      {data.source ? (
        <p>طلب التوصيل: <Link to={customerPaidOrderPath(role, data.source.id)}>{data.source.requestNumber}</Link></p>
      ) : null}
      <ul>{(data.lines || []).map((line) => (
        <li key={line.id}>{line.labelAr} × {line.quantity} · {formatSar(line.lineGross, 'ar')}</li>
      ))}</ul>
      <p>الإجمالي شامل الضريبة: {formatSar(data.totals?.gross, 'ar')}</p>
      {request ? <p>طلب الدفع {request.requestNumber} · {awV2Status(request.status, 'ar')}</p> : null}
      {!request && data.needsPricing ? <p className="work-muted">يحتاج قرار المحاسب في السعر بعد الإرسال للدفع.</p> : null}
      {invoices.map((invoice) => <p key={invoice.number}>مرجع الفاتورة: {invoice.number}</p>)}
      {beforeSubmit && !data.order.technicianId ? <p className="work-muted">أسند الطلب إلى فني قبل إرساله للدفع.</p> : null}
      {error && !canceling ? <p className="work-error" role="alert">{error}</p> : null}
      {canceling && beforeSubmit ? (
        <ReasonDialog busy={busy} error={error} onClose={() => { setCanceling(false); setError(''); }} onConfirm={cancel} title="إلغاء الطلب" />
      ) : (
        <div className="work-actions">
          {beforeSubmit && data.order.technicianId ? (
            <button className="btn-primary" disabled={busy} onClick={() => run('submit', [id], (key) => api.submit(id, key))} type="button">إرسال للدفع</button>
          ) : null}
          {open && request?.status === 'awaiting_customer_confirmation' ? (
            <button className="btn-primary" disabled={busy} onClick={() => run('confirm', [id, request.version], (key) => api.confirmPrice(id, request.version, key))} type="button">
              تأكيد موافقة العميل على السعر
            </button>
          ) : null}
          {beforeSubmit ? <button className="btn-light" disabled={busy} onClick={() => { setError(''); setCanceling(true); }} type="button">إلغاء الطلب</button> : null}
        </div>
      )}
    </section>
  );
}

// The paid-installation part of the order page: the quote and its payment on a paid order; on a completed delivery-only
// order the button to create one and the ones already created. Any other order reads nothing and renders nothing.
export default function CustomerPaidOrderPanel({ order }) {
  const { user } = useAuth();
  const role = user?.role;
  if (!order?.id || !CUSTOMER_PAID_WRITE_ROLES.includes(role)) return null;
  if (isCustomerPaidOrder(order)) return <PaidOrderSection key={order.id} order={order} role={role} />;
  if (isPaidInstallationSource(order)) return <SourceSection key={order.id} order={order} role={role} />;
  return null;
}
