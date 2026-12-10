/* global BigInt */
import React, { useEffect, useState } from 'react';
import finance from '../../repositories/financeRepository';
import { findExactSubsets, formatSar, fromHalalas, isMoneyText, sumMoneyText, toHalalas } from '../../utils/awMoneyText';
import { awV2ErrorKind, awV2Message } from '../../utils/awV2';
import useAwCommand from '../awV2/useAwCommand';
import { word } from './bankLineRules';
import { positiveMoney } from '../../utils/awMoneyText';
import CreditRefundForm from './CreditRefundForm';

const MAX_SOURCES = 10;
const MAX_INVOICES = 20;
const CREDIT_KINDS = { bank_transaction: ['حوالة بنكية', 'Bank transfer'], credit_note: ['إشعار دائن', 'Credit note'] };

// One command per user intent. A retry-kind failure keeps the frozen {key, body} and sets this command's own lock (ctx.setLock(owner)),
// so the panel that owns the frozen pair cannot be closed or replaced. Only this command's own input change (touch) or success clears it.
function useBankCommand(ctx, owner, onApplied) {
  const { lang, guard, setMessage, setLock, reloadDetail } = ctx;
  const cmd = useAwCommand({ lang, guard, onMessage: setMessage, onReload: reloadDetail, onCurrent: reloadDetail,
    onApplied: (result) => { setLock(owner, false); onApplied(result); } });
  const touch = () => { cmd.touch(); setLock(owner, false); };
  const run = (build, send) => cmd.run(build, async (body, key) => {
    try { return await send(body, key); } catch (e) { setLock(owner, awV2ErrorKind(e) === 'retry'); throw e; }
  });
  return { busy: cmd.busy, touch, run };
}

export function RemittancePanel({ line, ctx }) {
  const { lang, canWrite, readOnly, tick } = ctx;
  const ar = lang === 'ar';
  const [data, setData] = useState(null);
  const [pick, setPick] = useState('');
  const [loadError, setLoadError] = useState('');
  const cmd = useBankCommand(ctx, 'match', () => { ctx.setNotice(ar ? 'تمت المطابقة.' : 'Matched.'); ctx.afterApplied(); });

  useEffect(() => {
    let live = true;
    Promise.resolve().then(() => finance.remittanceCandidates(line.id)).then((d) => {
      if (!live) return;
      const found = d?.candidates || [];
      setData({ ...d, candidates: found });
      // Only a choice the accountant made survives a reload, and only while that request is still a candidate. One candidate is the match.
      setPick((old) => (found.some((c) => String(c.requestId) === old) ? old : (!d.ambiguous && found.length === 1 ? String(found[0].requestId) : '')));
      setLoadError('');
    }).catch((e) => { if (live) setLoadError(awV2Message(e, lang)); });
    return () => { live = false; };
  }, [line.id, lang, tick]);

  if (!data) return <p role={loadError ? 'alert' : 'status'} className={loadError ? 'form-error' : undefined}>{loadError || (ar ? 'جارٍ تحميل الطلبات المرشحة...' : 'Loading candidate requests...')}</p>;
  const match = () => cmd.run(() => ({ bankTransactionId: line.id, requestId: Number(pick) }), (body, key) => finance.matchRemittance(body, key));
  return <div data-panel="remittance">
    {loadError ? <p role="alert" className="form-error">{loadError}</p> : null}
    {data.noSingleMatch
      ? <p className="aw2-badge aw2-state-warn" data-hint="no-single-match">{ar
        ? `تحويل مجمّع أو لا يطابق عهدة طلب واحد؛ لا يُعلَّم أي طلب كمورَّد. إجمالي العهدة المفتوحة للمقاول ${formatSar(data.openCustodyTotal, lang)}. اطلب من المقاول تحويلًا مستقلًا لكل طلب.`
        : `Combined or unmatched transfer; no request is marked remitted. Open custody of the contractor: ${formatSar(data.openCustodyTotal, lang)}. Ask for one transfer per request.`}</p>
      : <>
        {data.ambiguous ? <p className="aw2-badge aw2-state-warn" data-hint="ambiguous">{ar ? 'أكثر من طلب بالمبلغ نفسه؛ تحقق من الإيصالات واختر الطلب المقصود.' : 'Several requests have this amount; check the receipts and choose the intended one.'}</p> : null}
        <fieldset><legend>{ar ? 'الطلبات المرشحة' : 'Candidate requests'}</legend>
          {data.candidates.map((c) => <label key={c.requestId}>
            <input type="radio" name="candidate" value={c.requestId} checked={pick === String(c.requestId)} disabled={readOnly || !canWrite || cmd.busy}
              onChange={() => { cmd.touch(); setPick(String(c.requestId)); }} />
            {c.requestNumber} · {ar ? 'عهدة' : 'custody'} {formatSar(c.custodyBalance, lang)}</label>)}</fieldset>
        {!readOnly ? <button type="button" className="btn-primary" data-action="match" disabled={!canWrite || !pick || cmd.busy} onClick={match}>{ar ? 'تأكيد المطابقة' : 'Confirm match'}</button> : null}
      </>}
  </div>;
}

