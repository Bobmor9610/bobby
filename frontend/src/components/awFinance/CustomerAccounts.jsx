import React, { useCallback, useEffect, useRef, useState } from 'react';
import finance from '../../repositories/financeRepository';
import useAwStatus from '../../hooks/useAwStatus';
import { formatSar, isMoneyText, normalizeDecimalInput, normalizeMoneyInput, toHalalas } from '../../utils/awMoneyText';
import { awV2Message } from '../../utils/awV2';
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
    invoiceRecipient: a.invoiceRecipient || '', paymentTermsDays: String(a.paymentTermsDays ?? ''), status: a.status || 'active' };
}

function accountPayload(form) {
  const optional = (key, value) => (value ? { [key]: value } : {});
  return { kind: form.kind, legalName: form.legalName.trim(), vatStatus: form.vatStatus,
    address: { city: form.city.trim(), line: form.line.trim() },
    ...optional('legalNameEn', form.legalNameEn.trim()), ...optional('vatNumber', normalizeDecimalInput(form.vatNumber)),
    ...optional('crNumber', normalizeDecimalInput(form.crNumber)), ...optional('taxGroupVatNumber', normalizeDecimalInput(form.taxGroupVatNumber)),
    ...optional('phone', form.phone.trim()), invoiceChannel: form.invoiceChannel, invoiceRecipient: form.invoiceRecipient.trim(),
    paymentTermsDays: Number(normalizeDecimalInput(form.paymentTermsDays)), status: form.status };
}

const termsValid = (text) => /^\d{1,3}$/.test(normalizeDecimalInput(text)) && Number(normalizeDecimalInput(text)) <= 365;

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
        <button type="button" className="btn-primary" data-action="credit-refund-confirm" disabled={!canWrite || cmd.busy} onClick={send}>{ar ? 'تأكيد الرد' : 'Confirm refund'}</button>
        <button type="button" className="btn-light" disabled={cmd.busy} onClick={() => { cmd.touch(); setConfirming(false); }}>{ar ? 'رجوع' : 'Back'}</button>
      </>
      : <>
        <button type="button" className="btn-primary" data-action="credit-refund-review" disabled={!canWrite || !valid} onClick={() => setConfirming(true)}>{ar ? 'مراجعة الرد' : 'Review refund'}</button>
        <button type="button" className="btn-light" onClick={() => { cmd.touch(); setOpen(false); }}>{ar ? 'إلغاء' : 'Cancel'}</button>
      </>}
  </div>;
}

