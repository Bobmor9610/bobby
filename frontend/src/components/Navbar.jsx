import { getOperationsOrderRoute } from '../utils/operations/taskRoutes';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import toast from 'react-hot-toast';
import { FiBell, FiChevronDown, FiGrid, FiLogOut, FiRepeat, FiUser } from 'react-icons/fi';
import { useAuth } from '../context/AuthContext';
import { useLang } from '../context/LangContext';
import ThemeSwitch from './ThemeSwitch';
import { notificationsService } from '../services/api';
import { sendAppNotification } from '../utils/mobileNative';
import { getWorkspaceBasePath, getWorkspaceRoleLabel, getWorkspaceRolesForSwitcher } from '../utils/workspaceRoles';

function resolveNotificationTargetPath(role, relatedOrderId) {
  const basePath = getWorkspaceBasePath(role);
  const orderId = Number(relatedOrderId || 0);
  if (Number.isSafeInteger(orderId) && orderId > 0) {
    if (role === 'technician') return `/technician/orders/${orderId}`;
    if (['admin', 'operations_manager', 'customer_service'].includes(role)) return getOperationsOrderRoute(role, orderId);
  }
  return basePath;
}

// Day-close reminder and summary (gap 8) open the end-of-day report of the date in their body.
const DAY_CLOSE_NOTIFICATION_KINDS = new Set(['day_close_reminder', 'day_close_summary']);
export function resolveDayCloseNotificationPath(role, body) {
  const base = role === 'operations_manager' ? '/operations-manager' : role === 'admin' ? '/admin' : '';
  if (!base) return '';
  const match = String(body || '').match(/تاريخ التشغيل: (\d{4}-\d{2}-\d{2})/);
  return `${base}/operations-date${match ? `?date=${match[1]}` : ''}`;
}

