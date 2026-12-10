import React, { useEffect, useRef, useState } from 'react';
import repository from '../../repositories/awV2Repository';
import financeRepository from '../../repositories/financeRepository';
import {
  formatSar, fromHalalas, isMoneyText, isQuantityText, normalizeDecimalInput, normalizeMoneyInput, sumMoneyText, toHalalas, toHundredths,
} from '../../utils/awMoneyText';
import { AW_WRITES_OFF_TEXT, awV2Message } from '../../utils/awV2';
import useAwCommand from '../awV2/useAwCommand';

export const todayRiyadh = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Riyadh' }).format(new Date());

// One command hook per panel; they share the screen's in-flight guard, message and busy state (see AwRequestFile).
function usePanel(ctx) {
  const { lang, reload, setMessage, setBusy, guard } = ctx;
  return useAwCommand({ lang, onApplied: reload, onCurrent: reload, onReload: reload, onMessage: setMessage, onBusy: setBusy, guard });
}

function Panel({ title, ctx, writable = true, children, tone }) {
  return <article className={`panel${tone ? ` ${tone}` : ''}`}><h3>{title}</h3>
    {!writable ? <p className="aw2-hint" role="status">{AW_WRITES_OFF_TEXT[ctx.ar ? 0 : 1]}</p> : null}
    {children}</article>;
}

// Opens an evidence file in a new tab through a blob URL; the URL is revoked when the link goes away.
export function EvidenceLink({ fileId, lang, label }) {
  const ar = lang === 'ar';
  const url = useRef(null);
  const mounted = useRef(true);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; if (url.current) URL.revokeObjectURL(url.current); }; }, []);
  if (!fileId) return null;
  const open = async () => {
    setBusy(true); setError('');
    try {
      const next = await financeRepository.fileUrl(fileId);
      if (!mounted.current) { URL.revokeObjectURL(next); return; }
      if (url.current) URL.revokeObjectURL(url.current);
      url.current = next;
      window.open(next, '_blank', 'noopener');
    } catch (e) { if (mounted.current) setError(awV2Message(e, lang)); } finally { if (mounted.current) setBusy(false); }
  };
  return <span><button type="button" className="btn-light" data-action="evidence" disabled={busy} onClick={open}>{label || (ar ? 'عرض المرفق' : 'View attachment')}</button>
    {error ? <span role="alert" className="form-error"> {error}</span> : null}</span>;
}

export function PricingPanel({ ctx }) {
  const { r, ar, lang, canAw, busy } = ctx;
  const cmd = usePanel(ctx);
  const [decisions, setDecisions] = useState({});
  const [prices, setPrices] = useState({});
  const [note, setNote] = useState('');
  const pending = r.lines.filter((l) => l.discountStatus === 'pending' || (l.pricingKind === 'custom' && !l.customUnitPrice));
  const priceOf = (l) => normalizeMoneyInput(prices[l.id] || '');
  const complete = pending.length > 0 && pending.every((l) => (l.pricingKind === 'custom' ? isMoneyText(priceOf(l)) : Boolean(decisions[l.id])));
  const save = () => cmd.run(() => ({
    expectedVersion: r.version,
    lines: pending.map((l) => (l.pricingKind === 'custom' ? { lineId: l.id, customUnitPrice: priceOf(l) } : { lineId: l.id, discount: decisions[l.id] })),
    note: note.trim(),
  }), (body, key) => repository.decidePricing(r.id, body, key));
  return <Panel title={ar ? 'قرار التسعير' : 'Pricing decision'} ctx={ctx} writable={canAw}>
    {pending.map((l) => (l.pricingKind === 'custom'
      ? <label key={l.id}>{l.labelAr} — {ar ? 'سعر الوحدة قبل الضريبة (ر.س)' : 'Unit price excl. VAT (SAR)'}
        <input name={`price-${l.id}`} inputMode="decimal" placeholder="0.00" value={prices[l.id] || ''}
          onChange={(e) => { cmd.touch(); setPrices((p) => ({ ...p, [l.id]: e.target.value })); }} /></label>
      : <fieldset key={l.id}><legend>{l.labelAr}: {ar ? 'خصم' : 'discount'} <span className="aw2-amount">{formatSar(l.discountRequested, lang)}</span> — {l.discountReason}</legend>
        {['approve', 'reject'].map((v) => <label key={v}><input type="radio" name={`discount-${l.id}`} value={v} checked={decisions[l.id] === v}
          onChange={() => { cmd.touch(); setDecisions((d) => ({ ...d, [l.id]: v })); }} />
          {v === 'approve' ? (ar ? 'موافقة' : 'Approve') : (ar ? 'رفض' : 'Reject')}</label>)}</fieldset>))}
    <label>{ar ? 'ملاحظة' : 'Note'}<textarea value={note} maxLength={1000} onChange={(e) => { cmd.touch(); setNote(e.target.value); }} /></label>
    <button type="button" className="btn-primary" data-action="decide" disabled={busy || !canAw || !complete} onClick={save}>{ar ? 'حفظ القرار' : 'Save decision'}</button>
  </Panel>;
}

