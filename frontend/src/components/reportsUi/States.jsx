import React from 'react';

export function EmptyState({ message }) {
  return <p className="r-state r-state--empty">{message}</p>;
}

export function Skeleton({ lines = 3 }) {
  return <div className="r-skeleton" aria-busy="true">{Array.from({ length: lines }, (_, index) => <span key={index} />)}</div>;
}

export function ErrorState({ message, requestId = '', onRetry, retryLabel = 'إعادة المحاولة' }) {
  return (
    <div className="r-state r-state--error" role="alert">
      <p>{message}</p>
      {requestId && <code>{requestId}</code>}
      {onRetry && <button type="button" className="r-button" onClick={onRetry}>{retryLabel}</button>}
    </div>
  );
}
