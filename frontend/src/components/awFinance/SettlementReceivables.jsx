import React, { useCallback, useEffect, useRef, useState } from 'react';
import finance from '../../repositories/financeRepository';
import { formatSar, isMoneyText, normalizeMoneyInput, positiveMoney, toHalalas } from '../../utils/awMoneyText';
import { awV2Message } from '../../utils/awV2';
import { ContractorPicker } from './BankPickers';
import { OFF_TEXT, REASON_KIND, RECEIVABLE_STATUS, moneyField, proofError, tone, usePagedList, word } from './settlementShared';
import useFinanceCommand from './useFinanceCommand';

const MAX_RECHECK_PAGES = 50;
const blank = { receivableId: null, amount: '', reference: '', file: null, touched: {} };

// «الذمم»: open receivables of one chosen contractor (receivables?contractorId=&open=1&cursor=, paged by id desc, so a contractor is always
// required), and the manual installation offset: amount ≤ remaining, external payout reference 2-200 characters, optional proof.
// The form keeps its values on any failure and is reset only by a success.
export default function SettlementReceivables({ ctx }) {
  const { lang, canWrite, readOnly, tick, bump, contractors, retryPending } = ctx;
  const ar = lang === 'ar';
  const t = (a, e) => (ar ? a : e);
  const root = useRef(null);
  const [contractor, setContractor] = useState(null);
  const contractorId = contractor?.id ?? null;
  const fetchOpen = useCallback((cursor) => finance.receivables({ contractorId, open: '1', ...(cursor ? { cursor } : {}) }), [contractorId]);
  const list = usePagedList(contractorId ? fetchOpen : null, lang, tick);
  const [custody, setCustody] = useState(null);
  const [form, setForm] = useState(blank);
  const [shownForm, setShownForm] = useState(false);
  const [fileKey, setFileKey] = useState(0);
  const [submitted, setSubmitted] = useState(false);
  // Set when the user edits after an uncertain failure (the first offset may have landed): the receivable is re-read, the amount is
  // capped to the fresh remaining, and a warning stays until a success or another receivable.
  const [uncertain, setUncertain] = useState(false);
  // The re-read after such an edit: '' (succeeded) | 'pending' | 'failed'. «تسجيل الخصم» stays disabled until it has succeeded.
  const [recheck, setRecheck] = useState('');
  const recheckSeq = useRef(0);

  const cmd = useFinanceCommand(ctx, 'offset', {
    onApplied: (result) => {
      ctx.setNotice(t(`سُجّل الخصم. المتبقي على المقاول ${formatSar(result?.remaining, lang)}.`, `Offset recorded. Remaining ${formatSar(result?.remaining, lang)}.`));
      setForm(blank); setShownForm(false); setSubmitted(false); setUncertain(false); setRecheck(''); setFileKey((n) => n + 1); bump();
    },
    onConflict: bump,
    onUncertainEdit: () => { setUncertain(true); runRecheck(); },
  });

  // The re-read walks the pages from page 1 until the receivable is found (the list is by id desc, so it can be on a later page). It
  // fails closed when a page cannot be read or the walk exceeds MAX_RECHECK_PAGES. A receivable not found after the last page is no
  // longer open (settled elsewhere); the form then closes through the rebuild effect below.
  const targetIdRef = useRef(null);
  targetIdRef.current = form.receivableId;
  function runRecheck() {
    recheckSeq.current += 1;
    const n = recheckSeq.current;
    const id = targetIdRef.current;
    setRecheck('pending');
    (async () => {
      let page = await list.reload();
      for (let i = 1; id !== null && !(page?.items || []).some((r) => r.id === id) && page?.nextCursor; i += 1) {
        if (i >= MAX_RECHECK_PAGES) throw new Error('AW_RECHECK_TOO_DEEP');
        page = await list.nextPage(page.nextCursor); // eslint-disable-line no-await-in-loop
      }
    })().then(() => { if (n === recheckSeq.current) setRecheck(''); }, () => { if (n === recheckSeq.current) setRecheck('failed'); });
  }

  // Custody balance of the contractor, from the contractor statement (context for the offset).
  useEffect(() => {
    if (!contractorId) { setCustody(null); return undefined; }
    let live = true;
    Promise.resolve().then(() => finance.contractorStatement(contractorId))
      .then((d) => { if (live) setCustody({ total: d?.custodyTotal, error: '' }); })
      .catch((e) => { if (live) setCustody({ total: null, error: awV2Message(e, lang) }); });
    return () => { live = false; };
  }, [contractorId, lang, tick]);

  // While the re-read is walking the pages (or has failed) the list holds fewer rows than before, so the row last seen keeps the form
  // on screen; the submit stays blocked by `recheck` until a fresh page has confirmed it.
  const lastTarget = useRef(null);
  const found = list.items.find((r) => r.id === form.receivableId) || null;
  if (found) lastTarget.current = found; else if (form.receivableId === null) lastTarget.current = null;
  const target = found || (recheck ? lastTarget.current : null);
  // Rebuild after a fresh read: an untouched amount follows the fresh remaining balance; typed values stay.
  useEffect(() => {
    if (!list.loaded || cmd.locked || form.receivableId === null) return;
    const fresh = list.items.find((r) => r.id === form.receivableId);
    if (!fresh) { if (!recheck) setShownForm(false); return; }
    if (!form.touched.amount) { if (form.amount !== fresh.remaining) setForm((f) => ({ ...f, amount: fresh.remaining })); return; }
    const typed = normalizeMoneyInput(form.amount);
    if (uncertain && !recheck && isMoneyText(typed) && isMoneyText(fresh.remaining) && toHalalas(typed) > toHalalas(fresh.remaining)) {
      setForm((f) => ({ ...f, amount: fresh.remaining }));
    }
  }, [list.items, list.loaded, cmd.locked, form.receivableId, form.touched.amount, form.amount, uncertain, recheck]);

  const chooseContractor = (c) => { cmd.touch(); setUncertain(false); setRecheck(''); recheckSeq.current += 1; setForm(blank); setShownForm(false); setSubmitted(false); setContractor(c); };
  const openForm = (r) => {
    if (form.receivableId !== r.id) { cmd.touch(); setUncertain(false); setRecheck(''); recheckSeq.current += 1; setForm({ ...blank, receivableId: r.id, amount: r.remaining }); setSubmitted(false); setFileKey((n) => n + 1); }
    ctx.setNotice(''); setShownForm(true);
  };
  const set = (key, value) => { cmd.touch(); setForm((f) => ({ ...f, [key]: value, touched: { ...f.touched, [key]: true } })); };

  const amount = target ? moneyField(form.amount, { ar, max: target.remaining }) : { value: '', error: '' };
  const errors = {};
  if (amount.error) errors.amount = amount.error;
  const ref = form.reference.trim();
  if (ref.length < 2 || ref.length > 200) errors.reference = t('اكتب مرجع دفعة التركيب الخارجية (2 إلى 200 حرف).', 'Enter the external installation payout reference (2 to 200 characters).');
  const fileError = proofError(form.file, ar);
  if (fileError) errors.file = fileError;
  const shown = (key) => (submitted || form.touched[key] ? errors[key] : '');

  const record = (event) => {
    event.preventDefault();
    if (!canWrite || !target || recheck) return;
    if (Object.keys(errors).length) {
      setSubmitted(true);
      const first = ['amount', 'reference', 'file'].find((k) => errors[k]);
      root.current?.querySelector(`[name="${first === 'file' ? 'offsetProof' : `offset${first[0].toUpperCase()}${first.slice(1)}`}"]`)?.focus();
      return;
    }
    const snapshot = { id: target.id, body: { amount: amount.value, externalReference: ref }, file: form.file };
    cmd.run(() => snapshot, async (b, key) => {
      // The proof shares the command key: the file is content addressed, so a retry gets the same file id.
      const evidence = b.file ? await finance.uploadEvidence('offset_proof', b.file, key) : null;
      return finance.offsetReceivable(b.id, { ...b.body, ...(evidence ? { evidenceFileId: evidence.id } : {}) }, key);
    });
  };
  const idFor = (n) => `offset-${n}`;

  return <div ref={root} data-panel="receivables">
    <ContractorPicker lang={lang} contractors={contractors} value={contractor} disabled={retryPending} onChange={chooseContractor} />
    {!contractor ? <p className="aw2-hint">{t('اختر المقاول لعرض ذممه المفتوحة.', 'Choose a contractor to see open receivables.')}</p> : null}
    {custody ? <p data-custody>{t('عهدة المقاول الحالية', 'Current contractor custody')}: {custody.error || formatSar(custody.total, lang)}</p> : null}
    {list.error ? <p role="alert" className="form-error">{list.error}</p> : null}
    {contractor ? <table className="aw2-table"><caption>{t('الذمم المفتوحة على المقاول', 'Open contractor receivables')}</caption>
      <thead><tr><th scope="col">{t('الطلب', 'Request')}</th><th scope="col">{t('السبب', 'Reason')}</th><th scope="col">{t('المبلغ', 'Amount')}</th>
        <th scope="col">{t('المتبقي', 'Remaining')}</th><th scope="col">{t('الحالة', 'Status')}</th>{!readOnly ? <th scope="col">{t('إجراء', 'Action')}</th> : null}</tr></thead>
      <tbody>{list.items.map((r) => <tr key={r.id}>
        <td>{r.requestNumber}</td><td>{word(REASON_KIND, r.reasonKind, ar)}</td><td>{formatSar(r.amount, lang)}</td><td>{formatSar(r.remaining, lang)}</td>
        <td><span className={`aw2-badge ${tone(r.status)}`}>{word(RECEIVABLE_STATUS, r.status, ar)}</span></td>
        {!readOnly ? <td><button type="button" className="btn-light" data-receivable={r.id} disabled={!canWrite || !positiveMoney(r.remaining) || cmd.blocked || cmd.locked || cmd.busy}
          onClick={() => openForm(r)}>{t('خصم من مستحقات التركيب', 'Offset from installation pay')}</button></td> : null}</tr>)}</tbody></table> : null}
    {list.cursor ? <button type="button" className="btn-light" data-action="more-receivables" disabled={list.loading} onClick={list.more}>{t('تحميل المزيد', 'Load more')}</button> : null}
    {contractor && list.loaded && !list.items.length ? <p className="aw2-hint">{t('لا توجد ذمم مفتوحة على هذا المقاول.', 'No open receivables for this contractor.')}</p> : null}
    {!readOnly && !canWrite ? <p className="aw2-hint" role="status">{OFF_TEXT[ar ? 0 : 1]}</p> : null}

    {!readOnly && shownForm && target ? <form className="aw2-card" data-form="offset" onSubmit={record} noValidate>
      <h3>{t('خصم يدوي من مستحقات التركيب', 'Manual installation offset')} · {target.requestNumber}</h3>
      <p className="aw2-hint">{t('سجّل هنا خصمًا تم خارج النظام من دفعة تركيب للمقاول، مع مرجع تلك الدفعة.', 'Record an offset taken outside RentIT from an installation payout, with its reference.')}</p>
      <label>{t('المبلغ (ر.س)', 'Amount (SAR)')}
        <input name="offsetAmount" inputMode="decimal" dir="ltr" value={form.amount} aria-invalid={Boolean(shown('amount'))} aria-describedby={idFor('amount')}
          onChange={(e) => set('amount', e.target.value)} /></label>
      {shown('amount') ? <span id={idFor('amount')} className="form-error">{shown('amount')}</span> : null}
      <label>{t('مرجع دفعة التركيب الخارجية', 'External installation payout reference')}
        <input name="offsetReference" maxLength={200} value={form.reference} aria-invalid={Boolean(shown('reference'))} aria-describedby={idFor('reference')}
          onChange={(e) => set('reference', e.target.value)} /></label>
      {shown('reference') ? <span id={idFor('reference')} className="form-error">{shown('reference')}</span> : null}
      <label>{t('إثبات الخصم (اختياري، صورة أو PDF)', 'Proof (optional, image or PDF)')}
        <input key={fileKey} name="offsetProof" type="file" accept="image/jpeg,image/png,image/webp,application/pdf" aria-invalid={Boolean(shown('file'))} aria-describedby={idFor('file')}
          onChange={(e) => set('file', e.target.files?.[0] || null)} /></label>
      {shown('file') ? <span id={idFor('file')} className="form-error">{shown('file')}</span> : null}
      {recheck === 'failed' ? <p role="alert" className="form-error" data-hint="offset-recheck-failed">{t('تعذّر التحقق من المتبقي بعد العملية غير المؤكدة؛ لا يمكن الإرسال قبل التحقق.',
        'The remaining balance could not be checked after the uncertain attempt; sending is blocked until it is.')}
        <button type="button" className="btn-light" data-action="offset-recheck" onClick={runRecheck}>{t('إعادة التحقق', 'Check again')}</button></p> : null}
      {uncertain && recheck !== 'failed' ? <p className="aw2-badge aw2-state-warn" role="status" data-hint="offset-uncertain">{recheck === 'pending'
        ? t('قد يكون الخصم السابق سُجّل؛ جارٍ تحديث المتبقي...', 'The previous offset may have been recorded; refreshing the remaining balance...')
        : t(`قد يكون الخصم السابق سُجّل؛ راجع المتبقي المحدّث قبل الإرسال. المتبقي الآن ${formatSar(target.remaining, lang)}.`,
          `The previous offset may have been recorded; check the refreshed balance before sending. Remaining now ${formatSar(target.remaining, lang)}.`)}</p> : null}
      <button type="submit" className="btn-primary" data-action="record-offset" disabled={!canWrite || cmd.blocked || cmd.busy || Boolean(recheck)}>{t('تسجيل الخصم', 'Record offset')}</button>
      <button type="button" className="btn-light" data-action="close-offset" disabled={cmd.locked || cmd.busy} onClick={() => setShownForm(false)}>{t('إغلاق', 'Close')}</button>
    </form> : null}
  </div>;
}
