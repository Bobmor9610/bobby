import React, { useCallback, useEffect, useMemo, useState } from 'react';
import toast from 'react-hot-toast';
import { FiActivity, FiClock, FiLogIn, FiRefreshCw, FiSearch, FiShield, FiUsers } from 'react-icons/fi';
import { useLang } from '../context/LangContext';
import { auditService } from '../services/api';
import {
  describeAuditChange,
  getAuditActionLabel,
  getAuditTargetTypeLabel,
} from '../utils/auditLogLabels';

const copy = {
  ar: {
    eyebrow: 'رقابة النظام',
    title: 'سجل التدقيق',
    subtitle:
      'سجل مركزي للدخول، إدارة المستخدمين، الإعدادات، استيراد Excel، تعيين الفنيين، وتغييرات الطلبات.',
    registeredUsers: 'المستخدمون المسجلون',
    todayLogins: 'دخول اليوم (توقيت الرياض)',
    recentActivityActors: 'مستخدمون نشطون (15 دقيقة)',
    lastLogin: 'آخر دخول',
    refresh: 'تحديث',
    search: 'بحث بالاسم أو SO ID أو البريد',
    allEvents: 'كل الأحداث',
    login: 'تسجيل الدخول',
    loginFailed: 'فشل الدخول',
    userCreated: 'إنشاء مستخدم',
    userUpdated: 'تحديث مستخدم',
    userDeleted: 'حذف مستخدم',
    settingsUpdated: 'تحديث إعدادات',
    excelImport: 'استيراد Excel',
    status: 'تغيير الحالة',
    assignment: 'تعيين الفني',
    orderUpdate: 'تعديل الطلب',
    coordination: 'تواصل مع العميل',
    recentActivity: 'آخر النشاط',
    actor: 'المستخدم',
    action: 'العملية',
    target: 'الهدف',
    change: 'التغيير',
    time: 'الوقت',
    ip: 'IP',
    noLogs: 'لا توجد أحداث مطابقة.',
    loadFailed: 'تعذر تحميل سجل النشاط.',
    unknown: 'غير معروف',
    page: 'صفحة',
    of: 'من',
    previous: 'السابق',
    next: 'التالي',
    totalEvents: 'إجمالي الأحداث',
  },
  en: {
    eyebrow: 'System Oversight',
    title: 'Audit Logs',
    subtitle:
      'Central record of logins, user management, settings, Excel imports, assignments, and order changes.',
    registeredUsers: 'Registered users',
    todayLogins: 'Logins today (Riyadh time)',
    recentActivityActors: 'Active users (15 min)',
    lastLogin: 'Last login',
    refresh: 'Refresh',
    search: 'Search name, email, or SO ID',
    allEvents: 'All events',
    login: 'Login',
    loginFailed: 'Failed login',
    userCreated: 'User created',
    userUpdated: 'User updated',
    userDeleted: 'User deleted',
    settingsUpdated: 'Settings updated',
    excelImport: 'Excel import',
    status: 'Status change',
    assignment: 'Technician assignment',
    orderUpdate: 'Order update',
    coordination: 'Customer contact',
    recentActivity: 'Recent activity',
    actor: 'User',
    action: 'Action',
    target: 'Target',
    change: 'Change',
    time: 'Time',
    ip: 'IP',
    noLogs: 'No matching events.',
    loadFailed: 'Could not load audit logs.',
    unknown: 'Unknown',
    page: 'Page',
    of: 'of',
    previous: 'Previous',
    next: 'Next',
    totalEvents: 'Total events',
  },
};

function formatDate(value, lang) {
  if (!value) return '-';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return String(value);
  return new Intl.DateTimeFormat(lang === 'ar' ? 'ar-SA' : 'en-US', {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    timeZone: 'Asia/Riyadh',
  }).format(date);
}

