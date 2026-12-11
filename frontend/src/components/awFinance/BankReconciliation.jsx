import React, { useCallback, useEffect, useRef, useState } from 'react';
import finance from '../../repositories/financeRepository';
import useAwStatus from '../../hooks/useAwStatus';
import { formatSar } from '../../utils/awMoneyText';
import { AW_WRITES_OFF_TEXT, awV2ErrorKind, awV2Message } from '../../utils/awV2';
import { riyadhToday } from '../../utils/riyadhDate';
import useAwCommand from '../awV2/useAwCommand';
import BankLineDetail from './BankLinePanels';
import useUncertainEdit from './useUncertainEdit';
import { ContractorPicker, CustomerPicker, contractorName, useContractors } from './BankPickers';
import { DIRECTIONS, FORCED_DIRECTION, PURPOSES, bankLineErrors, bankLinePayload, lineStatus, needsContractor, takesCustomer, word } from './bankLineRules';

const blankForm = () => ({ direction: 'in', valueDate: riyadhToday(), amount: '', bankReference: '', counterparty: '', purpose: 'customer_receipt', customer: null, contractor: null });

// Linked to its control with aria-describedby; no live region, so each message is read once, when the control is focused.
function FieldError({ id, text }) {
  return text ? <span id={id} className="form-error">{text}</span> : null;
}

