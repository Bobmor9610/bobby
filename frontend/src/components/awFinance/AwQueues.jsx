import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import repository from '../../repositories/awV2Repository';
import { formatSar } from '../../utils/awMoneyText';
import { awV2Message, awV2Status } from '../../utils/awV2';
import { statusTone } from '../awV2/AwRequestDetail';

export const QUEUES = Object.freeze([
  ['pricing', 'قرارات التسعير', 'Pricing decisions'], ['buyer', 'تحديد المشتري', 'Buyer to assign'],
  ['company_approval', 'موافقات الشركات', 'Company approvals'], ['execution_review', 'مراجعة التنفيذ', 'Execution review'],
  ['cancellations', 'طلبات الإلغاء', 'Cancellation requests'], ['refunds', 'الردود', 'Refunds'],
  ['awaiting_external_invoice', 'بانتظار فاتورة خارجية', 'Awaiting external invoice'], ['ready_to_close', 'جاهز للإغلاق', 'Ready to close'],
  ['late_collections', 'تحصيل مسجّل متأخرًا', 'Late recordings'], ['all', 'الكل', 'All'],
]);

export default function AwQueues({ lang, basePath }) {
  const ar = lang === 'ar';
  const [queue, setQueue] = useState('pricing');
  const [counts, setCounts] = useState({});
  const [rows, setRows] = useState([]);
  const [cursor, setCursor] = useState(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const seq = useRef(0);
  const tabs = useRef({});

  const refreshCounts = useCallback(() => repository.counts().then((c) => setCounts(c || {})).catch(() => setCounts({})), []);

  // Only the latest request of the current queue may apply; an older answer (other tab, older page) is dropped.
  const load = useCallback(async (name, next) => {
    seq.current += 1;
    const n = seq.current;
    setLoading(true);
    try {
      const page = await repository.listAccounting(name, next);
      if (n !== seq.current) return;
      setRows((old) => (next ? [...old, ...(page?.items || [])] : (page?.items || [])));
      setCursor(page?.nextCursor || null);
      setError('');
    } catch (e) {
      if (n === seq.current) setError(awV2Message(e, lang));
    } finally {
      if (n === seq.current) setLoading(false);
    }
  }, [lang]);
  useEffect(() => { setRows([]); setCursor(null); refreshCounts(); load(queue, null); return () => { seq.current += 1; }; }, [queue, load, refreshCounts]);

  const onKeyDown = (event, index) => {
    const step = { ArrowRight: ar ? -1 : 1, ArrowLeft: ar ? 1 : -1 }[event.key];
    let target = index;
    if (step) target = (index + step + QUEUES.length) % QUEUES.length;
    else if (event.key === 'Home') target = 0;
    else if (event.key === 'End') target = QUEUES.length - 1;
    else return;
    event.preventDefault();
    setQueue(QUEUES[target][0]);
    tabs.current[QUEUES[target][0]]?.focus();
  };

  return <article className="panel">
    <div className="finance-tabs" role="tablist" aria-label={ar ? 'طوابير المحاسبة' : 'Accounting queues'}>
      {QUEUES.map(([key, arLabel, enLabel], index) => <button key={key} type="button" role="tab" data-queue={key} id={`aw-queue-tab-${key}`}
        ref={(el) => { tabs.current[key] = el; }} className="btn-light" aria-selected={queue === key} aria-controls="aw-queue-panel"
        tabIndex={queue === key ? 0 : -1} onClick={() => setQueue(key)} onKeyDown={(e) => onKeyDown(e, index)}>
        {ar ? arLabel : enLabel}
        {counts[key] !== undefined ? <span className="finance-count"> {counts[key]}</span> : null}</button>)}
    </div>
    <div role="tabpanel" id="aw-queue-panel" aria-labelledby={`aw-queue-tab-${queue}`} aria-busy={loading}>
      {error ? <p role="alert" className="form-error">{error}</p> : null}
      <table className="aw2-table"><thead><tr>
        <th scope="col">{ar ? 'الطلب' : 'Request'}</th><th scope="col">{ar ? 'الحالة' : 'Status'}</th>
        <th scope="col">{ar ? 'المستحق' : 'Due'}</th><th scope="col">{ar ? 'النهائي' : 'Final'}</th>
        <th scope="col"><span className="sr-only">{ar ? 'فتح' : 'Open'}</span></th></tr></thead>
      <tbody>{rows.map((row) => <tr key={row.id}>
        <td>{row.requestNumber}
          {row.orderSourceCode === 'customer_paid' ? <span className="aw2-badge aw2-state-info"> {ar ? 'تركيب مدفوع' : 'Paid installation'}</span> : null}
          {row.lateRecording ? <span className="aw2-badge aw2-state-warn"> {ar ? 'تسجيل متأخر' : 'Late'}</span> : null}
          {row.cancellationRequested ? <span className="aw2-badge aw2-state-warn"> {ar ? 'طلب إلغاء' : 'Cancel requested'}</span> : null}</td>
        <td><span className={`aw2-badge ${statusTone(row.status)}`}>{awV2Status(row.status, lang)}</span></td>
        <td>{formatSar(row.grossTotal, lang)}</td><td>{row.finalGrossTotal ? formatSar(row.finalGrossTotal, lang) : '—'}</td>
        <td><Link className="btn-primary" to={`${basePath}/requests/${row.id}`}>{ar ? 'فتح' : 'Open'}</Link></td></tr>)}</tbody></table>
      {!rows.length && !error && !loading ? <p>{ar ? 'لا توجد طلبات في هذا الطابور.' : 'Nothing in this queue.'}</p> : null}
      {cursor ? <button type="button" className="btn-light" data-action="more" disabled={loading} onClick={() => load(queue, cursor)}>
        {ar ? 'تحميل المزيد' : 'Load more'}</button> : null}
    </div>
  </article>;
}