export function BuyerPanel({ ctx }) {
  const { r, ar, canAw, busy } = ctx;
  const cmd = usePanel(ctx);
  const [q, setQ] = useState('');
  const [accounts, setAccounts] = useState([]);
  const [cursor, setCursor] = useState(null);
  const [loadError, setLoadError] = useState('');
  const [choice, setChoice] = useState({ accountId: '', branchId: '' });
  const seq = useRef(0);
  const fetchPage = (term, next) => {
    seq.current += 1;
    const n = seq.current;
    return financeRepository.customers(term, next).then((d) => {
      if (n !== seq.current) return;
      const usable = (d?.items || []).filter((a) => a.kind === 'company' && (!a.status || a.status === 'active'));
      setAccounts((old) => (next ? [...old, ...usable] : usable)); setCursor(d?.nextCursor || null); setLoadError('');
    }).catch((e) => { if (n === seq.current) { if (!next) setAccounts([]); setLoadError(awV2Message(e, ctx.lang)); } });
  };
  useEffect(() => { const t = setTimeout(() => fetchPage(q, null), 250); return () => { clearTimeout(t); seq.current += 1; };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [q]);
  const branches = (accounts.find((a) => String(a.id) === choice.accountId)?.branches || []).filter((b) => !b.status || b.status === 'active');
  const save = () => cmd.run(() => ({ expectedVersion: r.version, customerAccountId: Number(choice.accountId),
    ...(choice.branchId ? { branchId: Number(choice.branchId) } : {}) }), (body, key) => repository.assignBuyer(r.id, body, key));
  return <Panel title={ar ? 'المشتري (الكيان القانوني)' : 'Buyer (legal entity)'} ctx={ctx} writable={canAw}>
    <label>{ar ? 'بحث بالاسم أو الرقم الضريبي' : 'Search name or VAT number'}<input value={q} onChange={(e) => setQ(e.target.value)} /></label>
    <label>{ar ? 'حساب الشركة' : 'Company account'}<select value={choice.accountId}
      onChange={(e) => { cmd.touch(); setChoice({ accountId: e.target.value, branchId: '' }); }}>
      <option value="">—</option>{accounts.map((a) => <option key={a.id} value={a.id}>{a.legalName}</option>)}</select></label>
    {cursor ? <button type="button" className="btn-light" onClick={() => fetchPage(q, cursor)}>{ar ? 'تحميل المزيد من الحسابات' : 'Load more accounts'}</button> : null}
    <label>{ar ? 'الفرع' : 'Branch'}<select value={choice.branchId} onChange={(e) => { cmd.touch(); setChoice((c) => ({ ...c, branchId: e.target.value })); }}>
      <option value="">{ar ? 'بدون فرع' : 'No branch'}</option>{branches.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}</select></label>
    {loadError ? <p role="alert" className="form-error">{loadError}</p> : null}
    <button type="button" className="btn-primary" data-action="buyer" disabled={busy || !canAw || !choice.accountId} onClick={save}>{ar ? 'تعيين المشتري' : 'Assign buyer'}</button>
  </Panel>;
}

export function CompanyApprovalPanel({ ctx }) {
  const { r, ar, canAw, canFin, busy } = ctx;
  const cmd = usePanel(ctx);
  const [v, setV] = useState({ representativeName: '', approvedGross: r.grossTotal, reference: '' });
  const [file, setFile] = useState(null);
  const gross = normalizeMoneyInput(v.approvedGross);
  const set = (field) => (e) => { cmd.touch(); setV((x) => ({ ...x, [field]: e.target.value })); };
  const writable = canAw && (!file || canFin);
  const submit = () => cmd.run(() => ({ expectedVersion: r.version, representativeName: v.representativeName.trim(), approvedGross: gross,
    reference: v.reference.trim() }), async (body, key) => {
    const evidence = file ? await financeRepository.uploadEvidence('company_approval', file, key) : null;
    return repository.companyApproval(r.id, { ...body, ...(evidence ? { evidenceFileId: evidence.id } : {}) }, key);
  });
  return <Panel title={ar ? 'موافقة ممثل الشركة' : 'Company representative approval'} ctx={ctx} writable={writable}>
    <label>{ar ? 'اسم الممثل' : 'Representative'}<input value={v.representativeName} onChange={set('representativeName')} /></label>
    <label>{ar ? 'المبلغ الموافق عليه شامل الضريبة (ر.س)' : 'Approved gross (SAR)'}<input inputMode="decimal" value={v.approvedGross} onChange={set('approvedGross')} /></label>
    <label>{ar ? 'المرجع (أمر شراء أو رسالة)' : 'Reference (PO or message)'}<input value={v.reference} onChange={set('reference')} /></label>
    <label>{ar ? 'مرفق الموافقة (اختياري)' : 'Approval attachment (optional)'}<input type="file" accept="image/jpeg,image/png,image/webp,application/pdf"
      onChange={(e) => { cmd.touch(); setFile(e.target.files?.[0] || null); }} /></label>
    <button type="button" className="btn-primary" data-action="company-approval" disabled={busy || !writable || !v.representativeName.trim() || !v.reference.trim() || !isMoneyText(gross)}
      onClick={submit}>{ar ? 'تأكيد الموافقة' : 'Confirm approval'}</button>
  </Panel>;
}

export function DirectTransferPanel({ ctx }) {
  const { r, ar, lang, canAw, busy } = ctx;
  const cmd = usePanel(ctx);
  const [lines, setLines] = useState([]);
  const [cursor, setCursor] = useState(null);
  const [loadError, setLoadError] = useState('');
  const [bankId, setBankId] = useState('');
  const [receivedDate, setReceivedDate] = useState('');
  const [receivedTime, setReceivedTime] = useState('');
  const seq = useRef(0);
  const fetchPage = (next) => {
    seq.current += 1;
    const n = seq.current;
    return financeRepository.bankList({ purpose: 'customer_receipt', open: '1', cursor: next })
      .then((d) => {
        if (n !== seq.current) return;
        const exact = (d?.items || []).filter((t) => (!t.direction || t.direction === 'in') && t.amount === r.grossTotal && t.available === r.grossTotal);
        setLines((old) => (next ? [...old, ...exact] : exact)); setCursor(d?.nextCursor || null); setLoadError('');
      }).catch((e) => { if (n !== seq.current) return; if (!next) setLines([]); setLoadError(awV2Message(e, lang)); });
  };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { fetchPage(null); return () => { seq.current += 1; }; }, [r.grossTotal]);
  const pick = (e) => {
    cmd.touch(); setBankId(e.target.value);
    const line = lines.find((t) => String(t.id) === e.target.value);
    setReceivedDate(line?.valueDate ? String(line.valueDate).slice(0, 10) : ''); setReceivedTime('');
  };
  const submit = () => cmd.run(() => ({ expectedVersion: r.version, bankTransactionId: Number(bankId),
    receivedAt: new Date(`${receivedDate}T${receivedTime}:00+03:00`).toISOString() }), (body, key) => repository.directTransfer(r.id, body, key));
  return <Panel title={ar ? 'تحويل مباشر من العميل' : 'Direct transfer from the customer'} ctx={ctx} writable={canAw}>
    <p>{ar ? 'المطلوب تحويل بمبلغ' : 'Looking for a transfer of exactly'} <span className="aw2-amount">{formatSar(r.grossTotal, lang)}</span>{ar ? ' بالضبط.' : '.'}</p>
    <label>{ar ? 'حركة بنكية واردة' : 'Incoming bank line'}<select value={bankId} onChange={pick}>
      <option value="">—</option>{lines.map((t) => <option key={t.id} value={t.id}>{t.bankReference} · {t.valueDate} · {t.amount} {ar ? 'ر.س' : 'SAR'}</option>)}</select></label>
    {!lines.length && !loadError ? <p role="status">{ar ? 'لا توجد حركة واردة مفتوحة بهذا المبلغ في الصفحات المحمّلة.' : 'No open incoming line with this amount in the loaded pages.'}</p> : null}
    {cursor ? <button type="button" className="btn-light" onClick={() => fetchPage(cursor)}>{ar ? 'تحميل المزيد من الحركات' : 'Load more lines'}</button> : null}
    {loadError ? <p role="alert" className="form-error">{loadError}</p> : null}
    <label>{ar ? 'تاريخ وصول المبلغ (من الحركة البنكية)' : 'Received date (from the bank line)'}<input type="date" value={receivedDate} min={receivedDate} max={receivedDate} readOnly /></label>
    <label>{ar ? 'وقت وصول المبلغ' : 'Received time'}<input type="time" required value={receivedTime} onChange={(e) => { cmd.touch(); setReceivedTime(e.target.value); }} /></label>
    <button type="button" className="btn-primary" data-action="direct-transfer" disabled={busy || !canAw || !bankId || !receivedDate || !/^\d{2}:\d{2}$/.test(receivedTime)} onClick={submit}>{ar ? 'تأكيد التحويل' : 'Verify transfer'}</button>
  </Panel>;
}