const creditKey = (c) => `${c.kind}-${c.id}`;

export function AllocationPanel({ line, ctx }) {
  const { lang, canWrite, readOnly, tick } = ctx;
  const ar = lang === 'ar';
  const t = (a, e) => (ar ? a : e);
  const accountId = line.customerAccountId;
  const [invoices, setInvoices] = useState(null);
  const [credits, setCredits] = useState([]);
  const [chosen, setChosen] = useState([]);
  const [useCredits, setUseCredits] = useState([]);
  const [loadError, setLoadError] = useState('');
  const [creditsError, setCreditsError] = useState('');
  const cmd = useBankCommand(ctx, 'allocate', () => { ctx.setNotice(t('تم التخصيص.', 'Allocated.')); setChosen([]); setUseCredits([]); ctx.afterApplied(); });

  useEffect(() => {
    let live = true;
    Promise.resolve().then(() => finance.openInvoices(accountId)).then((d) => {
      if (!live) return;
      const items = d?.items || [];
      setInvoices(items); setLoadError('');
      // A reload keeps the invoices the accountant ticked while they are still open; dues are always the fresh ones.
      setChosen((old) => old.filter((id) => items.some((i) => i.id === id)));
    }).catch((e) => { if (live) setLoadError(awV2Message(e, lang)); });
    Promise.resolve().then(() => finance.statement(accountId, null)).then((d) => {
      if (!live) return;
      const items = (d?.credits || []).filter((c) => positiveMoney(c.available) && c.date <= line.valueDate
        && !(c.kind === 'bank_transaction' && c.id === line.id));
      setCredits(items); setCreditsError('');
      setUseCredits((old) => old.filter((key) => items.some((c) => creditKey(c) === key)));
    }).catch((e) => { if (live) { setCredits([]); setCreditsError(awV2Message(e, lang)); } });
    return () => { live = false; };
  }, [accountId, line.id, line.valueDate, lang, tick]);

  if (!invoices) return <p role={loadError ? 'alert' : 'status'} className={loadError ? 'form-error' : undefined}>{loadError || t('جارٍ تحميل الفواتير المفتوحة...', 'Loading open invoices...')}</p>;

  const dueOf = (i) => (isMoneyText(i.due) ? i.due : '0.00');
  const picked = invoices.filter((i) => chosen.includes(i.id));
  const total = sumMoneyText(picked.map(dueOf));
  const needTotal = toHalalas(total);
  const lineAvailable = isMoneyText(line.available) ? toHalalas(line.available) : BigInt(0);
  // The opened line is always the first source (it takes what it can hold); ticked earlier credits cover the rest, in the order shown. SQL
  // pairs sources with invoices in the order given and has no date or order rule. Zero-amount sources are never sent.
  const plan = (() => {
    let need = needTotal; const sources = []; const unused = [];
    if (need > BigInt(0) && lineAvailable > BigInt(0)) {
      const take = lineAvailable < need ? lineAvailable : need;
      sources.push({ kind: 'bank_transaction', id: line.id, amount: fromHalalas(take) }); need -= take;
    }
    credits.filter((c) => useCredits.includes(creditKey(c))).forEach((c) => {
      if (need <= BigInt(0)) { unused.push(c); return; }
      const available = toHalalas(c.available); const take = available < need ? available : need;
      sources.push({ kind: c.kind, id: c.id, amount: fromHalalas(take) }); need -= take;
    });
    return { sources, short: need, unused };
  })();
  const problems = [];
  if (picked.length > MAX_INVOICES) problems.push(t(`الحد الأعلى ${MAX_INVOICES} فاتورة في العملية الواحدة.`, `At most ${MAX_INVOICES} invoices per allocation.`));
  if (plan.sources.length > MAX_SOURCES) problems.push(t(`الحد الأعلى ${MAX_SOURCES} مصادر في العملية الواحدة.`, `At most ${MAX_SOURCES} sources per allocation.`));
  if (plan.short > BigInt(0)) {
    problems.push(t(`الفواتير المختارة (${formatSar(total, lang)}) أكبر من المتاح (${formatSar(line.available, lang)}) مع الأرصدة المختارة. أضف رصيدًا دائنًا سابقًا أو قلّل الاختيار.`,
      `The selected invoices (${formatSar(total, lang)}) exceed the available amount (${formatSar(line.available, lang)}) with the chosen credits. Add an earlier credit or select fewer.`));
  }
  const suggestions = isMoneyText(line.available) && invoices.length ? findExactSubsets(line.available, invoices.map(dueOf)) : [];
  const toggleInvoice = (id) => { cmd.touch(); setChosen((c) => (c.includes(id) ? c.filter((x) => x !== id) : [...c, id])); };
  const toggleCredit = (key) => { cmd.touch(); setUseCredits((u) => (u.includes(key) ? u.filter((x) => x !== key) : [...u, key])); };
  const allocate = () => cmd.run(() => ({ sources: plan.sources, invoices: picked.map((i) => ({ externalInvoiceId: i.id, amount: dueOf(i) })) }),
    (body, key) => finance.allocate(body, key));

  return <div data-panel="allocation">
    {loadError ? <p role="alert" className="form-error">{loadError}</p> : null}
    <p>{t('المتاح من هذه الحركة', 'Available on this line')}: <span className="aw2-amount">{formatSar(line.available, lang)}</span></p>
    {invoices.length === 0 ? <p className="aw2-hint">{t('لا توجد فواتير مفتوحة لهذا الحساب.', 'This account has no open invoices.')}</p> : <>
      {suggestions.length ? suggestions.map((s, index) => <p key={s.join('-')} data-suggestion={index}>
        {t('تركيبة مطابقة تمامًا', 'Exact match')}: {s.map((i) => `${invoices[i].number} (${formatSar(invoices[i].due, lang)})`).join(' + ')}
        {!readOnly ? <button type="button" className="btn-light" data-apply-suggestion={index} disabled={!canWrite || cmd.busy}
          onClick={() => { cmd.touch(); setChosen(s.map((i) => invoices[i].id)); }}>{t('اختيار', 'Use')}</button> : null}</p>)
        : <p className="aw2-hint" data-hint="no-exact">{t('لا توجد تركيبة فواتير تساوي المتاح تمامًا؛ اختر الفواتير يدويًا (كل فاتورة بكامل مستحقها).', 'No combination of invoices equals the available amount; pick invoices by hand (each at its full due).')}</p>}
      <table className="aw2-table"><caption>{t('الفواتير المفتوحة', 'Open invoices')}</caption>
        <thead><tr><th scope="col">{t('اختيار', 'Pick')}</th><th scope="col">{t('رقم الفاتورة الخارجية', 'External invoice')}</th><th scope="col">{t('المستحق', 'Due')}</th></tr></thead>
        <tbody>{invoices.map((inv) => <tr key={inv.id}>
          <td><input type="checkbox" aria-label={`${t('اختيار', 'Pick')} ${inv.number}`} checked={chosen.includes(inv.id)} disabled={readOnly || !canWrite || cmd.busy} onChange={() => toggleInvoice(inv.id)} /></td>
          <td>{inv.number}</td><td>{formatSar(inv.due, lang)}</td></tr>)}</tbody></table></>}
    {creditsError ? <p className="aw2-hint" role="status">{creditsError}</p> : null}
    {credits.length ? <fieldset><legend>{t('أرصدة دائنة سابقة للحساب نفسه بتاريخ قيمة حتى تاريخ هذه الحركة (مصدر إضافي)', 'Earlier credits of this account, value date up to this line (extra source)')}</legend>
      {credits.map((c) => <label key={creditKey(c)}><input type="checkbox" checked={useCredits.includes(creditKey(c))} disabled={readOnly || !canWrite || cmd.busy} onChange={() => toggleCredit(creditKey(c))} />
        {c.reference} · {word(CREDIT_KINDS, c.kind, ar)} · {c.date} · {t('متاح', 'available')} {formatSar(c.available, lang)}</label>)}</fieldset> : null}
    <p data-total>{t('مجموع المختار', 'Selected total')}: <span className="aw2-amount">{formatSar(total, lang)}</span></p>
    {plan.unused.length ? <p className="aw2-hint" data-hint="credit-unused">{t('الرصيد المختار غير مستخدم لأن الحركة المفتوحة تكفي.', 'The chosen credit is not used: the opened line covers the selection.')}</p> : null}
    {problems.length ? <ul className="aw2-hint" data-hint="allocation-problems">{problems.map((p) => <li key={p}>{p}</li>)}</ul> : null}
    {!readOnly ? <button type="button" className="btn-primary" data-action="allocate" disabled={!canWrite || !picked.length || problems.length > 0 || cmd.busy} onClick={allocate}>{t('تخصيص للفواتير المختارة', 'Allocate to the selected invoices')}</button> : null}
  </div>;
}

