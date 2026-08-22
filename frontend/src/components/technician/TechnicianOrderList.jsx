import React, { useState } from 'react';
import coreRepository from '../../repositories/coreRepository';
import { getOrderDisplayStatus, getOrderPrimaryReference } from '../../utils/internalOrders';

export default function TechnicianOrderList({ isManager, labels, lang, onConflictRefresh, onOpenOrder, onReplaceOrder, orders, teamTechnicians = [] }) {
  const [alert, setAlert] = useState('');
  const [assignmentError, setAssignmentError] = useState(false);
  const [busyId, setBusyId] = useState('');
  const assign = async (order, technicianId) => {
    try {
      setBusyId(String(order.id)); setAlert(''); setAssignmentError(false);
      const data = await coreRepository.orders.update(order.id, { technicianId });
      onReplaceOrder(data?.order || { ...order, technicianId });
    } catch (error) {
      if (Number(error?.response?.status) === 409) {
        setAlert(labels.staleAssignment);
        await onConflictRefresh();
      } else {
        setAlert(labels.assignmentError || error?.message || 'Unable to update assignment');
        setAssignmentError(true);
      }
    } finally { setBusyId(''); }
  };
  return <div className="technician-order-list">
    {alert ? <div className="technician-order-alert" role="alert">{alert}{assignmentError ? <button className="btn-light" onClick={() => Promise.resolve(onConflictRefresh()).catch(() => {})} type="button">{labels.retry || 'Retry'}</button> : null}</div> : null}
    {(orders || []).slice(0, 50).map((order) => <article className="technician-order-row" key={order.id}>
      <button className="technician-order-open" onClick={() => onOpenOrder(order)} type="button">
        <strong>{getOrderPrimaryReference(order)}</strong><span>{order.source || '—'}</span>
        <span>{order.customerName || '—'} · {order.phone || '—'}</span>
        <span>{[order.city, order.district].filter(Boolean).join(' - ') || '—'}</span>
        <span>{order.technicianName || labels.pendingDistribution}</span><span>{getOrderDisplayStatus(order, lang)}</span>
      </button>
      {isManager ? <select aria-label={labels.assignment} className="input" disabled={busyId === String(order.id)} onChange={(event) => assign(order, event.target.value)} value={String(order.technicianId || '')}><option value="">{labels.pendingDistribution}</option>{teamTechnicians.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</select> : null}
    </article>)}
  </div>;
}
