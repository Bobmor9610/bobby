import React, { useEffect, useMemo, useState } from 'react';
import CopySoIdButton from '../../CopySoIdButton';
import OrderDetailCoreSections, { buildDefaultOrderContactActions } from '../../OrderDetailCoreSections';
import OrderInternalChatPanel from '../../OrderInternalChatPanel';
import OperationsOrderAssignmentPanel from './OperationsOrderAssignmentPanel';
import OrderControlCenter from './OrderControlCenter';
import coreRepository from '../../../repositories/coreRepository';
import { buildWhatsAppUrl, formatSaudiPhoneDisplay } from '../../../services/api';
import { getOrderSoId } from '../../../utils/internalOrders';
import { getOperationsOrderReference } from '../../../utils/operations/workspace';

export default function OperationsOrderDetails({ canManageAssignment = false, lang = 'ar', onMutationOrigin, onOrderUpdated, order }) {
  const [displayOrder, setDisplayOrder] = useState(order);
  const ownerCapabilities = Array.isArray(displayOrder?.orderControl?.capabilities)
    ? displayOrder.orderControl.capabilities
    : [];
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

  useEffect(() => setDisplayOrder(order), [order]);

  if (!displayOrder) return null;

  return (
    <div className="operations-order-details">
      <header className="operations-order-details-customer">
        <h2>{displayOrder.customerName || '—'}</h2>
        <p>{[displayOrder.phone, displayOrder.city, displayOrder.district].filter(Boolean).join(' • ') || '—'}</p>
      </header>
      <div className="ops-intel-quick-actions">
        <CopySoIdButton lang={lang} order={displayOrder} />
        <a className="btn-light" href={`tel:${displayOrder.phone || ''}`}>{labels.call}</a>
        <a className="btn-light" href={buildWhatsAppUrl(displayOrder.whatsappPhone || displayOrder.phone, `SO ID: ${getOrderSoId(displayOrder) || displayOrder.id}`)} rel="noreferrer" target="_blank">{labels.whatsapp}</a>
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
        order={displayOrder}
      />
      {canManageAssignment && !ownerCapabilities.includes('order.assign') ? (
        <OperationsOrderAssignmentPanel
          lang={lang}
          onLocalOrderChange={setDisplayOrder}
          onMutationOrigin={onMutationOrigin}
          onOrderUpdated={onOrderUpdated}
          order={displayOrder}
        />
      ) : null}
      {ownerCapabilities.length ? (
        <OrderControlCenter
          capabilities={ownerCapabilities}
          executeCommand={coreRepository.operations.executeOrderControl}
          lang={lang}
          loadReferenceData={coreRepository.operations.getReferenceData}
          onOrderRefreshed={(freshOrder) => {
            setDisplayOrder(freshOrder);
            onOrderUpdated?.(freshOrder, displayOrder);
          }}
          order={displayOrder}
          refreshOrder={coreRepository.operations.getOrderById}
        />
      ) : null}
      <OrderInternalChatPanel lang={lang} order={displayOrder} />
    </div>
  );
}
