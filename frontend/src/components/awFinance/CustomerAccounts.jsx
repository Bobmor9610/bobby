import React, { useCallback, useEffect, useRef, useState } from 'react';
import finance from '../../repositories/financeRepository';
import useAwStatus from '../../hooks/useAwStatus';
import { formatSar, isMoneyText, normalizeDecimalInput, normalizeMoneyInput, toHalalas } from '../../utils/awMoneyText';
import { awV2ErrorKind, awV2Message } from '../../utils/awV2';
import useAwCommand from '../awV2/useAwCommand';

const OFF_TEXT = ['الحفظ غير مفعّل حاليًا.', 'Saving is not enabled right now.'];
const EMPTY = { kind: 'company', legalName: '', legalNameEn: '', vatStatus: 'unknown', vatNumber: '', crNumber: '', taxGroupVatNumber: '', city: '', line: '',
  phone: '', invoiceChannel: 'email', invoiceRecipient: '', paymentTermsDays: '30', status: 'active' };
const KINDS = { company: ['شركة أو مؤسسة', 'Company'], individual: ['فرد', 'Individual'] };
const VAT_STATUSES = { registered: ['مسجّل', 'Registered'], not_registered: ['غير مسجّل', 'Not registered'], unknown: ['غير معروف', 'Unknown'] };
const CHANNELS = { email: ['بريد إلكتروني', 'Email'], whatsapp: ['واتساب', 'WhatsApp'], other: ['أخرى', 'Other'] };
const STATUSES = { active: ['نشط', 'Active'], needs_review: ['يحتاج تحقق', 'Needs review'], inactive: ['موقوف', 'Inactive'] };
const DOC_KINDS = { invoice: ['فاتورة خارجية', 'External invoice'], credit_note: ['إشعار دائن', 'Credit note'] };
const CREDIT_KINDS = { bank_transaction: ['حوالة بنكية', 'Bank transfer'], credit_note: ['إشعار دائن', 'Credit note'] };
const ZERO = toHalalas('0.00');

const pickText = (map, key, ar) => (map[key] ? map[key][ar ? 0 : 1] : key || '—');
const options = (map, ar) => Object.keys(map).map((value) => <option key={value} value={value}>{map[value][ar ? 0 : 1]}</option>);
const positive = (text) => isMoneyText(text) && toHalalas(text) > ZERO;

function formFromAccount(a) {
  return { ...EMPTY, id: a.id, version: a.version, kind: a.kind || 'company', legalName: a.legalName || '', legalNameEn: a.legalNameEn || '',
    vatStatus: a.vatStatus || 'unknown', vatNumber: a.vatNumber || '', crNumber: a.crNumber || '', taxGroupVatNumber: a.taxGroupVatNumber || '',
    city: a.address?.city || '', line: a.address?.line || '', phone: a.phone || '', invoiceChannel: a.invoiceChannel || 'email',
    invoiceRecipient: a.invoiceRecipient || '', paymentTermsDays: a.paymentTermsDays == null ? '' : String(a.paymentTermsDays), status: a.status || 'active',
    stored: a };
}

// Create omits empty optional fields. Edit sends null for a field that had a stored value and is now empty (SQL: a present key replaces,
// an absent key keeps), and replaces the whole address object, so the stored keys are merged first.
function accountPayload(form) {
  const edit = Boolean(form.id);
  const stored = form.stored || {};
  const field = (key, value, storedValue) => {
    if (value) return { [key]: value };
    return edit && storedValue ? { [key]: null } : {};
  };
  const terms = normalizeDecimalInput(form.paymentTermsDays);
  return { kind: form.kind, legalName: form.legalName.trim(), vatStatus: form.vatStatus,
    address: { ...(edit ? stored.address || {} : {}), city: form.city.trim(), line: form.line.trim() },
    ...field('legalNameEn', form.legalNameEn.trim(), stored.legalNameEn), ...field('vatNumber', normalizeDecimalInput(form.vatNumber), stored.vatNumber),
    ...field('crNumber', normalizeDecimalInput(form.crNumber), stored.crNumber), ...field('taxGroupVatNumber', normalizeDecimalInput(form.taxGroupVatNumber), stored.taxGroupVatNumber),
    ...field('phone', form.phone.trim(), stored.phone), invoiceChannel: form.invoiceChannel, invoiceRecipient: form.invoiceRecipient.trim(),
    ...(terms ? { paymentTermsDays: Number(terms) } : (edit && stored.paymentTermsDays != null ? { paymentTermsDays: null } : {})), status: form.status };
}

