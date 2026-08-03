import React from 'react';
import { Navigate, useLocation, useNavigate } from 'react-router-dom';
import { FiArrowRight, FiCheckCircle, FiGrid } from 'react-icons/fi';
import { useAuth } from '../context/AuthContext';
import { useLang } from '../context/LangContext';
import { getWorkspaceBasePath, getWorkspaceRoleLabel, getWorkspaceRolesForSwitcher } from '../utils/workspaceRoles';

export default function WorkspaceChooser() {
  const { user, setActiveRole } = useAuth();
  const { lang } = useLang();
  const navigate = useNavigate();
  const location = useLocation();
  const roles = getWorkspaceRolesForSwitcher(user?.workspaceRoles || []);
  const returnPath = location.state?.from || '';

  if (!user) {
    return <Navigate to="/signin" replace />;
  }

  if (roles.length <= 1) {
    return <Navigate to={getWorkspaceBasePath(user.role)} replace />;
  }

  const copy = {
    ar: {
      kicker: 'اختيار مساحة العمل',
      title: 'أي مساحة تريد فتحها الآن؟',
      subtitle: 'هذا الحساب لديه أكثر من صلاحية. اختر المساحة المناسبة لمهمتك الحالية، ويمكنك التبديل لاحقاً من الشريط العلوي.',
      continue: 'فتح المساحة',
      current: 'نشطة حالياً',
    },
    en: {
      kicker: 'Workspace selection',
      title: 'Which workspace do you want to open?',
      subtitle: 'This account has multiple permissions. Choose the workspace for the current task; you can switch later from the top bar.',
      continue: 'Open workspace',
      current: 'Current',
    },
  }[lang === 'ar' ? 'ar' : 'en'];

  const chooseRole = (role) => {
    const nextPath = getWorkspaceBasePath(role);
    const targetPath = returnPath && returnPath.startsWith(nextPath) ? returnPath : nextPath;
    setActiveRole(role);
    if (role === 'admin' && nextPath.startsWith('/admin')) {
      window.location.assign(targetPath);
      return;
    }
    navigate(targetPath, { replace: true });
  };

  return (
    <section className="customer-login-page workspace-choice-page" dir={lang === 'ar' ? 'rtl' : 'ltr'}>
      <div className="customer-login-bg">
        <img alt="" src="/kumeel-live-learn-grow.jpeg" />
      </div>

      <div className="customer-login-layout">
        <div className="customer-login-info">
          <p className="customer-login-kicker">{copy.kicker}</p>
          <h1>{copy.title}</h1>
          <p>{copy.subtitle}</p>
          <div className="customer-login-principles">
            <span>{user.email}</span>
            <span>{user.name}</span>
          </div>
        </div>

        <div className="customer-login-card">
          <div className="customer-login-card-head">
            <span className="customer-login-lock">
              <FiGrid aria-hidden="true" />
            </span>
            <div>
              <p>{copy.kicker}</p>
              <h2>{getWorkspaceRoleLabel(user.role, lang)}</h2>
            </div>
          </div>

          <div className="customer-login-role-grid" role="list">
            {roles.map((role) => (
              <button
                className={user.role === role ? 'is-selected' : ''}
                key={role}
                onClick={() => chooseRole(role)}
                type="button"
              >
                <FiCheckCircle aria-hidden="true" />
                <span>{getWorkspaceRoleLabel(role, lang)}</span>
                <small>{user.role === role ? copy.current : copy.continue}</small>
                <FiArrowRight aria-hidden="true" />
              </button>
            ))}
          </div>
        </div>
      </div>
    </section>
  );
}
