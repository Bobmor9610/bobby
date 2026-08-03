import React, { useEffect, useMemo } from 'react';
import { createPortal } from 'react-dom';
import { FiAlertTriangle, FiCamera, FiCheckCircle, FiRefreshCw, FiX } from 'react-icons/fi';

import CopySoIdButton from '../../CopySoIdButton';
import OrderDetailCoreSections, { buildDefaultOrderContactActions } from '../../OrderDetailCoreSections';
import { buildWhatsAppUrl, formatSaudiPhoneDisplay } from '../../../services/api';
import {
  formatOrderReturnSlaLabel,
  getOrderDeviceCount,
  getOrderDisplayStatus,
  getOrderExternalStatus,
  getOrderSoId,
  getOrderWoId,
  isOrderOpenReturn,
} from '../../../utils/internalOrders';
import { getOperationsOrderReference } from '../../../utils/operations/workspace';

const copy = {
  en: {
    drawerTitle: 'Order intelligence',
    close: 'Close',
    call: 'Call',
    whatsapp: 'WhatsApp',
    map: 'Map',
    so: 'SO ID',
    wo: 'WO ID',
    siteStatus: 'Site status',
    zamilStatus: 'Zamil status',
    returnState: 'Return state',
    proofPhotos: 'Proof photos',
    devices: 'Devices',
    technician: 'Technician',
    unassigned: 'Unassigned',
    noZamil: 'No Zamil status',
    activeReturn: 'Active return',
    missingPhotos: 'Missing proof photos',
    mismatch: 'Zamil signal differs from site status',
    resolveReturn: 'Resolve return',
    cancelReturn: 'Cancel return',
    resolving: 'Updating...',
    reasonResolved: 'Return resolved from order drawer.',
    reasonCanceled: 'Return canceled from order drawer.',
    assignment: 'Assignment',
    source: 'Source',
    fullAuditTrail: 'Full audit trail',
    preferredSlot: 'Preferred slot',
    scheduledSlot: 'Scheduled slot',
    orderDevicesTitle: 'Devices',
    serviceTitle: 'Service',
  },
  ar: {
    drawerTitle: 'ذكاء الطلب',
    close: 'إغلاق',
    call: 'اتصال',
    whatsapp: 'واتساب',
    map: 'الخريطة',
    so: 'SO ID',
    wo: 'WO ID',
    siteStatus: 'حالة الموقع',
    zamilStatus: 'حالة زامل',
    returnState: 'حالة الاسترجاع',
    proofPhotos: 'صور الإثبات',
    devices: 'الأجهزة',
    technician: 'الفني',
    unassigned: 'غير مسند',
    noZamil: 'لا توجد حالة زامل',
    activeReturn: 'استرجاع مفتوح',
    missingPhotos: 'صور الإثبات ناقصة',
    mismatch: 'إشارة زامل مختلفة عن حالة الموقع',
    resolveReturn: 'إغلاق الاسترجاع',
    cancelReturn: 'إلغاء الاسترجاع',
    resolving: 'جارٍ التحديث...',
    reasonResolved: 'تمت معالجة الاسترجاع من درج تفاصيل الطلب.',
    reasonCanceled: 'تم إلغاء الاسترجاع من درج تفاصيل الطلب.',
    assignment: 'الإسناد',
    source: 'المصدر',
    fullAuditTrail: 'السجل الكامل',
    preferredSlot: 'الموعد المفضل',
    scheduledSlot: 'الموعد المجدول',
    orderDevicesTitle: 'الأجهزة',
    serviceTitle: 'الخدمة',
  },
};

const normalizeStatusText = (value) => String(value || '').trim().toLowerCase().replace(/\s+/g, '_');