export function ReviewPanel({ ctx }) {
  const { r, ar, canAw, busy } = ctx;
  const approveCmd = usePanel(ctx);
  const returnCmd = usePanel(ctx);
  const [review, setReview] = useState({ supplyDate: todayRiyadh(), invoiceDueDate: '', note: '' });
  const set = (field) => (e) => { approveCmd.touch(); returnCmd.touch(); setReview((v) => ({ ...v, [field]: e.target.value })); };
  const company = r.buyerKind === 'company';
  const approve = () => approveCmd.run(() => ({ expectedVersion: r.version, action: 'approve', supplyDate: review.supplyDate,
    ...(company && review.invoiceDueDate ? { invoiceDueDate: review.invoiceDueDate } : {}), note: review.note }),
  (body, key) => repository.executionReview(r.id, body, key));
  const giveBack = () => returnCmd.run(() => ({ expectedVersion: r.version, action: 'return', note: review.note }),
    (body, key) => repository.executionReview(r.id, body, key));
  return <Panel title={ar ? 'مراجعة التنفيذ' : 'Execution review'} ctx={ctx} writable={canAw}>
    <label>{ar ? 'تاريخ التوريد' : 'Supply date'}<input type="date" max={todayRiyadh()} value={review.supplyDate} onChange={set('supplyDate')} /></label>
    {company ? <label>{ar ? 'تاريخ استحقاق السداد' : 'Payment due date'}<input type="date" min={review.supplyDate} value={review.invoiceDueDate} onChange={set('invoiceDueDate')} /></label> : null}
    <label>{ar ? 'ملاحظة' : 'Note'}<textarea value={review.note} maxLength={1000} onChange={set('note')} /></label>
    <button type="button" className="btn-primary" data-action="review-approve"
      disabled={busy || !canAw || !review.supplyDate || (company && (!review.invoiceDueDate || review.invoiceDueDate < review.supplyDate))} onClick={approve}>{ar ? 'اعتماد الكميات ومبلغ الرد' : 'Approve quantities and refund'}</button>
    <button type="button" className="btn-light" data-action="review-return" disabled={busy || !canAw || review.note.trim().length < 3} onClick={giveBack}>{ar ? 'إعادة للفني' : 'Return to technician'}</button>
  </Panel>;
}