export function NotificationMenu() {
  const { token, user } = useAuth();
  const { lang } = useLang();
  const location = useLocation();
  const navigate = useNavigate();
  const [open, setOpen] = useState(false);
  const [items, setItems] = useState([]);
  const [unreadCount, setUnreadCount] = useState(0);
  const panelRef = useRef(null);
  const seenIdsRef = useRef(new Set());
  const initializedRef = useRef(false);
  const loadingRef = useRef(false);
  const refreshDebounceTimerRef = useRef(null);
  const rateLimitedUntilRef = useRef(0);
  const accountScope = `${token || ''}:${user?.id || ''}:${user?.role || ''}`;
  const accountScopeRef = useRef(accountScope);
  accountScopeRef.current = accountScope;

  useEffect(() => {
    setItems([]);
    setUnreadCount(0);
    initializedRef.current = false;
    seenIdsRef.current = new Set();
  }, [token, user?.id, user?.role, user?.mustChangePassword]);

  const loadNotifications = useCallback(async () => {
    if (!token || user?.mustChangePassword) {
      return null;
    }
    if (Date.now() < rateLimitedUntilRef.current) {
      return null;
    }

    if (loadingRef.current === accountScope) {
      return null;
    }

    try {
      loadingRef.current = accountScope;
      const response = await notificationsService.list();
      if (accountScopeRef.current !== accountScope) return null;
      const notifications = response.data?.notifications || [];
      const nextUnreadCount = Number(response.data?.unreadCount || 0);
      setItems(notifications);
      setUnreadCount(nextUnreadCount);

      if (!initializedRef.current) {
        notifications.forEach((item) => seenIdsRef.current.add(item.id));
        initializedRef.current = true;
        // The list request may have completed before this first inbox request.
        // Refresh data without replaying historical notifications as toasts.
        if (notifications.some((item) => item.relatedOrderId)) {
          window.dispatchEvent(new CustomEvent('operations-updated'));
        }
        return { notifications, unreadCount: nextUnreadCount };
      }

      const newNotifications = notifications.filter((item) => !seenIdsRef.current.has(item.id));
      let shouldRefreshOperations = false;

      newNotifications.forEach((item) => {
        seenIdsRef.current.add(item.id);
        shouldRefreshOperations = shouldRefreshOperations || Boolean(item.relatedOrderId);
        if (item.isRead) return;
        toast(item.title, { duration: item.kind === 'new_order_today' ? 12000 : 4500 });
        sendAppNotification({ key: `navbar-notification-${item.id}`, title: item.title, body: item.body });
      });

      if (shouldRefreshOperations) {
        window.dispatchEvent(new CustomEvent('operations-updated'));
      }

      return { notifications, unreadCount: nextUnreadCount };
    } catch (error) {
      if (Number(error?.response?.status || 0) === 429) {
        rateLimitedUntilRef.current = Date.now() + 15000;
      }
      return null;
    } finally {
      if (loadingRef.current === accountScope) loadingRef.current = false;
    }
  }, [accountScope, token, user?.mustChangePassword]);

  useEffect(() => {
    setOpen(false);
  }, [location.pathname, location.hash]);

  useEffect(() => {
    if (!token || user?.mustChangePassword) {
      return undefined;
    }

    loadNotifications();
    const intervalId = window.setInterval(loadNotifications, 60000);
    const refreshNotifications = () => {
      if (refreshDebounceTimerRef.current) {
        window.clearTimeout(refreshDebounceTimerRef.current);
      }
      refreshDebounceTimerRef.current = window.setTimeout(() => {
        refreshDebounceTimerRef.current = null;
        loadNotifications();
      }, 800);
    };
    window.addEventListener('operations-updated', refreshNotifications);

    return () => {
      window.clearInterval(intervalId);
      window.removeEventListener('operations-updated', refreshNotifications);
      if (refreshDebounceTimerRef.current) {
        window.clearTimeout(refreshDebounceTimerRef.current);
      }
    };
  }, [loadNotifications, token, user?.mustChangePassword]);

  useEffect(() => {
    if (!open || typeof window === 'undefined') {
      return undefined;
    }

    const handlePointerDown = (event) => {
      if (panelRef.current && !panelRef.current.contains(event.target)) {
        setOpen(false);
      }
    };

    const handleEscape = (event) => {
      if (event.key === 'Escape') {
        setOpen(false);
      }
    };

    window.addEventListener('mousedown', handlePointerDown);
    window.addEventListener('touchstart', handlePointerDown, { passive: true });
    window.addEventListener('keydown', handleEscape);

    return () => {
      window.removeEventListener('mousedown', handlePointerDown);
      window.removeEventListener('touchstart', handlePointerDown);
      window.removeEventListener('keydown', handleEscape);
    };
  }, [open]);

  const openNotification = async (item) => {
    if (!item?.isRead) {
      try {
        await notificationsService.markRead(item.id);
      } catch {
        // ignore read failures; panel still opens
      }
      setItems((current) => current.map((entry) => (entry.id === item.id ? { ...entry, isRead: true } : entry)));
      setUnreadCount((current) => Math.max(0, current - 1));
    }

    setOpen(false);
    if (DAY_CLOSE_NOTIFICATION_KINDS.has(item?.kind)) {
      const path = resolveDayCloseNotificationPath(user?.role, item.body);
      if (path) navigate(path);
      return;
    }
    // Additional-works finance alerts (monitoring cron) carry no order: the accountant lands on the requests queue.
    if (item?.kind === 'aw_finance') {
      if (user?.role === 'accountant') navigate('/accountant/requests');
      return;
    }
    if (item?.relatedOrderId) {
      navigate(resolveNotificationTargetPath(user?.role, item.relatedOrderId));
      window.dispatchEvent(new CustomEvent('operations-updated'));
    }
  };

  const toggleOpen = async () => {
    const nextOpen = !open;
    setOpen(nextOpen);

    if (!nextOpen) {
      return;
    }

    const latest = await loadNotifications();
    const freshUnreadCount = Number(latest?.unreadCount || 0);
    if (freshUnreadCount > 0) {
      await notificationsService.markAllRead();
      setItems((current) => current.map((item) => ({ ...item, isRead: true })));
      setUnreadCount(0);
    }
  };

  if (!token || user?.mustChangePassword) {
    return null;
  }

  return (
    <div className="notification-wrap" ref={panelRef}>
      <button className="notification-button" onClick={toggleOpen} type="button">
        <FiBell aria-hidden="true" />
        <span>{lang === 'ar' ? 'الإشعارات' : 'Notifications'}</span>
        {unreadCount ? <span className="notification-count">{unreadCount}</span> : null}
      </button>
      {user?.role === 'operations_manager' && items.some((item) => !item.isRead && item.kind === 'new_order_today') ? (
        <button className="notification-today-alert" type="button" role="status" onClick={() => setOpen(true)}>
          {lang === 'ar' ? 'تنبيه: توجد مهام جديدة مستحقة اليوم' : 'Alert: new tasks are due today'}
        </button>
      ) : null}

      {open ? (
        <div className="notification-panel">
          <button type="button" className="notification-item" onClick={() => {
            window.dispatchEvent(new Event('open-notification-settings'));
            setOpen(false);
          }}>{lang === 'ar' ? 'تفعيل إشعارات هذا الجهاز' : 'Enable notifications on this device'}</button>
          {!items.length ? (
            <p className="muted">{lang === 'ar' ? 'لا توجد إشعارات حالياً.' : 'No notifications right now.'}</p>
          ) : (
            items.map((item) => (
              <button
                className={`notification-item ${item.isRead ? 'read' : 'unread'} ${item.kind === 'new_order_today' ? 'notification-today-alert' : ''}`}
                key={item.id}
                onClick={() => openNotification(item)}
                type="button"
              >
                <strong>{item.title}</strong>
                <p>{item.body}</p>
              </button>
            ))
          )}
        </div>
      ) : null}
    </div>
  );
}

