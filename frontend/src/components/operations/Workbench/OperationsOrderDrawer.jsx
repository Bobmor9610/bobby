import React, { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { FiAlertTriangle, FiCheckCircle, FiRefreshCw, FiX } from 'react-icons/fi';

import OperationsOrderDetails from './OperationsOrderDetails';
import coreRepository from '../../../repositories/coreRepository';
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
import { isProviderOtpOrder } from '../../../utils/technicianClosure';
import { orderStatusTone } from '../../../utils/orderStatusTone';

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
    internalOrder: 'Internal order — no Zamil OTP',
    activeReturn: 'Active return',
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
    internalOrder: 'طلب داخلي — لا يحتاج OTP من زامل',
    activeReturn: 'استرجاع مفتوح',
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
  canManageAssignment = false,
  canReschedule = false,
  isRTL = false,
  lang = 'en',
  loadOrder = coreRepository?.operations?.getOrderById,
  onClose,
  onMutationOrigin,
  onOrderUpdated,
  onReturnPhaseChange,
  open = false,
  order,
  updating = false,
}) {
  const [displayOrder, setDisplayOrder] = useState(order);
  const t = copy[lang] || copy.en;
  const isOpen = Boolean(open && order?.id);
  const activeOrder = displayOrder || order;
  const photosCount = Array.isArray(activeOrder?.photos) ? activeOrder.photos.length : 0;
  const providerOtpOrder = isProviderOtpOrder(activeOrder);
  const zamilStatus = providerOtpOrder ? getOrderExternalStatus(activeOrder) || activeOrder?.zamilStatus || '' : '';
  const siteStatus = String(activeOrder?.status || '').trim();
  const zamilNormalized = normalizeStatusText(zamilStatus);
  const statusMismatch = providerOtpOrder && Boolean(zamilStatus) && zamilNormalized && zamilNormalized !== normalizeStatusText(siteStatus);
  const hasOpenReturn = isOrderOpenReturn(activeOrder);
  const soId = getOrderSoId(activeOrder);
  const woId = getOrderWoId(activeOrder);

  useEffect(() => {
    setDisplayOrder((current) => String(current?.id || '') === String(order?.id || '')
      ? { ...(current || {}), ...(order || {}) }
      : order);
  }, [order]);

  useEffect(() => {
    if (!isOpen || typeof loadOrder !== 'function') return undefined;
    const controller = new AbortController();
    Promise.resolve(loadOrder(order.id, { signal: controller.signal })).then(
      (freshOrder) => {
        if (freshOrder) setDisplayOrder(freshOrder);
      },
      () => {}
    );
    return () => controller.abort();
  }, [isOpen, loadOrder, order?.id]);

  useEffect(() => {
    if (!isOpen || typeof document === 'undefined') return undefined;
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
  }, [isOpen, onClose]);

  if (!isOpen || typeof document === 'undefined') return null;

  const handleReturnPhase = (returnPhase) => {
    onReturnPhaseChange?.(
      activeOrder.id,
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
            <h2>{getOperationsOrderReference(activeOrder)} - {activeOrder.customerName || '—'}</h2>
          </div>
          <div className="drawer-head-actions">
            <span className={`status-badge ${siteStatus}`} data-tone={orderStatusTone(activeOrder)}>{getOrderDisplayStatus(activeOrder, lang)}</span>
            <button className="btn-light drawer-close" type="button" onClick={onClose}>
              <FiX aria-hidden="true" /> {t.close}
            </button>
          </div>
        </div>

        <div className="drawer-body ops-intel-drawer-body">
          <div className="ops-intel-reference-grid">
            <div><span>{t.so}</span><strong>{soId || '—'}</strong></div>
            <div><span>{t.wo}</span><strong>{woId || '—'}</strong></div>
            <div><span>{t.siteStatus}</span><strong>{getOrderDisplayStatus(activeOrder, lang)}</strong></div>
            <div><span>{t.zamilStatus}</span><strong>{providerOtpOrder ? zamilStatus || t.noZamil : t.internalOrder}</strong></div>
            <div><span>{t.returnState}</span><strong>{formatOrderReturnSlaLabel(activeOrder, lang) || '—'}</strong></div>
            <div><span>{t.proofPhotos}</span><strong>{photosCount}</strong></div>
            <div><span>{t.devices}</span><strong>{getOrderDeviceCount(activeOrder)}</strong></div>
            <div><span>{t.technician}</span><strong>{activeOrder.technicianName || t.unassigned}</strong></div>
          </div>

          <div className="ops-intel-alert-strip">
            {hasOpenReturn ? <span className="warning"><FiRefreshCw aria-hidden="true" /> {t.activeReturn}</span> : null}
            {statusMismatch ? <span className="warning"><FiAlertTriangle aria-hidden="true" /> {t.mismatch}</span> : null}
            {!hasOpenReturn && !statusMismatch ? <span className="ok"><FiCheckCircle aria-hidden="true" /> OK</span> : null}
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

          <OperationsOrderDetails
            canManageAssignment={canManageAssignment}
            canReschedule={canReschedule}
            lang={lang}
            onMutationOrigin={onMutationOrigin}
            onOrderUpdated={onOrderUpdated}
            order={activeOrder}
          />
        </div>
      </aside>
    </div>,
    document.body
  );
}
