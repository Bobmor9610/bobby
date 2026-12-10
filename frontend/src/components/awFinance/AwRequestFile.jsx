import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import repository from '../../repositories/awV2Repository';
import useAwStatus from '../../hooks/useAwStatus';
import { formatSar } from '../../utils/awMoneyText';
import { awV2Message, awV2Status } from '../../utils/awV2';
import { statusTone } from '../awV2/AwRequestDetail';
import {
  BuyerPanel, CancelPanel, ClosePanel, CompanyApprovalPanel, CorrectionPanel, CreditNotes, DeclinePanel, DirectTransferPanel, EvidenceLink,
  InvoicePanel, PricingPanel, ReviewPanel, creditNotesNeeded, invoiceEligible,
} from './AwRequestPanels';

const PRE_EXECUTION = ['pricing_pending', 'awaiting_customer_confirmation', 'awaiting_payment', 'awaiting_company_approval', 'ready_to_execute'];
const CREDIT_STATUSES = ['execution_approved', 'cancellation_pending_refund', 'canceled_refunded'];
const METHOD = { contractor_collected: ['حصّله الفني نقدًا أو بتحويل', 'Collected by the technician'], direct_transfer: ['تحويل مباشر من العميل', 'Direct transfer'] };
const RECEIPT_STATUS = { recorded: ['مسجّل', 'Recorded'], verified: ['مُتحقَّق منه', 'Verified'] };
const PAYER = { contractor: ['من عهدة المقاول', 'From the contractor'], company: ['من الشركة', 'From the company'] };
const REFUND_STATUS = { approved: ['معتمد', 'Approved'], executed_pending_verification: ['نُفّذ وبانتظار التحقق', 'Executed, pending verification'], executed: ['نُفّذ', 'Executed'] };
const PAYABLE_STATUS = { awaiting_funds: ['بانتظار وصول العهدة', 'Awaiting funds'], ready: ['جاهز للصرف', 'Ready'], in_batch: ['ضمن دفعة صرف', 'In a payout batch'],
  paid: ['مصروف', 'Paid'], canceled: ['ملغى', 'Canceled'] };
const SCOPE = { full: ['رد كامل', 'Full refund'], partial: ['رد جزئي', 'Partial refund'] };
const word = (map, key, ar) => (map[key] ? map[key][ar ? 0 : 1] : key);

