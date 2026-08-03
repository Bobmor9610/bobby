import React, { useEffect } from 'react';
import { createPortal } from 'react-dom';

export default function TechnicianOrderDetailDrawer({
  children,
  closeLabel,
  isRTL = false,
  onClose,
  open,
  subtitle = '',
  title,
}) {
  useEffect(() => {
    if (!open || typeof document === 'undefined') {
      return undefined;
    }

    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = previousOverflow;
    };
  }, [open]);

  if (!open || typeof document === 'undefined') {
    return null;
  }

  return createPortal(
    <div
      className="order-drawer-backdrop print-hidden technician-detail-backdrop"
      onClick={onClose}
      role="presentation"
    >
      <aside
        aria-label={title}
        aria-modal="true"
        className={`order-detail-drawer technician-detail-drawer ${isRTL ? 'rtl' : ''}`}
        onClick={(event) => event.stopPropagation()}
        role="dialog"
      >
        <div className="drawer-head">
          <div>
            <p className="task-region">{title}</p>
            <h2>{subtitle || title}</h2>
          </div>
          <div className="drawer-head-actions">
            <button className="btn-light drawer-close technician-back-button" type="button" onClick={onClose}>
              {closeLabel}
            </button>
          </div>
        </div>
        <div className="drawer-body">{children}</div>
      </aside>
    </div>,
    document.body
  );
}