export default function BankReconciliation({ lang, readOnly }) {
  const ar = lang === 'ar';
  const t = (a, e) => (ar ? a : e);
  const { financeWrites } = useAwStatus();
  const canWrite = !readOnly && financeWrites === true;
  const [lines, setLines] = useState([]);
  const [cursor, setCursor] = useState(null);
  const [purposeFilter, setPurposeFilter] = useState('');
  const [selectedLine, setSelectedLine] = useState(null);
  const [message, setMessage] = useState('');
  const [notice, setNotice] = useState('');
  // One lock per command owner (match, allocate, refund; the record form never unmounts, so it needs none): only that command's own edit or success clears it.
  const [locks, setLocks] = useState(() => new Set());
  const retryPending = locks.size > 0;
  const lockedRef = useRef(false);
  lockedRef.current = retryPending;
  const setLock = useCallback((owner, on) => setLocks((old) => {
    if (old.has(owner) === on) return old;
    const next = new Set(old);
    if (on) next.add(owner); else next.delete(owner);
    return next;
  }), []);
  const [tick, setTick] = useState(0);
  const [form, setForm] = useState(blankForm);
  const [file, setFile] = useState(null);
  const [fileKey, setFileKey] = useState(0);
  const [submitted, setSubmitted] = useState(false);
  const [touched, setTouched] = useState({});
  const guard = useRef(false);
  const formRef = useRef(null);
  const seq = useRef(0);
  const filterRef = useRef('');
  const contractors = useContractors(lang);

  // The latest page request wins; a stale or post-unmount answer is dropped. The purpose filter is a server filter.
  // strict: the promise rejects when the read fails or is superseded, so the uncertain-save re-read can tell it never saw fresh lines.
  const loadLines = useCallback((next, strict = false) => {
    seq.current += 1;
    const n = seq.current;
    return finance.bankList({ open: '1', purpose: filterRef.current, ...(next ? { cursor: next } : {}) }).then((d) => {
      if (n !== seq.current) { if (strict) throw new Error('AW_READ_SUPERSEDED'); return; }
      setLines((old) => (next ? [...old, ...(d?.items || [])] : (d?.items || []))); setCursor(d?.nextCursor || null);
    }, (e) => {
      if (n === seq.current) setMessage(awV2Message(e, lang));
      if (strict) throw e;
    });
  }, [lang]);
  useEffect(() => { loadLines(null); return () => { seq.current += 1; }; }, [loadLines]);

  // After a conflict or a change: re-read the open lines and let the open panel re-read its own data.
  const reloadDetail = useCallback(() => { loadLines(null); setTick((n) => n + 1); }, [loadLines]);
  const afterApplied = reloadDetail;
  // The opened line stays open until the user closes it. A reload refreshes it from the list when it is there. When it is missing
  // (opened from a later page, or used up) the last copy is kept; with no lock held, its row is fetched by id (the list route with
  // cursor id+1 and limit 1) so the available amount is fresh. When that fails too, a note says the balance may be stale.
  const [stale, setStale] = useState(false);
  const selectedId = selectedLine?.id ?? null;
  useEffect(() => {
    if (selectedId === null) { setStale(false); return undefined; }
    const fresh = lines.find((l) => l.id === selectedId);
    if (fresh) { setSelectedLine(fresh); setStale(false); return undefined; }
    if (lockedRef.current) return undefined;
    let live = true;
    Promise.resolve().then(() => finance.bankList({ open: '1', cursor: selectedId + 1, limit: 1 })).then((d) => {
      if (!live) return;
      const row = (d?.items || [])[0];
      if (row && row.id === selectedId) { setSelectedLine(row); setStale(false); } else setStale(true);
    }).catch(() => { if (live) setStale(true); });
    return () => { live = false; };
  }, [lines, selectedId, retryPending]);
  const selected = selectedLine;
  // The credit refund form's re-read after an uncertain failure: the open line by id (cursor id+1, limit 1). A line no longer listed as open
  // has nothing left (available 0.00). Resolves once the fresh balance is on screen; rejects when the read fails.
  const recheckLine = useCallback((id) => finance.bankList({ open: '1', cursor: id + 1, limit: 1 }).then((d) => {
    const row = (d?.items || [])[0];
    setSelectedLine((cur) => (cur && cur.id === id ? (row && row.id === id ? row : { ...cur, available: '0.00' }) : cur));
    setStale(false);
    loadLines(null);
  }), [loadLines]);

  // After an uncertain failure (network, 503, 429) the first line may have been recorded; an edit starts a new key, so the edit
  // re-reads the open lines and a warning stays until the next save succeeds. The server's unique (reference, date, amount,
  // direction) guard stops an exact duplicate; this warning covers a corrected amount or reference.
  const recordUncertain = useUncertainEdit(() => loadLines(null, true));
  const createCmd = useAwCommand({ lang, guard, onMessage: setMessage, onReload: () => loadLines(null),
    onApplied: () => {
      recordUncertain.clear();
      setNotice(t('سُجّلت الحركة.', 'The line was recorded.'));
      setForm(blankForm()); setFile(null); setFileKey((n) => n + 1); setSubmitted(false); setTouched({});
      loadLines(null);
    } });
  const set = (key, value) => {
    createCmd.touch(); recordUncertain.onEdit(); setNotice(''); setTouched((x) => ({ ...x, [key]: true }));
    setForm((f) => {
      const next = { ...f, [key]: value };
      if (key === 'purpose') {
        next.direction = FORCED_DIRECTION[value] || f.direction;
        if (!takesCustomer(value)) next.customer = null;
        if (!needsContractor(value)) next.contractor = null;
      }
      return next;
    });
  };
  const errors = bankLineErrors(form, file, ar);
  const shown = (key) => (submitted || touched[key] ? errors[key] : '');
  const record = (event) => {
    event.preventDefault();
    if (!canWrite || recordUncertain.recheck) return;
    if (Object.keys(errors).length) {
      setSubmitted(true);
      // Move focus to the first invalid field, in form order.
      const field = ['direction', 'valueDate', 'amount', 'bankReference', 'counterparty', 'contractor', 'file'].find((k) => errors[k]);
      const target = field ? formRef.current?.querySelector(`[name="${field === 'file' ? 'proof' : field}"]`) : null;
      target?.focus();
      return;
    }
    const snapshot = { form, file };
    createCmd.run(() => ({ payload: bankLinePayload(snapshot.form), file: snapshot.file }), async (body, key) => {
      // The proof upload shares the command key: the file is content addressed, so a retry returns the same file id.
      try {
        const evidence = body.file ? await finance.uploadEvidence('bank_proof', body.file, key) : null;
        return await finance.bankCreate({ ...body.payload, ...(evidence ? { evidenceFileId: evidence.id } : {}) }, key);
      } catch (e) { recordUncertain.mark(awV2ErrorKind(e) === 'retry'); throw e; }
    });
  };

  const ctx = { lang, canWrite, readOnly, guard, setMessage, setNotice, retryPending, setLock, tick, reloadDetail, afterApplied, recheckLine };
  // The typed counterparty first; a name from the pickers or an id only when it is empty.
  const partyOf = (l) => l.counterparty || (l.contractorTechnicianId ? contractorName(contractors.list, l.contractorTechnicianId, ar)
    : (l.customerAccountId ? `${t('حساب', 'Account')} #${l.customerAccountId}` : '—'));
  const idFor = (name) => `bank-${name}`;

  return <div className="finance-grid" dir={ar ? 'rtl' : 'ltr'}>
    {!readOnly ? <form className="panel" ref={formRef} data-form="bank-line" onSubmit={record} noValidate>
      <h2>{t('تسجيل حركة من كشف البنك', 'Record a bank statement line')}</h2>
      <label>{t('الغرض', 'Purpose')}
        <select name="purpose" value={form.purpose} onChange={(e) => set('purpose', e.target.value)}>
          {Object.keys(PURPOSES).map((v) => <option key={v} value={v}>{word(PURPOSES, v, ar)}</option>)}</select></label>
      <label>{t('الاتجاه', 'Direction')}
        <select name="direction" aria-invalid={Boolean(shown('direction'))} aria-describedby={idFor('direction')} value={form.direction} disabled={Boolean(FORCED_DIRECTION[form.purpose])} onChange={(e) => set('direction', e.target.value)}>
          {Object.keys(DIRECTIONS).map((v) => <option key={v} value={v}>{word(DIRECTIONS, v, ar)}</option>)}</select></label>
      <FieldError id={idFor('direction')} text={shown('direction')} />
      <label>{t('تاريخ القيمة', 'Value date')}
        <input name="valueDate" type="date" max={riyadhToday()} aria-invalid={Boolean(shown('valueDate'))} aria-describedby={idFor('valueDate')} value={form.valueDate} onChange={(e) => set('valueDate', e.target.value)} /></label>
      <FieldError id={idFor('valueDate')} text={shown('valueDate')} />
      <label>{t('المبلغ (ر.س)', 'Amount (SAR)')}
        <input name="amount" inputMode="decimal" dir="ltr" placeholder="0.00" aria-invalid={Boolean(shown('amount'))} aria-describedby={idFor('amount')} value={form.amount} onChange={(e) => set('amount', e.target.value)} /></label>
      <FieldError id={idFor('amount')} text={shown('amount')} />
      <label>{t('مرجع البنك', 'Bank reference')}
        <input name="bankReference" dir="ltr" aria-invalid={Boolean(shown('bankReference'))} aria-describedby={idFor('bankReference')} value={form.bankReference} onChange={(e) => set('bankReference', e.target.value)} /></label>
      <FieldError id={idFor('bankReference')} text={shown('bankReference')} />
      <label>{t('الطرف (اختياري)', 'Counterparty (optional)')}
        <input name="counterparty" aria-invalid={Boolean(shown('counterparty'))} aria-describedby={idFor('counterparty')} value={form.counterparty} onChange={(e) => set('counterparty', e.target.value)} /></label>
      <FieldError id={idFor('counterparty')} text={shown('counterparty')} />
      {takesCustomer(form.purpose) ? <CustomerPicker lang={lang} value={form.customer} onChange={(account) => set('customer', account)} /> : null}
      {takesCustomer(form.purpose) && !form.customer ? <p className="aw2-hint" data-hint="no-account">{t('بدون حساب عميل لا يمكن تخصيص الحركة لفواتير ولا ردّها.', 'Without a customer account the line cannot be allocated or refunded.')}</p> : null}
      {needsContractor(form.purpose) ? <ContractorPicker lang={lang} contractors={contractors} value={form.contractor} onChange={(c) => set('contractor', c)}
        invalid={Boolean(shown('contractor'))} describedBy={idFor('contractor')} /> : null}
      <FieldError id={idFor('contractor')} text={shown('contractor')} />
      <label>{t('إثبات الحركة (اختياري، صورة أو PDF)', 'Proof (optional, image or PDF)')}
        <input key={fileKey} name="proof" type="file" aria-invalid={Boolean(shown('file'))} aria-describedby={idFor('file')} accept="image/jpeg,image/png,image/webp,application/pdf"
          onChange={(e) => { createCmd.touch(); recordUncertain.onEdit(); setNotice(''); setTouched((x) => ({ ...x, file: true })); setFile(e.target.files?.[0] || null); }} /></label>
      <FieldError id={idFor('file')} text={shown('file')} />
      {recordUncertain.warned ? <p className="aw2-badge aw2-state-warn" role="status" data-hint="record-uncertain">{t('قد تكون الحركة السابقة سُجّلت؛ راجع قائمة الحركات قبل الحفظ.',
        'The previous line may have been recorded; check the list of lines before saving.')}</p> : null}
      {recordUncertain.recheck === 'failed' ? <p role="alert" className="form-error" data-hint="record-recheck-failed">{t('تعذّر التحقق من قائمة الحركات بعد العملية غير المؤكدة؛ لا يمكن التسجيل قبل التحقق.',
        'The list of lines could not be checked after the uncertain attempt; recording is blocked until it is.')}
        <button type="button" className="btn-light" data-action="record-recheck" onClick={recordUncertain.recheckNow}>{t('إعادة التحقق', 'Check again')}</button></p> : null}
      {!canWrite ? <p className="aw2-hint" role="status">{AW_WRITES_OFF_TEXT[ar ? 0 : 1]}</p> : null}
      <button type="submit" className="btn-primary" data-action="record-line" disabled={!canWrite || createCmd.busy || Boolean(recordUncertain.recheck)}>{t('تسجيل', 'Record')}</button>
    </form> : null}

    <article className="panel">
      <h2>{t('حركات بانتظار المطابقة', 'Lines awaiting reconciliation')}</h2>
      <label>{t('تصفية بالغرض', 'Filter by purpose')}
        <select name="purposeFilter" value={purposeFilter} disabled={retryPending}
          onChange={(e) => { filterRef.current = e.target.value; setPurposeFilter(e.target.value); setSelectedLine(null); setLines([]); setCursor(null); loadLines(null); }}>
          <option value="">{t('كل الأغراض', 'All purposes')}</option>
          {Object.keys(PURPOSES).map((v) => <option key={v} value={v}>{word(PURPOSES, v, ar)}</option>)}</select></label>
      <table className="aw2-table"><caption>{t('الحركات المفتوحة', 'Open lines')}</caption>
        <thead><tr><th scope="col">{t('المرجع', 'Reference')}</th><th scope="col">{t('تاريخ القيمة', 'Value date')}</th><th scope="col">{t('الاتجاه', 'Direction')}</th>
          <th scope="col">{t('الغرض', 'Purpose')}</th><th scope="col">{t('الطرف', 'Party')}</th><th scope="col">{t('المبلغ', 'Amount')}</th>
          <th scope="col">{t('المتاح', 'Available')}</th><th scope="col">{t('الحالة', 'Status')}</th><th scope="col">{t('إجراء', 'Action')}</th></tr></thead>
        <tbody>{lines.map((l) => <tr key={l.id}>
          <td>{l.bankReference}</td><td>{l.valueDate}</td><td>{word(DIRECTIONS, l.direction, ar)}</td><td>{word(PURPOSES, l.purpose, ar)}</td>
          <td>{partyOf(l)}</td>
          <td>{formatSar(l.amount, lang)}</td><td>{l.available ? formatSar(l.available, lang) : '—'}</td><td>{lineStatus(l, ar)}</td>
          <td><button type="button" className="btn-light" data-bank={l.id} aria-current={selectedId === l.id ? 'true' : undefined} disabled={retryPending}
            onClick={() => { setMessage(''); setNotice(''); setSelectedLine(l); }}>{t('فتح', 'Open')}</button></td></tr>)}</tbody></table>
      {lines.length === 0 ? <p className="aw2-hint">{t('لا توجد حركات مفتوحة.', 'No open lines.')}</p> : null}
      {cursor ? <button type="button" className="btn-light" data-action="more-lines" disabled={retryPending} onClick={() => loadLines(cursor)}>{t('تحميل المزيد', 'Load more')}</button> : null}
    </article>

    {selected && stale ? <p className="aw2-hint" role="status" data-hint="stale-line">{t('قد لا يكون الرصيد محدّثًا؛ أعد فتح الحركة بعد التحديث.', 'The balance may not be up to date; reopen the line after refreshing.')}</p> : null}
    {selected ? <BankLineDetail key={selected.id} line={selected} ctx={ctx} onClose={() => setSelectedLine(null)} /> : null}
    {notice ? <p role="status" className="aw2-hint">{notice}</p> : null}
    {message ? <p role="alert" className="form-error">{message}</p> : null}
  </div>;
}
