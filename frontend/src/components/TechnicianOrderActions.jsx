import React, { useId } from 'react';
import { FiDownload, FiMap, FiMessageCircle, FiPhone, FiShare2 } from 'react-icons/fi';
import CopySoIdButton from './CopySoIdButton';
import { Button } from './ui';

export default function TechnicianOrderActions({
  delegating = false,
  exporting = false,
  isRegionalLead = false,
  labels,
  lang,
  onCall,
  onDelegate,
  onExport,
  onOpenMap,
  onOpenWhatsApp,
  onShare,
  order,
  teamTechnicians = [],
  technician,
}) {
  const delegateId = useId();
  const isCompleted = String(order?.status || '').trim() === 'completed';
  const canDelegate = isRegionalLead && teamTechnicians.length > 0 && !isCompleted;

  return (
    <div className="tech-job-action-bar">
      {canDelegate ? (
        <label className="field technician-inline-delegate" htmlFor={delegateId}>
          <span className="field-label">{labels.assignedTechnician}</span>
          <select
            className="input compact-input"
            disabled={delegating}
            id={delegateId}
            value={String(order?.technicianId || technician?.id || '')}
            onChange={(event) => onDelegate?.(order, event.target.value)}
          >
            <option value={String(technician?.id || '')}>{labels.delegateSelf}</option>
            {teamTechnicians.map((member) => (
              <option key={member.id} value={String(member.id)}>
                {member.name}
              </option>
            ))}
          </select>
        </label>
      ) : null}

      <div className="tech-job-share-actions">
        <Button className="btn-secondary tech-job-share-button" onClick={() => onShare?.(order)}>
          <FiShare2 aria-hidden="true" />
          {labels.shareOrder}
        </Button>
        <CopySoIdButton lang={lang} order={order} />
        <Button className="btn-light tech-job-export-button" disabled={exporting} onClick={() => onExport?.(order)}>
          <FiDownload aria-hidden="true" />
          {exporting ? labels.exportingOrder : labels.exportOrder}
        </Button>
      </div>

      <div aria-label={labels.quickActions} className="tech-job-contact-actions" role="group">
        <Button className="btn-primary" onClick={() => onOpenMap?.(order)}>
          <FiMap aria-hidden="true" />
          {labels.openMap}
        </Button>
        <Button className="btn-light" onClick={() => onOpenWhatsApp?.(order)}>
          <FiMessageCircle aria-hidden="true" />
          {labels.whatsapp}
        </Button>
        <Button className="btn-light" onClick={() => onCall?.(order)}>
          <FiPhone aria-hidden="true" />
          {labels.call}
        </Button>
      </div>
    </div>
  );
}
