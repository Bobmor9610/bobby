import React from 'react';
import { FiBox, FiBriefcase, FiClock, FiPhone, FiUser } from 'react-icons/fi';
import { buildWhatsAppUrl, formatSaudiPhoneDisplay } from '../../../services/api';
import { getTechnicianCoverageLabels } from '../../../utils/technicianCoverage';
import { technicianStatusOptions } from '../../../utils/operations/workspace';

const copy = {
  ar: {
    title: 'ملف الفني', profile: 'هوية الفني', role: 'الدور', manager: 'مدير فريق', member: 'عضو فريق',
    reportsTo: 'يتبع لمدير الفريق', coverage: 'نطاق التغطية', call: 'اتصال', whatsapp: 'واتساب',
    todayOrders: 'طلبات اليوم', tomorrowOrders: 'طلبات الغد', activeOrders: 'الطلبات النشطة', todayDevices: 'أجهزة اليوم',
    currentOrders: 'الطلبات الحالية (مختصر)', noOrders: 'لا توجد طلبات نشطة حالياً.', notFound: 'تعذر فتح ملف هذا الفني. عد إلى قائمة الفرق وحاول مرة أخرى.',
    status: 'الحالة',
  },
  en: {
    title: 'Technician file', profile: 'Technician identity', role: 'Role', manager: 'Team manager', member: 'Team member',
    reportsTo: 'Reports to manager', coverage: 'Coverage scope', call: 'Call', whatsapp: 'WhatsApp',
    todayOrders: "Today's orders", tomorrowOrders: "Tomorrow's orders", activeOrders: 'Active orders', todayDevices: "Today's devices",
    currentOrders: 'Current orders (compact)', noOrders: 'No active orders right now.', notFound: 'Unable to open this technician file. Go back to the teams list and try again.',
    status: 'Status',
  },
};

export default function TechnicianFile({ lang = 'ar', technician, technicianOrders = [] }) {
  const t = copy[lang] || copy.ar;
  if (!technician) {
    return <section className="customer-context-state"><FiUser /><p>{t.notFound}</p></section>;
  }
  const status = technicianStatusOptions.find((item) => item.value === (technician.status || 'available'));
  const teamRole = String(technician.teamRole || '').trim();
  const isMember = teamRole === 'member' || Boolean(technician.managerTechnicianId);
  const roleLabel = isMember ? t.member : teamRole === 'manager' ? t.manager : '—';

  return (
    <section className="customer-context-workspace" dir={lang === 'ar' ? 'rtl' : 'ltr'}>
      <header className="customer-context-identity">
        <div className="customer-context-avatar"><FiUser /></div>
        <div className="customer-context-person">
          <span>{t.profile}</span><h2>{technician.name || '—'}</h2>
          <p>
            {roleLabel}
            {isMember && technician.managerName ? ` · ${t.reportsTo}: ${technician.managerName}` : ''}
          </p>
          <small>{t.status}: {lang === 'ar' ? status?.ar : status?.en}</small>
        </div>
        <div className="customer-context-contact">
          <strong>{formatSaudiPhoneDisplay(technician.phone) || '—'}</strong>
          {technician.phone ? (
            <div>
              <a href={`tel:${technician.phone}`}><FiPhone /> {t.call}</a>
              <a href={buildWhatsAppUrl(technician.phone)} rel="noreferrer" target="_blank">{t.whatsapp}</a>
            </div>
          ) : null}
        </div>
      </header>

      <div className="ops-team-coverage-block">
        <p>{t.coverage}</p>
        <div className="ops-team-coverage-list">
          {getTechnicianCoverageLabels(technician.coverageKeys || technician.zone, lang).map((label) => (
            <span className="ops-team-coverage-chip" key={`technician-file-coverage-${label}`}>{label}</span>
          ))}
        </div>
      </div>

      <div className="customer-context-metrics">
        <article><FiBriefcase /><span>{t.todayOrders}</span><strong>{Number(technician.todayOrdersCount || 0)}</strong></article>
        <article><FiClock /><span>{t.tomorrowOrders}</span><strong>{Number(technician.tomorrowOrdersCount || 0)}</strong></article>
        <article><FiBriefcase /><span>{t.activeOrders}</span><strong>{Number(technician.activeOrdersCount || 0)}</strong></article>
        <article><FiBox /><span>{t.todayDevices}</span><strong>{Number(technician.todayDevicesCount || 0)}</strong></article>
      </div>

      <section>
        <div className="customer-context-section-head"><h3>{t.currentOrders}</h3><span>{technicianOrders.length}</span></div>
        {technicianOrders.length ? (
          <div className="customer-request-list">
            {technicianOrders.slice(0, 5).map((order) => (
              <article className="customer-request-card" key={`technician-file-order-${order.id}`}>
                <strong>{order.customerName || '—'}</strong>
                <span>{[order.status, order.city, order.scheduledDate || order.preferredDate].filter(Boolean).join(' · ') || '—'}</span>
              </article>
            ))}
          </div>
        ) : <p className="customer-empty-state">{t.noOrders}</p>}
      </section>
    </section>
  );
}