// Amount the external invoice must carry (the SQL compares to the cent): the receipt for an individual, the final total
// plus corrections already recorded for a company.
export function expectedInvoiceAmount(r) {
  if (r.buyerKind === 'individual') return r.receipt?.amount || null;
  if (!r.finalGrossTotal) return null;
  try { return sumMoneyText([r.finalGrossTotal, ...(r.corrections || []).map((c) => c.grossAmount)]); } catch { return r.finalGrossTotal; }
}

export function invoiceEligible(r) {
  if (r.externalInvoices.some((i) => i.kind === 'invoice')) return false;
  if (r.buyerKind === 'individual') {
    return ['ready_to_execute', 'execution_reported', 'execution_approved'].includes(r.status) && Boolean(r.receipt) && ['recorded', 'verified'].includes(r.receipt.status);
  }
  try { return r.status === 'execution_approved' && Boolean(r.finalGrossTotal) && toHalalas(r.finalGrossTotal) > toHalalas('0.00'); } catch { return false; }
}

export function InvoicePanel({ ctx }) {
  const { r, ar, canAw, busy } = ctx;
  const cmd = usePanel(ctx);
  const expected = expectedInvoiceAmount(r) || '';
  const [invoice, setInvoice] = useState({ number: '', issueDate: todayRiyadh(), grossAmount: null });
  const amount = normalizeMoneyInput(invoice.grossAmount ?? expected);
  const set = (field) => (e) => { cmd.touch(); setInvoice((v) => ({ ...v, [field]: e.target.value })); };
  const submit = () => cmd.run(() => ({ kind: 'invoice', number: invoice.number.trim(), issueDate: invoice.issueDate, grossAmount: amount }),
    (body, key) => repository.externalInvoice(r.id, body, key));
  return <Panel title={ar ? 'مرجع الفاتورة الخارجية' : 'External invoice reference'} ctx={ctx} writable={canAw}>
    <label>{ar ? 'رقم الفاتورة' : 'Number'}<input value={invoice.number} maxLength={60} onChange={set('number')} /></label>
    <label>{ar ? 'تاريخها' : 'Date'}<input type="date" max={todayRiyadh()} value={invoice.issueDate} onChange={set('issueDate')} /></label>
    <label>{ar ? 'المبلغ شامل الضريبة (ر.س)' : 'Gross incl. VAT (SAR)'}<input inputMode="decimal" value={invoice.grossAmount ?? expected} onChange={set('grossAmount')} /></label>
    <button type="button" className="btn-primary" data-action="invoice"
      disabled={busy || !canAw || !invoice.number.trim() || !invoice.issueDate || !isMoneyText(amount)} onClick={submit}>{ar ? 'تسجيل المرجع' : 'Record reference'}</button>
  </Panel>;
}

