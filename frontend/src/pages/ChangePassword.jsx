import React, { useEffect, useState } from 'react';
import { Navigate, useNavigate } from 'react-router-dom';
import { FiKey, FiLock } from 'react-icons/fi';
import { Input } from '../components/ui';
import { useAuth } from '../context/AuthContext';
import { useLang } from '../context/LangContext';

const copy = {
  ar: {
    eyebrow: 'حماية الحساب', title: 'اختر كلمة مرور جديدة',
    hint: 'هذا التغيير مطلوب مرة واحدة. بعد الحفظ لن يطلبه النظام مجددًا لهذا الحساب.',
    password: 'كلمة المرور الجديدة', confirm: 'تأكيد كلمة المرور الجديدة',
    policy: '12 حرفًا على الأقل، وتتضمن حرفًا كبيرًا وصغيرًا ورقمًا ورمزًا.',
    mismatch: 'كلمتا المرور غير متطابقتين.', submit: 'حفظ كلمة المرور', saving: 'جارٍ الحفظ...',
  },
  en: {
    eyebrow: 'Account protection', title: 'Choose a new password',
    hint: 'This is required once. After it is saved, this account will not be asked again.',
    password: 'New password', confirm: 'Confirm new password',
    policy: 'At least 12 characters with uppercase, lowercase, number, and symbol.',
    mismatch: 'The passwords do not match.', submit: 'Save password', saving: 'Saving...',
  },
};

export default function ChangePassword() {
  const { user, token, loading, error, changePassword } = useAuth();
  const { lang } = useLang();
  const navigate = useNavigate();
  const ui = copy[lang] || copy.en;
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [localError, setLocalError] = useState('');

  useEffect(() => {
    if (token && user && !user.mustChangePassword) navigate('/', { replace: true });
  }, [navigate, token, user]);

  if (!loading && !token) return <Navigate to="/signin" replace />;

  const submit = async (event) => {
    event.preventDefault();
    setLocalError('');
    if (newPassword !== confirmPassword) {
      setLocalError(ui.mismatch);
      return;
    }
    const changed = await changePassword(newPassword, confirmPassword);
    if (changed) navigate('/signin', { replace: true, state: { passwordChanged: true } });
  };

  return (
    <section className="customer-login-page password-change-page" dir={lang === 'ar' ? 'rtl' : 'ltr'}>
      <div className="customer-login-layout password-change-layout">
        <div className="customer-login-info"><p className="customer-login-kicker">{ui.eyebrow}</p><h1>{ui.title}</h1><p>{ui.hint}</p></div>
        <form className="customer-login-card" onSubmit={submit}>
          <div className="customer-login-card-head"><span className="customer-login-lock"><FiKey aria-hidden="true" /></span><div><p>{ui.eyebrow}</p><h2>{ui.title}</h2></div></div>
          <label className="customer-login-field"><span>{ui.password}</span><Input autoComplete="new-password" className="input" minLength={12} name="new-password" onChange={(event) => setNewPassword(event.target.value)} required type="password" value={newPassword} /><small>{ui.policy}</small></label>
          <label className="customer-login-field"><span>{ui.confirm}</span><Input autoComplete="new-password" className="input" minLength={12} name="confirm-password" onChange={(event) => setConfirmPassword(event.target.value)} required type="password" value={confirmPassword} /></label>
          {localError || error ? <p className="error-text" role="alert">{localError || error}</p> : null}
          <p className="customer-login-access-note"><FiLock aria-hidden="true" /><span>{ui.hint}</span></p>
          <button className="btn-primary customer-login-submit" disabled={loading} type="submit">{loading ? ui.saving : ui.submit}</button>
        </form>
      </div>
    </section>
  );
}
