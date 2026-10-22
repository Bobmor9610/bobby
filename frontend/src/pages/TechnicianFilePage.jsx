import React, { useCallback, useEffect, useRef, useState } from 'react';
import { useLocation, useParams } from 'react-router-dom';
import TechnicianFile from '../components/operations/Teams/TechnicianFile';
import { useLang } from '../context/LangContext';
import coreRepository from '../repositories/coreRepository';
import { getOperationalDate } from '../utils/internalOrders';
import { getTeamRemainingOrders } from '../utils/teamRemainingOrders';

export default function TechnicianFilePage() {
  const { technicianId = '' } = useParams();
  const { lang } = useLang();
  const location = useLocation();
  const date = location.state?.operationalDate || getOperationalDate();
  const [snapshot, setSnapshot] = useState(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(false);
  const generation = useRef(0);
  const loadingRef = useRef(false);

  const load = useCallback(async () => {
    if (loadingRef.current) return;
    loadingRef.current = true;
    const requestGeneration = generation.current;
    setLoading(true);
    setError(false);
    try {
      const [reference, response] = await Promise.all([
        coreRepository.operations.getReferenceData(),
        coreRepository.operations.listOrdersForDate(date, { pageSize: 100, maxPages: 50 }),
      ]);
      if (generation.current !== requestGeneration) return;
      const technician = reference.technicians.find((item) => String(item.id) === String(technicianId)) || null;
      setSnapshot({ technician, hasMore: response.hasMore,
        orders: getTeamRemainingOrders(response.orders || [], technician, reference.technicians, date) });
    } catch {
      if (generation.current === requestGeneration) setError(true);
    } finally {
      if (generation.current === requestGeneration) {
        loadingRef.current = false;
        setLoading(false);
      }
    }
  }, [date, technicianId]);

  useEffect(() => {
    generation.current += 1;
    loadingRef.current = false;
    setSnapshot(null);
    load();
    const timer = window.setInterval(load, 60000);
    window.addEventListener('operations-updated', load);
    return () => {
      generation.current += 1;
      window.clearInterval(timer);
      window.removeEventListener('operations-updated', load);
    };
  }, [load]);

  return (
    <section className="workspace-page">
      <button type="button" onClick={load} disabled={loading}>{lang === 'ar' ? 'تحديث المتبقي' : 'Refresh remaining orders'}</button>
      {loading ? <p role="status">{lang === 'ar' ? 'جارٍ تحديث الطلبات…' : 'Updating orders…'}</p> : null}
      {error ? <p role="alert">{lang === 'ar' ? 'تعذر تحديث الطلبات. البيانات السابقة إن وجدت قديمة؛ أعد المحاولة.' : 'Could not refresh orders. Any previous data is stale; please retry.'}</p> : null}
      {snapshot?.hasMore ? <p role="alert">{lang === 'ar' ? 'القائمة جزئية؛ لم يكتمل تحميل طلبات يوم التشغيل.' : 'Partial list: not all orders for the operational date were loaded.'}</p> : null}
      {snapshot ? <TechnicianFile lang={lang} technician={snapshot.technician} technicianOrders={snapshot.orders} operationalDate={date} hasMore={snapshot.hasMore} /> : null}
    </section>
  );
}
