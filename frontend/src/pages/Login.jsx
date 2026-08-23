import React, { useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { FiArrowRight, FiLock } from 'react-icons/fi';
import { Input } from '../components/ui';
import { useAuth } from '../context/AuthContext';
import { useLang } from '../context/LangContext';
import { impactHaptic, notificationHaptic } from '../utils/mobileNative';
import { getWorkspaceBasePath } from '../utils/workspaceRoles';

export default function Login() {
  const { lang } = useLang();
  const { login, loading, error } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');

  const copyMap = {
    en: {
      eyebrow: 'Private operations system',
      title: 'Enter where clarity becomes action.',
      subtitle:
        'One protected entrance. The system reads your permissions and leads you to the work that belongs to you.',
      email: 'Email address',
      password: 'Password',
      submit: 'Enter portal',
      loading: 'Opening portal...',
      helper: 'Secure access',
      owner: 'Authorized access',
      promise: 'Clarity before speed',
      secondary: 'Responsibility before claims',
      progress: 'Trace before appearance',
      accessNote: 'Your destination is determined securely from your account permissions.',
      emailHint: 'Use your assigned internal account.',
      passwordHint: 'Your session is protected and tied to your account.',
    },
    ar: {
      eyebrow: 'نظام عمليات خاص',
      title: 'ادخل حيث يتحول الوضوح إلى عمل.',
      subtitle:
        'مدخل واحد محمي. يقرأ النظام صلاحيات حسابك ويقودك إلى العمل الذي يخصك.',
      email: 'البريد الإلكتروني',
      password: 'كلمة المرور',
      submit: 'دخول البوابة',
      loading: 'جارٍ فتح البوابة...',
      helper: 'دخول آمن',
      owner: 'وصول مصرح',
      promise: 'الوضوح قبل السرعة',
      secondary: 'المسؤولية قبل الادعاء',
      progress: 'الأثر قبل الظهور',
      accessNote: 'يحدد النظام وجهتك بأمان من صلاحيات حسابك.',
      emailHint: 'استخدم حسابك الداخلي المخصص.',
      passwordHint: 'جلستك محمية ومرتبطة بحسابك.',
    },
  };

  const copyKey = lang === 'ar' ? 'ar' : 'en';
  const copy = copyMap[copyKey];

  const onSubmit = async (event) => {
    event.preventDefault();
    await impactHaptic('light');
    const nextUser = await login(email, password);
    if (nextUser) {
      await notificationHaptic('success');
      if (nextUser.mustChangePassword) {
        navigate('/change-password', { replace: true });
        return;
      }
      if (Array.isArray(nextUser.workspaceRoles) && nextUser.workspaceRoles.length > 1) {
        navigate('/choose-workspace', { replace: true, state: { from: location.state?.from || '' } });
        return;
      }
      const nextPath = location.state?.from || getWorkspaceBasePath(nextUser.role);
      if (nextUser.role === 'admin' && String(nextPath).startsWith('/admin')) {
        window.location.assign(nextPath);
        return;
      }
      navigate(nextPath, { replace: true });
    } else {
      await notificationHaptic('error');
    }
  };

  return (
    <section className="customer-login-page" dir={lang === 'ar' ? 'rtl' : 'ltr'}>
      <div className="customer-login-bg" aria-hidden="true">
        <span className="customer-login-orbit customer-login-orbit-one" />
        <span className="customer-login-orbit customer-login-orbit-two" />
        <span className="customer-login-origin" />
      </div>

      <div className="customer-login-layout">
        <div className="customer-login-info">
          <p className="customer-login-kicker">{copy.eyebrow}</p>
          <h1>{copy.title}</h1>
          <p>{copy.subtitle}</p>

          <div className="customer-login-principles" aria-label={copy.eyebrow}>
            {[copy.promise, copy.secondary, copy.progress].map((principle, index) => (
              <div key={principle}>
                <span>{String(index + 1).padStart(2, '0')}</span>
                <strong>{principle}</strong>
              </div>
            ))}
          </div>
        </div>

        <form className="customer-login-card" action="/signin" method="get" onSubmit={onSubmit}>
          <div className="customer-login-card-head">
            <span className="customer-login-lock">
              <FiLock aria-hidden="true" />
            </span>
            <div>
              <p>{copy.owner}</p>
              <h2>{copy.helper}</h2>
            </div>
          </div>

          <label className="customer-login-field">
            <span>{copy.email}</span>
            <Input
              autoComplete="username"
              className="input"
              name="email"
              type="email"
              inputMode="email"
              autoCapitalize="none"
              autoCorrect="off"
              value={email}
              onChange={(event) => setEmail(event.target.value)}
              required
            />
            <small>{copy.emailHint}</small>
          </label>

          <label className="customer-login-field">
            <span>{copy.password}</span>
            <Input
              autoComplete="current-password"
              className="input"
              name="password"
              type="password"
              value={password}
              onChange={(event) => setPassword(event.target.value)}
              required
            />
            <small>{copy.passwordHint}</small>
          </label>

          {error ? <p className="error-text">{error}</p> : null}
          {location.state?.passwordChanged ? (
            <p className="success-text" role="status">
              {lang === 'ar' ? 'تم حفظ كلمة المرور الجديدة. سجّل الدخول بها الآن.' : 'Your new password was saved. Sign in with it now.'}
            </p>
          ) : null}

          <p className="customer-login-access-note">
            <FiLock aria-hidden="true" />
            <span>{copy.accessNote}</span>
          </p>

          <button className="btn-primary customer-login-submit" disabled={loading} type="submit">
            {loading ? copy.loading : copy.submit}
            <FiArrowRight aria-hidden="true" />
          </button>
        </form>
      </div>
    </section>
  );
}
