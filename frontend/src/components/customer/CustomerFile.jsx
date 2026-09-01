import React from 'react';
import { FiAlertTriangle, FiBox, FiBriefcase, FiClock, FiFileText, FiPhone, FiUser } from 'react-icons/fi';
import { buildWhatsAppUrl, formatSaudiPhoneDisplay, normalizeSaudiPhoneNumber } from '../../services/api';
import {
  formatOrderReturnSlaLabel,
  getOrderDeviceCount,
  getOrderDeviceSummary,
  getOrderPrimaryReference,
  getOrderSoId,
  isOrderOpenReturn,
} from '../../utils/internalOrders';

const copy = {
  ar: {
    title: 'ملف العميل', overview: 'ملخص العميل', orders: 'الطلبات', complaints: 'الشكاوى', context: 'السجل والسياق',
    noFile: 'ابحث برقم الجوال أو رقم الطلب لفتح ملف عميل موحد.', noOrders: 'لا توجد طلبات مرتبطة بهذا العميل.',
    noComplaints: 'لا توجد شكاوى مرتبطة بهذا العميل.', noReturns: 'لا توجد مسترجعات مفتوحة.', noNotes: 'لا توجد ملاحظات محفوظة.',
    linkedProjects: 'المشاريع المرتبطة', noLinkedProjects: 'لا توجد مشاريع مرتبطة بهذا العميل.', schoolProgress: 'إغلاق المدارس',
    equipmentProgress: 'قبول الأجهزة', call: 'اتصال', whatsapp: 'واتساب', totalOrders: 'إجمالي الطلبات', activeOrders: 'طلبات نشطة',
    openComplaints: 'شكاوى مفتوحة', openReturns: 'مسترجعات مفتوحة', recentOrders: 'أحدث الطلبات', attention: 'تحتاج متابعة',
    linkedOrder: 'الطلب المرتبط', manual: 'خدمة العملاء', external: 'زامل / مصدر خارجي', devices: 'الأجهزة',
    returnSla: 'المهلة', notes: 'الملاحظات', returns: 'المسترجعات', profile: 'هوية العميل',
  },
  en: {
    title: 'Customer file', overview: 'Customer summary', orders: 'Requests', complaints: 'Complaints', context: 'History & context',
    noFile: 'Search by mobile or order number to open one customer context.', noOrders: 'No requests are linked to this customer.',
    noComplaints: 'No complaints are linked to this customer.', noReturns: 'No open returns.', noNotes: 'No saved notes.',
    linkedProjects: 'Linked projects', noLinkedProjects: 'No projects are linked to this customer.', schoolProgress: 'School closure',
    equipmentProgress: 'Accepted equipment', call: 'Call', whatsapp: 'WhatsApp', totalOrders: 'Total requests', activeOrders: 'Active requests',
    openComplaints: 'Open complaints', openReturns: 'Open returns', recentOrders: 'Recent requests', attention: 'Needs attention',
    linkedOrder: 'Linked request', manual: 'Customer service', external: 'Zamil / external', devices: 'Devices',
    returnSla: 'SLA', notes: 'Notes', returns: 'Returns', profile: 'Customer identity',
  },
};

const closedStatuses = new Set(['completed', 'canceled', 'cancelled', 'returned', 'refunded', 'closed']);
const uniqueValues = (values = []) => [...new Set(values.map((value) => String(value || '').trim()).filter(Boolean))];
const finiteNonNegative = (value) => {
  const number = Number(value);
  return Number.isFinite(number) && number > 0 ? number : 0;
};
const customerFileProjectSummary = (project = {}) => ({
  id: project.id,
  projectCode: String(project.projectCode || project.project_code || project.code || ''),
  name: String(project.name || ''),
  schoolPercentage: Math.min(100, finiteNonNegative(project.schoolPercentage)),
  equipmentPercentage: Math.min(100, finiteNonNegative(project.equipmentPercentage)),
});
const orderPhones = (order = {}) => [order.phone, order.secondaryPhone, order.whatsappPhone, order.customerPhone].filter(Boolean);
const isComplaintOpen = (complaint = {}) => !closedStatuses.has(String(complaint.complaintStage || complaint.stage || complaint.complaintStatus || complaint.status || '').toLowerCase());
const isOrderActive = (order = {}) => !closedStatuses.has(String(order.status || '').toLowerCase());
const getCustomerOrderReference = (order = {}) => getOrderSoId(order) || getOrderPrimaryReference(order);
const isManualOrder = (order = {}) => {
  const source = String(order.sourceChannel || order.source || '').toLowerCase();
  return source.includes('customer_service') || source === 'manual' || String(getCustomerOrderReference(order)).startsWith('CS-');
};

