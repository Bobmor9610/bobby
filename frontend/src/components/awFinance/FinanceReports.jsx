import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import finance from '../../repositories/financeRepository';
import repository from '../../repositories/awV2Repository';
import { formatSar } from '../../utils/awMoneyText';
import { awV2Message, awV2Status } from '../../utils/awV2';
import { statusTone } from '../awV2/AwRequestDetail';
import { PURPOSES } from './bankLineRules';
import { riyadhDate } from '../../utils/riyadhDate';
import { PAYER, REFUND_STATUS, word } from './settlementShared';

// Reconciliation sections (fin_read_reconciliation): each is { count, total?, items[<=100] }.
const MONEY = 'money';
const DATE = 'date';
const SECTIONS = [
  ['unverifiedReceipts', 'تحصيلات لم يُتحقق منها', 'Unverified receipts', [['requestNumber', 'الطلب', 'Request'], ['amount', 'المبلغ', 'Amount', MONEY], ['receivedAt', 'تاريخ الاستلام', 'Received', DATE]]],
  ['lateRecordings', 'تسجيلات متأخرة', 'Late recordings', [['requestNumber', 'الطلب', 'Request'], ['amount', 'المبلغ', 'Amount', MONEY], ['receivedAt', 'تاريخ الاستلام', 'Received', DATE], ['recordedAt', 'تاريخ التسجيل', 'Recorded', DATE]]],
  ['pendingRemittances', 'عهد بانتظار التوريد', 'Pending remittances', [['requestNumber', 'الطلب', 'Request'], ['custodyBalance', 'رصيد العهدة', 'Custody balance', MONEY]]],
  ['unallocatedBankIn', 'تحويلات غير مخصصة', 'Unallocated transfers', [['bankReference', 'مرجع الحوالة', 'Bank reference'], ['purpose', 'الغرض', 'Purpose', 'purpose'], ['available', 'المتاح', 'Available', MONEY]]],
  ['approvedRefundsNotExecuted', 'ردود معتمدة لم تُنفذ', 'Approved refunds not executed', [['refundId', 'رقم الرد', 'Refund'], ['amount', 'المبلغ', 'Amount', MONEY], ['status', 'الحالة', 'Status', 'refund'], ['payer', 'الدافع', 'Payer', 'payer']]],
  ['awaitingExternalInvoice', 'بانتظار فاتورة خارجية', 'Awaiting external invoice', [['requestNumber', 'الطلب', 'Request'], ['status', 'الحالة', 'Status', 'status']]],
  ['readyToClose', 'جاهز للإغلاق', 'Ready to close', [['requestNumber', 'الطلب', 'Request'], ['status', 'الحالة', 'Status', 'status']]],
  ['payablesReady', 'مستحقات جاهزة للصرف', 'Payables ready', [['payableId', 'رقم المستحق', 'Payable'], ['amount', 'المبلغ', 'Amount', MONEY]]],
  ['openReceivables', 'ذمم مفتوحة على المقاولين', 'Open contractor receivables', [['receivableId', 'رقم الذمة', 'Receivable'], ['amount', 'المبلغ', 'Amount', MONEY], ['remaining', 'المتبقي', 'Remaining', MONEY]]],
];
const CAP = 100;

// Integrity checks (fin_read_invariants): each key is a list of ids, at most 100 of them.
const KIND_WORD = { bank_transaction: ['حوالة بنكية', 'Bank transfer'], credit_note: ['إشعار دائن', 'Credit note'] };
const CHECKS = [
  ['custodyNegative', 'عهدة سالبة على طلبات (أرقام الطلبات)', 'Negative custody (request ids)'],
  ['allocationsExceedSource', 'تخصيصات تتجاوز المتاح من مصدرها', 'Allocations above their source'],
  ['allocationsExceedInvoice', 'تخصيصات تتجاوز مبلغ الفاتورة الخارجية (أرقام الفواتير)', 'Allocations above the invoice (invoice ids)'],
  ['refundsExceedPaid', 'ردود تتجاوز المبلغ المحصّل (أرقام الإيصالات)', 'Refunds above the amount collected (receipt ids)'],
  ['payableAboveBasis', 'مستحقات مقاولين تتجاوز أساس احتسابها (أرقام المستحقات)', 'Payables above their basis (payable ids)'],
  ['closedWithoutReferences', 'طلبات مغلقة مراجعها لا تتطابق (أرقام الطلبات)', 'Closed requests whose references do not match (request ids)'],
];

