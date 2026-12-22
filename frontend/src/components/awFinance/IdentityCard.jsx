import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import finance from '../../repositories/financeRepository';
import { awV2Message } from '../../utils/awV2';
import useAwCommand from '../awV2/useAwCommand';
import { DAFTRA_FIELD_LABELS, IDENTITY_FIELDS, fieldError, fieldLabel, getPath, optionsFor, setPath } from './identityRules';

// Billing identity of a company account: the accountant picks one value per field from RentIT / Daftra, adds evidence and a
// reason, previews the changes and approves once. Daftra is touched only when a Daftra record is selected and the server's
// Daftra switch is on (read.daftraConfigured); otherwise the card works on RentIT alone.
const OUTBOX_WORDS = { queued: ['في الانتظار', 'Queued'], sending: ['قيد الإرسال', 'Sending'], done: ['تم وتحقق', 'Done and verified'],
  retry: ['إعادة محاولة مجدولة', 'Retry scheduled'], needs_attention: ['يحتاج متابعة', 'Needs attention'], superseded: ['استُبدل', 'Superseded'] };
const ERROR_WORDS = { required: ['مطلوب', 'Required'], invalid: ['غير صحيح', 'Invalid'] };
const ERROR_FALLBACK = ['سبب غير معروف. افتح سجل دفترة وتحقق منه.', 'Unknown reason. Open the Daftra record and check it.'];
// The outbox row carries a bare code (DAFTRA_HTTP_<status> for an HTTP failure); the shared texts own the wording.
const errorText = (code, lang) => awV2Message({ response: { data: { code: /^DAFTRA_HTTP_/.test(code) ? 'DAFTRA_HTTP_ERROR' : code } } }, lang, { fallback: ERROR_FALLBACK });
const when = (iso, ar) => (iso ? new Date(iso).toLocaleString(ar ? 'ar-SA-u-nu-latn' : 'en-GB', { timeZone: 'Asia/Riyadh', dateStyle: 'medium', timeStyle: 'short' }) : '—');

// choose: sources differ and nothing is set yet (amber); chosen: sources differ and a value is set;
// missing / invalid: red; agreed: one source value or an optional empty field.
function rowState(key, options, value) {
  const differ = new Set(options.map((o) => o.value)).size > 1;
  if (differ && !String(value).trim()) return 'choose';
  const err = fieldError(key, value);
  if (err) return err === 'required' ? 'missing' : 'invalid';
  return differ ? 'chosen' : 'agreed';
}

function ChangeItem({ change, scope, ar }) {
  const arrow = ar ? '←' : '→';
  return <li><bdi>{fieldLabel(change.field, ar, scope)}</bdi>: <bdi dir="auto">{change.from || '—'}</bdi> {arrow} <bdi dir="auto">{change.to || '—'}</bdi></li>;
}

// Field by field: what Daftra holds now against what the approved identity will write.
function Comparison({ row, ar }) {
  const t = (a, e) => (ar ? a : e);
  const payload = row.payload || {};
  const now = row.daftraAfter || {};
  const keys = Object.keys(DAFTRA_FIELD_LABELS).filter((k) => k in payload || k in now);
  if (!keys.length) return null;
  return <table className="aw2-table" data-outbox-compare>
    <thead><tr><th>{t('الحقل', 'Field')}</th><th>{t('في دفترة الآن', 'In Daftra now')}</th><th>{t('سيُكتب', 'Will be written')}</th></tr></thead>
    <tbody>{keys.map((k) => <tr key={k} data-compare-row={k} data-same={String((now[k] ?? '') === (payload[k] ?? ''))}>
      <th scope="row">{fieldLabel(k, ar, 'daftra')}</th><td><bdi dir="auto">{now[k] || '—'}</bdi></td><td><bdi dir="auto">{payload[k] || '—'}</bdi></td></tr>)}</tbody>
  </table>;
}

