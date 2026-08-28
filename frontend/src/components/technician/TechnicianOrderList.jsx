import React, { useState } from 'react';
import coreRepository from '../../repositories/coreRepository';
import {
  getOrderDeviceCount,
  getOrderDeviceSummary,
  getOrderDisplayStatus,
  getOrderMapsLink,
  getOrderSoId,
  getOrderServiceTypeLabel,
  getOrderTaskDate,
} from '../../utils/internalOrders';

const formatSoId = (value) => `SO ID: ${String(value || '—').trim().replace(/^SO(?:\s*ID)?\s*[:#]\s*/i, '')}`;

export default function TechnicianOrderList({ isManager, labels, lang, onConflictRefresh, onOpenOrder, onReplaceOrder, orders, teamTechnicians = [] }) {
  const [alert, setAlert] = useState('');
  const [assignmentError, setAssignmentError] = useState(false);
  const [busyId, setBusyId] = useState('');
  const [warehouseBusyId, setWarehouseBusyId] = useState('');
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
  const updateWarehouseReceipt = async (order) => {
    try {
      setWarehouseBusyId(String(order.id)); setAlert(''); setAssignmentError(false);
      const data = await coreRepository.technicians.updateWarehouseReceipt(order.id, !order.warehouseReceivedAt);
      onReplaceOrder(data?.order || order);
    } catch (error) {
      setAlert(error?.response?.data?.message || error?.message || labels.warehouseUpdateError);
    } finally { setWarehouseBusyId(''); }
  };
  return <div className="technician-order-list">
    {alert ? <div className="technician-order-alert" role="alert">{alert}{assignmentError ? <button className="btn-light" onClick={() => Promise.resolve(onConflictRefresh()).catch(() => {})} type="button">{labels.retry || 'Retry'}</button> : null}</div> : null}
    {(orders || []).slice(0, 50).map((order) => <article className="technician-order-row" key={order.id}>
      <button className="technician-order-open" onClick={() => onOpenOrder(order)} type="button">
        <strong>{formatSoId(getOrderSoId(order) || order.requestNumber || order.id)}</strong><span>{order.source || '—'}</span>
        <span>{order.customerName || '—'} · {order.phone || '—'}</span>
        <span>{[order.city, order.district].filter(Boolean).join(' - ') || '—'}</span>
        <span>{getOrderServiceTypeLabel(order, lang)} · {labels.installationDate}: {getOrderTaskDate(order) || '—'}</span>
        {isManager ? <span className="technician-order-devices">{labels.devices}: {getOrderDeviceCount(order)} · {getOrderDeviceSummary(order, lang) || '—'}</span> : null}
        <span>{order.technicianName || labels.pendingDistribution}</span><span>{getOrderDisplayStatus(order, lang)}</span>
        {isManager ? <span className={order.warehouseReceivedAt ? 'warehouse-receipt received' : 'warehouse-receipt pending'}>{order.warehouseReceivedAt ? labels.warehouseReceived : labels.warehouseNotReceived}</span> : null}
      </button>
      {isManager ? <div className="technician-order-manager-actions"><select aria-label={labels.assignment} className="input" disabled={busyId === String(order.id)} onChange={(event) => assign(order, event.target.value)} value={String(order.technicianId || '')}><option value="">{labels.pendingDistribution}</option>{teamTechnicians.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</select><button className={order.warehouseReceivedAt ? 'btn-light' : 'btn-secondary'} disabled={warehouseBusyId === String(order.id)} onClick={() => updateWarehouseReceipt(order)} type="button">{warehouseBusyId === String(order.id) ? labels.updating : order.warehouseReceivedAt ? labels.undoWarehouseReceipt : labels.confirmWarehouseReceipt}</button>{getOrderMapsLink(order) ? <a className="btn-light" href={getOrderMapsLink(order)} rel="noreferrer" target="_blank">{labels.openMap}</a> : null}</div> : null}
    </article>)}
  </div>;
}
