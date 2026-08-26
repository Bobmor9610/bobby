import React from 'react';
import { FiCheckCircle, FiDownload, FiKey, FiMap, FiMessageCircle, FiPhone, FiShare2 } from 'react-icons/fi';
import CopySoIdButton from './CopySoIdButton';

const stopAndRun = (handler) => (event) => {
  event.stopPropagation();
  handler(event.currentTarget);
};

export default function TechnicianOrderCardActions({
  closureAction,
  exporting = false,
  labels,
  lang,
  onCall,
  onExport,
  onMap,
  onOpenClosure,
  onShare,
  onWhatsApp,
  order,
}) {
  return (
    <div className="tech-job-inline-actions">
      {['request', 'otp', 'direct'].includes(closureAction) ? (
        <button className="btn-primary technician-card-otp-action" onClick={stopAndRun(onOpenClosure)} type="button">
          <FiKey aria-hidden="true" />
          {closureAction === 'otp' ? labels.enterOtp : closureAction === 'direct' ? labels.completeDirect : labels.requestOtp}
        </button>
      ) : closureAction === 'closed' ? (
        <span className="technician-card-closure-complete" role="status"><FiCheckCircle aria-hidden="true" />{labels.closed}</span>
      ) : null}
      <button className="btn-secondary" onClick={stopAndRun(onShare)} type="button">
        <FiShare2 aria-hidden="true" />
        {labels.shareOrder}
      </button>
      <button className="btn-light" disabled={exporting} onClick={stopAndRun(onExport)} type="button">
        <FiDownload aria-hidden="true" />
        {exporting ? labels.exporting : labels.exportOrder}
      </button>
      <CopySoIdButton lang={lang} order={order} />
      <button className="btn-primary" onClick={stopAndRun(onMap)} type="button">
        <FiMap aria-hidden="true" />
        {labels.openMap}
      </button>
      <button className="btn-light" onClick={stopAndRun(onWhatsApp)} type="button">
        <FiMessageCircle aria-hidden="true" />
        {labels.whatsapp}
      </button>
      <button className="btn-light" onClick={stopAndRun(onCall)} type="button">
        <FiPhone aria-hidden="true" />
        {labels.call}
      </button>
    </div>
  );
}