// Mirrors the customer_accounts table checks; the server answers every one of them with the same generic text.
function accountErrors(form, ar) {
  const e = {};
  const msg = (a, en) => (ar ? a : en);
  const vat = normalizeDecimalInput(form.vatNumber);
  const group = normalizeDecimalInput(form.taxGroupVatNumber);
  const cr = normalizeDecimalInput(form.crNumber);
  const terms = normalizeDecimalInput(form.paymentTermsDays);
  if (form.legalName.trim().length < 2) e.legalName = msg('الاسم النظامي حرفان على الأقل.', 'The legal name needs at least 2 characters.');
  if (vat && !/^3\d{13}3$/.test(vat)) e.vatNumber = msg('الرقم الضريبي 15 رقمًا يبدأ وينتهي بالرقم 3.', 'The VAT number is 15 digits starting and ending with 3.');
  else if (form.vatStatus === 'registered' && !vat) e.vatNumber = msg('الحساب المسجّل ضريبيًا يحتاج رقمًا ضريبيًا.', 'A VAT-registered account needs a VAT number.');
  if (cr && !/^\d{10}$/.test(cr)) e.crNumber = msg('السجل التجاري 10 أرقام.', 'The commercial registration is 10 digits.');
  if (group && !/^3\d{13}3$/.test(group)) e.taxGroupVatNumber = msg('رقم المجموعة الضريبية 15 رقمًا يبدأ وينتهي بالرقم 3.', 'The VAT group number is 15 digits starting and ending with 3.');
  if (form.kind === 'company' && !form.city.trim()) e.city = msg('المدينة مطلوبة للشركات.', 'The city is required for companies.');
  if (terms && !(/^\d{1,3}$/.test(terms) && Number(terms) <= 365)) e.paymentTermsDays = msg('أيام السداد من 0 إلى 365.', 'Payment terms are 0 to 365 days.');
  return e;
}

// One refund action per credit with an available balance: typed amount, reason, then an explicit confirm step.
function CreditRefund({ credit, lang, canWrite, guard, setMessage, onDone }) {
  const ar = lang === 'ar';
  const [open, setOpen] = useState(false);
  const [amount, setAmount] = useState('');
  const [reason, setReason] = useState('');
  const [confirming, setConfirming] = useState(false);
  const done = useCallback(() => { setOpen(false); setConfirming(false); setAmount(''); setReason(''); onDone(); }, [onDone]);
  const cmd = useAwCommand({ lang, onApplied: done, onCurrent: onDone, onReload: onDone, onMessage: setMessage, guard });
  const normalized = normalizeMoneyInput(amount);
  const valid = positive(normalized) && toHalalas(normalized) <= toHalalas(credit.available) && reason.trim().length >= 3;
  const send = () => cmd.run(() => ({ sourceKind: credit.kind, sourceId: credit.id, amount: normalized, reason: reason.trim() }),
    (body, key) => finance.creditRefund(body, key));
  if (!open) {
    return <button type="button" className="btn-light" data-action="credit-refund" data-credit={`${credit.kind}-${credit.id}`} disabled={!canWrite}
      onClick={() => { setMessage(''); setOpen(true); }}>{ar ? 'رد الرصيد' : 'Refund balance'}</button>;
  }
  return <div data-form="credit-refund">
    <label>{ar ? 'المبلغ المراد رده (ر.س)' : 'Refund amount (SAR)'}
      <input name="refundAmount" inputMode="decimal" placeholder="0.00" dir="ltr" value={amount} disabled={confirming}
        onChange={(e) => { cmd.touch(); setAmount(e.target.value); }} /></label>
    <label>{ar ? 'سبب الرد' : 'Reason'}
      <input name="refundReason" maxLength={1000} value={reason} disabled={confirming}
        onChange={(e) => { cmd.touch(); setReason(e.target.value); }} /></label>
    {confirming
      ? <>
        <p role="status">{ar ? 'تأكيد رد' : 'Confirm refund of'} <span className="aw2-amount">{formatSar(normalized, lang)}</span> ({credit.reference})</p>
        <button type="button" className="btn-primary" data-action="credit-refund-confirm" disabled={!canWrite || !valid || cmd.busy} onClick={send}>{ar ? 'تأكيد الرد' : 'Confirm refund'}</button>
        <button type="button" className="btn-light" data-action="credit-refund-back" disabled={cmd.busy} onClick={() => setConfirming(false)}>{ar ? 'رجوع' : 'Back'}</button>
      </>
      : <>
        <button type="button" className="btn-primary" data-action="credit-refund-review" disabled={!canWrite || !valid} onClick={() => setConfirming(true)}>{ar ? 'مراجعة الرد' : 'Review refund'}</button>
        <button type="button" className="btn-light" onClick={() => setOpen(false)}>{ar ? 'إلغاء' : 'Cancel'}</button>
      </>}
  </div>;
}

