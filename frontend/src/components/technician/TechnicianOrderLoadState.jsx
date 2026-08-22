import React from 'react';

const readStatus = (error) => Number(error?.response?.status || 0);

export default function TechnicianOrderLoadState({ detail = false, error, labels, onRetry }) {
  if (!error) return null;
  const status = readStatus(error);
  const message = detail
    ? status === 401 ? labels.unauthorized
      : status === 403 ? labels.forbidden
        : status === 404 ? labels.notFound
          : labels.detailError
    : labels.listError;
  return <div className="technician-order-alert" role="alert">
    <span>{message}</span>
    <button className="btn-light" onClick={onRetry} type="button">{labels.retry}</button>
  </div>;
}
