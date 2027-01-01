import React, { useState } from 'react';

const REASON_MAX = 500;

// onKeyDown of a dialog: Escape does what «رجوع» does, and nothing while a command runs.
export const closeOnEscape = (onClose, busy) => (event) => { if (event.key === 'Escape' && !busy) onClose(); };

// A command that needs a reason of 1 to 500 characters; onConfirm gets it trimmed.
export default function ReasonDialog({ title, intro, busy, error, onConfirm, onClose }) {
  const [reason, setReason] = useState('');
  const [problem, setProblem] = useState('');
  const confirm = () => {
    const trimmed = reason.trim();
    if (!trimmed) { setProblem('السبب مطلوب.'); return; }
    if ([...trimmed].length > REASON_MAX) { setProblem(`السبب: الحد الأقصى ${REASON_MAX} حرف.`); return; }
    setProblem('');
    onConfirm(trimmed);
  };
  return (
    <div aria-label={title} className="panel work-dialog" onKeyDown={closeOnEscape(onClose, busy)} role="dialog">
      <h3>{title}</h3>
      {intro}
      <label className="work-file">
        السبب
        <textarea autoFocus name="reason" onChange={(event) => setReason(event.target.value)} rows={3} value={reason} />
      </label>
      {problem ? <p className="work-error" role="alert">{problem}</p> : null}
      {error ? <p className="work-error" role="alert">{error}</p> : null}
      <div className="work-actions">
        <button className="btn-primary" disabled={busy} onClick={confirm} type="button">تأكيد</button>
        <button className="btn-light" disabled={busy} onClick={onClose} type="button">رجوع</button>
      </div>
    </div>
  );
}
