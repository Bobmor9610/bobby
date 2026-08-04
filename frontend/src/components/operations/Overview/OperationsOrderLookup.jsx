import React from 'react';
import { FiSearch } from 'react-icons/fi';

const getReference = (order = {}) =>
  order.externalOrderId || order.external_order_id || order.soId || order.requestNumber || order.request_number || '—';

const getWorkOrder = (order = {}) =>
  order.externalWorkOrderId || order.external_work_order_id || order.woId || '';

export default function OperationsOrderLookup({
  labels,
  loading = false,
  message = '',
  onQueryChange,
  onSelect,
  onSubmit,
  query,
  results = [],
  searched = false,
}) {
  return (
    <div className="ops-order-lookup">
      <form className="ops-command-search" onSubmit={onSubmit}>
        <label htmlFor="ops-command-search-input">{labels.title}</label>
        <div>
          <FiSearch aria-hidden="true" />
          <input
            autoComplete="off"
            id="ops-command-search-input"
            onChange={(event) => onQueryChange(event.target.value)}
            placeholder={labels.placeholder}
            type="search"
            value={query}
          />
          <button disabled={loading} type="submit">
            {loading ? labels.loading : labels.action}
          </button>
        </div>
      </form>
      {message ? <p className="ops-order-lookup-message" role="status">{message}</p> : null}
      {results.length ? (
        <div className="ops-order-lookup-results" role="listbox" aria-label={labels.title}>
          {results.map((order) => (
            <button aria-selected="false" key={order.id} onClick={() => onSelect(order)} role="option" type="button">
              <strong>{getReference(order)}</strong>
              {getWorkOrder(order) ? <span>{getWorkOrder(order)}</span> : null}
              <span>{order.customerName || order.phone || '—'}</span>
              <small>{[order.city, order.status].filter(Boolean).join(' · ')}</small>
            </button>
          ))}
        </div>
      ) : searched && !loading && !message ? (
        <p className="ops-order-lookup-message" role="status">{labels.noResults}</p>
      ) : null}
    </div>
  );
}