export default function IdentityCard({ lang, accountId, readOnly, canWrite, onApproved }) {
  const ar = lang === 'ar';
  const t = (a, e) => (ar ? a : e);
  const [read, setRead] = useState(null);
  const [identity, setIdentity] = useState({ nationalAddress: {} });
  const [primary, setPrimary] = useState(null);
  const [duplicates, setDuplicates] = useState([]);
  const [keys, setKeys] = useState('');
  const [file, setFile] = useState(null);
  const [reason, setReason] = useState('');
  const [preview, setPreview] = useState(null);
  const [message, setMessage] = useState('');
  const guard = useRef(false);

  const load = useCallback(() => finance.identity(accountId).then((d) => {
    setRead(d);
    // Preselect each field where all sources agree (or the approved value); leave the rest for the accountant.
    let next = { nationalAddress: {} };
    for (const f of IDENTITY_FIELDS) {
      const opts = optionsFor(f.key, d, lang === 'ar');
      const current = d.current ? getPath(d.current, f.key) : undefined;
      const agreed = new Set(opts.map((o) => o.value)).size === 1 ? opts[0].value : '';
      next = setPath(next, f.key, current ?? agreed);
    }
    setIdentity(next);
    const sources = d.sources || [];
    setPrimary(d.daftraConfigured
      ? (d.current?.daftraClientId ?? sources.find((s) => s.linkStatus === 'linked' && s.role === 'primary')?.client.daftraClientId ?? null)
      : null);
    setDuplicates([]);
    setKeys((d.sourceKeys || []).join(' '));
    setPreview(null);
  }).catch((e) => setMessage(awV2Message(e, lang))), [accountId, lang]);
  useEffect(() => { load(); }, [load]);
  // After a server conflict: refresh only what the server owns (read: version, outbox, history) and keep the accountant's
  // in-progress form. The preview is dropped so Approve needs a fresh one.
  const refresh = useCallback(() => finance.identity(accountId).then((d) => { setRead(d); setPreview(null); })
    .catch((e) => { setPreview(null); setMessage(awV2Message(e, lang)); }), [accountId, lang]);

  // One command per action, sharing one in-flight guard: a retry that failed on the network keeps its own frozen key and body,
  // and a different action never reuses them.
  const shared = { lang, guard, onApplied: (result) => { setFile(null); setReason(''); load(); onApproved?.(result); }, onMessage: setMessage, onReload: refresh };
  const cmd = useAwCommand(shared);
  const retryCmd = useAwCommand(shared);
  const acceptCmd = useAwCommand(shared);
  const touchAll = () => { setPreview(null); cmd.touch(); };
  const change = (key, value) => { setIdentity((x) => setPath(x, key, value)); touchAll(); };
  const errors = useMemo(() => IDENTITY_FIELDS.map((f) => fieldError(f.key, getPath(identity, f.key))).filter(Boolean), [identity]);
  const sourceKeys = keys.split(/[\s,،]+/).map((k) => k.trim().toLowerCase()).filter(Boolean);
  const daftraOn = Boolean(read?.daftraConfigured);
  const selection = { invoiceBranchId: null, daftraClientId: daftraOn ? primary : null, duplicateDaftraClientIds: daftraOn ? duplicates : [], sourceKeys };
  const editable = !readOnly && canWrite;
  const canPreview = editable && errors.length === 0;
  const fieldErrors = preview?.fieldErrors || {};
  const canApprove = canPreview && preview && !Object.keys(fieldErrors).length && file && reason.trim().length >= 3;

  const runPreview = () => finance.previewIdentity(accountId, { identity, ...selection })
    .then((p) => { setMessage(''); setPreview(p); }).catch((e) => setMessage(awV2Message(e, lang)));
  const approve = () => cmd.run(() => ({ identity, ...selection, reason: reason.trim(), expectedVersion: read.account.version,
    previewToken: preview?.daftra?.previewToken ?? null }), async (body, key) => {
    const uploaded = await finance.uploadEvidence('identity_evidence', file, key);
    return finance.approveIdentity(accountId, { ...body, evidenceFileId: uploaded.fileId ?? uploaded.id }, key);
  });
  const retry = (row, acceptCurrentDaftra) => {
    const [own, other] = acceptCurrentDaftra ? [acceptCmd, retryCmd] : [retryCmd, acceptCmd];
    other.reset();
    return own.run(() => ({ expectedVersion: row.version, acceptCurrentDaftra }), (body, key) => finance.retryIdentityWrite(accountId, row.id, body, key));
  };

  if (!read) return <article className="panel"><h3>{t('هوية الفوترة', 'Billing identity')}</h3>{message ? <p role="alert" className="form-error">{message}</p> : null}</article>;
  const latest = (read.outbox || [])[0];
  const sources = read.sources || [];
  return (
    <article className="panel" data-identity-card>
      <h3>{t('هوية الفوترة', 'Billing identity')}</h3>
      {message ? <p role="alert" className="form-error">{message}</p> : null}
      {!daftraOn ? <p className="aw2-hint" data-daftra-off>{t('ربط دفترة غير مفعّل حاليًا: يُعتمد الحساب في RentIT فقط ولا يُحدَّث سجل دفترة.',
        'The Daftra connection is off: the identity is approved in RentIT only and no Daftra record is updated.')}</p> : null}
      <table className="aw2-table">
        <thead><tr><th>{t('الحقل', 'Field')}</th><th>{t('المصادر', 'Sources')}</th><th>{t('القيمة المعتمدة', 'Approved value')}</th></tr></thead>
        <tbody>{IDENTITY_FIELDS.map((f) => {
          const opts = optionsFor(f.key, read, ar);
          const value = getPath(identity, f.key) ?? '';
          const state = rowState(f.key, opts, value);
          const err = fieldError(f.key, value) || (fieldErrors[f.key] ? 'invalid' : '');
          return (
            <tr key={f.key} data-identity-row={f.key} data-state={state} className={`identity-${state}`}>
              <th scope="row">{t(f.ar, f.en)}{f.required ? ' *' : ''}</th>
              <td>{opts.map((o) => <button key={o.source} type="button" className="btn-light" data-option={o.source} disabled={!editable}
                aria-pressed={value === o.value} onClick={() => change(f.key, o.value)}>{o.label}: {o.value}</button>)}</td>
              <td><input data-manual className="aw2-input" aria-label={t(f.ar, f.en)} value={value} disabled={!editable}
                aria-invalid={err ? 'true' : undefined} onChange={(e) => change(f.key, e.target.value)} />
                {err ? <small className="form-error">{t(...ERROR_WORDS[err])}</small> : null}</td>
            </tr>);
        })}</tbody>
      </table>
      {daftraOn ? <fieldset><legend>{t('سجلات دفترة', 'Daftra records')}</legend>
        {editable ? <p><button type="button" className="btn-light" data-daftra-none aria-pressed={primary === null}
          onClick={() => { setPrimary(null); touchAll(); }}>{t('RentIT فقط، دون سجل دفترة', 'RentIT only, no Daftra record')}</button></p> : null}
        {sources.map((s) => (
          <p key={s.linkId}>{s.client.daftraClientId} · {s.client.businessName} · {s.linkStatus}{s.role === 'duplicate' ? t(' · مكرر غير مستخدم', ' · duplicate, not used') : ''}
            {editable ? <>
              <button type="button" className="btn-light" data-daftra-primary={s.client.daftraClientId} disabled={s.linkStatus !== 'linked' || s.role === 'duplicate'}
                aria-pressed={primary === s.client.daftraClientId} onClick={() => { setPrimary(s.client.daftraClientId); touchAll(); }}>
                {t('السجل المعتمد', 'Primary')}</button>
              <button type="button" className="btn-light" data-daftra-duplicate={s.client.daftraClientId} disabled={s.linkStatus === 'linked'}
                aria-pressed={duplicates.includes(s.client.daftraClientId)}
                onClick={() => { setDuplicates((d) => (d.includes(s.client.daftraClientId) ? d.filter((x) => x !== s.client.daftraClientId) : [...d, s.client.daftraClientId])); touchAll(); }}>
                {t('مكرر', 'Duplicate')}</button>
              {s.role === 'primary' && s.linkStatus !== 'linked' ? <small className="aw2-hint" data-link-hint={s.client.daftraClientId}>{t('أكّد الربط أولًا من «عملاء دفترة».', 'Confirm the link first in «Daftra clients».')}</small> : null}</> : null}
          </p>))}
        {sources.some((s) => s.role === 'duplicate') ? <p className="aw2-hint">{t('تذكير: عطّل السجلات المكررة أو ادمجها يدويًا في دفترة.', 'Reminder: deactivate or merge duplicate records by hand in Daftra.')}</p> : null}
      </fieldset> : null}
      {editable ? <>
        <label>{t('مفاتيح مصدر الطلبات', 'Order source keys')} <input data-source-keys className="aw2-input" value={keys} onChange={(e) => { setKeys(e.target.value); touchAll(); }} /></label>
        <button type="button" data-action="identity-preview" disabled={!canPreview} onClick={runPreview}>{t('معاينة', 'Preview')}</button>
      </> : null}
      {preview ? <section data-identity-preview>
        <h4>{t('التغييرات في RentIT', 'Changes in RentIT')}</h4>
        <ul>{(preview.rentit?.changes || []).map((c) => <ChangeItem key={c.field} change={c} scope="rentit" ar={ar} />)}</ul>
        {preview.daftra ? <div data-daftra-preview><h4>{t('التغييرات في سجل دفترة', 'Changes to the Daftra record')} {preview.daftra.clientId}</h4>
          <ul>{(preview.daftra.changes || []).map((c) => <ChangeItem key={c.field} change={c} scope="daftra" ar={ar} />)}</ul></div> : null}
        {selection.duplicateDaftraClientIds.length ? <p>{t('ستُعلَّم كمكررة:', 'Will be marked duplicate:')} {selection.duplicateDaftraClientIds.join('، ')}</p> : null}
      </section> : null}
      {editable ? <>
        <label>{t('ملف الإثبات', 'Evidence file')} <input type="file" data-evidence accept="application/pdf,image/jpeg,image/png,image/webp"
          onChange={(e) => { setFile(e.target.files?.[0] || null); cmd.touch(); }} /></label>
        <label>{t('السبب', 'Reason')} <input data-reason className="aw2-input" value={reason} onChange={(e) => { setReason(e.target.value); cmd.touch(); }} /></label>
        <button type="button" data-action="identity-approve" disabled={!canApprove || cmd.busy} onClick={approve}>{t('اعتماد', 'Approve')}</button>
      </> : null}
      {latest ? <section data-outbox-status={latest.status}>
        <h4>{t('حالة التحديث في دفترة', 'Daftra update')}: {t(...(OUTBOX_WORDS[latest.status] || [latest.status, latest.status]))}</h4>
        {latest.lastError ? <p>{errorText(latest.lastError, lang)}{latest.lastErrorDetail ? <><br /><bdi dir="auto" data-error-detail>{latest.lastErrorDetail}</bdi></> : null}</p> : null}
        {latest.status === 'needs_attention' ? <Comparison row={latest} ar={ar} /> : null}
        {editable && ['needs_attention', 'retry'].includes(latest.status) ? <>
          <button type="button" data-action="identity-retry" disabled={retryCmd.busy || acceptCmd.busy} onClick={() => retry(latest, false)}>{t('إعادة المحاولة', 'Retry')}</button>
{latest.lastError === 'DAFTRA_CHANGED_IN_DAFTRA' ? <button type="button" data-action="identity-retry-accept" disabled={retryCmd.busy || acceptCmd.busy} onClick={() => retry(latest, true)}>
            {t('استبدال التعديل اليدوي في دفترة بالهوية المعتمدة', 'Replace the manual Daftra edit with the approved identity')}</button> : null}</> : null}
      </section> : null}
      <section data-identity-history><h4>{t('سجل الاعتمادات', 'Approval history')}</h4>
        <ul>{(read.history || []).map((v) => <li key={v.id}>{v.versionNo} · {v.approvedByName} · {when(v.approvedAt, ar)} · {v.reason} · {v.evidenceFileName}</li>)}</ul>
      </section>
    </article>
  );
}
