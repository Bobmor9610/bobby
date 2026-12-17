import React, { useCallback, useEffect, useRef, useState } from 'react';
import daftra from '../../repositories/daftraClientsRepository';
import useAwStatus from '../../hooks/useAwStatus';
import { normalizeDecimalInput } from '../../utils/awMoneyText';
import { AW_WRITES_OFF_TEXT, awV2Message } from '../../utils/awV2';
import useAwCommand from '../awV2/useAwCommand';

// Daftra client matching (D1, docs/superpowers/specs/2026-12-17-daftra-client-sync-design.md). RentIT reads Daftra's clients
// every 6 hours (or on «جلب الآن»); the accountant confirms suggested links, decides ambiguous ones and creates RentIT accounts
// for Daftra companies that have none. Nothing on this screen writes to Daftra.
const TABS = [
  ['suggested', 'اقتراحات', 'Suggestions'],
  ['needs_review', 'تحتاج مراجعة', 'Needs review'],
  ['conflict', 'تعارض', 'Conflicts'],
  ['unmatched', 'شركات بلا حساب', 'Companies without an account'],
  ['linked', 'مرتبطة', 'Linked'],
  ['missing', 'محذوفة في دفترة', 'Deleted in Daftra'],
];
const COUNT_KEY = { suggested: 'suggested', needs_review: 'needsReview', conflict: 'conflict', unmatched: 'unmatched', linked: 'linked', missing: 'missing' };
const RULES = {
  M1: ['الرقم الضريبي والسجل التجاري متطابقان', 'Same VAT number and CR'],
  M2: ['الرقم الضريبي متطابق، والسجل التجاري ناقص في أحد الطرفين', 'Same VAT number; CR missing on one side'],
  M3: ['رقم ضريبي مشترك بين أكثر من سجل (مجموعة ضريبية): يحتاج قرارك', 'VAT number shared by several records (VAT group): needs your decision'],
  M4: ['تطابق في الاسم فقط، بلا رقم ضريبي', 'Name match only, no VAT number'],
  created: ['أُنشئ الحساب من سجل دفترة', 'Account created from the Daftra record'],
};
const RUN_STATUS = { running: ['يجري الآن', 'Running'], complete: ['مكتمل', 'Complete'], incomplete: ['غير مكتمل', 'Incomplete'], failed: ['فشل', 'Failed'] };
const DECISION_LABELS = {
  confirm: ['تأكيد الربط', 'Confirm link'], reject: ['رفض', 'Reject'], unlink: ['فك الربط', 'Unlink'], accept: ['قبول بيانات دفترة', 'Accept Daftra data'],
};
const ACTIONS = { suggested: ['confirm', 'reject'], needs_review: ['confirm', 'reject'], conflict: ['accept', 'unlink'], linked: ['unlink'] };

const pick = (pair, ar) => (pair ? pair[ar ? 0 : 1] : '');
const riyadh = (iso, lang) => (iso ? new Date(iso).toLocaleString(lang === 'ar' ? 'ar-SA-u-nu-latn' : 'en-GB', { timeZone: 'Asia/Riyadh', dateStyle: 'medium', timeStyle: 'short' }) : '—');
const clientName = (c) => c?.businessName || c?.personName || '—';

// The create form starts from the Daftra record; the accountant completes the address (Daftra often has none).
export function formFromClient(c) {
  const address = c?.address || {};
  return { legalName: clientName(c) === '—' ? '' : clientName(c), legalNameEn: '', vatStatus: c?.vatNumber ? 'registered' : 'unknown',
    vatNumber: c?.vatNumber || '', crNumber: c?.crNumber || '', city: address.city || '',
    line: [address.line1, address.line2].filter(Boolean).join('، ') };
}
export function createErrors(form, ar) {
  const e = {};
  const msg = (a, en) => (ar ? a : en);
  const vat = normalizeDecimalInput(form.vatNumber);
  const cr = normalizeDecimalInput(form.crNumber);
  if (form.legalName.trim().length < 2) e.legalName = msg('الاسم النظامي حرفان على الأقل.', 'The legal name needs at least 2 characters.');
  if (vat && !/^3\d{13}3$/.test(vat)) e.vatNumber = msg('الرقم الضريبي 15 رقمًا يبدأ وينتهي بالرقم 3.', 'The VAT number is 15 digits starting and ending with 3.');
  else if (form.vatStatus === 'registered' && !vat) e.vatNumber = msg('الحساب المسجّل ضريبيًا يحتاج رقمًا ضريبيًا.', 'A VAT-registered account needs a VAT number.');
  if (cr && !/^\d{10}$/.test(cr)) e.crNumber = msg('السجل التجاري 10 أرقام.', 'The commercial registration is 10 digits.');
  if (!form.city.trim()) e.city = msg('المدينة مطلوبة للشركات.', 'The city is required for companies.');
  return e;
}
export function createPayload(form) {
  const vat = normalizeDecimalInput(form.vatNumber);
  const cr = normalizeDecimalInput(form.crNumber);
  return { kind: 'company', legalName: form.legalName.trim(), vatStatus: form.vatStatus,
    address: { city: form.city.trim(), line: form.line.trim() },
    ...(form.legalNameEn.trim() ? { legalNameEn: form.legalNameEn.trim() } : {}), ...(vat ? { vatNumber: vat } : {}), ...(cr ? { crNumber: cr } : {}),
    invoiceChannel: 'email', invoiceRecipient: '', paymentTermsDays: 30, status: 'active' };
}