function CreditNoteRow({ ctx, item, invoiceId }) {
  const { r, ar, lang, canAw, busy } = ctx;
  const cmd = usePanel(ctx);
  const [number, setNumber] = useState('');
  const [issueDate, setIssueDate] = useState(todayRiyadh());
  const submit = () => cmd.run(() => ({ kind: 'credit_note', number: number.trim(), issueDate, grossAmount: item.amount, originalInvoiceId: invoiceId,
    ...(item.refundId ? { refundId: item.refundId } : { correctionId: item.correctionId }) }), (body, key) => repository.externalInvoice(r.id, body, key));
  return <div>
    <label>{item.refundId ? (ar ? 'إشعار دائن لرد' : 'Credit note for refund') : (ar ? 'إشعار دائن لتصحيح كمية' : 'Credit note for correction')} <span className="aw2-amount">{formatSar(item.amount, lang)}</span>
      <input value={number} maxLength={60} onChange={(e) => { cmd.touch(); setNumber(e.target.value); }} /></label>
    <label>{ar ? 'تاريخه' : 'Date'}<input type="date" max={todayRiyadh()} value={issueDate} onChange={(e) => { cmd.touch(); setIssueDate(e.target.value); }} /></label>
    <button type="button" className="btn-light" data-action="credit-note" disabled={busy || !canAw || !number.trim() || !issueDate} onClick={submit}>{ar ? 'تسجيل' : 'Record'}</button>
  </div>;
}

// Same rule as the SQL awaiting_external_invoice queue: refunds of scope full or partial, and every quantity correction.
export function creditNotesNeeded(r) {
  const covered = new Set(r.externalInvoices.filter((i) => i.kind === 'credit_note').map((i) => (i.refundId ? `r${i.refundId}` : `c${i.correctionId}`)));
  return [
    ...r.refunds.filter((f) => ['full', 'partial'].includes(f.scope)).map((f) => ({ key: `r${f.id}`, refundId: f.id, amount: f.amount })),
    ...r.corrections.map((c) => ({ key: `c${c.id}`, correctionId: c.id, amount: c.grossAmount })),
  ].filter((n) => !covered.has(n.key));
}

export function CreditNotes({ ctx, needed }) {
  const { r, ar, canAw } = ctx;
  const invoiceRow = r.externalInvoices.find((i) => i.kind === 'invoice');
  return <Panel title={ar ? 'إشعارات دائنة خارجية مطلوبة' : 'External credit notes needed'} ctx={ctx} writable={canAw}>
    {needed.map((item) => <CreditNoteRow key={item.key} ctx={ctx} item={item} invoiceId={invoiceRow.id} />)}
  </Panel>;
}

const availableHundredths = (l) => {
  try { const v = toHundredths(l.executedQuantity || '0') - toHundredths(l.correctedQuantity || '0'); return v > toHundredths('0') ? v : toHundredths('0'); } catch { return toHundredths('0'); }
};

