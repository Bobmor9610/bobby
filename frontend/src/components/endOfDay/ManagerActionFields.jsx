import React from 'react';

export default function ManagerActionFields({ value = {}, onChange, lang = 'ar' }) {
  const ar = lang === 'ar';
  const update = (key) => (event) => onChange?.({ ...value, [key]: event.target.value });
  const incomplete = !value.explanation || !value.correctiveAction || !value.responsiblePerson || !value.followUpDate;
  return (
    <fieldset className="manager-action-fields">
      <legend>{ar ? 'شرح وإجراء اختياري' : 'Optional explanation and action'}</legend>
      {incomplete ? <p className="optional-warning" role="status">{ar ? 'تنبيه: يمكن الإقفال، لكن استكمال هذه الحقول يجعل المتابعة أوضح.' : 'Notice: closure remains available, but completing these fields improves follow-up.'}</p> : null}
      <label>{ar ? 'الشرح' : 'Explanation'}<textarea value={value.explanation || ''} onChange={update('explanation')} /></label>
      <label>{ar ? 'الإجراء التصحيحي' : 'Corrective action'}<textarea value={value.correctiveAction || ''} onChange={update('correctiveAction')} /></label>
      <div className="manager-action-fields__row">
        <label>{ar ? 'المسؤول' : 'Responsible person'}<input value={value.responsiblePerson || ''} onChange={update('responsiblePerson')} /></label>
        <label>{ar ? 'تاريخ المتابعة' : 'Follow-up date'}<input type="date" value={value.followUpDate || ''} onChange={update('followUpDate')} /></label>
      </div>
    </fieldset>
  );
}