export default function AdminAuditLogs() {
  const { lang } = useLang();
  const ui = copy[lang] || copy.en;
  const [summary, setSummary] = useState(null);
  const [recentActivity, setRecentActivity] = useState([]);
  const [logs, setLogs] = useState([]);
  const [loading, setLoading] = useState(true);
  const [eventType, setEventType] = useState('');
  const [query, setQuery] = useState('');
  const [debouncedQuery, setDebouncedQuery] = useState('');
  const [page, setPage] = useState(1);
  const [total, setTotal] = useState(0);
  const pageSize = 30;

  const eventOptions = useMemo(
    () => [
      { value: '', label: ui.allEvents },
      { value: 'login', label: ui.login },
      { value: 'login_failed', label: ui.loginFailed },
      { value: 'user_created', label: ui.userCreated },
      { value: 'user_updated', label: ui.userUpdated },
      { value: 'user_deleted', label: ui.userDeleted },
      { value: 'settings_updated', label: ui.settingsUpdated },
      { value: 'excel_import', label: ui.excelImport },
      { value: 'order_status_change', label: ui.status },
      { value: 'technician_assignment', label: ui.assignment },
      { value: 'order_update', label: ui.orderUpdate },
      { value: 'coordination_note', label: ui.coordination },
    ],
    [ui]
  );

  useEffect(() => {
    const timer = window.setTimeout(() => {
      setDebouncedQuery(query.trim());
      setPage(1);
    }, 350);
    return () => window.clearTimeout(timer);
  }, [query]);

  const loadAudit = useCallback(async () => {
    setLoading(true);
    try {
      const [summaryResponse, logsResponse] = await Promise.all([
        auditService.getSummary(),
        auditService.getLogs({ eventType, q: debouncedQuery, page, pageSize }),
      ]);
      setSummary(summaryResponse.data?.summary || null);
      setRecentActivity(summaryResponse.data?.recentActivity || []);
      setLogs(logsResponse.data?.logs || []);
      setTotal(Number(logsResponse.data?.total || 0));
    } catch (error) {
      toast.error(error?.response?.data?.message || ui.loadFailed);
    } finally {
      setLoading(false);
    }
  }, [debouncedQuery, eventType, page, pageSize, ui.loadFailed]);

  useEffect(() => {
    loadAudit();
  }, [loadAudit]);

  const totalPages = Math.max(1, Math.ceil(total / pageSize));

  const cards = [
    { icon: FiUsers, label: ui.registeredUsers, value: summary?.registeredUsers ?? '-' },
    { icon: FiLogIn, label: ui.todayLogins, value: summary?.todayLogins ?? '-' },
    {
      icon: FiActivity,
      label: ui.recentActivityActors,
      value: summary?.recentActivityActors ?? summary?.activeUsersNow ?? '-',
    },
    { icon: FiClock, label: ui.lastLogin, value: summary?.lastLogin ? formatDate(summary.lastLogin.createdAt, lang) : '-' },
  ];

  const renderLogRow = (log) => (
    <tr key={log.id}>
      <td>
        <strong>{log.actorName || log.actorEmail || ui.unknown}</strong>
        <small>{log.actorRole || '-'}</small>
      </td>
      <td>{getAuditActionLabel(log.action || log.eventType, lang)}</td>
      <td>
        <strong>{log.targetLabel || log.targetId || '-'}</strong>
        <small>{getAuditTargetTypeLabel(log.targetType, lang)}</small>
      </td>
      <td>{describeAuditChange(log, lang)}</td>
      <td>{formatDate(log.createdAt, lang)}</td>
      <td>{log.ipAddress || '-'}</td>
    </tr>
  );

  return (
    <section className="program-control-page admin-audit-page" dir={lang === 'ar' ? 'rtl' : 'ltr'}>
      <div className="program-control-hero">
        <div>
          <p className="program-control-kicker">{ui.eyebrow}</p>
          <h1>{ui.title}</h1>
          <p>{ui.subtitle}</p>
        </div>
        <button className="admin-audit-refresh" type="button" onClick={loadAudit} disabled={loading}>
          <FiRefreshCw aria-hidden="true" />
          <span>{ui.refresh}</span>
        </button>
      </div>

      <div className="admin-settings-status-grid">
        {cards.map((card) => {
          const Icon = card.icon;
          return (
            <article className="admin-settings-status-card good" key={card.label}>
              <Icon aria-hidden="true" />
              <span>{card.label}</span>
              <strong>{card.value}</strong>
            </article>
          );
        })}
      </div>

      {recentActivity.length ? (
        <section className="program-control-section admin-audit-recent-section">
          <div className="program-control-section-head">
            <div>
              <p className="program-control-kicker">{ui.recentActivity}</p>
              <h2>{ui.recentActivity}</h2>
            </div>
          </div>
          <div className="admin-audit-table-wrap">
            <table className="admin-audit-table compact">
              <thead>
                <tr>
                  <th>{ui.actor}</th>
                  <th>{ui.action}</th>
                  <th>{ui.target}</th>
                  <th>{ui.change}</th>
                  <th>{ui.time}</th>
                </tr>
              </thead>
              <tbody>{recentActivity.map((log) => renderLogRow(log))}</tbody>
            </table>
          </div>
        </section>
      ) : null}

      <section className="program-control-section">
        <div className="program-control-section-head">
          <div>
            <p className="program-control-kicker">{ui.title}</p>
            <h2>{ui.title}</h2>
            <p className="muted admin-audit-total">{ui.totalEvents}: {total}</p>
          </div>
          <div className="admin-audit-filters">
            <label>
              <FiShield aria-hidden="true" />
              <select
                value={eventType}
                onChange={(event) => {
                  setEventType(event.target.value);
                  setPage(1);
                }}
              >
                {eventOptions.map((option) => (
                  <option key={option.value || 'all'} value={option.value}>{option.label}</option>
                ))}
              </select>
            </label>
            <label>
              <FiSearch aria-hidden="true" />
              <input
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                placeholder={ui.search}
              />
            </label>
          </div>
        </div>

        <div className="admin-audit-table-wrap">
          <table className="admin-audit-table">
            <thead>
              <tr>
                <th>{ui.actor}</th>
                <th>{ui.action}</th>
                <th>{ui.target}</th>
                <th>{ui.change}</th>
                <th>{ui.time}</th>
                <th>{ui.ip}</th>
              </tr>
            </thead>
            <tbody>
              {logs.map((log) => renderLogRow(log))}
              {!logs.length ? (
                <tr>
                  <td colSpan="6" className="admin-audit-empty">{loading ? '...' : ui.noLogs}</td>
                </tr>
              ) : null}
            </tbody>
          </table>
        </div>

        {totalPages > 1 ? (
          <div className="admin-audit-pagination">
            <button className="btn-light" disabled={loading || page <= 1} type="button" onClick={() => setPage((current) => Math.max(1, current - 1))}>
              {ui.previous}
            </button>
            <span>{ui.page} {page} {ui.of} {totalPages}</span>
            <button
              className="btn-light"
              disabled={loading || page >= totalPages}
              type="button"
              onClick={() => setPage((current) => Math.min(totalPages, current + 1))}
            >
              {ui.next}
            </button>
          </div>
        ) : null}
      </section>
    </section>
  );
}