function Statement({ statement, lang, readOnly, canWrite, guard, setMessage, onRefundDone, onDownload, downloading }) {
  const ar = lang === 'ar';
  const t = (a, e) => (ar ? a : e);
  return <div>
    <h4>{t('الفواتير الخارجية وإشعارات الدائن', 'External invoices and credit notes')}</h4>
    <table className="aw2-table">
      <thead><tr><th scope="col">{t('المرجع', 'Reference')}</th><th scope="col">{t('النوع', 'Type')}</th><th scope="col">{t('التاريخ', 'Date')}</th>
        <th scope="col">{t('الطلب', 'Request')}</th><th scope="col">{t('المبلغ', 'Amount')}</th><th scope="col">{t('المتبقي', 'Due')}</th></tr></thead>
      <tbody>{(statement.invoices || []).map((i) => <tr key={`${i.kind}-${i.id}`}><td>{i.number}</td><td>{pickText(DOC_KINDS, i.kind, ar)}</td><td>{i.issueDate}</td>
        <td>{i.requestNumber || '—'}</td><td>{i.kind === 'credit_note' ? '−' : ''}{formatSar(i.grossAmount, lang)}</td><td>{i.due != null ? formatSar(i.due, lang) : '—'}</td></tr>)}</tbody></table>
    <h4>{t('الأرصدة الدائنة', 'Credits')}</h4>
    <table className="aw2-table">
      <thead><tr><th scope="col">{t('المرجع', 'Reference')}</th><th scope="col">{t('النوع', 'Type')}</th><th scope="col">{t('التاريخ', 'Date')}</th>
        <th scope="col">{t('المبلغ', 'Amount')}</th><th scope="col">{t('المتاح', 'Available')}</th>{!readOnly ? <th scope="col">{t('إجراء', 'Action')}</th> : null}</tr></thead>
      <tbody>{(statement.credits || []).map((c) => <tr key={`${c.kind}-${c.id}`}><td>{c.reference}</td><td>{pickText(CREDIT_KINDS, c.kind, ar)}</td><td>{c.date}</td>
        <td>{formatSar(c.amount, lang)}</td><td>{formatSar(c.available, lang)}</td>
        {!readOnly ? <td>{positive(c.available) ? <CreditRefund credit={c} lang={lang} canWrite={canWrite} guard={guard} setMessage={setMessage} onDone={onRefundDone} /> : '—'}</td> : null}</tr>)}</tbody></table>
    <dl>
      <dt>{t('إجمالي الفواتير', 'Invoiced')}</dt><dd className="aw2-amount">{formatSar(statement.totals?.invoiced, lang)}</dd>
      <dt>{t('إشعارات الدائن', 'Credited')}</dt><dd className="aw2-amount">{formatSar(statement.totals?.credited, lang)}</dd>
      <dt>{t('مستحق', 'Outstanding')}</dt><dd className="aw2-amount">{formatSar(statement.totals?.outstanding, lang)}</dd>
      <dt>{t('رصيد دائن غير مخصص', 'Unallocated credit')}</dt><dd className="aw2-amount">{formatSar(statement.totals?.unallocated, lang)}</dd>
    </dl>
    <button type="button" className="btn-light" data-action="download-statement" disabled={downloading} onClick={onDownload}>{t('تنزيل Excel', 'Download Excel')}</button>
  </div>;
}

