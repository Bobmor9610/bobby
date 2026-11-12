import React, { createContext, useContext, useEffect, useMemo, useState } from 'react';
import { authService } from '../services/api';
import { removeStorage, writeStorage } from '../lib/storage';

const AuthContext = createContext();

const normalizeRole = (role) => {
  return role || '';
};

const ACTIVE_WORKSPACE_ROLES = ['admin', 'customer_service', 'operations_manager', 'excel_uploader', 'accountant', 'technician', 'customer'];

const normalizeWorkspaceRoles = (roles = [], fallbackRole = '') => {
  const merged = [...(Array.isArray(roles) ? roles : [roles]), fallbackRole]
    .map((role) => normalizeRole(role))
    .filter((role) => Boolean(role) && ACTIVE_WORKSPACE_ROLES.includes(role));
  return [...new Set(merged)];
};

const resolveWorkspaceRole = (requestedRole, roles = [], fallbackRole = '') => {
  const workspaceRoles = normalizeWorkspaceRoles(roles, fallbackRole);
  const normalizedRequestedRole = normalizeRole(requestedRole);
  if (normalizedRequestedRole && workspaceRoles.includes(normalizedRequestedRole)) {
    return normalizedRequestedRole;
  }
  if (workspaceRoles.includes('admin')) {
    return 'admin';
  }
  if (workspaceRoles.includes('customer_service')) {
    return 'customer_service';
  }
  if (workspaceRoles.includes('operations_manager')) {
    return 'operations_manager';
  }
  if (workspaceRoles.includes('excel_uploader')) {
    return 'excel_uploader';
  }
  if (workspaceRoles.includes('accountant')) {
    return 'accountant';
  }
  if (workspaceRoles.includes('technician')) {
    return 'technician';
  }
  if (workspaceRoles.includes('customer')) {
    return 'customer';
  }
  return workspaceRoles[0] || '';
};

export const normalizeUser = (user) => {
  if (!user) {
    return null;
  }

  const workspaceRoles = normalizeWorkspaceRoles(user.workspaceRoles || user.roles, user.role);
  const systemAuthorities = [...new Set(
    (Array.isArray(user.systemAuthorities) ? user.systemAuthorities : [])
      .map((value) => String(value || '').trim())
      .filter((value) => value === 'system_owner')
  )];

  return {
    ...user,
    role: resolveWorkspaceRole(user.role, workspaceRoles, user.role),
    workspaceRoles,
    systemAuthorities,
  };
};

export const AuthProvider = ({ children }) => {
  const [user, setUser] = useState(null);
  const [token, setToken] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);

  useEffect(() => {
    if (typeof window === 'undefined') {
      return undefined;
    }

    const handleInvalidSession = () => {
      setUser(null);
      setToken(null);
      setError('انتهت الجلسة. يرجى تسجيل الدخول مرة أخرى.');
      removeStorage('authToken');
      removeStorage('authUser');
    };

    window.addEventListener('auth-invalidated', handleInvalidSession);
    return () => window.removeEventListener('auth-invalidated', handleInvalidSession);
  }, []);

  useEffect(() => {
    let active = true;

    const initializeSession = async () => {
      try {
        const response = await authService.getSession();
        const nextUser = normalizeUser(response.data?.user);
        if (!nextUser) {
          throw new Error('Session response is incomplete');
        }
        if (!active) return;
        setToken('cookie-session');
        setUser(nextUser);
        setError(null);
        removeStorage('authToken');
        writeStorage('authUser', JSON.stringify(nextUser));
      } catch (err) {
        if (!active) return;
        setUser(null);
        setToken(null);
        removeStorage('authToken');
        removeStorage('authUser');
        if (Number(err?.response?.status || 0) !== 401) {
          setError('تعذر التحقق من الجلسة. يرجى المحاولة مرة أخرى.');
        }
      } finally {
        if (active) {
          setLoading(false);
        }
      }
    };

    initializeSession();
    return () => {
      active = false;
    };
  }, []);

  const persistAuthState = (nextUser) => {
    setToken('cookie-session');
    setUser(nextUser);
    removeStorage('authToken');
    writeStorage('authUser', JSON.stringify(nextUser));
  };

  const login = async (email, password, workspaceRole = '') => {
    try {
      setLoading(true);
      setError(null);
      setUser(null);
      setToken(null);
      removeStorage('authToken');
      removeStorage('authUser');
      const response = await authService.login(email, password, workspaceRole);
      const nextUser = normalizeUser(response.data?.user);

      if (!nextUser) {
        throw new Error('Login response is incomplete');
      }

      persistAuthState(nextUser);
      return nextUser;
    } catch (err) {
      const message = err?.response?.data?.message || err.message || 'Sign in failed';
      setError(message);
      return null;
    } finally {
      setLoading(false);
    }
  };

  const logout = () => {
    setUser(null);
    setToken(null);
    setError(null);
    removeStorage('authToken');
    removeStorage('authUser');
    authService.logout().catch(() => {});
  };

  const changePassword = async (newPassword, confirmPassword) => {
    try {
      setLoading(true);
      setError(null);
      await authService.changePassword(newPassword, confirmPassword);
      setUser(null);
      setToken(null);
      removeStorage('authToken');
      removeStorage('authUser');
      return true;
    } catch (err) {
      setError(err?.response?.data?.message || err.message || 'Password change failed');
      return false;
    } finally {
      setLoading(false);
    }
  };

  const setActiveRole = (nextRole) => {
    setUser((current) => {
      const normalizedCurrent = normalizeUser(current);
      if (!normalizedCurrent) {
        return current;
      }

      const resolvedRole = resolveWorkspaceRole(nextRole, normalizedCurrent.workspaceRoles, normalizedCurrent.role);
      if (!resolvedRole || resolvedRole === normalizedCurrent.role) {
        return normalizedCurrent;
      }

      const nextUser = {
        ...normalizedCurrent,
        role: resolvedRole,
      };
      writeStorage('authUser', JSON.stringify(nextUser));
      return nextUser;
    });
  };

  const permissions = useMemo(
    () => ({
      canCreateOrders: ['admin', 'customer_service'].includes(user?.role),
      canManageStatuses: ['admin', 'operations_manager', 'technician'].includes(user?.role),
      canViewBoard: ['admin', 'customer_service', 'operations_manager', 'excel_uploader', 'technician', 'customer'].includes(user?.role),
      canManageSystem: user?.role === 'admin',
      canManageExcelImports: ['admin', 'excel_uploader'].includes(user?.role),
    }),
    [user?.role]
  );

  const value = {
    user,
    token,
    loading,
    error,
    login,
    changePassword,
    setActiveRole,
    logout,
    register: async () => false,
    permissions,
    isAdmin: user?.role === 'admin',
  };

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
};

export const useAuth = () => {
  const context = useContext(AuthContext);
  if (!context) {
    throw new Error('useAuth must be used within AuthProvider');
  }
  return context;
};
