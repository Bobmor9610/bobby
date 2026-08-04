import React, { useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { FiArrowRight, FiCheckCircle, FiLock, FiMonitor, FiShield, FiUsers } from 'react-icons/fi';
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
  const [workspaceRole, setWorkspaceRole] = useState('');
  const roleButtonRefs = useRef([]);

  const copyMap = {
    en: {
      eyebrow: 'Customer Care Portal',
      title: 'Enter the customer service command center',
      subtitle:
        'A unified gateway for customer care, operations follow-up, connected programs, and clear request control.',
      email: 'Email address',
      password: 'Password',
      submit: 'Enter portal',
      loading: 'Opening portal...',
      helper: 'Secure access',
      owner: 'Kumeel Al Nahab',
      promise: 'Live • Learn • Grow',
      secondary: 'Dream • Plan • Do',
      progress: 'Progress over perfection',
      security: 'Protected workspace',
      programs: 'Connected program control',
      teams: 'Customer and operations follow-up',
      rolesTitle: 'Authorized access',
      roleSelectorTitle: 'Account type',
      roleSelectorHint: 'Choose the workspace that matches the account you received.',
      roleNotSure: 'Not sure',
      roles: [
        { id: 'admin', label: 'Admin', description: 'System control and customer accounts' },
        { id: 'operations_manager', label: 'Operations', description: 'Orders, technicians, and scheduling' },
        { id: 'excel_uploader', label: 'Excel uploader', description: 'Import and validate work order files' },
        { id: 'technician', label: 'Technician', description: 'Assigned jobs and field updates' },
        { id: 'customer', label: 'Customer', description: 'Customer portal access' },
      ],
      emailHint: 'Use your assigned internal account.',
      passwordHint: 'Your password is encrypted and session-based.',
    },
    ar: {
      eyebrow: 'بوابة خدمة العملاء',
      title: 'ادخل إلى مركز قيادة خدمة العملاء',
      subtitle:
        'بوابة موحدة لخدمة العملاء، متابعة العمليات، التحكم في البرامج المربوطة، وإدارة الطلبات بوضوح.',
      email: 'البريد الإلكتروني',
      password: 'كلمة المرور',
      submit: 'دخول البوابة',
      loading: 'جارٍ فتح البوابة...',
      helper: 'دخول آمن',
      owner: 'كميل ال نهاب',
      promise: 'Live • Learn • Grow',
      secondary: 'Dream • Plan • Do',
      progress: 'Progress over perfection',
      security: 'مساحة عمل محمية',
      programs: 'تحكم في البرامج المربوطة',
      teams: 'متابعة العملاء والعمليات',
      rolesTitle: 'الدخول المصرح',
      roleSelectorTitle: 'نوع الحساب',
      roleSelectorHint: 'اختر مساحة العمل المطابقة للحساب الذي تم تسليمه لك.',
      roleNotSure: 'غير متأكد',
      roles: [
        { id: 'admin', label: 'الإدارة', description: 'تحكم النظام وحسابات العملاء' },
        { id: 'operations_manager', label: 'العمليات', description: 'الطلبات والفنيين والجدولة' },
        { id: 'excel_uploader', label: 'رافع الإكسل', description: 'رفع ملفات أوامر العمل والتحقق منها' },
        { id: 'technician', label: 'الفني', description: 'المهام المسندة وتحديثات الميدان' },
        { id: 'customer', label: 'العميل', description: 'الدخول إلى بوابة العميل' },
      ],
      emailHint: 'استخدم حسابك الداخلي المخصص.',
      passwordHint: 'كلمة المرور محمية والجلسة مرتبطة بحسابك.',
    },
  };

  const copyKey = lang === 'ar' ? 'ar' : 'en';
  const copy = copyMap[copyKey];
  const roleValues = ['', ...copy.roles.map((role) => role.id)];

  const selectRoleByIndex = (index) => {
    const nextIndex = (index + roleValues.length) % roleValues.length;
    setWorkspaceRole(roleValues[nextIndex]);
    roleButtonRefs.current[nextIndex]?.focus();
  };

  const onRoleKeyDown = (event, index) => {
    const nextIndexByKey = {
      ArrowDown: index + 1,
      ArrowRight: index + 1,
      ArrowLeft: index - 1,
      ArrowUp: index - 1,
      End: roleValues.length - 1,
      Home: 0,
    };
    if (!(event.key in nextIndexByKey)) return;
    event.preventDefault();
    selectRoleByIndex(nextIndexByKey[event.key]);
  };

  const onSubmit = async (event) => {
    event.preventDefault();
    await impactHaptic('light');
    const nextUser = await login(email, password, workspaceRole);
    if (nextUser) {
      await notificationHaptic('success');
      if (!workspaceRole && Array.isArray(nextUser.workspaceRoles) && nextUser.workspaceRoles.length > 1) {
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
      <div className="customer-login-bg">
        <img alt="" src="/kumeel-night-progress.jpeg" />
      </div>

      <div className="customer-login-layout">
        <div className="customer-login-info">
          <p className="customer-login-kicker">{copy.eyebrow}</p>
          <h1>{copy.title}</h1>
          <p>{copy.subtitle}</p>

          <div className="customer-login-principles">
            <span>{copy.promise}</span>
            <span>{copy.secondary}</span>
            <span>{copy.progress}</span>
          </div>

          <div className="customer-login-features">
            <article>
              <FiShield aria-hidden="true" />
              <strong>{copy.security}</strong>
            </article>
            <article>
              <FiMonitor aria-hidden="true" />
              <strong>{copy.programs}</strong>
            </article>
            <article>
              <FiUsers aria-hidden="true" />
              <strong>{copy.teams}</strong>
            </article>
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

          <div className="customer-login-role-picker">
            <div>
              <span>{copy.roleSelectorTitle}</span>
              <small>{copy.roleSelectorHint}</small>
            </div>
            <div className="customer-login-role-grid" role="radiogroup" aria-label={copy.roleSelectorTitle}>
              <button
                className={!workspaceRole ? 'is-selected' : ''}
                onClick={() => setWorkspaceRole('')}
                onKeyDown={(event) => onRoleKeyDown(event, 0)}
                ref={(node) => { roleButtonRefs.current[0] = node; }}
                role="radio"
                aria-checked={!workspaceRole}
                tabIndex={!workspaceRole ? 0 : -1}
                type="button"
              >
                <FiCheckCircle aria-hidden="true" />
                <span>{copy.roleNotSure}</span>
              </button>
              {copy.roles.map((role, index) => (
                <button
                  className={workspaceRole === role.id ? 'is-selected' : ''}
                  key={role.id}
                  onClick={() => setWorkspaceRole(role.id)}
                  onKeyDown={(event) => onRoleKeyDown(event, index + 1)}
                  ref={(node) => { roleButtonRefs.current[index + 1] = node; }}
                  role="radio"
                  aria-checked={workspaceRole === role.id}
                  tabIndex={workspaceRole === role.id ? 0 : -1}
                  type="button"
                >
                  <FiCheckCircle aria-hidden="true" />
                  <span>{role.label}</span>
                  <small>{role.description}</small>
                </button>
              ))}
            </div>
          </div>

          <button className="btn-primary customer-login-submit" disabled={loading} type="submit">
            {loading ? copy.loading : copy.submit}
            <FiArrowRight aria-hidden="true" />
          </button>

          <div className="customer-login-roles">
            <span>{copy.rolesTitle}</span>
            <div>
              {copy.roles.map((role) => (
                <small key={role.id}>
                  <FiCheckCircle aria-hidden="true" />
                  {role.label}
                </small>
              ))}
            </div>
          </div>
        </form>
      </div>
    </section>
  );
}
