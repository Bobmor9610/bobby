import React, { useEffect, useMemo, useState } from 'react';
import {
  FiCamera,
  FiCheckCircle,
  FiClock,
  FiRefreshCw,
  FiSearch,
  FiTruck,
} from 'react-icons/fi';

import {
  formatOrderReturnSlaLabel,
  getOrderDeviceCount,
  getOrderDisplayStatus,
  getOrderExternalStatus,
  getOrderSoId,
  getOrderWoId,
  isOrderOpenReturn,
} from '../../../utils/internalOrders';
import { isProviderOtpOrder } from '../../../utils/technicianClosure';
import { orderStatusTone } from '../../../utils/orderStatusTone';

const copy = {
  en: {
    title: 'Operations workbench',
    hint: 'Dense control surface for Zamil status, returns, proof photos, and assignment gaps.',
    search: 'Search SO, WO, customer, phone, city',
    all: 'All active',
    returns: 'Returns',
    missingPhotos: 'Missing photos',
    unassigned: 'Unassigned',
    zamilMismatch: 'Zamil signal',
    rows: 'Rows',
    so: 'SO ID',
    wo: 'WO ID',
    customer: 'Customer',
    city: 'City',
    status: 'Site status',
    zamil: 'Zamil',
    returnSla: 'Return SLA',
    photos: 'Photos',
    tech: 'Technician',
    devices: 'Devices',
    none: 'No orders match the current workbench view.',
    open: 'Open details',
    noZamil: 'No Zamil status',
    internalOrder: 'Internal order',
    assigned: 'Assigned',
    notAssigned: 'Unassigned',
  },
  ar: {
    title: 'منضدة تشغيل الطلبات',
    hint: 'سطح تحكم مكثف لحالة زامل، المسترجعات، صور الإثبات، وفجوات الإسناد.',
    search: 'بحث SO أو WO أو العميل أو الجوال أو المدينة',
    all: 'كل الطلبات النشطة',
    returns: 'المسترجعات',
    missingPhotos: 'بدون صور',
    unassigned: 'غير مسندة',
    zamilMismatch: 'إشارة زامل',
    rows: 'الصفوف',
    so: 'SO ID',
    wo: 'WO ID',
    customer: 'العميل',
    city: 'المدينة',
    status: 'حالة الموقع',
    zamil: 'زامل',
    returnSla: 'مهلة الاسترجاع',
    photos: 'الصور',
    tech: 'الفني',
    devices: 'الأجهزة',
    none: 'لا توجد طلبات مطابقة لهذا العرض.',
    open: 'فتح التفاصيل',
    noZamil: 'لا توجد حالة زامل',
    internalOrder: 'طلب داخلي',
    assigned: 'مسند',
    notAssigned: 'غير مسند',
  },
};

const viewFilters = ['all', 'returns', 'missingPhotos', 'unassigned', 'zamilMismatch'];

const hasZamilSignal = (order) => isProviderOtpOrder(order) && Boolean(String(getOrderExternalStatus(order) || order.zamilStatus || '').trim());

const isMissingProofPhotos = (order) => {
  const status = String(order?.status || '').trim();
  if (!['completed', 'return_request'].includes(status)) return false;
  return !Array.isArray(order?.photos) || order.photos.length === 0;
};

const matchesView = (order, view) => {
  if (view === 'returns') return isOrderOpenReturn(order);
  if (view === 'missingPhotos') return isMissingProofPhotos(order);
  if (view === 'unassigned') return !order.technicianId;
  if (view === 'zamilMismatch') return hasZamilSignal(order) && String(order.status || '') !== String(getOrderExternalStatus(order) || '').toLowerCase();
  return true;
};

const compareWorkbenchOrders = (left, right) => {
  const leftWeight = (isOrderOpenReturn(left) ? 0 : !left.technicianId ? 1 : isMissingProofPhotos(left) ? 2 : 3);
  const rightWeight = (isOrderOpenReturn(right) ? 0 : !right.technicianId ? 1 : isMissingProofPhotos(right) ? 2 : 3);
  if (leftWeight !== rightWeight) return leftWeight - rightWeight;
  return String(right.updatedAt || right.createdAt || '').localeCompare(String(left.updatedAt || left.createdAt || ''));
};