function collectCustomerNotes(orders = [], complaints = []) {
  return uniqueValues([
    ...orders.flatMap((order) => [order.notes, order.coordinationNote, order.completionNote, order.delayNote, order.rescheduleReason, order.cancellationReason]),
    ...complaints.map((complaint) => complaint.details || complaint.complaintDetails),
  ]).slice(0, 12);
}

function matchesCustomerPhone(value, phone) {
  const left = normalizeSaudiPhoneNumber(value);
  return Boolean(left && phone && left === phone);
}

export default function CustomerFile({
  customerFile,
  complaints = [],
  lang = 'ar',
  loading = false,
  onSelectOrder,
  phone = '',
  returnOrders = [],
  selectedOrderId = '',
}) {
  const t = copy[lang] || copy.ar;
  const [view, setView] = React.useState('overview');
  const normalizedPhone = normalizeSaudiPhoneNumber(phone || customerFile?.phone || '');
  const profile = customerFile?.profile || null;
  const orders = Array.isArray(customerFile?.orders) ? customerFile.orders : [];
  const scopedComplaints = Array.isArray(customerFile?.complaints)
    ? customerFile.complaints
    : complaints.filter((complaint) => matchesCustomerPhone(complaint.phone || complaint.customerPhone, normalizedPhone));
  const scopedReturnSource = returnOrders.length ? returnOrders : orders;
  const customerReturns = scopedReturnSource.filter((order) => isOrderOpenReturn(order) && orderPhones(order).some((value) => matchesCustomerPhone(value, normalizedPhone)));
  const activeOrders = orders.filter(isOrderActive);
  const openComplaints = scopedComplaints.filter(isComplaintOpen);
  const notes = collectCustomerNotes(orders, scopedComplaints);
  const contactPhones = uniqueValues([normalizedPhone, ...orders.flatMap(orderPhones)]);
  const emails = uniqueValues([profile?.email, ...orders.map((order) => order.email)]);
  const linkedProjects = (Array.isArray(customerFile?.linkedProjects) ? customerFile.linkedProjects : [])
    .filter((project) => !project.status || project.status === 'active')
    .map(customerFileProjectSummary);
  const ordersById = new Map(orders.map((order) => [String(order.id || order.numericId), order]));
  const ordersByReference = new Map(orders.map((order) => [String(getCustomerOrderReference(order)), order]));

  React.useEffect(() => setView('overview'), [normalizedPhone]);

  if (loading) return <section className="customer-context-state"><p className="muted">...</p></section>;
  if (!normalizedPhone && !customerFile) return <section className="customer-context-state"><FiUser /><p>{t.noFile}</p></section>;

  const renderOrder = (order) => {
    const reference = getCustomerOrderReference(order) || '—';
    const deviceCount = getOrderDeviceCount(order);
    const OrderCard = onSelectOrder ? 'button' : 'article';
    return (
      <OrderCard
        className={`customer-request-card${String(selectedOrderId) === String(order.id) ? ' is-selected' : ''}`}
        key={`customer-file-order-${order.id}`}
        {...(onSelectOrder ? { onClick: () => onSelectOrder(order.id), type: 'button' } : {})}
      >
        <span className={`customer-source-badge ${isManualOrder(order) ? 'manual' : 'external'}`}>{isManualOrder(order) ? t.manual : t.external}</span>
        <strong>{reference}</strong>
        <span>{[order.status, order.city, order.preferredDate || order.scheduledDate].filter(Boolean).join(' · ') || '—'}</span>
        <small><FiBox /> {t.devices}: {deviceCount || '—'}{getOrderDeviceSummary(order, lang) ? ` · ${getOrderDeviceSummary(order, lang)}` : ''}</small>
      </OrderCard>
    );
  };

  const renderComplaint = (complaint) => {
    const linkedOrder = ordersById.get(String(complaint.linkedOrderId || ''))
      || ordersByReference.get(String(complaint.linkedOrderReference || ''));
    return (
      <article className={`customer-complaint-card${isComplaintOpen(complaint) ? ' is-open' : ''}`} key={`customer-file-complaint-${complaint.id || complaint.createdAt}`}>
        <div className="customer-complaint-card-head">
          <span>{complaint.requestNumber || complaint.id || complaint.category || 'Complaint'}</span>
          <strong>{complaint.status || complaint.complaintStatus || '—'}</strong>
        </div>
        <h3>{complaint.category || 'Complaint'}</h3>
        <p>{complaint.details || '—'}</p>
        {(linkedOrder || complaint.linkedOrderReference) ? (onSelectOrder && linkedOrder ?
          <button className="customer-linked-order" onClick={() => onSelectOrder(linkedOrder.id)} type="button"><FiFileText /><span>{t.linkedOrder}</span><strong>{getCustomerOrderReference(linkedOrder)}</strong></button>
          : <div className="customer-linked-order"><FiFileText /><span>{t.linkedOrder}</span><strong>{linkedOrder ? getCustomerOrderReference(linkedOrder) : complaint.linkedOrderReference}</strong></div>
        ) : null}
      </article>
    );
  };

  return (
    <section className="customer-context-workspace" dir={lang === 'ar' ? 'rtl' : 'ltr'}>
      <header className="customer-context-identity">
        <div className="customer-context-avatar"><FiUser /></div>
        <div className="customer-context-person">
          <span>{t.profile}</span><h2>{profile?.customerName || orders[0]?.customerName || '—'}</h2>
          <p>{[profile?.city || orders[0]?.city, profile?.district || orders[0]?.district, profile?.addressText || orders[0]?.addressText || orders[0]?.address].filter(Boolean).join(' · ') || '—'}</p>
          {emails.length ? <small>{emails.join(' / ')}</small> : null}
        </div>
        <div className="customer-context-contact">
          <strong>{formatSaudiPhoneDisplay(normalizedPhone)}</strong>
          <div>{contactPhones.slice(0, 1).map((contactPhone) => <React.Fragment key={contactPhone}>
            <a href={`tel:${contactPhone}`}><FiPhone /> {t.call}</a>
            <a href={buildWhatsAppUrl(contactPhone)} rel="noreferrer" target="_blank">{t.whatsapp}</a>
          </React.Fragment>)}</div>
        </div>
      </header>

      <div className="customer-context-metrics">
        <article><FiBriefcase /><span>{t.totalOrders}</span><strong>{customerFile?.totalOrders ?? orders.length}</strong></article>
        <article><FiClock /><span>{t.activeOrders}</span><strong>{activeOrders.length}</strong></article>
        <article className={openComplaints.length ? 'needs-attention' : ''}><FiAlertTriangle /><span>{t.openComplaints}</span><strong>{openComplaints.length}</strong></article>
        <article><FiBox /><span>{t.openReturns}</span><strong>{customerReturns.length}</strong></article>
      </div>

      <nav className="customer-context-tabs" aria-label={t.title} role="tablist">
        {[
          ['overview', t.overview], ['orders', `${t.orders} (${orders.length})`],
          ['complaints', `${t.complaints} (${scopedComplaints.length})`], ['context', t.context],
        ].map(([id, label]) => <button aria-selected={view === id} className={view === id ? 'is-active' : ''} key={id} onClick={() => setView(id)} role="tab" type="button">{label}</button>)}
      </nav>

      {view === 'overview' ? <div className="customer-context-overview">
        <section><div className="customer-context-section-head"><h3>{t.attention}</h3><span>{openComplaints.length}</span></div>
          {openComplaints.length ? <div className="customer-complaint-list">{openComplaints.slice(0, 3).map(renderComplaint)}</div> : <p className="customer-empty-state">{t.noComplaints}</p>}
        </section>
        <section><div className="customer-context-section-head"><h3>{t.recentOrders}</h3><span>{orders.length}</span></div>
          {orders.length ? <div className="customer-request-list">{orders.slice(0, 4).map(renderOrder)}</div> : <p className="customer-empty-state">{t.noOrders}</p>}
        </section>
      </div> : null}

      {view === 'orders' ? <div className="customer-request-list customer-request-list-wide">{orders.length ? orders.map(renderOrder) : <p className="customer-empty-state">{t.noOrders}</p>}</div> : null}
      {view === 'complaints' ? <div className="customer-complaint-list customer-complaint-list-wide">{scopedComplaints.length ? scopedComplaints.map(renderComplaint) : <p className="customer-empty-state">{t.noComplaints}</p>}</div> : null}

      {view === 'context' ? <div className="customer-history-grid">
        <section><h3>{t.returns}</h3>{customerReturns.length ? customerReturns.map((order) => <article className="customer-history-card" key={order.id}><strong>{getCustomerOrderReference(order)}</strong><span>{order.status || '—'}</span><small>{t.returnSla}: {formatOrderReturnSlaLabel(order, lang)}</small></article>) : <p className="customer-empty-state">{t.noReturns}</p>}</section>
        <section><h3>{t.linkedProjects}</h3>{linkedProjects.length ? linkedProjects.map((project) => <article className="customer-history-card" key={project.id || project.projectCode}><strong>{project.projectCode} · {project.name || '—'}</strong><span>{t.schoolProgress}: {project.schoolPercentage}%</span><small>{t.equipmentProgress}: {project.equipmentPercentage}%</small></article>) : <p className="customer-empty-state">{t.noLinkedProjects}</p>}</section>
        <section className="customer-notes-panel"><h3>{t.notes}</h3>{notes.length ? notes.map((note, index) => <p key={`customer-note-${index}`}>{note}</p>) : <p className="customer-empty-state">{t.noNotes}</p>}</section>
      </div> : null}
    </section>
  );
}
