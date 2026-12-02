import React from 'react';
import { getOrderDisplayStatus, getOrderSoId, getOrderWoId } from '../../../utils/internalOrders';
import { orderStatusTone } from '../../../utils/orderStatusTone';

const PAGE_SIZE = 50;

export default function OperationsTaskList({
  compact = false,
  error = null,
  hasMore = false,
  isRTL = false,
  labels,
  lang = 'ar',
  loading = false,
  onNavigateOrder,
  onNext,
  onOpenOrder,
  onPrevious,
  onRetry,
  orders = [],
  previousAvailable = false,
}) {
  const visibleOrders = orders.slice(0, PAGE_SIZE);
  const activate = (order) => compact ? onNavigateOrder?.(order) : onOpenOrder?.(order);
  const getDeviceCount = (order) => {
    const directCount = Number(order?.acCount || 0);
    if (directCount > 0) return directCount;
    const detailCount = Array.isArray(order?.acDetails)
      ? order.acDetails.reduce((sum, item) => sum + (Number(item?.quantity) || 1), 0)
      : 0;
    return detailCount || 1;
  };

  return (
    <section className="panel operations-task-list-panel" aria-busy={loading} dir={isRTL ? 'rtl' : 'ltr'}>
      {error ? (
        <div className="operations-task-local-error" role="alert">
          <span>{labels.loadFailed}</span>
          <button className="btn-light" type="button" onClick={onRetry}>{labels.retry}</button>
        </div>
      ) : null}
      {loading && !visibleOrders.length ? <p className="muted">{labels.loading}</p> : null}
      {!loading && !visibleOrders.length && !error ? <p className="muted">{labels.empty}</p> : null}
      {visibleOrders.length ? (
        <ul className="operations-task-list">
          {visibleOrders.map((order) => (
            <li className="operations-task-row-container" key={order.id}>
              <button
                aria-label={`${labels.open || labels.customer}: ${getOrderSoId(order) || order.id}`}
                className="operations-task-row"
                data-order-row
                type="button"
                onClick={() => activate(order)}
              >
                <span className="operations-task-reference">
                  <strong>{getOrderSoId(order) || getOrderWoId(order) || order.id}</strong>
                  <small>{getOrderWoId(order) || order.requestNumber || '—'}</small>
                </span>
                <span><strong>{order.customerName || '—'}</strong><small>{order.phone || '—'}</small></span>
                <span><strong>{[order.city, order.district].filter(Boolean).join(' - ') || '—'}</strong><small>{order.addressText || order.address || '—'}</small></span>
                <span><strong>{order.technicianName || labels.unassigned}</strong><small>{order.scheduledDate || order.taskDate || '—'}</small></span>
                <span><strong>{getDeviceCount(order)}</strong><small>{labels.devices || labels.acType}</small></span>
                <span className={order.warehouseReceivedAt ? 'warehouse-receipt received' : 'warehouse-receipt pending'}>
                  <strong>{order.warehouseReceivedAt ? labels.warehouseReceived : labels.warehouseNotReceived}</strong>
                  <small>{labels.warehouseReceipt}</small>
                </span>
                <span className={`status-badge ${order.status || ''}`} data-tone={orderStatusTone(order)}>{getOrderDisplayStatus(order, lang)}</span>
              </button>
            </li>
          ))}
        </ul>
      ) : null}
      <nav className="operations-task-pagination" aria-label={labels.pagination}>
        <button className="btn-light" disabled={!previousAvailable || loading} type="button" onClick={onPrevious}>{labels.previous}</button>
        <span>{visibleOrders.length} / {PAGE_SIZE}</span>
        <button className="btn-light" disabled={!hasMore || loading} type="button" onClick={onNext}>{labels.next}</button>
      </nav>
    </section>
  );
}