export default function OperationsOrderDrawer({
  isRTL = false,
  lang = 'en',
  onClose,
  onReturnPhaseChange,
  order,
  updating = false,
}) {
  const t = copy[lang] || copy.en;
  const open = Boolean(order?.id);
  const photosCount = Array.isArray(order?.photos) ? order.photos.length : 0;
  const zamilStatus = getOrderExternalStatus(order) || order?.zamilStatus || '';
  const siteStatus = String(order?.status || '').trim();
  const zamilNormalized = normalizeStatusText(zamilStatus);
  const statusMismatch = Boolean(zamilStatus) && zamilNormalized && zamilNormalized !== normalizeStatusText(siteStatus);
  const hasOpenReturn = isOrderOpenReturn(order);
  const missingProof = ['completed', 'return_request'].includes(siteStatus) && photosCount === 0;
  const soId = getOrderSoId(order);
  const woId = getOrderWoId(order);

  const contactActions = useMemo(() => buildDefaultOrderContactActions({
    lang,
    labels: { call: t.call, whatsapp: t.whatsapp, map: t.map },
    getOrderReference: getOperationsOrderReference,
    formatSaudiPhoneDisplay,
  }), [lang, t.call, t.map, t.whatsapp]);

  useEffect(() => {
    if (!open || typeof document === 'undefined') return undefined;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const onKeyDown = (event) => {
      if (event.key === 'Escape') onClose?.();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      document.body.style.overflow = previousOverflow;
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [onClose, open]);

  if (!open || typeof document === 'undefined') return null;

  const handleReturnPhase = (returnPhase) => {
    onReturnPhaseChange?.(
      order.id,
      returnPhase,
      returnPhase === 'resolved' ? t.reasonResolved : t.reasonCanceled
    );
  };

  return createPortal(
    <div className="order-drawer-backdrop print-hidden" onClick={onClose} role="presentation">
      <aside
        aria-label={t.drawerTitle}
        aria-modal="true"
        className={`order-detail-drawer ops-intel-drawer ${isRTL ? 'rtl' : ''}`}
        onClick={(event) => event.stopPropagation()}
        role="dialog"
      >
        <div className="drawer-head">
          <div>
            <p className="task-region">{t.drawerTitle}</p>
            <h2>{getOperationsOrderReference(order)} - {order.customerName || '—'}</h2>
          </div>
          <div className="drawer-head-actions">
            <span className={`status-badge ${siteStatus}`}>{getOrderDisplayStatus(order, lang)}</span>
            <button className="btn-light drawer-close" type="button" onClick={onClose}>
              <FiX aria-hidden="true" /> {t.close}
            </button>
          </div>
        </div>

        <div className="drawer-body ops-intel-drawer-body">
          <div className="ops-intel-reference-grid">
            <div><span>{t.so}</span><strong>{soId || '—'}</strong></div>
            <div><span>{t.wo}</span><strong>{woId || '—'}</strong></div>
            <div><span>{t.siteStatus}</span><strong>{getOrderDisplayStatus(order, lang)}</strong></div>
            <div><span>{t.zamilStatus}</span><strong>{zamilStatus || t.noZamil}</strong></div>
            <div><span>{t.returnState}</span><strong>{formatOrderReturnSlaLabel(order, lang) || '—'}</strong></div>
            <div><span>{t.proofPhotos}</span><strong>{photosCount}</strong></div>
            <div><span>{t.devices}</span><strong>{getOrderDeviceCount(order)}</strong></div>
            <div><span>{t.technician}</span><strong>{order.technicianName || t.unassigned}</strong></div>
          </div>

          <div className="ops-intel-alert-strip">
            {hasOpenReturn ? <span className="warning"><FiRefreshCw aria-hidden="true" /> {t.activeReturn}</span> : null}
            {missingProof ? <span className="warning"><FiCamera aria-hidden="true" /> {t.missingPhotos}</span> : null}
            {statusMismatch ? <span className="warning"><FiAlertTriangle aria-hidden="true" /> {t.mismatch}</span> : null}
            {!hasOpenReturn && !missingProof && !statusMismatch ? <span className="ok"><FiCheckCircle aria-hidden="true" /> OK</span> : null}
          </div>

          {hasOpenReturn ? (
            <div className="ops-intel-action-bar">
              <button className="btn-secondary" disabled={updating} type="button" onClick={() => handleReturnPhase('resolved')}>
                {updating ? t.resolving : t.resolveReturn}
              </button>
              <button className="btn-light" disabled={updating} type="button" onClick={() => handleReturnPhase('canceled')}>
                {t.cancelReturn}
              </button>
            </div>
          ) : null}

          <div className="ops-intel-quick-actions">
            <CopySoIdButton lang={lang} order={order} />
            <a className="btn-light" href={`tel:${order.phone || ''}`}>{t.call}</a>
            <a className="btn-light" href={buildWhatsAppUrl(order.whatsappPhone || order.phone, `SO ID: ${getOperationsOrderReference(order)}`)} rel="noreferrer" target="_blank">{t.whatsapp}</a>
          </div>

          <OrderDetailCoreSections
            contactActions={contactActions}
            getOrderReference={getOperationsOrderReference}
            labels={{
              preferred: t.preferredSlot,
              scheduled: t.scheduledSlot,
              deviceCount: t.devices,
              devicesTitle: t.orderDevicesTitle,
              serviceTitle: t.serviceTitle,
              notes: t.fullAuditTrail,
            }}
            lang={lang}
            order={order}
            trailingSections={<div className="ops-intel-extra-grid">
              <span>{t.assignment}: <strong>{order.technicianName || t.unassigned}</strong></span>
              <span>{t.source}: <strong>{order.sourceChannel || order.source || order.importSource || '—'}</strong></span>
            </div>}
          />
        </div>
      </aside>
    </div>,
    document.body
  );
}