export function CorrectionPanel({ ctx }) {
  const { r, ar, canAw, busy } = ctx;
  const cmd = usePanel(ctx);
  const [qty, setQty] = useState({});
  const [reason, setReason] = useState('');
  const lines = r.lines.filter((l) => availableHundredths(l) > toHundredths('0'));
  const typed = Object.entries(qty).map(([id, value]) => [id, normalizeDecimalInput(value)]).filter(([, value]) => value);
  const valid = typed.length > 0 && typed.every(([id, value]) => {
    const line = lines.find((l) => String(l.id) === id);
    return line && isQuantityText(value) && toHundredths(value) > toHundredths('0') && toHundredths(value) <= availableHundredths(line);
  });
  const submit = () => cmd.run(() => ({ expectedVersion: r.version, reason: reason.trim(), lines: typed.map(([id, quantity]) => ({ lineId: Number(id), quantity })) }),
    (body, key) => repository.correction(r.id, body, key));
  return <Panel title={ar ? 'تخفيض كمية بعد الفاتورة' : 'Quantity correction after invoicing'} ctx={ctx} writable={canAw}>
    {lines.map((l) => <label key={l.id}>{l.labelAr} ({ar ? 'المتاح للتخفيض' : 'available'} {fromHalalas(availableHundredths(l))})
      <input name={`correction-${l.id}`} inputMode="decimal" value={qty[l.id] || ''} onChange={(e) => { cmd.touch(); setQty((v) => ({ ...v, [l.id]: e.target.value })); }} /></label>)}
    <label>{ar ? 'السبب' : 'Reason'}<textarea value={reason} maxLength={1000} onChange={(e) => { cmd.touch(); setReason(e.target.value); }} /></label>
    <button type="button" className="btn-light" data-action="correction" disabled={busy || !canAw || !valid || reason.trim().length < 3} onClick={submit}>
      {ar ? 'تسجيل التخفيض' : 'Record correction'}</button>
  </Panel>;
}

export function ClosePanel({ ctx }) {
  const { r, ar, canAw, busy } = ctx;
  const cmd = usePanel(ctx);
  return <Panel title={ar ? 'الإغلاق المالي' : 'Financial close'} ctx={ctx} writable={canAw}>
    <p>{ar ? 'إذا لم تكتمل شروط الإغلاق يذكر النظام السبب.' : 'If a closing condition is missing the system says which.'}</p>
    <button type="button" className="btn-primary" data-action="close" disabled={busy || !canAw}
      onClick={() => cmd.run(() => ({ expectedVersion: r.version }), (body, key) => repository.close(r.id, body, key))}>{ar ? 'إغلاق الطلب ماليًا' : 'Close financially'}</button>
  </Panel>;
}

export function CancelPanel({ ctx, highlighted }) {
  const { r, ar, canAw, busy } = ctx;
  const cmd = usePanel(ctx);
  const [reason, setReason] = useState('');
  return <Panel title={ar ? 'إلغاء كامل' : 'Full cancellation'} ctx={ctx} writable={canAw} tone={highlighted ? 'aw2-state-warn' : ''}>
    <label>{ar ? 'السبب' : 'Reason'}<textarea value={reason} maxLength={1000} onChange={(e) => { cmd.touch(); setReason(e.target.value); }} /></label>
    <button type="button" className="btn-light" data-action="cancel" disabled={busy || !canAw || reason.trim().length < 3}
      onClick={() => cmd.run(() => ({ expectedVersion: r.version, reason: reason.trim() }), (body, key) => repository.cancel(r.id, body, key))}>{ar ? 'إلغاء الطلب' : 'Cancel request'}</button>
  </Panel>;
}

export function DeclinePanel({ ctx }) {
  const { r, ar, canAw, busy } = ctx;
  const cmd = usePanel(ctx);
  const [reason, setReason] = useState('');
  return <Panel title={ar ? 'رفض طلب الإلغاء' : 'Decline the cancellation request'} ctx={ctx} writable={canAw}>
    <label>{ar ? 'سبب الرفض' : 'Reason'}<textarea value={reason} maxLength={1000} onChange={(e) => { cmd.touch(); setReason(e.target.value); }} /></label>
    <button type="button" className="btn-light" data-action="decline-cancellation" disabled={busy || !canAw || reason.trim().length < 3}
      onClick={() => cmd.run(() => ({ expectedVersion: r.version, reason: reason.trim() }), (body, key) => repository.cancellationDecline(r.id, body, key))}>
      {ar ? 'رفض الطلب وإكمال التنفيذ' : 'Decline and continue'}</button>
  </Panel>;
}