function cell(value, kind, lang) {
  const ar = lang === 'ar';
  if (value === null || value === undefined || value === '') return '—';
  if (kind === MONEY) return formatSar(value, lang);
  if (kind === DATE) return riyadhDate(value) || '—';
  if (kind === 'purpose') return word(PURPOSES, value, ar);
  if (kind === 'refund') return word(REFUND_STATUS, value, ar);
  if (kind === 'payer') return word(PAYER, value, ar);
  if (kind === 'status') return awV2Status(value, lang);
  return String(value);
}

function Section({ spec, data, lang, basePath }) {
  const [key, arLabel, enLabel, columns] = spec;
  const ar = lang === 'ar';
  const items = data?.items || [];
  const count = Number.isSafeInteger(data?.count) ? data.count : 0;
  return <details data-section-key={key}>
    <summary>{ar ? arLabel : enLabel}: <span className="finance-count">{count}</span>{data?.total ? <> · <span className="aw2-amount">{formatSar(data.total, lang)}</span></> : null}</summary>
    {items.length ? <table className="aw2-table"><thead><tr>{columns.map(([field, a, e]) => <th key={field} scope="col">{ar ? a : e}</th>)}</tr></thead>
      <tbody>{items.map((item, index) => <tr key={`${key}-${index}`}>{columns.map(([field, , , kind], position) => <td key={field}>
        {field === 'requestNumber' && item.requestId && basePath ? <Link to={`${basePath}/requests/${item.requestId}`}>{cell(item[field], kind, lang)}</Link> : cell(item[field], kind, lang)}</td>)}</tr>)}</tbody></table> : null}
    {count > items.length ? <p className="aw2-hint">{ar ? `يُعرض أول ${items.length} من ${count}. نزّل ملف Excel للقائمة الكاملة.` : `Showing the first ${items.length} of ${count}. Download the Excel file for the full list.`}</p> : null}
  </details>;
}

function Invariants({ state, lang }) {
  const ar = lang === 'ar';
  if (state.status === 'loading') return <p role="status" data-hint="invariants-status">{ar ? 'جارٍ الفحص...' : 'Checking...'}</p>;
  if (state.status === 'failed') return <p className="aw2-badge aw2-state-warn" role="alert" data-hint="invariants-status">{ar ? 'تعذّر الفحص: ' : 'Check unavailable: '}{state.error}</p>;
  const data = state.data || {};
  const failing = CHECKS.filter(([key]) => Array.isArray(data[key]) && data[key].length);
  // Only an explicit ok with no failing list is «سليم»; anything else is a defect.
  const healthy = data.ok === true && failing.length === 0;
  return <>
    <p className={`aw2-badge aw2-state-${healthy ? 'ok' : 'bad'}`} data-hint="invariants-status">{healthy ? (ar ? 'سليم' : 'Healthy') : (ar ? 'يوجد خلل' : 'A defect was found')}</p>
    {failing.length ? <ul data-hint="invariants-failures">{failing.map(([key, arLabel, enLabel]) => <li key={key}><strong>{ar ? arLabel : enLabel}</strong> ({data[key].length >= CAP ? (ar ? `${CAP} فأكثر` : `${CAP} or more`) : data[key].length}): {' '}
      {data[key].map((entry) => (entry && typeof entry === 'object' ? `${word(KIND_WORD, entry.kind, ar)} ${entry.id}` : String(entry))).join('، ')}</li>)}</ul> : null}
  </>;
}

