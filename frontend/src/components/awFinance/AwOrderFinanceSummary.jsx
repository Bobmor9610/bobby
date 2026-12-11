import React, { useEffect, useState } from 'react';
import useAwStatus from '../../hooks/useAwStatus';
import repository from '../../repositories/awV2Repository';
import { formatSar } from '../../utils/awMoneyText';
import { awV2Status } from '../../utils/awV2';
import { statusTone } from '../awV2/AwRequestDetail';

// Payment state text from aw_read_order_summary (SQL). 'company_approved' is a company request with a locked price (an external invoice
// follows); 'paid' means an individual whose payment was collected. Before PR 6 the SQL sent 'paid' for both, so paid + company still
// reads as the company approval (old replays).
const PAYMENT = {
  company_approved: ['معتمد من الشركة', 'Approved by the company', 'ok'],
  awaiting: ['بانتظار الدفع', 'Awaiting payment', 'warn'], paid: ['مدفوع', 'Paid', 'ok'], refund_pending: ['بانتظار رد المبلغ', 'Refund pending', 'warn'],
  refunded: ['رُدّ المبلغ', 'Refunded', 'info'], canceled: ['أُلغي قبل الدفع', 'Canceled before payment', 'bad'], closed: ['مغلق ماليًا', 'Financially closed', 'ok'],
};
const COMPANY_APPROVED = ['معتمد من الشركة', 'Approved by the company', 'ok'];
const COMPANY_AWAITING = ['بانتظار اعتماد الشركة', 'Awaiting company approval', 'warn'];
const UNKNOWN = ['حالة الدفع غير معروفة', 'Payment state unknown', 'info'];
const paymentWords = (item) => {
  if (item.paymentState === 'paid' && item.buyerKind === 'company') return COMPANY_APPROVED;
  if (item.paymentState === 'awaiting' && item.buyerKind === 'company') return COMPANY_AWAITING;
  return PAYMENT[item.paymentState] || UNKNOWN;
};

// Read-only chip under an order: the additional-works requests of that order. Nothing is rendered, and nothing is read, unless the
// accounting area is on (HTTP and writes) and the order has requests. No bank data.
export default function AwOrderFinanceSummary({ orderId, lang, enabled = true }) {
  const status = useAwStatus({ enabled });
  const [items, setItems] = useState([]);
  const ar = lang === 'ar';
  const active = enabled && !status.loading && status.awHttp === true && status.awWrites === true && Boolean(orderId);
  useEffect(() => {
    setItems([]);
    if (!active) return undefined;
    let live = true;
    repository.orderSummary(orderId).then((data) => { if (live) setItems(data?.items || []); }).catch(() => { if (live) setItems([]); });
    return () => { live = false; };
  }, [active, orderId]);
  if (!active || !items.length) return null;
  return <section className="panel" data-section="finance" aria-label={ar ? 'الأعمال الإضافية للطلب' : 'Additional works of this order'}>
    <h2>{ar ? 'الأعمال الإضافية' : 'Additional works'}</h2>
    <ul className="aw2-list">{items.map((item) => {
      const words = paymentWords(item);
      return <li key={item.requestNumber}>{item.requestNumber} · <span className={`aw2-badge ${statusTone(item.status)}`}>{awV2Status(item.status, lang)}</span> · {formatSar(item.grossTotal, lang)} ·{' '}
        <span className={`aw2-badge aw2-state-${words[2]}`}>{words[ar ? 0 : 1]}</span></li>;
    })}</ul></section>;
}