export default function Navbar() {
  const { token, user, logout, setActiveRole } = useAuth();
  const { lang, toggleLang, t } = useLang();
  const location = useLocation();
  const navigate = useNavigate();
  const workspaceRoles = Array.isArray(user?.workspaceRoles) ? user.workspaceRoles : [];
  const dashboardBasePath = getWorkspaceBasePath(user?.role);
  const roleLabel = getWorkspaceRoleLabel(user?.role, lang);
  const workspaceButtons = getWorkspaceRolesForSwitcher(workspaceRoles);
  const [accountOpen, setAccountOpen] = useState(false);
  const [roleMenuOpen, setRoleMenuOpen] = useState(false);
  const accountPanelRef = useRef(null);
  const roleMenuRef = useRef(null);
  const shouldReloadWorkspace = (role, path) => role === 'admin' && String(path || '').startsWith('/admin');
  const isWorkspaceRoute =
    location.pathname.startsWith('/admin') ||
    location.pathname.startsWith('/operations-manager') ||
    location.pathname.startsWith('/excel-uploader') ||
    location.pathname.startsWith('/accountant') ||
    location.pathname.startsWith('/technician') ||
    location.pathname.startsWith('/customer') ||
    location.pathname.startsWith('/dashboard');
  const isAuthRoute = location.pathname === '/login' || location.pathname === '/signin';

  const switchWorkspace = (nextRole) => {
    const nextPath = getWorkspaceBasePath(nextRole);
    setActiveRole(nextRole);
    if (shouldReloadWorkspace(nextRole, nextPath)) {
      window.location.assign(nextPath);
      return;
    }
    navigate(nextPath);
  };

  const changeAccount = () => {
    logout();
    navigate('/signin');
  };

  useEffect(() => {
    setAccountOpen(false);
    setRoleMenuOpen(false);
  }, [location.pathname]);

  useEffect(() => {
    if (!accountOpen && !roleMenuOpen) {
      return undefined;
    }

    const closePanels = (event) => {
      if (accountPanelRef.current && !accountPanelRef.current.contains(event.target)) {
        setAccountOpen(false);
      }
      if (roleMenuRef.current && !roleMenuRef.current.contains(event.target)) {
        setRoleMenuOpen(false);
      }
    };

    window.addEventListener('mousedown', closePanels);
    window.addEventListener('touchstart', closePanels, { passive: true });
    return () => {
      window.removeEventListener('mousedown', closePanels);
      window.removeEventListener('touchstart', closePanels);
    };
  }, [accountOpen, roleMenuOpen]);

  return (
    <header className="nav-wrap ds-topbar" dir={lang === 'ar' ? 'rtl' : 'ltr'}>
      <nav className="nav ds-topbar-inner">
        <Link className="brand" to="/">
          <span className="brand-mark">K</span>
          <span>{t('brand')}</span>
        </Link>

        <div className={`nav-links nav-links-minimal${isAuthRoute && !token ? ' nav-links-auth-hidden' : ''}`}>
          {token && !isWorkspaceRoute ? (
            shouldReloadWorkspace(user?.role, dashboardBasePath) ? (
              <a className="workspace-link-pill" href={dashboardBasePath}>
                <FiGrid aria-hidden="true" />
                {lang === 'ar' ? 'لوحة العمل' : 'Workspace'}
              </a>
            ) : (
              <Link className="workspace-link-pill" to={dashboardBasePath}>
                <FiGrid aria-hidden="true" />
                {lang === 'ar' ? 'لوحة العمل' : 'Workspace'}
              </Link>
            )
          ) : !token ? (
            <Link to="/">{t('home')}</Link>
          ) : null}
        </div>

        <div className="nav-actions">
          {token && isWorkspaceRoute ? null : (
            <button aria-label={lang === 'ar' ? 'التحويل إلى الإنجليزية' : 'التحويل إلى العربية'} className="btn-language btn-language-compact" onClick={toggleLang} type="button">
              {lang === 'ar' ? '🌐 EN' : '🌐 AR'}
            </button>
          )}
          <NotificationMenu />
          {token ? (
            <div className="mobile-account-wrap" ref={accountPanelRef}>
              <button
                aria-expanded={accountOpen}
                aria-label={lang === 'ar' ? 'فتح قائمة الحساب' : 'Open account menu'}
                className="mobile-account-button"
                onClick={() => setAccountOpen((current) => !current)}
                type="button"
              >
                <FiUser aria-hidden="true" />
              </button>
              {accountOpen ? (
                <div className="mobile-account-panel">
                  <div>
                    <strong>{user?.name || roleLabel}</strong>
                    <span>{user?.email}</span>
                    <small>{roleLabel}</small>
                  </div>
                  {workspaceButtons.length > 1 ? (
                    <div className="mobile-account-workspaces">
                      {workspaceButtons.map((role) => (
                        <button
                          className={user?.role === role ? 'btn-primary' : 'btn-light'}
                          key={`mobile-${role}`}
                          onClick={() => switchWorkspace(role)}
                          type="button"
                        >
                          <FiRepeat aria-hidden="true" />
                          {getWorkspaceRoleLabel(role, lang)}
                        </button>
                      ))}
                    </div>
                  ) : null}
                  <ThemeSwitch lang={lang} />
                  <button className="btn-light" onClick={changeAccount} type="button">
                    <FiRepeat aria-hidden="true" />
                    {lang === 'ar' ? 'تغيير الحساب' : 'Change account'}
                  </button>
                  <button className="btn-danger" onClick={logout} type="button">
                    <FiLogOut aria-hidden="true" />
                    {t('logout')}
                  </button>
                </div>
              ) : null}
            </div>
          ) : null}
          {!token && !isAuthRoute ? (
            <Link className="btn-primary" to="/signin">
              {t('login')}
            </Link>
          ) : !token ? null : (
            <>
              {workspaceButtons.length > 1 ? (
                isWorkspaceRoute ? (
                  <div className="workspace-role-switcher" ref={roleMenuRef}>
                    <button
                      aria-expanded={roleMenuOpen}
                      className="workspace-role-switcher-trigger"
                      onClick={() => setRoleMenuOpen((current) => !current)}
                      type="button"
                    >
                      <FiRepeat aria-hidden="true" />
                      <span>{roleLabel}</span>
                      <FiChevronDown aria-hidden="true" />
                    </button>
                    {roleMenuOpen ? (
                      <div className="workspace-role-switcher-menu">
                        {workspaceButtons.map((role) => (
                          <button
                            className={user?.role === role ? 'is-active' : ''}
                            key={role}
                            onClick={() => {
                              setRoleMenuOpen(false);
                              switchWorkspace(role);
                            }}
                            type="button"
                          >
                            {getWorkspaceRoleLabel(role, lang)}
                          </button>
                        ))}
                      </div>
                    ) : null}
                  </div>
                ) : (
                  workspaceButtons.map((role) => (
                    <button
                      key={role}
                      className={user?.role === role ? 'btn-primary' : 'btn-light'}
                      onClick={() => switchWorkspace(role)}
                      type="button"
                    >
                      {getWorkspaceRoleLabel(role, lang)}
                    </button>
                  ))
                )
              ) : null}
              {!isWorkspaceRoute ? <span className="user-chip">{roleLabel || user?.name}</span> : null}
              {!isWorkspaceRoute ? (
                <button className="btn-danger" onClick={logout} type="button">
                  {t('logout')}
                </button>
              ) : null}
            </>
          )}
        </div>
      </nav>
    </header>
  );
}
