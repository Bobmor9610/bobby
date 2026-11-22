import React, { useEffect, useRef, useState } from 'react';
import Button from './Button';

export const isActionDialogInputInvalid = (value, withInput) => withInput && !String(value || '').trim();

export default function ActionDialog({
  cancelLabel,
  confirmLabel,
  description,
  initialValue = '',
  inputLabel,
  inputOptions,
  inputPlaceholder = '',
  loading = false,
  onCancel,
  onConfirm,
  open,
  requiredMessage,
  title,
  tone = 'primary',
  withInput = false,
}) {
  const [value, setValue] = useState(initialValue);
  const inputRef = useRef(null);
  const confirmRef = useRef(null);

  useEffect(() => {
    if (!open) return undefined;
    setValue(initialValue);
    const timeoutId = window.setTimeout(() => (withInput ? inputRef.current : confirmRef.current)?.focus(), 0);
    return () => window.clearTimeout(timeoutId);
  }, [initialValue, open, withInput]);

  useEffect(() => {
    if (!open) return undefined;
    const onKeyDown = (event) => {
      if (event.key === 'Escape' && !loading) onCancel();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [loading, onCancel, open]);

  if (!open) return null;
  const normalizedValue = value.trim();
  const inputInvalid = isActionDialogInputInvalid(value, withInput);

  return (
    <div className="action-dialog-backdrop print-hidden" onMouseDown={(event) => event.target === event.currentTarget && !loading && onCancel()} role="presentation">
      <section aria-describedby="action-dialog-description" aria-labelledby="action-dialog-title" aria-modal="true" className="action-dialog" role="dialog">
        <div className="action-dialog-copy">
          <h2 id="action-dialog-title">{title}</h2>
          {description ? <p id="action-dialog-description">{description}</p> : null}
        </div>
        {withInput ? (
          <label className="field">
            <span className="field-label">{inputLabel}</span>
            {Array.isArray(inputOptions) ? (
              <select ref={inputRef} className="ui-input input" disabled={loading} value={value} onChange={(event) => setValue(event.target.value)}>
                <option value="">{inputPlaceholder}</option>
                {inputOptions.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
              </select>
            ) : (
              <textarea ref={inputRef} className="ui-input input textarea" disabled={loading} rows={4} value={value} onChange={(event) => setValue(event.target.value)} />
            )}
            {inputInvalid ? <small className="action-dialog-error">{requiredMessage}</small> : null}
          </label>
        ) : null}
        <div className="action-dialog-actions">
          <Button className="btn-light" disabled={loading} onClick={onCancel}>{cancelLabel}</Button>
          <Button ref={confirmRef} className={tone === 'danger' ? 'btn-danger' : 'btn-primary'} disabled={loading || inputInvalid} onClick={() => onConfirm(normalizedValue)}>{confirmLabel}</Button>
        </div>
      </section>
    </div>
  );
}
