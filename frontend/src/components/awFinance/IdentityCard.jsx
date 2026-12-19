import React, { useCallback, useEffect, useMemo, useState } from 'react';
import finance from '../../repositories/financeRepository';
import { awV2Message } from '../../utils/awV2';
import useAwCommand from '../awV2/useAwCommand';
import { IDENTITY_FIELDS, fieldError, getPath, optionsFor, setPath } from './identityRules';

// Billing identity of a company account: the accountant picks one value per field from RentIT / Daftra, adds evidence and a
// reason, previews the changes and approves once. Daftra is touched only when a Daftra record is selected and the server's
// Daftra switch is on (read.daftraConfigured); otherwise the card works on RentIT alone.
const OUTBOX_WORDS = { queued: ['في الانتظار', 'Queued'], sending: ['قيد الإرسال', 'Sending'], done: ['تم وتحقق', 'Done and verified'],
  retry: ['إعادة محاولة مجدولة', 'Retry scheduled'], needs_attention: ['يحتاج متابعة', 'Needs attention'], superseded: ['استُبدل', 'Superseded'] };
const ERROR_WORDS = { required: ['مطلوب', 'Required'], invalid: ['غير صحيح', 'Invalid'] };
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

  const load = useCallback(() => finance.identity(accountId).then((d) => {
    setRead(d);
    // Preselect each field where all sources agree (or the approved value); leave the rest for the accountant.
    let next = { nationalAddress: {} };
    for (const f of IDENTITY_FIELDS) {
      const opts = optionsFor(f.key, d);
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
  const refresh = useCallback(() => finance.identity(accountId).then((d) => { setRead(d); setPreview(null); }).catch(() => {}), [accountId]);

  const cmd = useAwCommand({ lang, onApplied: (result) => { setFile(null); setReason(''); load(); onApproved?.(result); }, onMessage: setMessage, onReload: refresh });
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
  const retry = (row, acceptCurrentDaftra) => cmd.run(() => ({ expectedVersion: row.version, acceptCurrentDaftra }),
    (body, key) => finance.retryIdentityWrite(accountId, row.id, body, key));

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
          const opts = optionsFor(f.key, read);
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
        {sources.map((s) => (
          <p key={s.linkId}>{s.client.daftraClientId} · {s.client.businessName} · {s.linkStatus}{s.role === 'duplicate' ? t(' · مكرر غير مستخدم', ' · duplicate, not used') : ''}
            {editable ? <>
              <button type="button" className="btn-light" data-daftra-primary={s.client.daftraClientId} disabled={s.linkStatus !== 'linked'}
                aria-pressed={primary === s.client.daftraClientId} onClick={() => { setPrimary(s.client.daftraClientId); touchAll(); }}>
                {t('السجل المعتمد', 'Primary')}</button>
              <button type="button" className="btn-light" data-daftra-duplicate={s.client.daftraClientId} disabled={s.linkStatus === 'linked'}
                aria-pressed={duplicates.includes(s.client.daftraClientId)}
                onClick={() => { setDuplicates((d) => (d.includes(s.client.daftraClientId) ? d.filter((x) => x !== s.client.daftraClientId) : [...d, s.client.daftraClientId])); touchAll(); }}>
                {t('مكرر', 'Duplicate')}</button></> : null}
          </p>))}
        {sources.some((s) => s.role === 'duplicate') ? <p className="aw2-hint">{t('تذكير: عطّل السجلات المكررة أو ادمجها يدويًا في دفترة.', 'Reminder: deactivate or merge duplicate records by hand in Daftra.')}</p> : null}
      </fieldset> : null}
      {editable ? <>
        <label>{t('مفاتيح مصدر الطلبات', 'Order source keys')} <input data-source-keys className="aw2-input" value={keys} onChange={(e) => { setKeys(e.target.value); touchAll(); }} /></label>
        <button type="button" data-action="identity-preview" disabled={!canPreview} onClick={runPreview}>{t('معاينة', 'Preview')}</button>
      </> : null}
      {preview ? <section data-identity-preview>
        <h4>{t('التغييرات في RentIT', 'Changes in RentIT')}</h4>
        <ul>{(preview.rentit?.changes || []).map((c) => <li key={c.field}>{c.field}: {c.from || '—'} ← {c.to}</li>)}</ul>
        {preview.daftra ? <><h4>{t('التغييرات في سجل دفترة', 'Changes to the Daftra record')} {preview.daftra.clientId}</h4>
          <ul>{(preview.daftra.changes || []).map((c) => <li key={c.field}>{c.field}: {c.from || '—'} ← {c.to}</li>)}</ul></> : null}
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
        {latest.lastError ? <p>{latest.lastError}{latest.lastErrorDetail ? ` · ${latest.lastErrorDetail}` : ''}</p> : null}
        {latest.status === 'needs_attention' && latest.daftraAfter ? <p>{t('في دفترة الآن:', 'In Daftra now:')} {JSON.stringify(latest.daftraAfter)}</p> : null}
        {editable && ['needs_attention', 'retry'].includes(latest.status) ? <>
          <button type="button" data-action="identity-retry" disabled={cmd.busy} onClick={() => retry(latest, false)}>{t('إعادة المحاولة', 'Retry')}</button>
          <button type="button" data-action="identity-retry-accept" disabled={cmd.busy} onClick={() => retry(latest, true)}>
            {t('قبول سجل دفترة الحالي ثم إعادة المحاولة', 'Accept the current Daftra record, then retry')}</button></> : null}
      </section> : null}
      <section data-identity-history><h4>{t('سجل الاعتمادات', 'Approval history')}</h4>
        <ul>{(read.history || []).map((v) => <li key={v.id}>{v.versionNo} · {v.approvedByName} · {when(v.approvedAt, ar)} · {v.reason} · {v.evidenceFileName}</li>)}</ul>
      </section>
    </article>
  );
}
