import React, { useCallback, useEffect, useRef, useState } from 'react';
import { DELIVERY_STATUS_LABELS, workProjectsApi, workProjectsErrorMessage } from '../../services/workProjectsApi';
import WorkDeliveries from './WorkDeliveries';
import './workProjects.css';

// The deliveries of a whole project, by status. counts cover every status whatever the filter.
export default function WorkDeliveriesPage({ project, equipmentTypes }) {
  const [filter, setFilter] = useState('');
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  // A reload after a command and a late answer must both follow the filter chosen last.
  const current = useRef('');
  const latest = useRef(0);

  const load = useCallback(async () => {
    const status = current.current;
    const request = latest.current += 1;
    try {
      const result = await workProjectsApi.listDeliveries(project.id, status);
      if (request !== latest.current) return;
      setData({ status, deliveries: result.deliveries || [], counts: result.counts || {} });
      setError('');
    } catch (failure) {
      if (request === latest.current) setError(workProjectsErrorMessage(failure));
    }
  }, [project.id]);

  useEffect(() => { load(); }, [load, filter]);

  const choose = (status) => {
    if (status === filter) return;
    current.current = status;
    setError('');
    setFilter(status);
  };

  const counts = data?.counts;
  const total = counts ? Object.values(counts).reduce((sum, count) => sum + count, 0) : 0;
  const chips = [['', 'الكل', total], ...Object.entries(DELIVERY_STATUS_LABELS)
    .map(([status, label]) => [status, label, counts?.[status] || 0])];
  const shown = data?.status === filter ? data : null;

  return (
    <div className="work-sites">
      <header className="panel work-title-row">
        <h2>التوريد</h2>
        <div aria-label="تصفية حسب الحالة" className="work-actions work-chips" role="group">
          {chips.map(([status, label, count]) => (
            <button aria-pressed={filter === status} className="btn-light" key={status} onClick={() => choose(status)} type="button">
              {counts ? `${label} (${count})` : label}
            </button>
          ))}
        </div>
      </header>
      {error ? <p className="work-error" role="alert">{error}</p> : null}
      {!shown && !error ? <p className="work-muted" role="status">جارٍ التحميل...</p> : null}
      {shown ? (
        <WorkDeliveries
          deliveries={shown.deliveries}
          emptyText={filter ? 'لا يوجد توريد بهذه الحالة.' : undefined}
          equipmentTypes={equipmentTypes}
          onChanged={load}
          readOnly={project.status !== 'active'}
        />
      ) : null}
    </div>
  );
}