function Statement({ statement, lang, readOnly, canWrite, guard, setMessage, onRefundDone, onDownload }) {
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
    <button type="button" className="btn-light" data-action="download-statement" onClick={onDownload}>{t('تنزيل Excel', 'Download Excel')}</button>
  </div>;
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
  // Re-read the selected account (found again by its own name). An open form keeps its typed values; only its version moves on.
  const refreshSelected = useCallback(async (id, nameHint) => {
    try {
      const d = await finance.customers(nameHint || '', null);
      const fresh = (d?.items || []).find((a) => a.id === id);
      if (fresh) {
        setSelected(fresh);
        setForm((f) => (f && f.id === id ? { ...f, version: fresh.version } : f));
      }
    } catch (e) { setMessage(awV2Message(e, lang)); }
  }, [lang]);

  useEffect(() => {
    if (selectedId === null) return undefined;
    let live = true;
    finance.statement(selectedId, branchId).then((d) => { if (live) setStatement(d); }).catch((e) => { if (live) setMessage(awV2Message(e, lang)); });
    return () => { live = false; };
  }, [selectedId, branchId, lang, statementTick]);

  const reloadStatement = useCallback(() => setStatementTick((n) => n + 1), []);
  const reloadAccounts = useCallback(() => {
    fetchAccounts(qRef.current, null);
    if (selected) refreshSelected(selected.id, selected.legalName);
  }, [fetchAccounts, refreshSelected, selected]);

  const accountCmd = useAwCommand({ lang, guard, onMessage: setMessage, onReload: reloadAccounts, onCurrent: reloadAccounts,
    onApplied: (saved) => {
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

  const set = (key) => (e) => { accountCmd.touch(); setForm((f) => ({ ...f, [key]: e.target.value })); };
  const formValid = Boolean(form) && form.legalName.trim().length > 0 && termsValid(form.paymentTermsDays);
  const save = (event) => {
    event.preventDefault();
    if (!canWrite || !formValid) return;
    const snapshot = form;
    accountCmd.run(() => ({ id: snapshot.id, version: snapshot.version, payload: accountPayload(snapshot) }),
      (body, key) => (body.id ? finance.updateCustomer(body.id, body.version, body.payload, key) : finance.createCustomer(body.payload, key)));
  };
  const addBranch = () => {
    if (!canWrite || !selected || !branchName.trim()) return;
    const accountId = selected.id;
    branchCmd.run(() => ({ accountId, name: branchName.trim() }), (body, key) => finance.saveBranch(body.accountId, { name: body.name }, key));
  };
  const choose = (a) => { setSelected(a); setBranchId(null); setStatement(null); setMessage(''); };
  const chooseBranch = (id) => { setBranchId(id); setStatement(null); };
  const download = () => finance.downloadReport('customer-statement', { accountId: selected.id, branchId }).catch((e) => setMessage(awV2Message(e, lang)));
  const tabId = (id) => `customer-branch-tab-${id ?? 'all'}`;

  return <div className="finance-grid" dir={ar ? 'rtl' : 'ltr'}>
    <article className="panel"><h2>{t('الحسابات', 'Accounts')}</h2>
      <label>{t('بحث بالاسم أو الرقم الضريبي أو السجل', 'Search by name, VAT number or CR')}
        <input name="search" value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && search()} /></label>
      <button type="button" className="btn-light" data-action="search" onClick={search}>{t('بحث', 'Search')}</button>
      {!readOnly ? <button type="button" className="btn-primary" data-action="new-account" disabled={!canWrite} onClick={() => { accountCmd.reset(); setMessage(''); setForm({ ...EMPTY }); }}>{t('حساب جديد', 'New account')}</button> : null}
      {!readOnly && !canWrite ? <p className="aw2-hint" role="status">{OFF_TEXT[ar ? 0 : 1]}</p> : null}
      {accounts.length === 0 ? <p className="aw2-hint">{t('لا توجد حسابات.', 'No accounts.')}</p> : null}
      <ul>{accounts.map((a) => <li key={a.id}><button type="button" className="btn-light" data-account={a.id} aria-current={selectedId === a.id ? 'true' : undefined} onClick={() => choose(a)}>
        {a.legalName}{a.status === 'needs_review' ? ` · ${pickText(STATUSES, 'needs_review', ar)}` : ''}</button></li>)}</ul>
      {cursor ? <button type="button" className="btn-light" data-action="more-accounts" onClick={() => fetchAccounts(qRef.current, cursor)}>{t('تحميل المزيد', 'Load more')}</button> : null}
    </article>
    {form && !readOnly ? <form className="panel" data-form="account" onSubmit={save}>
      <h3>{form.id ? t('تعديل الحساب', 'Edit account') : t('حساب جديد', 'New account')}</h3>
      <label>{t('النوع', 'Kind')}<select name="kind" value={form.kind} onChange={set('kind')} disabled={Boolean(form.id)}>{options(KINDS, ar)}</select></label>
      <label>{t('الاسم النظامي', 'Legal name')}<input name="legalName" value={form.legalName} onChange={set('legalName')} /></label>
      <label>{t('الاسم بالإنجليزية', 'English name')}<input name="legalNameEn" dir="ltr" value={form.legalNameEn} onChange={set('legalNameEn')} /></label>
      <label>{t('التسجيل الضريبي', 'VAT status')}<select name="vatStatus" value={form.vatStatus} onChange={set('vatStatus')}>{options(VAT_STATUSES, ar)}</select></label>
      <label>{t('الرقم الضريبي', 'VAT number')}<input name="vatNumber" inputMode="numeric" dir="ltr" value={form.vatNumber} onChange={set('vatNumber')} /></label>
      <label>{t('السجل التجاري', 'Commercial registration')}<input name="crNumber" inputMode="numeric" dir="ltr" value={form.crNumber} onChange={set('crNumber')} /></label>
      <label>{t('رقم المجموعة الضريبية', 'VAT group number')}<input name="taxGroupVatNumber" inputMode="numeric" dir="ltr" value={form.taxGroupVatNumber} onChange={set('taxGroupVatNumber')} /></label>
      <label>{t('المدينة', 'City')}<input name="city" value={form.city} onChange={set('city')} /></label>
      <label>{t('العنوان', 'Address')}<input name="line" value={form.line} onChange={set('line')} /></label>
      <label>{t('الجوال', 'Phone')}<input name="phone" inputMode="tel" dir="ltr" value={form.phone} onChange={set('phone')} /></label>
      <label>{t('قناة استلام الفواتير', 'Invoice channel')}<select name="invoiceChannel" value={form.invoiceChannel} onChange={set('invoiceChannel')}>{options(CHANNELS, ar)}</select></label>
      <label>{t('جهة الاستلام', 'Recipient')}<input name="invoiceRecipient" dir="ltr" value={form.invoiceRecipient} onChange={set('invoiceRecipient')} /></label>
      <label>{t('أيام السداد (0 إلى 365)', 'Payment terms (days, 0 to 365)')}<input name="paymentTermsDays" inputMode="numeric" value={form.paymentTermsDays} onChange={set('paymentTermsDays')} /></label>
      <label>{t('الحالة', 'Status')}<select name="status" value={form.status} onChange={set('status')}>{options(STATUSES, ar)}</select></label>
      <button className="btn-primary" type="submit" data-action="save-account" disabled={!canWrite || !formValid || accountCmd.busy}>{t('حفظ', 'Save')}</button>
      <button className="btn-light" type="button" onClick={() => { accountCmd.reset(); setForm(null); }}>{t('إلغاء', 'Cancel')}</button>
    </form> : null}
    {selected ? <article className="panel"><h3>{selected.legalName}</h3>
      <p className="aw2-hint">{pickText(KINDS, selected.kind, ar)} · {t('التسجيل الضريبي', 'VAT')}: {pickText(VAT_STATUSES, selected.vatStatus, ar)} · {t('القناة', 'Channel')}: {pickText(CHANNELS, selected.invoiceChannel, ar)} · {pickText(STATUSES, selected.status, ar)}</p>
      {!readOnly ? <button type="button" className="btn-light" data-action="edit-account" disabled={!canWrite} onClick={() => { accountCmd.reset(); setMessage(''); setForm(formFromAccount(selected)); }}>{t('تعديل', 'Edit')}</button> : null}
      <div className="finance-tabs" role="tablist" aria-label={t('الفروع', 'Branches')}>
        <button type="button" role="tab" id={tabId(null)} aria-controls="customer-statement-panel" className="btn-light" aria-selected={branchId === null} onClick={() => chooseBranch(null)}>{t('موحّد', 'Consolidated')}</button>
        {(selected.branches || []).map((b) => <button key={b.id} type="button" role="tab" id={tabId(b.id)} aria-controls="customer-statement-panel" className="btn-light" aria-selected={branchId === b.id} onClick={() => chooseBranch(b.id)}>{b.name}</button>)}
      </div>
      {!readOnly && selected.kind === 'company' ? <p>
        <label>{t('اسم فرع جديد', 'New branch name')}<input name="branchName" value={branchName} onChange={(e) => { branchCmd.touch(); setBranchName(e.target.value); }} /></label>
        <button type="button" className="btn-light" data-action="add-branch" disabled={!canWrite || !branchName.trim() || branchCmd.busy} onClick={addBranch}>{t('إضافة فرع', 'Add branch')}</button></p> : null}
      <div role="tabpanel" id="customer-statement-panel" aria-labelledby={tabId(branchId)}>
        {statement ? <Statement statement={statement} lang={lang} readOnly={readOnly} canWrite={canWrite} guard={guard} setMessage={setMessage} onRefundDone={reloadStatement} onDownload={download} />
          : <p role="status">{t('جارٍ تحميل الكشف...', 'Loading statement...')}</p>}
      </div>
    </article> : null}
    {message ? <p role="alert" className="form-error">{message}</p> : null}
  </div>;
}
