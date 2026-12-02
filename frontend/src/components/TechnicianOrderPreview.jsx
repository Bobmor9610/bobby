import React from 'react';
import { FiMapPin, FiPhone, FiSmartphone } from 'react-icons/fi';
import { formatSaudiPhoneDisplay } from '../services/api';
import {
  getOrderDeviceCount,
  getOrderDisplayStatus,
  getOrderPrimaryReference,
  getOrderSmartAddress,
  getOrderTaskDate,
} from '../utils/internalOrders';
import { orderStatusTone } from '../utils/orderStatusTone';

export default function TechnicianOrderPreview({
  labels,
  lang,
  onAllDetails,
  onCall,
  onMap,
  onWhatsApp,
  order,
}) {
  const smartAddress = getOrderSmartAddress(order);

  return (
    <div className="technician-order-preview">
      <div className="technician-preview-status-row">
        <span className={`status-badge ${order.status || 'pending'}`} data-tone={orderStatusTone(order)}>{getOrderDisplayStatus(order, lang)}</span>
        <strong>{getOrderPrimaryReference(order)}</strong>
      </div>

      <section className="technician-preview-hero">
        <span>{labels.customer}</span>
        <h3>{order.customerName || '—'}</h3>
        <p>{labels.assignedTechnician}: {order.technicianName || '—'}</p>
      </section>

      <div className="technician-preview-grid">
        <article>
          <span>{labels.taskDate}</span>
          <strong>{getOrderTaskDate(order) || '—'}</strong>
        </article>
        <article>
          <span>{labels.devices}</span>
          <strong>{getOrderDeviceCount(order)}</strong>
        </article>
        <article className="wide">
          <span>{labels.address}</span>
          <strong>{smartAddress.mainAddress || '—'}</strong>
          {smartAddress.details ? <small>{smartAddress.details}</small> : null}
        </article>
        <article className="wide">
          <span>{labels.customerMobile}</span>
          <strong>{formatSaudiPhoneDisplay(order.phone) || '—'}</strong>
        </article>
      </div>

      <div className="technician-preview-contact-actions">
        <button className="btn-light" onClick={onCall} type="button"><FiPhone aria-hidden="true" />{labels.call}</button>
        <button className="btn-light" onClick={onWhatsApp} type="button"><FiSmartphone aria-hidden="true" />{labels.whatsapp}</button>
        <button className="btn-light" onClick={onMap} type="button"><FiMapPin aria-hidden="true" />{labels.openMap}</button>
      </div>

      <button className="btn-primary technician-preview-all-details" onClick={onAllDetails} type="button">
        {labels.allDetails}
      </button>
    </div>
  );
}
