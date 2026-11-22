import React from 'react';
import OrderProviderHistory from './OrderProviderHistory';
import OrderDeviceBreakdown from './OrderDeviceBreakdown';
import { buildWhatsAppUrl } from '../services/api';
import {
  buildCallUrl,
  formatDateTimeLabel,
  getOrderAreaName,
  getOrderChatLog,
  getOrderCourier,
  getOrderCourierNum,
  getOrderDeviceCount,
  getOrderEmail,
  getOrderExceedSLA,
  formatOrderSourceLabel,
  getOrderInstallationDate,
  getOrderMapsLink,
  getOrderPickupDate,
  getOrderServiceLabel,
  getOrderSoId,
  getOrderTaskDate,
  getOrderTechId,
  getOrderTechShortName,
  getOrderWithinSLA,
  getOrderWoId,
  isOrderOpenReturn,
  formatOrderReturnSlaLabel,
  getOrderReturnStartedAt,
  getOrderReturnDeadline,
} from '../utils/internalOrders';
import { getOrderRegionLabel } from '../utils/technicianCoverage';

const chatLogIsRedundant = (notes, chatLog) => {
  const normalizedNotes = String(notes || '').trim();
  const normalizedChat = String(chatLog || '').trim();
  if (!normalizedChat) {
    return true;
  }
  if (!normalizedNotes) {
    return false;
  }
  return normalizedNotes.includes(normalizedChat);
};

export default function OrderDetailCoreSections({
  order,
  lang = 'ar',
  labels = {},
  getOrderReference,
  canAssignTechnician = false,
  onAssignTechnician,
  technicians = [],
  contactActions,
  serviceSubtext = '',
  trailingSections = null,
}) {
  const orderEmail = getOrderEmail(order);
  const pickupDate = getOrderPickupDate(order);
  const installationDate = getOrderInstallationDate(order);
  const courier = getOrderCourier(order);
  const courierNum = getOrderCourierNum(order);
  const withinSLA = getOrderWithinSLA(order);
  const exceedSLA = getOrderExceedSLA(order);
  const techId = getOrderTechId(order);
  const techShortName = getOrderTechShortName(order);
  const areaName = getOrderAreaName(order);
  const chatLog = getOrderChatLog(order);
  const taskDate = getOrderTaskDate(order);
  const soId = getOrderSoId(order) || (typeof getOrderReference === 'function' ? getOrderReference(order) : '');
  const woId = getOrderWoId(order);
  const serviceText = getOrderServiceLabel(order, lang);
  const showChatLog = chatLog && !chatLogIsRedundant(order.notes, chatLog);
  const proofPhotos = Array.isArray(order.photos) ? order.photos.filter((photo) => photo?.accessUrl || photo?.url) : [];

  return (
    <>
      {typeof contactActions === 'function' ? contactActions(order) : null}

      <div className="task-rich-meta order-detail-location">
        <p>{[getOrderRegionLabel(order, lang), order.city, order.district].filter(Boolean).join(' - ') || '—'}</p>
        <p>{order.addressText || order.address || '—'}</p>
        {order.landmark ? <p>{order.landmark}</p> : null}
      </div>

      <div className="task-timing-grid">
        <div className="task-mini-panel">
          <span>{labels.preferred || (lang === 'ar' ? 'الموعد المفضل' : 'Preferred slot')}</span>
          <strong>{formatDateTimeLabel(order.preferredDate, order.preferredTime, lang)}</strong>
        </div>
        <div className="task-mini-panel">
          <span>{labels.scheduled || (lang === 'ar' ? 'الموعد المجدول' : 'Scheduled slot')}</span>
          <strong>{formatDateTimeLabel(order.scheduledDate, order.scheduledTime, lang)}</strong>
        </div>
        <div className="task-mini-panel">
          <span>{labels.deviceCount || (lang === 'ar' ? 'الأجهزة' : 'Devices')}</span>
          <strong>{getOrderDeviceCount(order)}</strong>
        </div>
      </div>

      <div className="task-timing-grid">
        <div className="task-mini-panel">
          <span>{lang === 'ar' ? 'مصدر الطلب' : 'Order source'}</span>
          <strong>{formatOrderSourceLabel(order, lang)}</strong>
          <small>{lang === 'ar' ? 'قناة الإدخال' : 'Intake channel'}</small>
        </div>
        <div className="task-mini-panel">
          <span>{lang === 'ar' ? 'تواريخ المصدر' : 'Source dates'}</span>
          <strong>{taskDate || installationDate || pickupDate || '—'}</strong>
          <small>
            {pickupDate
              ? `${lang === 'ar' ? 'الاستلام' : 'Pickup'}: ${pickupDate}`
              : lang === 'ar'
                ? 'لا يوجد تاريخ استلام'
                : 'No pickup date'}
          </small>
        </div>
        <div className="task-mini-panel">
          <span>{lang === 'ar' ? 'تاريخ التركيب' : 'Installation date'}</span>
          <strong>{installationDate || '—'}</strong>
        </div>
        <div className="task-mini-panel">
          <span>{lang === 'ar' ? 'بيانات التواصل' : 'Contact'}</span>
          <strong>{soId || '—'}</strong>
          <small>{orderEmail || '—'}</small>
        </div>
      </div>

      <div className="task-mini-panel">
        <span>{labels.serviceTitle || (lang === 'ar' ? 'وصف الخدمة' : 'Service')}</span>
        <strong>{serviceText}</strong>
        {serviceSubtext || woId ? (
          <small>
            {[serviceSubtext, woId ? (lang === 'ar' ? `WO: ${woId}` : `WO ID: ${woId}`) : ''].filter(Boolean).join(' • ')}
          </small>
        ) : null}
      </div>

      <OrderDeviceBreakdown lang={lang} order={order} title={labels.devicesTitle} />

      {(techId || techShortName || areaName) ? (
        <div className="task-mini-panel">
          <span>{lang === 'ar' ? 'إسناد الفني' : 'Technician assignment'}</span>
          <strong>{techId || '—'}</strong>
          <small>{[techShortName, areaName].filter(Boolean).join(' • ') || '—'}</small>
        </div>
      ) : null}

      {(courier || courierNum) ? (
        <div className="task-mini-panel">
          <span>{lang === 'ar' ? 'بيانات الشحن' : 'Courier details'}</span>
          <strong>{courier || '—'}</strong>
          <small>{courierNum || '—'}</small>
        </div>
      ) : null}

      {(withinSLA || exceedSLA) ? (
        <div className="task-mini-panel">
          <span>{lang === 'ar' ? 'مدة التنفيذ' : 'SLA'}</span>
          <strong>{withinSLA || exceedSLA || '—'}</strong>
          <small>
            {withinSLA
              ? lang === 'ar'
                ? 'مكتمل ضمن المدة'
                : 'Completed within SLA'
              : lang === 'ar'
                ? 'مكتمل متجاوز للمدة'
                : 'Completed exceed SLA'}
          </small>
        </div>
      ) : null}

      {isOrderOpenReturn(order) ? (
        <div className="task-mini-panel">
          <span>{lang === 'ar' ? 'حالة الاسترجاع' : 'Return state'}</span>
          <strong>{formatOrderReturnSlaLabel(order, lang)}</strong>
          <small>
            {[
              getOrderReturnStartedAt(order)
                ? `${lang === 'ar' ? 'بدء' : 'Started'}: ${getOrderReturnStartedAt(order)}`
                : '',
              getOrderReturnDeadline(order)
                ? `${lang === 'ar' ? 'الموعد النهائي' : 'Deadline'}: ${getOrderReturnDeadline(order)}`
                : '',
            ].filter(Boolean).join(' • ') || (lang === 'ar' ? 'بدون تواريخ محددة' : 'No dates set')}
          </small>
        </div>
      ) : null}

      {showChatLog ? (
        <div className="task-mini-panel">
          <span>{lang === 'ar' ? 'سجل المحادثة' : 'Chat Log'}</span>
          <strong style={{ whiteSpace: 'pre-wrap' }}>{chatLog}</strong>
        </div>
      ) : null}

      <div className="task-mini-panel order-proof-photos-panel">
        <span>{lang === 'ar' ? 'صور إثبات التركيب' : 'Installation proof photos'}</span>
        <strong>{proofPhotos.length}</strong>
        {proofPhotos.length ? (
          <div className="proof-photo-grid order-proof-photo-grid">
            {proofPhotos.map((photo, index) => (
              <a
                className="proof-photo-card"
                href={photo.accessUrl || photo.url}
                key={photo.id || `${photo.accessUrl || photo.url}-${index}`}
                rel="noreferrer"
                target="_blank"
              >
                <img alt={photo.name || `proof-${index + 1}`} loading="lazy" src={photo.accessUrl || photo.url} />
                <span>{photo.name || (lang === 'ar' ? `صورة ${index + 1}` : `Photo ${index + 1}`)}</span>
              </a>
            ))}
          </div>
        ) : (
          <small>{lang === 'ar' ? 'لا توجد صور مرفوعة لهذا الطلب.' : 'No uploaded photos for this order.'}</small>
        )}
      </div>

      <OrderProviderHistory order={order} lang={lang} />

      {order.notes ? (
        <details className="task-mini-panel order-audit-trail">
          <summary>{lang === 'ar' ? 'ملاحظات الطلب' : 'Order notes'}</summary>
          <strong style={{ whiteSpace: 'pre-wrap' }}>{order.notes}</strong>
        </details>
      ) : null}

      {trailingSections}
    </>
  );
}

