import React, { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { getOrderReferenceText, orderMatchesSearchQuery } from '../utils/internalOrders';
import { internalStatusTone } from '../utils/orderStatusTone';

const defaultMatchesSearch = (order, query) => {
  return orderMatchesSearchQuery(order, query);
};

export default function OrderMasterDetail({
  orders = [],
  emptyText,
  emptySearchText,
  isRTL = false,
  labels,
  searchPlaceholder,
  getOrderReference = (order) => getOrderReferenceText(order),
  getCustomerName = (order) => order?.customerName || '—',
  getStatusLabel = (order) => order?.status || '—',
  // Tone of the status chip; must follow the status the label shows (default label = internal status).
  getStatusTone = (order) => internalStatusTone(order?.status),
  renderCustomerCell,
  matchesSearch = defaultMatchesSearch,
  renderResultsSummary,
  renderOrderDetails,
  renderRowActions,
  pageSize = 0,
}) {
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedOrderId, setSelectedOrderId] = useState('');
  const [currentPage, setCurrentPage] = useState(1);
  const hasRowActions = typeof renderRowActions === 'function';

  const normalizedQuery = searchQuery.trim().toLowerCase();

  const visibleOrders = useMemo(() => {
    if (!normalizedQuery) {
      return orders;
    }

    return orders.filter((order) => matchesSearch(order, normalizedQuery));
  }, [matchesSearch, normalizedQuery, orders]);

  const selectedOrder = useMemo(
    () => visibleOrders.find((order) => String(order.id) === String(selectedOrderId)) || null,
    [selectedOrderId, visibleOrders]
  );
  const resolvedPageSize = Math.max(0, Number(pageSize) || 0);
  const totalPages = resolvedPageSize ? Math.max(1, Math.ceil(visibleOrders.length / resolvedPageSize)) : 1;
  const pagedOrders = resolvedPageSize
    ? visibleOrders.slice((currentPage - 1) * resolvedPageSize, currentPage * resolvedPageSize)
    : visibleOrders;

  useEffect(() => {
    setCurrentPage(1);
  }, [normalizedQuery, orders]);

  useEffect(() => {
    if (currentPage > totalPages) setCurrentPage(totalPages);
  }, [currentPage, totalPages]);

  useEffect(() => {
    if (!selectedOrderId) {
      return;
    }

    if (!visibleOrders.some((order) => String(order.id) === String(selectedOrderId))) {
      setSelectedOrderId('');
    }
  }, [selectedOrderId, visibleOrders]);

  useEffect(() => {
    if (!selectedOrder) {
      return undefined;
    }

    const onKeyDown = (event) => {
      if (event.key === 'Escape') {
        setSelectedOrderId('');
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [selectedOrder]);

  useEffect(() => {
    if (!selectedOrder || typeof document === 'undefined') {
      return undefined;
    }

    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';

    return () => {
      document.body.style.overflow = previousOverflow;
    };
  }, [selectedOrder]);

  const openOrderDetails = (orderId) => setSelectedOrderId(String(orderId));

  const onCellKeyDown = (event, orderId) => {
    if (event.key !== 'Enter' && event.key !== ' ') {
      return;
    }

    event.preventDefault();
    openOrderDetails(orderId);
  };

  const drawerElement = selectedOrder ? (
    <div className="order-drawer-backdrop print-hidden" onClick={() => setSelectedOrderId('')} role="presentation">
      <aside
        aria-label={labels.drawerTitle}
        aria-modal="true"
        className={`order-detail-drawer ${isRTL ? 'rtl' : ''}`}
        onClick={(event) => event.stopPropagation()}
        role="dialog"
      >
        <div className="drawer-head">
          <div>
            <p className="task-region">{labels.drawerTitle}</p>
            <h2>
              {getOrderReference(selectedOrder)} - {getCustomerName(selectedOrder)}
            </h2>
          </div>
          <div className="drawer-head-actions">
            <span className={`status-badge ${selectedOrder.status || ''}`} data-tone={getStatusTone(selectedOrder)}>{getStatusLabel(selectedOrder)}</span>
            <button className="btn-light drawer-close" type="button" onClick={() => setSelectedOrderId('')}>
              {labels.close}
            </button>
          </div>
        </div>

        <div className="drawer-body">{renderOrderDetails(selectedOrder, () => setSelectedOrderId(''))}</div>
      </aside>
    </div>
  ) : null;

  return (
    <>
      <div className="order-master-detail">
        <div className="order-list-toolbar">
          <label className="filter-field compact-filter">
            <span>{labels.search}</span>
            <input
              className="input compact-input"
              type="search"
              value={searchQuery}
              onChange={(event) => setSearchQuery(event.target.value)}
              placeholder={searchPlaceholder}
            />
          </label>
          {renderResultsSummary ? <p className="muted order-list-results">{renderResultsSummary(visibleOrders.length, orders.length)}</p> : null}
        </div>

        {visibleOrders.length ? (
          <div className={`order-compact-table ${hasRowActions ? 'with-actions' : ''}`} role="table">
            <div className="order-compact-head" role="rowgroup">
              <div className={`order-compact-row order-compact-row-head ${hasRowActions ? 'with-actions' : ''}`} role="row">
                <span className="order-compact-cell" role="columnheader">
                  {labels.orderId}
                </span>
                <span className="order-compact-cell" role="columnheader">
                  {labels.status}
                </span>
                <span className="order-compact-cell" role="columnheader">
                  {labels.customer}
                </span>
                {hasRowActions ? (
                  <span className="order-compact-cell order-compact-cell-actions-head" role="columnheader">
                    {labels.actions}
                  </span>
                ) : null}
              </div>
            </div>

            <div className="order-compact-body" role="rowgroup">
              {pagedOrders.map((order) => {
                const isSelected = String(selectedOrderId) === String(order.id);

                return (
                  <div
                    className={`order-compact-row ${hasRowActions ? 'with-actions' : ''} ${isSelected ? 'selected' : ''}`}
                    key={order.id}
                    role="row"
                  >
                    <button
                      className="order-compact-cell order-compact-cell-button"
                      type="button"
                      data-label={labels.orderId}
                      onClick={() => openOrderDetails(order.id)}
                      onKeyDown={(event) => onCellKeyDown(event, order.id)}
                      role="cell"
                    >
                      <strong>{getOrderReference(order)}</strong>
                    </button>
                    <button
                      className="order-compact-cell order-compact-cell-button"
                      type="button"
                      data-label={labels.status}
                      onClick={() => openOrderDetails(order.id)}
                      onKeyDown={(event) => onCellKeyDown(event, order.id)}
                      role="cell"
                    >
                      <span className={`status-badge ${order.status || ''}`} data-tone={getStatusTone(order)}>{getStatusLabel(order)}</span>
                    </button>
                    <button
                      className="order-compact-cell order-compact-cell-button"
                      type="button"
                      data-label={labels.customer}
                      onClick={() => openOrderDetails(order.id)}
                      onKeyDown={(event) => onCellKeyDown(event, order.id)}
                      role="cell"
                    >
                      {typeof renderCustomerCell === 'function' ? renderCustomerCell(order) : getCustomerName(order)}
                    </button>
                    {hasRowActions ? (
                      <span className="order-compact-cell order-compact-action-cell" data-label={labels.actions} role="cell">
                        {renderRowActions(order)}
                      </span>
                    ) : null}
                  </div>
                );
              })}
            </div>
            {totalPages > 1 ? (
              <nav className="order-list-pagination" aria-label={labels.pagination || 'Pagination'}>
                <button className="btn-light" disabled={currentPage === 1} onClick={() => setCurrentPage((page) => page - 1)} type="button">
                  {labels.previous || 'Previous'}
                </button>
                <span>{labels.page ? labels.page(currentPage, totalPages) : `${currentPage} / ${totalPages}`}</span>
                <button className="btn-light" disabled={currentPage === totalPages} onClick={() => setCurrentPage((page) => page + 1)} type="button">
                  {labels.next || 'Next'}
                </button>
              </nav>
            ) : null}
          </div>
        ) : (
          <p className="muted">{normalizedQuery ? emptySearchText || emptyText : emptyText}</p>
        )}
      </div>

      {drawerElement && typeof document !== 'undefined' ? createPortal(drawerElement, document.body) : drawerElement}
    </>
  );
}
