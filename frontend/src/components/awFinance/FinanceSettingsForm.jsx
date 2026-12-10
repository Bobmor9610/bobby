import React, { useCallback, useEffect, useRef, useState } from 'react';
import finance from '../../repositories/financeRepository';
import { normalizeMoneyInput } from '../../utils/awMoneyText';
import { awV2ErrorKind, awV2Message } from '../../utils/awV2';
import useAwCommand from '../awV2/useAwCommand';
import { formFromSettings, settingsErrors, settingsPayload } from './financeSettingsRules';
import useUncertainEdit from './useUncertainEdit';

const OFF_TEXT = ['الحفظ غير مفعّل حاليًا.', 'Saving is not enabled right now.'];
const KEYS = ['payoutOwnerThreshold', 'lateCollectionMinutes'];

// Accounting settings: payout owner threshold (money text) and late-recording minutes (integer), saved against the stored version.
export default function FinanceSettingsForm({ lang, canWrite }) {
  const ar = lang === 'ar';
  const t = (a, e) => (ar ? a : e);
  const [form, setForm] = useState(null);
  const [loadError, setLoadError] = useState('');
  const touchedRef = useRef({});
  const [touched, setTouched] = useState({});
  const [showErrors, setShowErrors] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const formRef = useRef(null);

  // Fresh server values, with only the fields the user touched laid back over them (another owner's change is not reverted).
  const rebuild = useCallback((fresh) => {
    setForm((old) => {
      const next = formFromSettings(fresh);
      if (old) Object.keys(touchedRef.current).forEach((key) => { next[key] = old[key]; });
      return next;
    });
  }, []);
  const load = useCallback(() => finance.settings().then((fresh) => { rebuild(fresh); setLoadError(''); }), [rebuild]);
  useEffect(() => { load().catch((e) => setLoadError(awV2Message(e, lang))); }, [load, lang]);

  const uncertain = useUncertainEdit(load);
  const reload = useCallback(() => load().catch((e) => setError(awV2Message(e, lang))), [load, lang]);
  // Owner-page wording for a version conflict or any other reload-kind failure (the AW request text talks about a request).
  const conflict = useCallback(() => {
    setError(lang === 'ar' ? 'تغيّرت البيانات من مستخدم آخر؛ أُعيد التحميل. راجع القيم ثم أعد المحاولة.' : 'The data was changed by another user; reloaded. Review and retry.');
    reload();
  }, [reload, lang]);
  const cmd = useAwCommand({ lang, onMessage: setError, onReload: conflict, onCurrent: conflict,
    onApplied: (saved) => {
      uncertain.clear(); touchedRef.current = {}; setTouched({}); setShowErrors(false);
      setForm((f) => ({ ...f, version: saved?.version ?? f.version, payoutOwnerThreshold: normalizeMoneyInput(f.payoutOwnerThreshold) }));
      setNotice(t('حُفظت الإعدادات.', 'Settings saved.'));
    } });

  const edit = (key) => (event) => {
    cmd.touch(); setNotice('');
    touchedRef.current = { ...touchedRef.current, [key]: true };
    setTouched((x) => ({ ...x, [key]: true }));
    uncertain.onEdit();
    const value = event.target.value;
    setForm((f) => ({ ...f, [key]: value }));
  };
  const errors = form ? settingsErrors(form, ar) : {};
  const save = (event) => {
    event.preventDefault();
    if (!canWrite || uncertain.recheck || !form) return;
    setShowErrors(true);
    const first = KEYS.find((key) => errors[key]);
    if (first) { formRef.current?.querySelector(`input[name="${first}"]`)?.focus(); return; }
    cmd.run(() => settingsPayload(form), async (body, key) => {
      try { return await finance.saveSettings(body, key); } catch (e) { uncertain.mark(awV2ErrorKind(e) === 'retry'); throw e; }
    });
  };

  if (loadError) {
    return <article className="panel"><p role="alert" className="form-error">{loadError}</p>
      <button type="button" className="btn-light" data-action="settings-reload" onClick={() => load().catch((e) => setLoadError(awV2Message(e, lang)))}>{t('إعادة التحميل', 'Reload')}</button></article>;
  }
  if (!form) return <article className="panel"><p role="status">{t('جارٍ التحميل...', 'Loading...')}</p></article>;
  const field = (key, arLabel, enLabel, inputMode) => {
    const shown = (showErrors || touched[key]) ? errors[key] : '';
    return <div><label>{t(arLabel, enLabel)}<input name={key} inputMode={inputMode} dir="ltr" value={form[key]} aria-invalid={shown ? 'true' : undefined}
      aria-describedby={shown ? `settings-err-${key}` : undefined} onChange={edit(key)} /></label>
    {shown ? <span id={`settings-err-${key}`} className="form-error" role="alert">{shown}</span> : null}</div>;
  };
  return <form className="panel" data-form="settings" ref={formRef} onSubmit={save} noValidate>
    <h2>{t('إعدادات المحاسبة', 'Accounting settings')}</h2>
    <p>{t('الإصدار الحالي', 'Current version')}: {form.version}</p>
    {field('payoutOwnerThreshold', 'حد تأكيد المالك لدفعات الصرف (ر.س)', 'Owner confirmation threshold (SAR)', 'decimal')}
    <p className="aw2-hint">{t('ينطبق الحد حين يكون في النظام محاسب واحد نشط فقط: دفعة الصرف التي يتجاوز مبلغها الحد يؤكدها مالك النظام. القيمة 0.00 تعني أن كل دفعة تحتاج تأكيد المالك إلى أن يرفع الحد.',
      'The limit applies only while one accountant is active: a payout batch above it is confirmed by the system owner. 0.00 means every batch needs the owner until the limit is raised.')}</p>
    {field('lateCollectionMinutes', 'دقائق علامة التسجيل المتأخر (من 1 إلى 1440)', 'Late recording minutes (1 to 1440)', 'numeric')}
    {uncertain.recheck === 'pending' ? <p className="aw2-badge aw2-state-warn" role="status" data-hint="settings-uncertain">{t(
      'قد يكون الحفظ السابق تم؛ جارٍ التحقق من الإعدادات الحالية...', 'The previous save may have gone through; checking the current settings...')}</p> : null}
    {uncertain.warned && !uncertain.recheck ? <p className="aw2-badge aw2-state-warn" role="status" data-hint="settings-uncertain">{t(
      `قد يكون الحفظ السابق تم؛ الإصدار الحالي ${form.version}. راجع القيم قبل الإرسال.`, `The previous save may have gone through; the current version is ${form.version}. Check the values before sending.`)}</p> : null}
    {uncertain.recheck === 'failed' ? <p role="alert" className="form-error" data-hint="settings-recheck-failed">{t(
      'تعذّر التحقق من الإعدادات الحالية؛ لا يمكن الإرسال قبل التحقق.', 'The current settings could not be checked; sending is blocked until they are.')}
      <button type="button" className="btn-light" data-action="settings-recheck" onClick={uncertain.recheckNow}>{t('إعادة التحقق', 'Check again')}</button></p> : null}
    {!canWrite ? <p className="aw2-hint" role="status">{OFF_TEXT[ar ? 0 : 1]}</p> : null}
    {error ? <p role="alert" className="form-error">{error}</p> : null}
    {notice ? <p role="status">{notice}</p> : null}
    <button className="btn-primary" type="submit" data-action="settings-save" disabled={!canWrite || cmd.busy || Boolean(uncertain.recheck)}>{t('حفظ', 'Save')}</button>
  </form>;
}