export default function OperationsWorkbench({
  dashboardOnly = true,
  defaultView = 'all',
  enabledViews = viewFilters,
  lang = 'en',
  hasMore = false,
  loadingMore = false,
  onLoadMore,
  onOpenOrder,
  orders = [],
  sectionId = 'operations-workbench',
  title,
  hint,
}) {
  const t = copy[lang] || copy.en;
  const [query, setQuery] = useState('');
  const [view, setView] = useState(defaultView);
  const enabledViewKey = enabledViews.join('|');
  const visibleFilters = useMemo(
    () => {
      const enabledSet = new Set(enabledViewKey.split('|').filter(Boolean));
      return viewFilters.filter((key) => enabledSet.has(key));
    },
    [enabledViewKey]
  );

  useEffect(() => {
    setView(visibleFilters.includes(defaultView) ? defaultView : visibleFilters[0] || 'all');
  }, [defaultView, visibleFilters]);

  const metrics = useMemo(() => ({
    all: orders.length,
    returns: orders.filter(isOrderOpenReturn).length,
    missingPhotos: orders.filter(isMissingProofPhotos).length,
    unassigned: orders.filter((order) => !order.technicianId).length,
    zamilMismatch: orders.filter((order) => matchesView(order, 'zamilMismatch')).length,
  }), [orders]);

  const visibleOrders = useMemo(() => {
    const normalizedQuery = query.trim().toLowerCase();
    return orders
      .filter((order) => matchesView(order, view))
      .filter((order) => {
        if (!normalizedQuery) return true;
        return [
          getOrderSoId(order),
          getOrderWoId(order),
          order.customerName,
          order.phone,
          order.city,
          order.technicianName,
        ].some((value) => String(value || '').toLowerCase().includes(normalizedQuery));
      })
      .slice()
      .sort(compareWorkbenchOrders)
      .slice(0, 40);
  }, [orders, query, view]);

  const renderMetricIcon = (key) => {
    if (key === 'returns') return <FiRefreshCw aria-hidden="true" />;
    if (key === 'missingPhotos') return <FiCamera aria-hidden="true" />;
    if (key === 'unassigned') return <FiTruck aria-hidden="true" />;
    if (key === 'zamilMismatch') return <FiClock aria-hidden="true" />;
    return <FiCheckCircle aria-hidden="true" />;
  };

  return (
    <section className={`panel ops-workbench-panel${dashboardOnly ? ' ops-dashboard-only' : ''}`} id={sectionId}>
      <div className="panel-header">
        <div>
          <h2>{title || t.title}</h2>
          <p>{hint || t.hint}</p>
        </div>
        <span className="user-chip">{visibleOrders.length} {t.rows}</span>
      </div>

      <div className="ops-workbench-controls">
        <label className="ops-workbench-search">
          <FiSearch aria-hidden="true" />
          <input
            className="input"
            type="search"
            value={query}
            placeholder={t.search}
            onChange={(event) => setQuery(event.target.value)}
          />
        </label>
        <div className="ops-workbench-metrics" role="tablist" aria-label={title || t.title}>
          {visibleFilters.map((key) => (
            <button
              className={`ops-workbench-metric${view === key ? ' is-active' : ''}`}
              key={key}
              type="button"
              onClick={() => setView(key)}
            >
              {renderMetricIcon(key)}
              <span>{t[key]}</span>
              <strong>{metrics[key]}</strong>
            </button>
          ))}
        </div>
      </div>

      <div className="ops-workbench-table" role="table" aria-label={t.title}>
        <div className="ops-workbench-row ops-workbench-head" role="row">
          <span>{t.so}</span>
          <span>{t.wo}</span>
          <span>{t.customer}</span>
          <span>{t.city}</span>
          <span>{t.status}</span>
          <span>{t.zamil}</span>
          <span>{t.returnSla}</span>
          <span>{t.photos}</span>
          <span>{t.tech}</span>
          <span>{t.devices}</span>
        </div>
        {visibleOrders.length ? visibleOrders.map((order) => {
          const photosCount = Array.isArray(order.photos) ? order.photos.length : 0;
          const providerOtpOrder = isProviderOtpOrder(order);
          const zamilStatus = providerOtpOrder ? getOrderExternalStatus(order) || order.zamilStatus || '' : '';
          return (
            <button
              className={`ops-workbench-row${isOrderOpenReturn(order) ? ' is-return' : ''}`}
              key={order.id}
              type="button"
              onClick={() => onOpenOrder?.(order)}
              title={t.open}
            >
              <strong>{getOrderWoId(order) || order.requestNumber || '—'}</strong>
              <span>{getOrderSoId(order) || '—'}</span>
              <span>{order.customerName || '—'}</span>
              <span>{[order.city, order.district].filter(Boolean).join(' - ') || '—'}</span>
              <span className={`status-pill status-${order.status}`} data-tone={orderStatusTone(order)}>{getOrderDisplayStatus(order, lang)}</span>
              <span>{providerOtpOrder ? zamilStatus || t.noZamil : t.internalOrder}</span>
              <span>{formatOrderReturnSlaLabel(order, lang) || '—'}</span>
              <span className={photosCount ? 'ops-workbench-ok' : 'ops-workbench-warn'}>{photosCount}</span>
              <span>{order.technicianId ? order.technicianName || t.assigned : t.notAssigned}</span>
              <span>{getOrderDeviceCount(order)}</span>
            </button>
          );
        }) : (
          <div className="ops-workbench-empty">{t.none}</div>
        )}
      </div>
      {hasMore ? (
        <div className="helper-actions ops-workbench-pagination">
          <button className="btn-light" disabled={loadingMore} type="button" onClick={onLoadMore}>
            {loadingMore ? '…' : lang === 'ar' ? 'تحميل الصفحة التالية' : 'Load next page'}
          </button>
        </div>
      ) : null}
    </section>
  );
}
