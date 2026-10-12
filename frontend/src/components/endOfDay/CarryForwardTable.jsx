import React from 'react';

export default function CarryForwardTable({ carryForward = {}, lang = 'ar', loading = false, onLoadMore }) {
  const ar = lang === 'ar';
  return (
    <div className="carry-forward-block">
      <h3>{ar ? 'الأعمال المرحلة ذات الأولوية' : 'Prioritized carry-forward'} <span>{carryForward.total || 0}</span></h3>
      <div className="operations-end-day-table-wrap"><table className="operations-end-day-table"><thead><tr><th>{ar ? 'الطلب' : 'Order'}</th><th>{ar ? 'الفئة' : 'Cohort'}</th><th>{ar ? 'النتيجة' : 'Outcome'}</th><th>{ar ? 'السبب/المخاطر' : 'Reason / risks'}</th></tr></thead><tbody>{(carryForward.items || []).map((item) => <tr key={`${item.managerKey || ''}-${item.id}`}><td>{item.requestNumber || item.id}</td><td>{item.cohort}</td><td>{item.outcome}</td><td>{[item.reasonCategory, ...(item.risks || [])].filter(Boolean).join(' · ') || '—'}</td></tr>)}</tbody></table></div>
      {carryForward.hasMore ? <button className="btn-light" type="button" disabled={loading} onClick={onLoadMore}>{loading ? '…' : (ar ? 'تحميل المزيد' : 'Load more')}</button> : null}
    </div>
  );
}