function Side({ title, name, number, vat, cr, ar }) {
  return <div data-side={title[1].toLowerCase()}>
    <strong>{pick(title, ar)}</strong>
    <div>{name}{number ? ` · ${number}` : ''}</div>
    <div className="aw2-hint" dir="ltr">{ar ? 'ض' : 'VAT'}: {vat || '—'} · {ar ? 'س.ت' : 'CR'}: {cr || '—'}</div>
  </div>;
}

export default function DaftraClients({ lang, readOnly }) {
  const ar = lang === 'ar';
  const t = (a, e) => (ar ? a : e);
  const { financeWrites } = useAwStatus();
  const canWrite = !readOnly && financeWrites === true;
  const [status, setStatus] = useState(null);
  const [tab, setTab] = useState('suggested');
  const [items, setItems] = useState([]);
  const [cursor, setCursor] = useState(null);
  const [loading, setLoading] = useState(true);
  const [message, setMessage] = useState('');
  const [notice, setNotice] = useState('');
  const [reasons, setReasons] = useState({});
  const [creating, setCreating] = useState(null);
  const [touched, setTouched] = useState({});
  const guard = useRef(false);
  const seq = useRef(0);
  const target = useRef('');

  const loadStatus = useCallback(() => daftra.status().then(setStatus).catch((e) => setMessage(awV2Message(e, lang))), [lang]);
  const loadList = useCallback((list, next = null) => {
    seq.current += 1;
    const n = seq.current;
    setLoading(true);
    return daftra.queue(list, next).then((d) => {
      if (n !== seq.current) return;
      setItems((old) => (next ? [...old, ...(d?.items || [])] : (d?.items || []))); setCursor(d?.nextCursor ?? null);
    }).catch((e) => { if (n === seq.current) setMessage(awV2Message(e, lang)); })
      .finally(() => { if (n === seq.current) setLoading(false); });
  }, [lang]);
  const reload = useCallback(() => { loadStatus(); loadList(tab); }, [loadStatus, loadList, tab]);
  useEffect(() => { loadStatus(); }, [loadStatus]);
  useEffect(() => { setItems([]); setCursor(null); loadList(tab); }, [tab, loadList]);

  const onApplied = () => { setReasons({}); setCreating(null); setNotice(t('تم الحفظ.', 'Saved.')); reload(); };
  const decisionCmd = useAwCommand({ lang, guard, onMessage: setMessage, onReload: reload, onCurrent: reload, onApplied });
  const createCmd = useAwCommand({ lang, guard, onMessage: setMessage, onReload: reload, onCurrent: reload, onApplied });
  const pullCmd = useAwCommand({ lang, guard, onMessage: setMessage, onReload: loadStatus,
    onApplied: () => { setNotice(t('بدأ الجلب من دفترة. حدّث الصفحة بعد دقيقة لرؤية النتيجة.', 'The Daftra pull started. Refresh in a minute to see the result.')); loadStatus(); } });

  // One frozen key per intent: a retry of the same row and decision reuses it; another row or decision starts a new one.
  const decide = (item, decision) => {
    const reason = (reasons[item.id] || '').trim();
    const intent = `${item.id}:${item.version}:${decision}:${reason}`;
    if (target.current !== intent) { decisionCmd.reset(); target.current = intent; }
    setNotice('');
    decisionCmd.run(() => ({ linkId: item.id, body: { expectedVersion: item.version, decision, ...(reason ? { reason } : {}) } }),
      (b, key) => daftra.decide(b.linkId, b.body, key));
  };
  const openCreate = (client) => { createCmd.reset(); setMessage(''); setNotice(''); setTouched({}); setCreating({ client, form: formFromClient(client) }); };
  const setField = (key) => (e) => { createCmd.touch(); setTouched((x) => ({ ...x, [key]: true })); setCreating((c) => ({ ...c, form: { ...c.form, [key]: e.target.value } })); };
  const errors = creating ? createErrors(creating.form, ar) : {};
  const formValid = Boolean(creating) && Object.keys(errors).length === 0;
  const submitCreate = (event) => {
    event.preventDefault();
    if (!canWrite || !formValid) return;
    const snapshot = creating;
    createCmd.run(() => ({ id: snapshot.client.daftraClientId, payload: createPayload(snapshot.form) }), (b, key) => daftra.createAccount(b.id, b.payload, key));
  };
  const pull = () => { setNotice(''); pullCmd.run(() => ({}), (_b, key) => daftra.pull(key)); };

  const busy = decisionCmd.busy || createCmd.busy || pullCmd.busy;
  const run = status?.lastRun;
  const counts = status?.counts || {};
  const actions = ACTIONS[tab] || [];
  const tabId = (key) => `daftra-tab-${key}`;

  return <div className="finance-grid" dir={ar ? 'rtl' : 'ltr'} data-screen="daftra-clients">
    <article className="panel" data-panel="daftra-status">
      <h2>{t('آخر جلب من دفترة', 'Last Daftra pull')}</h2>
      <dl>
        <dt>{t('آخر جلب مكتمل', 'Last complete pull')}</dt><dd data-field="last-complete">{riyadh(status?.lastCompleteAt, lang)}</dd>
        <dt>{t('آخر محاولة', 'Last attempt')}</dt>
        <dd data-field="last-run">{run ? `${riyadh(run.startedAt, lang)} · ${pick(RUN_STATUS[run.status], ar) || run.status}${run.errorCode ? ` (${run.errorCode})` : ''}` : '—'}</dd>
        <dt>{t('عملاء أفراد في دفترة (لا يُربطون)', 'Individual clients in Daftra (not linked)')}</dt><dd>{counts.individuals ?? '—'}</dd>
      </dl>
      {status && status.configured === false ? <p className="aw2-hint" role="status" data-hint="not-configured">{t('اتصال دفترة غير مضبوط بعد. تواصل مع مالك النظام.', 'The Daftra connection is not set up yet. Contact the system owner.')}</p> : null}
      {!readOnly ? <button type="button" className="btn-primary" data-action="pull" disabled={!canWrite || busy || status?.configured === false} onClick={pull}>{t('جلب الآن', 'Pull now')}</button> : null}
      <button type="button" className="btn-light" data-action="refresh" disabled={busy} onClick={reload}>{t('تحديث', 'Refresh')}</button>
      {!readOnly && !canWrite ? <p className="aw2-hint" role="status">{AW_WRITES_OFF_TEXT[ar ? 0 : 1]}</p> : null}
      <p className="aw2-hint">{t('هذه الشاشة تقرأ من دفترة فقط ولا تعدّل فيها شيئًا.', 'This screen only reads from Daftra; it changes nothing there.')}</p>
    </article>
    <article className="panel">
      <div className="finance-tabs" role="tablist" aria-label={t('قوائم المطابقة', 'Matching lists')}>
        {TABS.map(([key, a, e]) => <button key={key} type="button" role="tab" id={tabId(key)} aria-controls="daftra-list" className="btn-light" aria-selected={tab === key}
          data-tab={key} disabled={busy} onClick={() => { setMessage(''); setNotice(''); setCreating(null); setTab(key); }}>
          {ar ? a : e}{counts[COUNT_KEY[key]] != null ? ` (${counts[COUNT_KEY[key]]})` : ''}</button>)}
      </div>
      <div role="tabpanel" id="daftra-list" aria-labelledby={tabId(tab)}>
        {loading && items.length === 0 ? <p role="status">{t('جارٍ التحميل...', 'Loading...')}</p> : null}
        {!loading && items.length === 0 ? <p className="aw2-hint" data-empty={tab}>{t('لا توجد عناصر في هذه القائمة.', 'Nothing in this list.')}</p> : null}
        <ul className="daftra-items">
          {items.map((item) => {
            const client = tab === 'unmatched' || tab === 'missing' ? item : item.client;
            const link = tab === 'unmatched' ? null : tab === 'missing' ? item.link : item;
            const account = link?.account;
            const key = tab === 'unmatched' || tab === 'missing' ? `c-${item.daftraClientId}` : `l-${item.id}`;
            return <li key={key} data-item={key} className="panel">
              <Side title={['دفترة', 'Daftra']} name={clientName(client)} number={client?.clientNumber} vat={client?.vatNumber} cr={client?.crNumber} ar={ar} />
              {account ? <Side title={['RentIT', 'RentIT']} name={account.legalName} vat={account.vatNumber} cr={account.crNumber} ar={ar} /> : null}
              {link?.matchRule ? <p className="aw2-hint" data-rule={link.matchRule}>{pick(RULES[link.matchRule], ar) || link.matchRule}
                {link.crMissing ? ` · ${t('السجل التجاري ناقص: أكمله في دفترة أو في الحساب.', 'CR missing: complete it in Daftra or on the account.')}` : ''}</p> : null}
              {tab === 'conflict' ? <p className="aw2-hint" data-hint="conflict">{t('تغيّر الرقم الضريبي أو السجل في دفترة بعد الربط. راجع الطرفين ثم اقبل بيانات دفترة أو فك الربط.', 'The VAT number or CR changed in Daftra after linking. Check both sides, then accept the Daftra data or unlink.')}</p> : null}
              {tab === 'missing' ? <p className="aw2-hint">{account ? t('حُذف من دفترة وما زال مرتبطًا بحساب. فك الربط من قائمة «مرتبطة» إذا كان الحذف مقصودًا.', 'Deleted in Daftra while still linked. Unlink it from the Linked list if the deletion was intended.') : t('حُذف من دفترة.', 'Deleted in Daftra.')}</p> : null}
              {!readOnly && actions.length ? <div>
                {actions.some((d) => d !== 'confirm') ? <label>{t('السبب (3 أحرف على الأقل، غير مطلوب للتأكيد)', 'Reason (3+ characters, not needed to confirm)')}
                  <input name={`reason-${item.id}`} value={reasons[item.id] || ''} maxLength={500}
                    onChange={(e) => { decisionCmd.touch(); setReasons((r) => ({ ...r, [item.id]: e.target.value })); }} /></label> : null}
                {actions.map((d) => <button key={d} type="button" className={d === 'confirm' || d === 'accept' ? 'btn-primary' : 'btn-light'} data-action={d}
                  disabled={!canWrite || busy || (d !== 'confirm' && (reasons[item.id] || '').trim().length < 3)} onClick={() => decide(item, d)}>{pick(DECISION_LABELS[d], ar)}</button>)}
              </div> : null}
              {!readOnly && tab === 'unmatched' ? <button type="button" className="btn-primary" data-action="create-account" disabled={!canWrite || busy}
                onClick={() => openCreate(item)}>{t('إنشاء حساب', 'Create account')}</button> : null}
            </li>;
          })}
        </ul>
        {cursor != null ? <button type="button" className="btn-light" data-action="more" disabled={loading} onClick={() => loadList(tab, cursor)}>{t('تحميل المزيد', 'Load more')}</button> : null}
      </div>
    </article>
    {creating && !readOnly ? <form className="panel" data-form="daftra-account" onSubmit={submitCreate}>
      <h3>{t('حساب جديد من دفترة', 'New account from Daftra')}: {clientName(creating.client)}</h3>
      <p className="aw2-hint">{t('البيانات من سجل دفترة. أكمل العنوان والمدينة قبل الحفظ.', 'Filled from the Daftra record. Complete the address and city before saving.')}</p>
      {[['legalName', t('الاسم النظامي', 'Legal name')], ['legalNameEn', t('الاسم بالإنجليزية', 'English name'), 'ltr'], ['vatNumber', t('الرقم الضريبي', 'VAT number'), 'ltr'],
        ['crNumber', t('السجل التجاري', 'Commercial registration'), 'ltr'], ['city', t('المدينة', 'City')], ['line', t('العنوان', 'Address')]].map(([key, label, dir]) => <React.Fragment key={key}>
        <label>{label}<input name={key} dir={dir} value={creating.form[key]} aria-invalid={Boolean(touched[key] && errors[key])} aria-describedby={`daftra-err-${key}`} onChange={setField(key)} /></label>
        {touched[key] && errors[key] ? <span id={`daftra-err-${key}`} className="form-error" role="alert">{errors[key]}</span> : null}
      </React.Fragment>)}
      <label>{t('التسجيل الضريبي', 'VAT status')}<select name="vatStatus" value={creating.form.vatStatus} onChange={setField('vatStatus')}>
        <option value="registered">{t('مسجّل', 'Registered')}</option><option value="not_registered">{t('غير مسجّل', 'Not registered')}</option><option value="unknown">{t('غير معروف', 'Unknown')}</option></select></label>
      {Object.keys(errors).length ? <ul className="aw2-hint" data-hint="why-disabled" aria-label={t('سبب تعطيل الحفظ', 'Why Save is disabled')}>{Object.keys(errors).map((k) => <li key={k}>{errors[k]}</li>)}</ul> : null}
      <button className="btn-primary" type="submit" data-action="save-daftra-account" disabled={!canWrite || !formValid || busy}>{t('إنشاء الحساب وربطه', 'Create and link the account')}</button>
      <button className="btn-light" type="button" disabled={createCmd.busy} onClick={() => setCreating(null)}>{t('إلغاء', 'Cancel')}</button>
    </form> : null}
    {notice ? <p role="status" data-notice="ok">{notice}</p> : null}
    {message ? <p role="alert" className="form-error">{message}</p> : null}
  </div>;
}
