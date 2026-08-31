import React from 'react';
import { buildWhatsAppUrl, formatSaudiPhoneDisplay, normalizeSaudiPhoneNumber } from '../../services/api';
import {
  formatOrderReturnSlaLabel,
  getOrderPrimaryReference,
  getOrderSoId,
  getOrderWoId,
  isOrderOpenReturn,
} from '../../utils/internalOrders';
import { customerFileProjectSummary } from '../../utils/projectProgress';

const copy = {
  ar: {
    title: 'ملف العميل',
    profile: 'بيانات العميل',
    orders: 'كل الطلبات',
    complaints: 'الشكاوى',
    returns: 'المسترجعات',
    notes: 'الملاحظات',
    communications: 'الاتصالات',
    linkedProjects: 'المشاريع المرتبطة',
    noLinkedProjects: 'لا توجد مشاريع مرتبطة بهذا العميل.',
    schoolProgress: 'إغلاق المدارس',
    equipmentProgress: 'قبول الأجهزة',
    noFile: 'أدخل رقم الجوال لفتح ملف العميل.',
    noOrders: 'لا توجد طلبات مرتبطة بهذا العميل.',
    noComplaints: 'لا توجد شكاوى مرتبطة بهذا العميل.',
    noReturns: 'لا توجد مسترجعات مفتوحة لهذا العميل.',
    noNotes: 'لا توجد ملاحظات محفوظة لهذا العميل.',
    call: 'اتصال',
    whatsapp: 'واتساب',
    totalOrders: 'إجمالي الطلبات',
    status: 'الحالة',
    assignedTech: 'الفني',
    returnSla: 'المهلة',
    open: 'مفتوح',
  },
  en: {
    title: 'Customer file',
    profile: 'Customer profile',
    orders: 'All orders',
    complaints: 'Complaints',
    returns: 'Returns',
    notes: 'Notes',
    communications: 'Communications',
    linkedProjects: 'Linked projects',
    noLinkedProjects: 'No projects are linked to this customer.',
    schoolProgress: 'School closure',
    equipmentProgress: 'Accepted equipment',
    noFile: 'Enter a phone number to open the customer file.',
    noOrders: 'No orders linked to this customer.',
    noComplaints: 'No complaints linked to this customer.',
    noReturns: 'No open returns for this customer.',
    noNotes: 'No notes saved for this customer.',
    call: 'Call',
    whatsapp: 'WhatsApp',
    totalOrders: 'Total orders',
    status: 'Status',
    assignedTech: 'Technician',
    returnSla: 'SLA',
    open: 'Open',
  },
};

const samePhone = (left, right) => {
  const normalizedLeft = normalizeSaudiPhoneNumber(left);
  const normalizedRight = normalizeSaudiPhoneNumber(right);
  return Boolean(normalizedLeft && normalizedRight && normalizedLeft === normalizedRight);
};

const orderPhones = (order = {}) => [order.phone, order.secondaryPhone, order.whatsappPhone, order.customerPhone].filter(Boolean);

const complaintMatchesPhone = (complaint = {}, phone = '') => {
  const complaintOrder = complaint.order || {};
  return [complaint.phone, complaint.customerPhone, ...orderPhones(complaintOrder)].some((value) => samePhone(value, phone));
};

const orderMatchesPhone = (order = {}, phone = '') => orderPhones(order).some((value) => samePhone(value, phone));

