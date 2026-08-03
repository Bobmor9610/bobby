import React, { useMemo, useState } from 'react';
import toast from 'react-hot-toast';
import OrderBoardFilterBar from '../../OrderBoardFilterBar';
import coreRepository from '../../../repositories/coreRepository';
import {
  getOrderSoId,
  getOrderWoId,
  isOrderOpenReturn,
} from '../../../utils/internalOrders';

/** Presentational returns workspace section. */
export default function ReturnsPanel({
  boardFilters,
  filterOptions,
  lang,
  onFilterChange,
  onResetFilters,
  operationalDate,
  orders,
  renderOrder,
  sectionRef,
  t,
  tomorrowDate,
}) {
  const [returnSearch, setReturnSearch] = useState('');
  const [returnStatus, setReturnStatus] = useState('all');
  const [processedOrderIds, setProcessedOrderIds] = useState(() => new Set());
  const [updatingOrderId, setUpdatingOrderId] = useState('');
  const returnFilterCopy = lang === 'ar'
    ? {
        search: 'بحث SO ID / WO ID / العميل / الجوال / المدينة',
        status: 'حالة المسترجع',
        all: 'كل المسترجعات',
        open: 'المفتوحة',
        completeAction: 'إغلاق الاسترجاع',
        cancelAction: 'إلغاء الاسترجاع',
        completingAction: 'جارٍ التحديث...',
        completeSuccess: 'تم إغلاق الاسترجاع كمعالج.',
        cancelSuccess: 'تم إلغاء الاسترجاع.',
        completeError: 'تعذر تحديث حالة الاسترجاع.',
        reasonResolved: 'تمت معالجة الاسترجاع من لوحة مدير العمليات.',
        reasonCanceled: 'تم إلغاء الاسترجاع من لوحة مدير العمليات.',
      }
    : {
        search: 'Search SO ID / WO ID / customer / phone / city',
        status: 'Return status',
        all: 'All returns',
        open: 'Open',
        completeAction: 'Close return',
        cancelAction: 'Cancel return',
        completingAction: 'Updating...',
        completeSuccess: 'Return marked as resolved.',
        cancelSuccess: 'Return canceled.',
        completeError: 'Unable to update return state.',
        reasonResolved: 'Return resolved from operations manager workspace.',
        reasonCanceled: 'Return canceled from operations manager workspace.',
      };
  const filteredOrders = useMemo(() => {
    const normalizedSearch = returnSearch.trim().toLowerCase();

    return orders.filter((order) => {
      if (processedOrderIds.has(String(order.id))) {
        return false;
      }

      const matchesStatus = returnStatus === 'all'
        || (returnStatus === 'open' && isOrderOpenReturn(order));

      if (!matchesStatus || !normalizedSearch) {
        return matchesStatus;
      }

      return [
        getOrderSoId(order),
        getOrderWoId(order),
        order.customerName,
        order.customer_name,
        order.phone,
        order.city,
      ].some((value) => String(value || '').toLowerCase().includes(normalizedSearch));
    });
  }, [orders, processedOrderIds, returnSearch, returnStatus]);

  const handleReturnPhaseChange = async (orderId, returnPhase) => {
    const normalizedOrderId = String(orderId);
    setUpdatingOrderId(normalizedOrderId);
    setProcessedOrderIds((current) => new Set(current).add(normalizedOrderId));

    try {
      await coreRepository.orders.updateReturnPhase(
        orderId,
        returnPhase,
        returnPhase === 'resolved' ? returnFilterCopy.reasonResolved : returnFilterCopy.reasonCanceled
      );
      toast.success(returnPhase === 'resolved' ? returnFilterCopy.completeSuccess : returnFilterCopy.cancelSuccess);
    } catch (error) {
      setProcessedOrderIds((current) => {
        const next = new Set(current);
        next.delete(normalizedOrderId);
        return next;
      });
      toast.error(error?.response?.data?.message || error.message || returnFilterCopy.completeError);
    } finally {
      setUpdatingOrderId('');
    }
  };

  return (
    <section className="panel ops-returns-panel ops-section-panel" id="operations-returns" ref={sectionRef}>
      <div className="panel-header">
        <div><h2>{t.returnsTitle}</h2><p>{t.returnsHint}</p></div>
        <span className="user-chip">{filteredOrders.length}</span>
      </div>
      <div className="ops-board-filter-grid ops-board-filter-grid-compact">
        <label className="field">
          <span className="field-label">{returnFilterCopy.search}</span>
          <input
            className="input"
            type="search"
            value={returnSearch}
            onChange={(event) => setReturnSearch(event.target.value)}
          />
        </label>
        <label className="field">
          <span className="field-label">{returnFilterCopy.status}</span>
          <select className="input" value={returnStatus} onChange={(event) => setReturnStatus(event.target.value)}>
            <option value="all">{returnFilterCopy.all}</option>
            <option value="open">{returnFilterCopy.open}</option>
          </select>
        </label>
      </div>
      <OrderBoardFilterBar
        className="ops-returns-filter-panel"
        filters={boardFilters}
        filterOptions={filterOptions}
        lang={lang}
        onFilterChange={onFilterChange}
        onReset={onResetFilters}
        operationalDate={operationalDate}
        tomorrowDate={tomorrowDate}
        showReturnSla={false}
        showStatus={false}
        variant="compact"
      />
      <div className="ops-task-columns ops-returns-list">
        <div className="ops-task-column">
          <div className="ops-task-column-head">
            <h3>{t.openReturns}</h3>
            <span>{filteredOrders.length}</span>
          </div>
          {filteredOrders.length ? filteredOrders.map((order) => (
            <div key={order.id}>
              {renderOrder(order)}
              <div className="ops-task-buttons">
                <button
                  className="btn-secondary"
                  disabled={updatingOrderId === String(order.id)}
                  type="button"
                  onClick={() => handleReturnPhaseChange(order.id, 'resolved')}
                >
                  {updatingOrderId === String(order.id)
                    ? returnFilterCopy.completingAction
                    : returnFilterCopy.completeAction}
                </button>
                <button
                  className="btn-light"
                  disabled={updatingOrderId === String(order.id)}
                  type="button"
                  onClick={() => handleReturnPhaseChange(order.id, 'canceled')}
                >
                  {returnFilterCopy.cancelAction}
                </button>
              </div>
            </div>
          )) : <p className="muted">{t.returnsEmpty}</p>}
        </div>
      </div>
    </section>
  );
}
