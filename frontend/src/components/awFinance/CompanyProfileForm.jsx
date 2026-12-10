import React, { useCallback, useEffect, useRef, useState } from 'react';
import finance from '../../repositories/financeRepository';
import { awV2ErrorKind, awV2Message } from '../../utils/awV2';
import useAwCommand from '../awV2/useAwCommand';
import { PROFILE_FIELDS, formFromProfile, profileErrors, profilePayload } from './financeSettingsRules';
import useUncertainEdit from './useUncertainEdit';

const OFF_TEXT = ['الحفظ غير مفعّل حاليًا.', 'Saving is not enabled right now.'];

// Company (seller) identity, saved as a new immutable version each time. The form starts empty when nothing is stored: no value is seeded.
export default function CompanyProfileForm({ lang, canWrite }) {
  const ar = lang === 'ar';
  const t = (a, e) => (ar ? a : e);
  const [current, setCurrent] = useState(null);
  const [loadError, setLoadError] = useState('');
  const [form, setForm] = useState(null);
  const [touched, setTouched] = useState({});
  const touchedRef = useRef({});
  const [showErrors, setShowErrors] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const formRef = useRef(null);

  // Rebuild from the stored version; fields the user touched keep the user's text.
  const applyStored = useCallback((profile) => {
    setCurrent(profile);
    setForm((old) => {
      const next = formFromProfile(profile);
      if (old) Object.keys(touchedRef.current).forEach((key) => { next[key] = old[key]; });
      return next;
    });
  }, []);
  const load = useCallback(() => finance.supplierProfile().then((profile) => { applyStored(profile); setLoadError(''); }), [applyStored]);
  useEffect(() => { load().catch((e) => setLoadError(awV2Message(e, lang))); }, [load, lang]);

  // The re-read after an uncertain failure only refreshes the stored version shown to the person; the typed values stay.
  const uncertain = useUncertainEdit(useCallback(() => finance.supplierProfile().then(setCurrent), []));
  const reload = useCallback(() => load().catch((e) => setError(awV2Message(e, lang))), [load, lang]);
  // Owner-page wording for a version conflict or any other reload-kind failure (the AW request text talks about a request).
  const conflict = useCallback(() => {
    setError(lang === 'ar' ? 'تغيّرت البيانات من مستخدم آخر؛ أُعيد التحميل. راجع القيم ثم أعد المحاولة.' : 'The data was changed by another user; reloaded. Review and retry.');
    reload();
  }, [reload, lang]);
  const cmd = useAwCommand({ lang, onMessage: setError, onReload: conflict, onCurrent: conflict,
    onApplied: (saved) => {
      uncertain.clear(); setConfirming(false); touchedRef.current = {}; setTouched({}); setShowErrors(false);
      setNotice(t(`حُفظ الإصدار ${saved?.version}.`, `Saved version ${saved?.version}.`));
      setCurrent((old) => ({ ...(old || {}), configured: true, version: saved?.version }));
    } });

  const edit = (key) => (event) => {
    cmd.touch(); setNotice('');
    touchedRef.current = { ...touchedRef.current, [key]: true };
    setTouched((x) => ({ ...x, [key]: true }));
    uncertain.onEdit();
    const value = event.target.value;
    setForm((f) => ({ ...f, [key]: value }));
  };
  const errors = form ? profileErrors(form, ar) : {};
  const review = (event) => {
    event.preventDefault();
    if (!canWrite || uncertain.recheck || !form) return;
    setShowErrors(true);
    const first = PROFILE_FIELDS.find(([key]) => errors[key]);
    if (first) { formRef.current?.querySelector(`input[name="${first[0]}"]`)?.focus(); return; }
    setConfirming(true);
  };
  const confirm = () => {
    if (!canWrite || uncertain.recheck) return;
    cmd.run(() => profilePayload(form), async (body, key) => {
      try { return await finance.saveSupplierProfile(body, key); } catch (e) { uncertain.mark(awV2ErrorKind(e) === 'retry'); throw e; }
    });
  };

  if (loadError) {
    return <article className="panel"><p role="alert" className="form-error">{loadError}</p>
      <button type="button" className="btn-light" data-action="profile-reload" onClick={() => load().catch((e) => setLoadError(awV2Message(e, lang)))}>{t('إعادة التحميل', 'Reload')}</button></article>;
  }
  if (!form) return <article className="panel"><p role="status">{t('جارٍ التحميل...', 'Loading...')}</p></article>;

  const warnings = <>
    {uncertain.recheck === 'pending' ? <p className="aw2-badge aw2-state-warn" role="status" data-hint="profile-uncertain">{t(
      'قد يكون الحفظ السابق تم؛ جارٍ التحقق من الإصدار الحالي...', 'The previous save may have gone through; checking the current version...')}</p> : null}
    {uncertain.warned && !uncertain.recheck ? <p className="aw2-badge aw2-state-warn" role="status" data-hint="profile-uncertain">{t(
      `قد يكون الحفظ السابق تم؛ الإصدار الحالي ${current?.version ?? '—'}. راجع قبل الإرسال.`,
      `The previous save may have gone through; the current version is ${current?.version ?? '—'}. Check before sending.`)}</p> : null}
    {uncertain.recheck === 'failed' ? <p role="alert" className="form-error" data-hint="profile-recheck-failed">{t(
      'تعذّر التحقق من الإصدار الحالي؛ لا يمكن الإرسال قبل التحقق.', 'The current version could not be checked; sending is blocked until it is.')}
      <button type="button" className="btn-light" data-action="profile-recheck" onClick={uncertain.recheckNow}>{t('إعادة التحقق', 'Check again')}</button></p> : null}
    {!canWrite ? <p className="aw2-hint" role="status">{OFF_TEXT[ar ? 0 : 1]}</p> : null}
    {error ? <p role="alert" className="form-error">{error}</p> : null}
    {notice ? <p role="status">{notice}</p> : null}
  </>;

  if (confirming) {
    const payload = profilePayload(form);
    return <section className="panel" data-form="supplier-review"><h2>{t('مراجعة بيانات المنشأة', 'Review the company profile')}</h2>
      <dl className="finance-totals">{PROFILE_FIELDS.map(([key, a, e]) => <React.Fragment key={key}><dt>{t(a, e)}</dt><dd>{payload[key] || '—'}</dd></React.Fragment>)}</dl>
      {warnings}
      <button type="button" className="btn-primary" data-action="profile-confirm" disabled={!canWrite || cmd.busy || Boolean(uncertain.recheck)} onClick={confirm}>{t('تأكيد الحفظ', 'Confirm save')}</button>
      <button type="button" className="btn-light" data-action="profile-back" disabled={cmd.busy} onClick={() => setConfirming(false)}>{t('رجوع', 'Back')}</button>
    </section>;
  }
  return <form className="panel" data-form="supplier" ref={formRef} onSubmit={review} noValidate>
    <h2>{t('بيانات المنشأة (البائع)', 'Company (seller) profile')}</h2>
    <p className="muted">{t('كل حفظ ينشئ إصدارًا جديدًا ولا يغيّر السجلات السابقة. لا تُصدر RentIT فواتير ضريبية في هذه المرحلة.',
      'Each save creates a new version. RentIT issues no tax invoices in this phase.')}</p>
    {current?.configured ? <p>{t('الإصدار الحالي', 'Current version')}: {current.version}</p> : <p className="aw2-hint">{t('لم تُحفظ بيانات المنشأة بعد.', 'No company profile is saved yet.')}</p>}
    {PROFILE_FIELDS.map(([key, a, e]) => {
      const shown = (showErrors || touched[key]) ? errors[key] : '';
      return <div key={key}>
        <label>{t(a, e)}<input name={key} value={form[key]} dir={['vatNumber', 'crNumber', 'postalCode', 'email', 'legalNameEn'].includes(key) ? 'ltr' : undefined}
          aria-invalid={shown ? 'true' : undefined} aria-describedby={shown ? `profile-err-${key}` : undefined} onChange={edit(key)} /></label>
        {shown ? <span id={`profile-err-${key}`} className="form-error" role="alert">{shown}</span> : null}
      </div>;
    })}
    {warnings}
    <button className="btn-primary" type="submit" data-action="profile-review" disabled={!canWrite || Boolean(uncertain.recheck)}>{t('مراجعة وحفظ إصدار جديد', 'Review and save a new version')}</button>
  </form>;
}