const uniqueValues = (values = []) => {
  const seen = new Set();
  return values
    .map((value) => String(value || '').trim())
    .filter(Boolean)
    .filter((value) => {
      const key = value.toLowerCase();
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
};

function collectCustomerNotes(orders = [], complaints = []) {
  const orderNotes = orders.flatMap((order) => [
    order.notes,
    order.coordinationNote,
    order.completionNote,
    order.delayNote,
    order.rescheduleReason,
    order.cancellationReason,
  ]);
  const complaintNotes = complaints.map((complaint) => complaint.details || complaint.complaintDetails);
  return uniqueValues([...orderNotes, ...complaintNotes]).slice(0, 12);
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
  const normalizedPhone = normalizeSaudiPhoneNumber(phone || customerFile?.phone || '');
  const profile = customerFile?.profile || null;
  const orders = Array.isArray(customerFile?.orders) ? customerFile.orders : [];
  const customerComplaints = complaints.filter((complaint) => complaintMatchesPhone(complaint, normalizedPhone));
  const customerReturns = returnOrders.filter((order) => isOrderOpenReturn(order) && orderMatchesPhone(order, normalizedPhone));
  const notes = collectCustomerNotes(orders, customerComplaints);
  const contactPhones = uniqueValues([
    normalizedPhone,
    ...orders.flatMap(orderPhones),
    ...customerComplaints.flatMap((complaint) => [complaint.phone, complaint.customerPhone]),
  ]);
  const emails = uniqueValues([profile?.email, ...orders.map((order) => order.email)]);
  const linkedProjects = (Array.isArray(customerFile?.linkedProjects) ? customerFile.linkedProjects : [])
    .filter((project) => !project.status || project.status === 'active')
    .map(customerFileProjectSummary);

  if (loading) {
    return <section className="form-panel intake-form"><p className="muted">...</p></section>;
  }

  if (!normalizedPhone && !customerFile) {
    return <section className="form-panel intake-form"><p className="muted">{t.noFile}</p></section>;
  }

  return (
    <section className="customer-file-shell">
      <div className="form-panel intake-form">
        <div className="panel-header">
          <div>
            <h2>{t.profile}</h2>
            <p className="muted">{t.totalOrders}: {customerFile?.totalOrders || orders.length}</p>
          </div>
        </div>
        <div className="reference-card">
          <span className="reference-label">{formatSaudiPhoneDisplay(normalizedPhone)}</span>
          <h3>{profile?.customerName || orders[0]?.customerName || '—'}</h3>
          <p>{[profile?.city || orders[0]?.city, profile?.district || orders[0]?.district, profile?.addressText || orders[0]?.addressText || orders[0]?.address].filter(Boolean).join(' - ') || '—'}</p>
          {emails.length ? <small>{emails.join(' / ')}</small> : null}
        </div>
      </div>

      <div className="grid-two customer-file-grid">
        <section className="form-panel intake-form">
          <h3>{t.orders}</h3>
          {orders.length ? (
            <div className="order-reference-panel">
              {orders.map((order) => (
                <button
                  className={`reference-card customer-order-button ${String(selectedOrderId) === String(order.id) ? 'selected' : ''}`}
                  key={`customer-file-order-${order.id}`}
                  onClick={() => onSelectOrder?.(order.id)}
                  type="button"
                >
                  <span className="reference-label">{getOrderPrimaryReference(order)}</span>
                  <h3>{order.customerName || '—'}</h3>
                  <p>{[order.status, order.city, order.preferredDate || order.scheduledDate].filter(Boolean).join(' - ') || '—'}</p>
                </button>
              ))}
            </div>
          ) : <p className="muted">{t.noOrders}</p>}
        </section>

        <section className="form-panel intake-form">
          <h3>{t.complaints}</h3>
          {customerComplaints.length ? (
            <div className="order-reference-panel">
              {customerComplaints.map((complaint) => (
                <article className="reference-card" key={`customer-file-complaint-${complaint.id || complaint.createdAt}`}>
                  <span className="reference-label">{complaint.category || 'Complaint'}</span>
                  <h3>{complaint.customerName || complaint.phone || '—'}</h3>
                  <p>{complaint.details || '—'}</p>
                  <small>{t.status}: {complaint.status || '—'}</small>
                </article>
              ))}
            </div>
          ) : <p className="muted">{t.noComplaints}</p>}
        </section>

        <section className="form-panel intake-form">
          <h3>{t.returns}</h3>
          {customerReturns.length ? (
            <div className="order-reference-panel">
              {customerReturns.map((order) => (
                <article className="reference-card" key={`customer-file-return-${order.id}`}>
                  <span className="reference-label">{t.open}</span>
                  <h3>{getOrderPrimaryReference(order)}</h3>
                  <p>{[order.city, order.district, order.status].filter(Boolean).join(' - ') || '—'}</p>
                  <small>SO ID: {getOrderSoId(order) || '—'} / WO ID: {getOrderWoId(order) || '—'}</small>
                  <small>{t.returnSla}: {formatOrderReturnSlaLabel(order, lang)}</small>
                </article>
              ))}
            </div>
          ) : <p className="muted">{t.noReturns}</p>}
        </section>

        <section className="form-panel intake-form">
          <h3>{t.notes}</h3>
          {notes.length ? (
            <div className="coverage-list">
              {notes.map((note, index) => (
                <p className="reference-card" key={`customer-file-note-${index}`}>{note}</p>
              ))}
            </div>
          ) : <p className="muted">{t.noNotes}</p>}
        </section>
      </div>

      <section className="form-panel intake-form customer-linked-projects">
        <h3>{t.linkedProjects}</h3>
        {linkedProjects.length ? <div className="order-reference-panel">{linkedProjects.map((project) => (
          <article className="reference-card" key={project.id || project.projectCode}>
            <span className="reference-label">{project.projectCode}</span>
            <h3>{project.name || '—'}</h3>
            <p>{t.schoolProgress}: {project.schoolPercentage}%</p>
            <small>{t.equipmentProgress}: {project.equipmentPercentage}%</small>
          </article>
        ))}</div> : <p className="muted">{t.noLinkedProjects}</p>}
      </section>

      <section className="form-panel intake-form">
        <h3>{t.communications}</h3>
        <div className="helper-actions">
          {contactPhones.map((contactPhone) => (
            <React.Fragment key={`customer-file-contact-${contactPhone}`}>
              <a className="btn-light" href={`tel:${contactPhone}`}>{t.call}: {formatSaudiPhoneDisplay(contactPhone)}</a>
              <a className="btn-light" href={buildWhatsAppUrl(contactPhone)} rel="noreferrer" target="_blank">{t.whatsapp}</a>
            </React.Fragment>
          ))}
        </div>
      </section>
    </section>
  );
}