export const buildDefaultOrderContactActions =
  ({ lang, labels, getOrderReference, formatSaudiPhoneDisplay, canAssignTechnician, technicians, onAssignTechnician }) =>
  (order) => (
    <div className="task-contact-actions order-detail-contact-actions">
      <a className="btn-light" href={buildCallUrl(order.phone)}>
        {labels.call || (lang === 'ar' ? 'اتصال' : 'Call')}: {formatSaudiPhoneDisplay(order.phone)}
      </a>
      <a
        className="btn-light"
        href={buildWhatsAppUrl(order.whatsappPhone || order.phone, `SO ID: ${getOrderReference(order)}`)}
        target="_blank"
        rel="noreferrer"
      >
        {labels.whatsapp || 'WhatsApp'}
      </a>
      {getOrderMapsLink(order) ? (
        <a className="btn-light" href={getOrderMapsLink(order)} target="_blank" rel="noreferrer">
          {labels.map || (lang === 'ar' ? 'الخريطة' : 'Map')}
        </a>
      ) : null}
      {canAssignTechnician ? (
        <select className="input compact-input order-inline-select" value={order.technicianId || ''} onChange={(event) => onAssignTechnician(order, event.target.value)}>
          <option value="">{labels.assignTechnician || (lang === 'ar' ? 'إسناد فني' : 'Assign technician')}</option>
          {(technicians || []).map((technician) => (
            <option key={technician.id} value={technician.id}>
              {technician.name}
            </option>
          ))}
        </select>
      ) : null}
    </div>
  );