function FieldError({ id, text }) {
  return text ? <span id={id} className="form-error" role="alert">{text}</span> : null;
}

export default function CustomerAccounts({ lang, readOnly }) {
  const ar = lang === 'ar';
  const t = (a, e) => (ar ? a : e);
  const { financeWrites } = useAwStatus();
  const canWrite = !readOnly && financeWrites === true;
  const [q, setQ] = useState('');
  const [accounts, setAccounts] = useState([]);
  const [cursor, setCursor] = useState(null);
  const [form, setForm] = useState(null);
  const [selected, setSelected] = useState(null);
  const [branchId, setBranchId] = useState(null);
  const [statement, setStatement] = useState(null);
  const [statementTick, setStatementTick] = useState(0);
  const [branchName, setBranchName] = useState('');
  const [message, setMessage] = useState('');
  const [pendingRetry, setPendingRetry] = useState(false);
  const [touched, setTouched] = useState({});
  const [downloading, setDownloading] = useState(false);
  const guard = useRef(false);
  const seq = useRef(0);
  const qRef = useRef('');
  const selectedId = selected?.id ?? null;

  const fetchAccounts = useCallback((term, next) => {
    seq.current += 1;
    const n = seq.current;
    return finance.customers(term, next).then((d) => {
      if (n !== seq.current) return;
      setAccounts((old) => (next ? [...old, ...(d?.items || [])] : (d?.items || []))); setCursor(d?.nextCursor || null);
    }).catch((e) => { if (n === seq.current) setMessage(awV2Message(e, lang)); });
  }, [lang]);
  useEffect(() => { fetchAccounts('', null); }, [fetchAccounts]);

  const search = () => { qRef.current = q; fetchAccounts(q, null); };
  // The statement answer carries the whole account (version and branches). After a conflict, the selected account and an open form's
  // version and stored values come from it; the typed values stay.
  const syncForm = useRef(false);
  const touchedRef = useRef({});
  const selectedRef = useRef(null);
  selectedRef.current = selected;
  // Rebuild an open form from the fresh account, then lay the user's own edits (touched fields only) over it, so another user's
  // changes are neither reverted nor cleared by the retry.
  const applyFresh = useCallback((fresh) => {
    setSelected(fresh);
    if (!syncForm.current) return;
    setForm((f) => {
      if (!f || f.id !== fresh.id) return f;
      const next = formFromAccount(fresh);
      Object.keys(touchedRef.current).forEach((key) => { if (key in next) next[key] = f[key]; });
      return next;
    });
  }, []);
  useEffect(() => {
    if (selectedId === null) return undefined;
    let live = true;
    finance.statement(selectedId, branchId).then((d) => {
      if (!live) return;
      setStatement(d);
      const fresh = d?.account;
      if (fresh && fresh.id === selectedId) applyFresh(fresh);
      syncForm.current = false;
    }).catch(async (e) => {
      if (!live) return;
      const text = awV2Message(e, lang);
      const wasSync = syncForm.current;
      let recovered = false;
      if (wasSync) {
        // The statement could not be read (for example 413): the list search still carries the account and its version.
        try {
          const d = await finance.customers(selectedRef.current?.legalName || '', null);
          const fresh = (d?.items || []).find((acc) => acc.id === selectedId);
          if (live && fresh) { applyFresh(fresh); recovered = true; }
        } catch (err) { /* reported below */ }
        syncForm.current = false;
      }
      if (!live) return;
      setMessage(wasSync && !recovered
        ? `${text} ${lang === 'ar' ? 'تعذّر تحديث الحساب؛ أغلق النموذج وافتح الحساب من جديد.' : 'The account could not be refreshed; close the form and reopen the account.'}` : text);
    });
    return () => { live = false; };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedId, branchId, lang, statementTick]);

  const reloadStatement = useCallback(() => setStatementTick((n) => n + 1), []);
  const reloadAccounts = useCallback(() => {
    fetchAccounts(qRef.current, null);
    if (selectedId !== null) { syncForm.current = true; setStatementTick((n) => n + 1); }
  }, [fetchAccounts, selectedId]);

  const accountCmd = useAwCommand({ lang, guard, onMessage: setMessage, onReload: reloadAccounts, onCurrent: reloadAccounts,
    onApplied: (saved) => {
      setPendingRetry(false);
      setForm(null);
      fetchAccounts(qRef.current, null);
      if (saved?.id && saved.legalName && saved.id === selectedId) setSelected(saved);
    } });
  const branchCmd = useAwCommand({ lang, guard, onMessage: setMessage, onReload: reloadAccounts, onCurrent: reloadAccounts,
    onApplied: (branch) => {
      setBranchName('');
      if (branch?.id && selected) {
        const list = selected.branches || [];
        const next = list.some((b) => b.id === branch.id) ? list.map((b) => (b.id === branch.id ? { ...b, ...branch } : b)) : [...list, branch];
        setSelected({ ...selected, branches: next });
      }
      fetchAccounts(qRef.current, null);
    } });

  const set = (key) => (e) => {
    accountCmd.touch(); setPendingRetry(false);
    touchedRef.current = { ...touchedRef.current, [key]: true };
    setTouched((x) => ({ ...x, [key]: true, ...(key === 'vatStatus' ? { vatNumber: true } : {}) }));
    setForm((f) => ({ ...f, [key]: e.target.value }));
  };
  const errors = form ? accountErrors(form, ar) : {};
  const formValid = Boolean(form) && Object.keys(errors).length === 0;
  const save = (event) => {
    event.preventDefault();
    if (!canWrite || !formValid) return;
    const snapshot = form;
    accountCmd.run(() => ({ id: snapshot.id, version: snapshot.version, payload: accountPayload(snapshot) }), async (body, key) => {
      try {
        return await (body.id ? finance.updateCustomer(body.id, body.version, body.payload, key) : finance.createCustomer(body.payload, key));
      } catch (e) { setPendingRetry(awV2ErrorKind(e) === 'retry'); throw e; }
    });
  };
  const addBranch = () => {
    if (!canWrite || !selected || !branchName.trim()) return;
    const accountId = selected.id;
    branchCmd.run(() => ({ accountId, name: branchName.trim() }), (body, key) => finance.saveBranch(body.accountId, { name: body.name }, key));
  };
  const choose = (a) => {
    setSelected(a); setBranchId(null); setStatement(null); setMessage('');
    branchCmd.reset(); setBranchName('');
    setForm(null);
  };
  const chooseBranch = (id) => { setBranchId(id); setStatement(null); };
  const download = () => {
    setDownloading(true);
    return finance.downloadReport('customer-statement', { accountId: selected.id, branchId }).catch((e) => setMessage(awV2Message(e, lang))).finally(() => setDownloading(false));
  };
  const tabId = (id) => `customer-branch-tab-${id ?? 'all'}`;

  return <div className="finance-grid" dir={ar ? 'rtl' : 'ltr'}>
    <article className="panel"><h2>{t('الحسابات', 'Accounts')}</h2>
      <label>{t('بحث بالاسم أو الرقم الضريبي أو السجل', 'Search by name, VAT number or CR')}
        <input name="search" value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && search()} /></label>
      <button type="button" className="btn-light" data-action="search" onClick={search}>{t('بحث', 'Search')}</button>
      {!readOnly ? <button type="button" className="btn-primary" data-action="new-account" disabled={!canWrite || pendingRetry} onClick={() => { accountCmd.reset(); setMessage(''); touchedRef.current = {}; setTouched({}); setForm({ ...EMPTY }); }}>{t('حساب جديد', 'New account')}</button> : null}
      {!readOnly && !canWrite ? <p className="aw2-hint" role="status">{OFF_TEXT[ar ? 0 : 1]}</p> : null}
      {accounts.length === 0 ? <p className="aw2-hint">{t('لا توجد حسابات.', 'No accounts.')}</p> : null}
      <ul>{accounts.map((a) => <li key={a.id}><button type="button" className="btn-light" disabled={pendingRetry} data-account={a.id} aria-current={selectedId === a.id ? 'true' : undefined} onClick={() => choose(a)}>
        {a.legalName}{a.status === 'needs_review' ? ` · ${pickText(STATUSES, 'needs_review', ar)}` : ''}</button></li>)}</ul>
      {cursor ? <button type="button" className="btn-light" data-action="more-accounts" onClick={() => fetchAccounts(qRef.current, cursor)}>{t('تحميل المزيد', 'Load more')}</button> : null}
    </article>
    {form && !readOnly ? <form className="panel" data-form="account" onSubmit={save}>
      <h3>{form.id ? t('تعديل الحساب', 'Edit account') : t('حساب جديد', 'New account')}</h3>
      <label>{t('النوع', 'Kind')}<select name="kind" value={form.kind} onChange={set('kind')} disabled={Boolean(form.id)}>{options(KINDS, ar)}</select></label>
      <label>{t('الاسم النظامي', 'Legal name')}<input aria-invalid={Boolean(touched.legalName && errors.legalName)} aria-describedby="err-legalName" name="legalName" value={form.legalName} onChange={set('legalName')} /></label><FieldError id="err-legalName" text={touched.legalName ? errors.legalName : ''} />
      <label>{t('الاسم بالإنجليزية', 'English name')}<input name="legalNameEn" dir="ltr" value={form.legalNameEn} onChange={set('legalNameEn')} /></label>
      <label>{t('التسجيل الضريبي', 'VAT status')}<select name="vatStatus" value={form.vatStatus} onChange={set('vatStatus')}>{options(VAT_STATUSES, ar)}</select></label>
      <label>{t('الرقم الضريبي', 'VAT number')}<input aria-invalid={Boolean(touched.vatNumber && errors.vatNumber)} aria-describedby="err-vatNumber" name="vatNumber" inputMode="numeric" dir="ltr" value={form.vatNumber} onChange={set('vatNumber')} /></label><FieldError id="err-vatNumber" text={touched.vatNumber ? errors.vatNumber : ''} />
      <label>{t('السجل التجاري', 'Commercial registration')}<input aria-invalid={Boolean(touched.crNumber && errors.crNumber)} aria-describedby="err-crNumber" name="crNumber" inputMode="numeric" dir="ltr" value={form.crNumber} onChange={set('crNumber')} /></label><FieldError id="err-crNumber" text={touched.crNumber ? errors.crNumber : ''} />
      <label>{t('رقم المجموعة الضريبية', 'VAT group number')}<input aria-invalid={Boolean(touched.taxGroupVatNumber && errors.taxGroupVatNumber)} aria-describedby="err-taxGroupVatNumber" name="taxGroupVatNumber" inputMode="numeric" dir="ltr" value={form.taxGroupVatNumber} onChange={set('taxGroupVatNumber')} /></label><FieldError id="err-taxGroupVatNumber" text={touched.taxGroupVatNumber ? errors.taxGroupVatNumber : ''} />
      <label>{t('المدينة', 'City')}<input aria-invalid={Boolean(touched.city && errors.city)} aria-describedby="err-city" name="city" value={form.city} onChange={set('city')} /></label><FieldError id="err-city" text={touched.city ? errors.city : ''} />
      <label>{t('العنوان', 'Address')}<input aria-invalid={Boolean(touched.line && errors.line)} aria-describedby="err-line" name="line" value={form.line} onChange={set('line')} /></label><FieldError id="err-line" text={touched.line ? errors.line : ''} />
      <label>{t('الجوال', 'Phone')}<input name="phone" inputMode="tel" dir="ltr" value={form.phone} onChange={set('phone')} /></label>
      <label>{t('قناة استلام الفواتير', 'Invoice channel')}<select name="invoiceChannel" value={form.invoiceChannel} onChange={set('invoiceChannel')}>{options(CHANNELS, ar)}</select></label>
      <label>{t('جهة الاستلام', 'Recipient')}<input name="invoiceRecipient" dir="ltr" value={form.invoiceRecipient} onChange={set('invoiceRecipient')} /></label>
      <label>{t('أيام السداد (0 إلى 365)', 'Payment terms (days, 0 to 365)')}<input aria-invalid={Boolean(touched.paymentTermsDays && errors.paymentTermsDays)} aria-describedby="err-paymentTermsDays" name="paymentTermsDays" inputMode="numeric" value={form.paymentTermsDays} onChange={set('paymentTermsDays')} /></label><FieldError id="err-paymentTermsDays" text={touched.paymentTermsDays ? errors.paymentTermsDays : ''} />
      <label>{t('الحالة', 'Status')}<select name="status" value={form.status} onChange={set('status')}>{options(STATUSES, ar)}</select></label>
      {pendingRetry ? <p className="aw2-hint" role="status" data-hint="retry">{t('تعذّر إكمال الحفظ. اضغط «حفظ» لإعادة المحاولة بالبيانات نفسها، أو عدّل أي حقل لبدء عملية جديدة.', 'Saving did not complete. Press Save to retry with the same data, or edit a field to start over.')}</p> : null}
      {Object.keys(errors).length ? <ul className="aw2-hint" data-hint="why-disabled" aria-label={t('سبب تعطيل الحفظ', 'Why Save is disabled')}>{Object.keys(errors).map((k) => <li key={k}>{errors[k]}</li>)}</ul> : null}
      <button className="btn-primary" type="submit" data-action="save-account" disabled={!canWrite || !formValid || accountCmd.busy}>{t('حفظ', 'Save')}</button>
      <button className="btn-light" type="button" disabled={pendingRetry} onClick={() => setForm(null)}>{t('إلغاء', 'Cancel')}</button>
    </form> : null}
    {selected ? <article className="panel"><h3>{selected.legalName}</h3>
      <p className="aw2-hint">{pickText(KINDS, selected.kind, ar)} · {t('التسجيل الضريبي', 'VAT')}: {pickText(VAT_STATUSES, selected.vatStatus, ar)} · {t('القناة', 'Channel')}: {pickText(CHANNELS, selected.invoiceChannel, ar)} · {pickText(STATUSES, selected.status, ar)}</p>
      {!readOnly ? <button type="button" className="btn-light" data-action="edit-account" disabled={!canWrite || pendingRetry} onClick={() => { accountCmd.reset(); setMessage(''); touchedRef.current = {}; setTouched({}); setForm(formFromAccount(selected)); }}>{t('تعديل', 'Edit')}</button> : null}
      <div className="finance-tabs" role="tablist" aria-label={t('الفروع', 'Branches')}>
        <button type="button" role="tab" id={tabId(null)} aria-controls="customer-statement-panel" className="btn-light" aria-selected={branchId === null} onClick={() => chooseBranch(null)}>{t('موحّد', 'Consolidated')}</button>
        {(selected.branches || []).map((b) => <button key={b.id} type="button" role="tab" id={tabId(b.id)} aria-controls="customer-statement-panel" className="btn-light" aria-selected={branchId === b.id} onClick={() => chooseBranch(b.id)}>{b.name}</button>)}
      </div>
      {!readOnly && selected.kind === 'company' ? <p>
        <label>{t('اسم فرع جديد', 'New branch name')}<input name="branchName" value={branchName} onChange={(e) => { branchCmd.touch(); setBranchName(e.target.value); }} /></label>
        <button type="button" className="btn-light" data-action="add-branch" disabled={!canWrite || !branchName.trim() || branchCmd.busy} onClick={addBranch}>{t('إضافة فرع', 'Add branch')}</button></p> : null}
      <div role="tabpanel" id="customer-statement-panel" aria-labelledby={tabId(branchId)}>
        {statement ? <Statement statement={statement} lang={lang} readOnly={readOnly} canWrite={canWrite} guard={guard} setMessage={setMessage} onRefundDone={reloadStatement} onDownload={download} downloading={downloading} />
          : <p role="status">{t('جارٍ تحميل الكشف...', 'Loading statement...')}</p>}
      </div>
    </article> : null}
    {message ? <p role="alert" className="form-error">{message}</p> : null}
  </div>;
}