export default function AwRequestFile({ requestId, lang, readOnly, basePath }) {
  const ar = lang === 'ar';
  const id = Number(requestId);
  const { awWrites, financeWrites } = useAwStatus();
  const [r, setR] = useState(null);
  const [loadError, setLoadError] = useState('');
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const [receiptError, setReceiptError] = useState('');
  const guard = useRef(false);
  const seq = useRef(0);

  // The latest load wins; a stale or post-unmount answer is ignored. A failed reload keeps the file on screen.
  const reload = useCallback(() => {
    seq.current += 1;
    const n = seq.current;
    return repository.getAccounting(id)
      .then((next) => { if (n === seq.current) { setR(next); setLoadError(''); } })
      .catch((e) => { if (n === seq.current) setLoadError(awV2Message(e, lang)); });
  }, [id, lang]);
  useEffect(() => { reload(); return () => { seq.current += 1; }; }, [reload]);

  if (!r) {
    return <div><p role={loadError ? 'alert' : 'status'} className={loadError ? 'form-error' : undefined}>{loadError || (ar ? 'جارٍ التحميل...' : 'Loading...')}</p>
      {loadError ? <button type="button" className="btn-light" onClick={reload}>{ar ? 'إعادة المحاولة' : 'Retry'}</button> : null}</div>;
  }
  const ctx = { r, lang, ar, reload, setMessage, setBusy, guard, busy, canAw: awWrites === true, canFin: financeWrites === true };
  const money = (value) => formatSar(value, lang);
  const unpriced = (l) => l.pricingKind === 'custom' && !l.customUnitPrice;
  const cell = (l, value) => (unpriced(l) ? (ar ? 'بانتظار التسعير' : 'Awaiting pricing') : money(value));
  const cancelRequested = Boolean(r.cancellationRequested || r.cancellationRequestedAt);
  const preExecution = PRE_EXECUTION.includes(r.status);
  const needed = !readOnly && CREDIT_STATUSES.includes(r.status) && r.externalInvoices.some((i) => i.kind === 'invoice') ? creditNotesNeeded(r) : [];
  const download = () => { setReceiptError(''); repository.downloadAccountingReceipt(r.id).catch((e) => setReceiptError(awV2Message(e, lang))); };
  const showWritesOff = !awWrites;

  return <div className="finance-grid">
    <article className="panel">
      <p><Link to={`${basePath}/requests`}>{ar ? 'العودة إلى الطلبات' : 'Back to requests'}</Link></p>
      <h2>{r.requestNumber} · <span className={`aw2-badge ${statusTone(r.status)}`} data-status={r.status}>{awV2Status(r.status, lang)}</span></h2>
      {r.customerAccount ? <p>{ar ? 'المشتري' : 'Buyer'}: {r.customerAccount.legalName}{r.customerAccount.branchName ? ` — ${r.customerAccount.branchName}` : ''}</p> : null}
      {cancelRequested ? <p className="aw2-badge aw2-state-warn" role="status">{ar ? 'طلب الفني الإلغاء' : 'Technician asked to cancel'}: {r.cancellationRequestReason}</p> : null}
      {showWritesOff && !readOnly ? <p className="aw2-hint" role="status">{ar ? 'الحفظ غير مفعّل حاليًا.' : 'Saving is not enabled right now.'}</p> : null}
      <table className="aw2-table"><caption className="sr-only">{ar ? 'بنود الطلب' : 'Request lines'}</caption><thead><tr>
        <th scope="col">{ar ? 'البند' : 'Item'}</th><th scope="col">{ar ? 'السعر الأصلي' : 'Original price'}</th>
        <th scope="col">{ar ? 'الخصم المطلوب' : 'Requested discount'}</th><th scope="col">{ar ? 'الخصم المعتمد' : 'Approved discount'}</th>
        <th scope="col">{ar ? 'الصافي' : 'Net'}</th><th scope="col">{ar ? 'الضريبة' : 'VAT'}</th><th scope="col">{ar ? 'الإجمالي' : 'Total'}</th>
        <th scope="col">{ar ? 'المطلوب / المنفذ / الملغى' : 'Ordered / executed / canceled'}</th></tr></thead>
      <tbody>{r.lines.map((l) => <tr key={l.id}><td>{l.labelAr}</td><td>{cell(l, l.listUnitPrice || l.customUnitPrice)}</td><td>{money(l.discountRequested)}</td>
        <td>{money(l.discountApproved)}</td><td>{cell(l, l.lineNet)}</td><td>{cell(l, l.lineVat)}</td><td>{cell(l, l.lineGross)}</td>
        <td>{l.orderedQuantity} / {l.executedQuantity || '—'} / {l.canceledQuantity}</td></tr>)}</tbody>
      <tfoot><tr><th scope="row" colSpan={6}>{ar ? 'المستحق' : 'Due'}</th>
        <td colSpan={2}>{money(r.grossTotal)}{r.finalGrossTotal ? ` · ${ar ? 'النهائي' : 'final'} ${money(r.finalGrossTotal)}` : ''}</td></tr></tfoot></table>

      <section className="finance-timeline" aria-label={ar ? 'السجل المالي' : 'Money timeline'}>
        {r.receipt ? <p>{ar ? 'تحصيل' : 'Receipt'}: {money(r.receipt.amount)} · {word(METHOD, r.receipt.method, ar)} · {word(RECEIPT_STATUS, r.receipt.status, ar)}
          {r.receipt.lateRecording ? ` · ${ar ? 'تسجيل متأخر' : 'late'}` : ''}{' '}
          <button type="button" className="btn-light" data-action="receipt" onClick={download}>{ar ? 'تنزيل الإيصال' : 'Download receipt'}</button>
          {receiptError ? <span role="alert" className="form-error"> {receiptError}</span> : null}</p> : null}
        {r.companyApproval ? <p>{ar ? 'موافقة الشركة' : 'Company approval'}: {r.companyApproval.representativeName} · {money(r.companyApproval.approvedGross)} · {r.companyApproval.reference}{' '}
          <EvidenceLink fileId={r.companyApproval.evidenceFileId} lang={lang} /></p> : null}
        {r.refunds.map((f) => <p key={f.id}>{word(SCOPE, f.scope, ar)}: <span className="finance-negative"><span className="sr-only">{ar ? 'مخصوم ' : 'minus '}</span>{money(f.amount)}</span>
          {' · '}{word(PAYER, f.payer, ar)} · {word(REFUND_STATUS, f.status, ar)}{' '}<EvidenceLink fileId={f.proofFileId} lang={lang} label={ar ? 'إثبات الرد' : 'Refund proof'} /></p>)}
        {r.externalInvoices.map((i) => <p key={i.id}>{i.kind === 'invoice' ? (ar ? 'فاتورة خارجية' : 'External invoice') : (ar ? 'إشعار دائن خارجي' : 'External credit note')} {i.number}: {money(i.grossAmount)}
          {i.due ? ` · ${ar ? 'المتبقي' : 'due'} ${money(i.due)}` : ''}</p>)}
        {r.payable ? <p>{ar ? 'مستحق المقاول (صافي بدون ضريبة)' : 'Contractor payable (net of VAT)'}: {money(r.payable.amount)} · {word(PAYABLE_STATUS, r.payable.status, ar)}</p> : null}
      </section>
    </article>

    {!readOnly && r.status === 'pricing_pending' ? <PricingPanel ctx={ctx} /> : null}
    {!readOnly && r.buyerKind === 'company' && !r.customerAccount && ['pricing_pending', 'awaiting_customer_confirmation', 'awaiting_company_approval'].includes(r.status)
      ? <BuyerPanel ctx={ctx} /> : null}
    {!readOnly && r.status === 'awaiting_company_approval' && r.customerAccount ? <CompanyApprovalPanel ctx={ctx} /> : null}
    {!readOnly && r.status === 'awaiting_payment' && r.buyerKind === 'individual' ? <DirectTransferPanel ctx={ctx} /> : null}
    {!readOnly && r.status === 'execution_reported' ? <ReviewPanel ctx={ctx} /> : null}
    {!readOnly && invoiceEligible(r) ? <InvoicePanel ctx={ctx} /> : null}
    {needed.length ? <CreditNotes ctx={ctx} needed={needed} /> : null}
    {!readOnly && r.status === 'execution_approved' && r.buyerKind === 'company' && r.externalInvoices.some((i) => i.kind === 'invoice') ? <CorrectionPanel ctx={ctx} /> : null}
    {!readOnly && r.status === 'execution_approved' ? <ClosePanel ctx={ctx} /> : null}
    {!readOnly && r.status === 'ready_to_execute' && cancelRequested ? <DeclinePanel ctx={ctx} /> : null}
    {preExecution ? <CancelPanel ctx={ctx} highlighted={cancelRequested} /> : null}
    {message || loadError ? <p role="alert" className="form-error">{message || loadError}</p> : null}
  </div>;
}
