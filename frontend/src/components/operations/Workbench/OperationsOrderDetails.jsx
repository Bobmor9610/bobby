import React, { useMemo } from 'react';
import CopySoIdButton from '../../CopySoIdButton';
import OrderDetailCoreSections, { buildDefaultOrderContactActions } from '../../OrderDetailCoreSections';
import { buildWhatsAppUrl, formatSaudiPhoneDisplay } from '../../../services/api';
import { getOrderSoId } from '../../../utils/internalOrders';
import { getOperationsOrderReference } from '../../../utils/operations/workspace';

export default function OperationsOrderDetails({ lang = 'ar', order }) {
  const isArabic = lang === 'ar';
  const labels = useMemo(() => ({
    call: isArabic ? 'اتصال' : 'Call',
    deviceCount: isArabic ? 'الأجهزة' : 'Devices',
    devicesTitle: isArabic ? 'الأجهزة' : 'Devices',
    fullAuditTrail: isArabic ? 'السجل الكامل' : 'Full audit trail',
    map: isArabic ? 'الخريطة' : 'Map',
    preferred: isArabic ? 'الموعد المفضل' : 'Preferred slot',
    scheduled: isArabic ? 'الموعد المجدول' : 'Scheduled slot',
    serviceTitle: isArabic ? 'الخدمة' : 'Service',
    whatsapp: isArabic ? 'واتساب' : 'WhatsApp',
  }), [isArabic]);
  const contactActions = useMemo(() => buildDefaultOrderContactActions({
    lang,
    labels,
    getOrderReference: getOperationsOrderReference,
    formatSaudiPhoneDisplay,
  }), [labels, lang]);

  if (!order) return null;

  return (
    <div className="operations-order-details">
      <header className="operations-order-details-customer">
        <h2>{order.customerName || '—'}</h2>
        <p>{[order.phone, order.city, order.district].filter(Boolean).join(' • ') || '—'}</p>
      </header>
      <div className="ops-intel-quick-actions">
        <CopySoIdButton lang={lang} order={order} />
        <a className="btn-light" href={`tel:${order.phone || ''}`}>{labels.call}</a>
        <a className="btn-light" href={buildWhatsAppUrl(order.whatsappPhone || order.phone, `SO ID: ${getOrderSoId(order) || order.id}`)} rel="noreferrer" target="_blank">{labels.whatsapp}</a>
      </div>
      <OrderDetailCoreSections
        contactActions={contactActions}
        getOrderReference={getOperationsOrderReference}
        labels={{
          preferred: labels.preferred,
          scheduled: labels.scheduled,
          deviceCount: labels.deviceCount,
          devicesTitle: labels.devicesTitle,
          serviceTitle: labels.serviceTitle,
          notes: labels.fullAuditTrail,
        }}
        lang={lang}
        order={order}
      />
    </div>
  );
}
