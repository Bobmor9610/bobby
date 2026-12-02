import React from 'react';
import { FiChevronLeft, FiChevronRight, FiSearch, FiX } from 'react-icons/fi';
import {
  getOrderDisplayStatus,
  getOrderSoId,
  getOrderWoId,
} from '../../utils/internalOrders';
import { orderStatusTone } from '../../utils/orderStatusTone';

const copy = {
  ar: {
    title: 'بحث شامل في سجل الطلبات',
    hint: 'يبحث في كل الطلبات، وليس فقط طلبات اليوم والغد.',
    placeholder: 'SO أو WO أو اسم العميل أو الجوال أو المدينة',
    submit: 'بحث',
    clear: 'مسح',
    loading: 'جارٍ البحث...',
    results: (total) => `${total} نتيجة`,
    empty: 'لا توجد طلبات مطابقة.',
    previous: 'السابق',
    next: 'التالي',
    page: (page, totalPages) => `صفحة ${page} من ${totalPages}`,
    open: 'فتح تفاصيل الطلب',
  },
  en: {
    title: 'Search the complete order history',
    hint: 'Searches every order, not only the orders loaded for today and tomorrow.',
    placeholder: 'SO, WO, customer, phone, or city',
    submit: 'Search',
    clear: 'Clear',
    loading: 'Searching...',
    results: (total) => `${total} result${total === 1 ? '' : 's'}`,
    empty: 'No matching orders found.',
    previous: 'Previous',
    next: 'Next',
    page: (page, totalPages) => `Page ${page} of ${totalPages}`,
    open: 'Open order details',
  },
};

export default function OperationsGlobalSearch({
  compact = false,
  error = '',
  hasSearched = false,
  lang = 'ar',
  loading = false,
  onClear,
  onOpenOrder,
  onPageChange,
  onQueryChange,
  onSubmit,
  query = '',
  result = {},
}) {
  const t = copy[lang] || copy.en;
  const items = Array.isArray(result.items) ? result.items : [];
  const page = Math.max(1, Number(result.page) || 1);
  const total = Math.max(0, Number(result.total) || 0);
  const totalPages = Math.max(0, Number(result.totalPages) || 0);

  return (
    <section className={`panel ops-global-search-panel print-hidden${compact ? ' ops-global-search--compact' : ''}`} aria-labelledby="ops-global-search-title">
      <div className="ops-global-search-head">
        <div className={compact ? 'sr-only' : undefined}>
          <h2 id="ops-global-search-title"><FiSearch aria-hidden="true" /> {t.title}</h2>
          <p>{t.hint}</p>
        </div>
        {hasSearched || query ? (
          <button className="btn-light" type="button" onClick={onClear}>
            <FiX aria-hidden="true" /> {t.clear}
          </button>
        ) : null}
      </div>

      <form className="ops-global-search-form" onSubmit={onSubmit}>
        <FiSearch aria-hidden="true" />
        <input
          aria-label={t.title}
          className="input"
          type="search"
          value={query}
          placeholder={t.placeholder}
          onChange={(event) => onQueryChange?.(event.target.value)}
        />
        <button className="btn-primary" disabled={loading || !String(query || '').trim()} type="submit">
          {loading ? t.loading : t.submit}
        </button>
      </form>

      {error ? <p className="ops-global-search-error" role="alert">{error}</p> : null}

      {hasSearched && !loading ? (
        <div className="ops-global-search-results">
          <div className="ops-global-search-results-head">
            <strong>{t.results(total)}</strong>
            {totalPages > 0 ? <span>{t.page(page, totalPages)}</span> : null}
          </div>

          {items.length ? (
            <div className="ops-global-search-list">
              {items.map((order) => (
                <button
                  aria-label={`${t.open}: ${getOrderWoId(order) || getOrderSoId(order) || order.requestNumber || order.id}`}
                  key={order.id}
                  type="button"
                  onClick={() => onOpenOrder?.(order)}
                >
                  <span>
                    <strong>{getOrderWoId(order) || order.requestNumber || '—'}</strong>
                    <small>{getOrderSoId(order) || '—'}</small>
                  </span>
                  <span>
                    <strong>{order.customerName || '—'}</strong>
                    <small>{order.phone || '—'}</small>
                  </span>
                  <span>
                    <strong>{[order.city, order.district].filter(Boolean).join(' - ') || '—'}</strong>
                    <small>{order.technicianName || '—'}</small>
                  </span>
                  <span className={`status-pill status-${order.status || 'pending'}`} data-tone={orderStatusTone(order)}>
                    {getOrderDisplayStatus(order, lang)}
                  </span>
                </button>
              ))}
            </div>
          ) : <p className="muted ops-inline-note">{t.empty}</p>}

          {totalPages > 1 ? (
            <div className="ops-global-search-pagination">
              <button className="btn-light" disabled={loading || page <= 1} type="button" onClick={() => onPageChange?.(page - 1)}>
                <FiChevronRight aria-hidden="true" /> {t.previous}
              </button>
              <span>{t.page(page, totalPages)}</span>
              <button className="btn-light" disabled={loading || page >= totalPages} type="button" onClick={() => onPageChange?.(page + 1)}>
                {t.next} <FiChevronLeft aria-hidden="true" />
              </button>
            </div>
          ) : null}
        </div>
      ) : null}
    </section>
  );
}
