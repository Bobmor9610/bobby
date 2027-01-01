import React, { useCallback, useEffect, useRef, useState } from 'react';
import repository from '../../repositories/awV2Repository';
import AwRequestDetail from '../awV2/AwRequestDetail';
import { awV2Message } from '../../utils/awV2';
import { isQuotePaid, quoteRequestOf } from '../../utils/paidQuote';

// The technician's view of a customer-paid order: its payment state, the quote request with the existing cash
// collection step, and extras as an increase on that request (a new root request is refused by the server).
export default function TechnicianPaidOrderCard({ order, lang, onPaymentChanged, onAddIncrease }) {
  const ar = lang === 'ar';
  const t = (arabic, english) => (ar ? arabic : english);
  const [context, setContext] = useState(null);
  const [error, setError] = useState('');
  const seq = useRef(0);

  const load = useCallback(() => {
    seq.current += 1;
    const n = seq.current;
    setError('');
    return repository.quoteContext(order.id).then(
      (value) => { if (n === seq.current) setContext(value); },
      (cause) => { if (n === seq.current) setError(awV2Message(cause, lang)); },
    );
  }, [order.id, lang]);
  useEffect(() => { load(); return () => { seq.current += 1; }; }, [load]);

  const quote = quoteRequestOf(context);
  const paid = isQuotePaid(quote);
  const onStatus = (status) => {
    if (status !== quote?.status) { load(); onPaymentChanged(); }
  };
  const note = !paid ? t('تُضاف الأعمال الإضافية كزيادة بعد دفع الطلب.', 'Extra work is added as an increase once the order is paid.')
    : quote.status === 'closed' ? t('أُغلق طلب الدفع؛ لا يمكن إضافة زيادة عليه.', 'The payment request is closed; no increase can be added.') : '';

  return <article className="detail-card">
    <div className="task-detail-head compact"><div>
      <h4>{t('تركيب مدفوع', 'Customer-paid installation')}</h4>
      {context && !paid ? <p><span className="aw2-badge aw2-state-warn">{t('بانتظار الدفع', 'Awaiting payment')}</span></p> : null}
    </div></div>
    {!context && !error ? <p role="status">{t('جارٍ التحميل...', 'Loading...')}</p> : null}
    {error ? <><p role="alert" className="form-error">{error}</p>
      <button type="button" className="btn-light" onClick={load}>{t('إعادة المحاولة', 'Retry')}</button></> : null}
    {context && !quote ? <p className="muted">{t('لم يُرسل المكتب طلب الدفع بعد.', 'The office has not sent the payment request yet.')}</p> : null}
    {quote ? <AwRequestDetail key={quote.id} requestId={quote.id} lang={lang} onStatus={onStatus} /> : null}
    {context && note ? <p className="muted">{note}</p> : null}
    {context && !note && ['in_transit', 'completed'].includes(String(order.status || '').trim()) ? (
      <button type="button" className="btn-secondary" onClick={onAddIncrease}>{t('إضافة زيادة على الطلب المدفوع', 'Add an increase on the paid request')}</button>
    ) : null}
  </article>;
}