// Everything that can be done with one open line, by purpose. Customer receipts allocate or refund; contractor remittances match.
export default function BankLineDetail({ line, ctx, onClose }) {
  const { lang, canWrite, readOnly, retryPending } = ctx;
  const ar = lang === 'ar';
  const t = (a, e) => (ar ? a : e);
  const receipt = line.direction === 'in' && line.purpose === 'customer_receipt';
  return <article className="panel" data-panel="line" aria-label={line.bankReference}>
    <h3>{line.bankReference} · {line.valueDate}</h3>
    <button type="button" className="btn-light" data-action="close-line" disabled={retryPending} onClick={onClose}>{t('إغلاق', 'Close')}</button>
    {retryPending ? <p className="aw2-hint" role="status" data-hint="retry">{t('تعذّر إكمال العملية. أعد المحاولة بالبيانات نفسها، أو عدّل أي حقل لبدء عملية جديدة.', 'The action did not complete. Retry with the same data, or edit a field to start over.')}</p> : null}
    {line.direction === 'in' && line.purpose === 'contractor_remittance' ? <RemittancePanel line={line} ctx={ctx} /> : null}
    {receipt && line.customerAccountId ? <>
      <AllocationPanel line={line} ctx={ctx} />
      {!readOnly ? <section data-panel="credit-refund"><h4>{t('رد الرصيد الدائن للعميل', 'Refund the credit balance')}</h4>
        <CreditRefundForm credit={{ kind: 'bank_transaction', id: line.id, reference: line.bankReference, available: line.available }} lang={lang} canWrite={canWrite}
          guard={ctx.guard} setMessage={ctx.setMessage} onDone={ctx.reloadDetail} onRecheck={() => ctx.recheckLine(line.id)} onRetryPending={(pending) => ctx.setLock('refund', pending)} /></section> : null}
    </> : null}
    {receipt && !line.customerAccountId ? <p className="aw2-hint" data-hint="no-account">{t('هذه الحركة غير مرتبطة بحساب عميل، فلا يمكن تخصيصها أو ردّها.', 'This line is not linked to a customer account, so it cannot be allocated or refunded.')}</p> : null}
    {line.direction === 'out' ? <p className="aw2-hint" data-hint="out-line">{t('الحركات الصادرة تُربط بالرد أو بدفعة الصرف من شاشتيهما.', 'Outgoing lines are linked from the refund or payout screens.')}</p> : null}
    {line.purpose === 'unknown' ? <p className="aw2-hint">{t('حركة غير معروفة الغرض؛ لا إجراء عليها هنا.', 'Purpose unknown; nothing to do here.')}</p> : null}
  </article>;
}
