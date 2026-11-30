import React, { useState } from 'react';
import { DataTable, EmptyState } from '../reportsUi';
import { resolveManagerName } from '../../utils/managementActions';

export default function ActionItemsList({ items = [], lang = 'ar', onClose, title = '', showManager = false }) {
  const rtl = lang !== 'en';
  const t = rtl
    ? { title: 'إجراءات سابقة للمتابعة', manager: 'مدير الفريق', action: 'الإجراء', owner: 'المسؤول', due: 'موعد المتابعة', status: 'الحالة', done: 'تم التنفيذ', closed: 'منجز', empty: 'لا توجد إجراءات مفتوحة.' }
    : { title: 'Follow-up actions', manager: 'Manager', action: 'Action', owner: 'Owner', due: 'Follow-up date', status: 'Status', done: 'Mark as done', closed: 'Done', empty: 'No open actions.' };
  const [busyId, setBusyId] = useState(null);
  if (!items.length) return <EmptyState message={t.empty} />;
  return (
    <DataTable
      caption={title || t.title}
      rows={items}
      columns={[
        ...(showManager ? [{ key: 'managerName', label: t.manager, render: (item) => resolveManagerName(item, [], rtl ? 'ar' : 'en') }] : []),
        { key: 'correctiveAction', label: t.action },
        { key: 'responsiblePerson', label: t.owner },
        { key: 'followUpDate', label: t.due },
        {
          key: 'status',
          label: t.status,
          render: (item) => (item.status === 'open'
            ? (
              <button
                type="button"
                className="r-button"
                disabled={busyId === item.id}
                onClick={async () => {
                  setBusyId(item.id);
                  try { await onClose?.(item.id); } finally { setBusyId(null); }
                }}
              >{t.done}</button>
            )
            : t.closed),
        },
      ]}
    />
  );
}
