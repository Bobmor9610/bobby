import React, { useState } from 'react';
import { DataTable, EmptyState } from '../reportsUi';
import { resolveManagerName } from '../../utils/managementActions';

export const CLOSING_NOTE_MAX = 500;

export default function ActionItemsList({ items = [], lang = 'ar', onClose, title = '', showManager = false }) {
  const rtl = lang !== 'en';
  const t = rtl
    ? { title: 'إجراءات سابقة للمتابعة', manager: 'مدير الفريق', action: 'الإجراء', owner: 'المسؤول', due: 'موعد المتابعة', status: 'الحالة', done: 'تم التنفيذ', closed: 'منجز', empty: 'لا توجد إجراءات مفتوحة.', note: 'ملاحظة الإغلاق', noteHint: 'اختياري', confirm: 'تأكيد الإغلاق', cancel: 'إلغاء', savedNote: 'ملاحظة الإغلاق' }
    : { title: 'Follow-up actions', manager: 'Manager', action: 'Action', owner: 'Owner', due: 'Follow-up date', status: 'Status', done: 'Mark as done', closed: 'Done', empty: 'No open actions.', note: 'Closing note', noteHint: 'optional', confirm: 'Confirm', cancel: 'Cancel', savedNote: 'Closing note' };
  const [busyId, setBusyId] = useState(null);
  const [editingId, setEditingId] = useState(null);
  const [note, setNote] = useState('');
  if (!items.length) return <EmptyState message={t.empty} />;
  const submit = async (item) => {
    setBusyId(item.id);
    try { await onClose?.(item.id, note.trim().slice(0, CLOSING_NOTE_MAX)); } finally { setBusyId(null); setEditingId(null); setNote(''); }
  };
  return (
    <DataTable
      caption={title || t.title}
      rows={items}
      lang={lang === 'en' ? 'en' : 'ar'}
      columns={[
        ...(showManager ? [{ key: 'managerName', sortable: true, sortValue: (item) => resolveManagerName(item, [], rtl ? 'ar' : 'en'), label: t.manager, render: (item) => resolveManagerName(item, [], rtl ? 'ar' : 'en') }] : []),
        { key: 'correctiveAction', label: t.action },
        { key: 'responsiblePerson', label: t.owner },
        { key: 'followUpDate', sortable: true, label: t.due },
        {
          key: 'status',
          sortable: true,
          label: t.status,
          render: (item) => {
            if (item.status !== 'open') {
              return (
                <>
                  {t.closed}
                  {item.closingNote ? <span className="r-closing-note"><strong>{t.savedNote}:</strong> {item.closingNote}</span> : null}
                </>
              );
            }
            if (editingId !== item.id) {
              return <button type="button" className="r-button" disabled={busyId === item.id} onClick={() => { setEditingId(item.id); setNote(''); }}>{t.done}</button>;
            }
            const fieldId = `closing-note-${item.id}`;
            return (
              <div className="r-note">
                <label htmlFor={fieldId}>{t.note} ({t.noteHint})</label>
                <textarea id={fieldId} rows={2} maxLength={CLOSING_NOTE_MAX} value={note} onChange={(event) => setNote(event.target.value)} />
                <span className="r-note__count">{note.length}/{CLOSING_NOTE_MAX}</span>
                <div className="r-note__actions">
                  <button type="button" className="r-button" disabled={busyId === item.id} onClick={() => submit(item)}>{t.confirm}</button>
                  <button type="button" disabled={busyId === item.id} onClick={() => { setEditingId(null); setNote(''); }}>{t.cancel}</button>
                </div>
              </div>
            );
          },
        },
      ]}
    />
  );
}
