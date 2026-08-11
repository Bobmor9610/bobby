import React, { useMemo, useState } from 'react';
import { FiRefreshCw, FiUserCheck } from 'react-icons/fi';

import coreRepository from '../../../repositories/coreRepository';
import { isOrderTerminalStatus } from '../../../utils/internalOrders';

const copy = {
  ar: {
    change: 'تغيير التعيين',
    current: 'الفريق الحالي',
    failed: 'تعذر تحميل فرق التعيين.',
    loading: 'جارٍ تحميل الفرق...',
    none: 'بدون تعيين',
    save: 'حفظ التعيين',
    saving: 'جارٍ الحفظ...',
    terminal: 'لا يمكن تغيير تعيين طلب مغلق أو ملغي.',
    title: 'إدارة تعيين الفريق',
  },
  en: {
    change: 'Change assignment',
    current: 'Current team',
    failed: 'Unable to load assignment teams.',
    loading: 'Loading teams...',
    none: 'Unassigned',
    save: 'Save assignment',
    saving: 'Saving...',
    terminal: 'A closed or canceled order cannot be reassigned.',
    title: 'Team assignment',
  },
};

export default function OperationsOrderAssignmentPanel({ lang = 'ar', onOrderUpdated, order, onLocalOrderChange }) {
  const t = copy[lang] || copy.en;
  const [expanded, setExpanded] = useState(false);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [technicians, setTechnicians] = useState([]);
  const [selectedId, setSelectedId] = useState(String(order?.technicianId || ''));
  const terminal = isOrderTerminalStatus(order?.status);
  const eligibleTeams = useMemo(() => {
    const byId = new Map(
      technicians
        .filter((technician) => technician?.assignmentEligible === true)
        .map((technician) => [String(technician.id), technician])
    );
    const currentId = String(order?.technicianId || '');
    if (currentId && !byId.has(currentId)) {
      byId.set(currentId, { id: currentId, name: order?.technicianName || currentId });
    }
    return Array.from(byId.values());
  }, [order?.technicianId, order?.technicianName, technicians]);

  const openAssignment = async () => {
    setExpanded(true);
    setSelectedId(String(order?.technicianId || ''));
    if (technicians.length || loading) return;
    try {
      setError('');
      setLoading(true);
      const data = await coreRepository.operations.getReferenceData();
      setTechnicians(Array.isArray(data?.technicians) ? data.technicians : []);
    } catch (loadError) {
      setError(loadError?.response?.data?.message || loadError?.message || t.failed);
    } finally {
      setLoading(false);
    }
  };

  const saveAssignment = async () => {
    if (!order?.id || terminal || saving || selectedId === String(order.technicianId || '')) return;
    try {
      setError('');
      setSaving(true);
      const data = await coreRepository.orders.update(order.id, { technicianId: selectedId || null });
      if (data?.order) {
        onLocalOrderChange?.(data.order);
        onOrderUpdated?.(data.order, order);
        setSelectedId(String(data.order.technicianId || ''));
        setExpanded(false);
      }
    } catch (saveError) {
      setError(saveError?.response?.data?.message || saveError?.message || t.failed);
    } finally {
      setSaving(false);
    }
  };

  return (
    <article className="detail-card ops-order-assignment-panel">
      <div className="task-detail-head compact">
        <div>
          <h4><FiUserCheck aria-hidden="true" /> {t.title}</h4>
          <p className="muted">{t.current}: <strong>{order?.technicianName || t.none}</strong></p>
        </div>
        {!expanded ? (
          <button className="btn-light" disabled={terminal} onClick={openAssignment} type="button">
            <FiRefreshCw aria-hidden="true" /> {t.change}
          </button>
        ) : null}
      </div>

      {terminal ? <p className="muted">{t.terminal}</p> : null}
      {expanded ? (
        <div className="ops-order-assignment-form">
          {loading ? <p className="muted">{t.loading}</p> : (
            <select
              className="input"
              data-assignment-select
              disabled={saving}
              onChange={(event) => setSelectedId(event.target.value)}
              value={selectedId}
            >
              <option value="">{t.none}</option>
              {eligibleTeams.map((technician) => (
                <option key={technician.id} value={technician.id}>{technician.name}</option>
              ))}
            </select>
          )}
          <button
            className="btn-primary"
            disabled={loading || saving || selectedId === String(order?.technicianId || '')}
            onClick={saveAssignment}
            type="button"
          >
            {saving ? t.saving : t.save}
          </button>
        </div>
      ) : null}
      {error ? <p className="error-text" role="alert">{error}</p> : null}
    </article>
  );
}