export default function FinanceReports({ lang, basePath }) {
  const ar = lang === 'ar';
  const t = (a, e) => (ar ? a : e);
  const [recon, setRecon] = useState({ status: 'loading', data: null, error: '' });
  const [inv, setInv] = useState({ status: 'loading', data: null, error: '' });
  const [rows, setRows] = useState([]);
  const [cursor, setCursor] = useState(null);
  const [listState, setListState] = useState({ loading: true, error: '' });
  const [busy, setBusy] = useState({});
  const [downloadError, setDownloadError] = useState('');
  const busyRef = useRef({});
  const seq = useRef(0);
  const listSeq = useRef(0);

  const loadReports = useCallback(() => {
    seq.current += 1;
    const n = seq.current;
    setRecon((old) => ({ ...old, status: 'loading' })); setInv((old) => ({ ...old, status: 'loading' }));
    finance.report('reconciliation').then((data) => { if (n === seq.current) setRecon({ status: 'ready', data, error: '' }); })
      .catch((e) => { if (n === seq.current) setRecon({ status: 'failed', data: null, error: awV2Message(e, lang) }); });
    finance.report('invariants').then((data) => { if (n === seq.current) setInv({ status: 'ready', data, error: '' }); })
      .catch((e) => { if (n === seq.current) setInv({ status: 'failed', data: null, error: awV2Message(e, lang) }); });
  }, [lang]);
  const loadList = useCallback((next) => {
    listSeq.current += 1;
    const n = listSeq.current;
    setListState({ loading: true, error: '' });
    return repository.listAccounting('awaiting_external_invoice', next).then((page) => {
      if (n !== listSeq.current) return;
      setRows((old) => (next ? [...old, ...(page?.items || [])] : (page?.items || []))); setCursor(page?.nextCursor || null); setListState({ loading: false, error: '' });
    }).catch((e) => { if (n === listSeq.current) setListState({ loading: false, error: awV2Message(e, lang) }); });
  }, [lang]);
  useEffect(() => { loadReports(); loadList(null); return () => { seq.current += 1; listSeq.current += 1; }; }, [loadReports, loadList]);

  const download = (name) => {
    if (busyRef.current[name]) return Promise.resolve();
    busyRef.current = { ...busyRef.current, [name]: true }; setBusy(busyRef.current); setDownloadError('');
    return finance.downloadReport(name).catch((e) => setDownloadError(awV2Message(e, lang))).finally(() => {
      busyRef.current = { ...busyRef.current, [name]: false }; setBusy(busyRef.current);
    });
  };
  const downloadButton = (name, label) => <button type="button" className="btn-light" data-download={name} disabled={Boolean(busy[name])} aria-busy={busy[name] ? 'true' : undefined}
    onClick={() => download(name)}>{busy[name] ? t('جارٍ التنزيل...', 'Downloading...') : label}</button>;

  return <div className="finance-grid">
    <article className="panel"><h2>{t('المطابقة اليومية', 'Daily reconciliation')}</h2>
      {recon.status === 'loading' && !recon.data ? <p role="status">{t('جارٍ التحميل...', 'Loading...')}</p> : null}
      {recon.status === 'failed' ? <p role="alert" className="form-error">{recon.error}</p> : null}
      {recon.data ? SECTIONS.map((spec) => <Section key={spec[0]} spec={spec} data={recon.data[spec[0]]} lang={lang} basePath={basePath} />) : null}
      <div className="aw2-actions">
        <button type="button" className="btn-light" data-action="reports-refresh" onClick={() => { loadReports(); loadList(null); }}>{t('تحديث', 'Refresh')}</button>
        {downloadButton('reconciliation', t('تنزيل المطابقة (Excel)', 'Download reconciliation (Excel)'))}
      </div></article>
    <article className="panel"><h2>{t('فحوص السلامة', 'Integrity checks')}</h2>
      <Invariants state={inv} lang={lang} />
      <div className="aw2-actions">{downloadButton('invariants', t('تنزيل الفحوص (Excel)', 'Download checks (Excel)'))}</div></article>
    <article className="panel" data-list="awaiting"><h2>{t('بانتظار فاتورة خارجية', 'Awaiting external invoice')}</h2>
      {listState.error ? <p role="alert" className="form-error">{listState.error}</p> : null}
      <table className="aw2-table"><thead><tr><th scope="col">{t('الطلب', 'Request')}</th><th scope="col">{t('الحالة', 'Status')}</th><th scope="col">{t('الإجمالي', 'Total')}</th></tr></thead>
        <tbody>{rows.map((row) => <tr key={row.id}>
          <td>{basePath ? <Link to={`${basePath}/requests/${row.id}`}>{row.requestNumber}</Link> : row.requestNumber}</td>
          <td><span className={`aw2-badge ${statusTone(row.status)}`}>{awV2Status(row.status, lang)}</span></td>
          <td>{formatSar(row.finalGrossTotal || row.grossTotal, lang)}</td></tr>)}</tbody></table>
      {!rows.length && !listState.loading && !listState.error ? <p className="aw2-hint">{t('لا توجد طلبات بانتظار فاتورة خارجية.', 'No requests are awaiting an external invoice.')}</p> : null}
      <div className="aw2-actions">
        {cursor ? <button type="button" className="btn-light" data-action="awaiting-more" disabled={listState.loading} onClick={() => loadList(cursor)}>{t('تحميل المزيد', 'Load more')}</button> : null}
        {downloadButton('awaiting-external-invoice', t('تنزيل القائمة (Excel)', 'Download the list (Excel)'))}</div></article>
    {downloadError ? <p role="alert" className="form-error">{downloadError}</p> : null}
  </div>;
}
