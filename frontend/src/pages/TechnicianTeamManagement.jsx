import React, { useCallback, useEffect, useRef, useState } from 'react';
import { FiRefreshCw, FiUsers } from 'react-icons/fi';
import coreRepository from '../repositories/coreRepository';

const copy = {
  ar: { title: 'إدارة فريق الفنيين', hint: 'أعداد تشغيلية محدودة محسوبة من الخادم دون تحميل الطلبات.', loading: 'جارٍ تحميل ملخص الفريق...', retry: 'إعادة المحاولة', failed: 'تعذر تحميل ملخص الفريق.', denied: 'هذا الحساب لا يملك صلاحية إدارة فريق الفنيين.', empty: 'لا يوجد فنيون مرتبطون بهذا المدير.', technician: 'الفني', coverage: 'نطاق التغطية', ordinaryOrders: 'الطلبات العادية', followUp: 'المتابعة', projectOrders: 'طلبات المشاريع' },
  en: { title: 'Technician team', hint: 'Bounded operational counts calculated by the server without loading order pages.', loading: 'Loading team summary...', retry: 'Retry', failed: 'Could not load the team summary.', denied: 'This account cannot manage a technician team.', empty: 'No technicians are linked to this manager.', technician: 'Technician', coverage: 'Coverage', ordinaryOrders: 'Ordinary orders', followUp: 'Follow-up', projectOrders: 'Project orders' },
};

const statusOf = (error) => Number(error?.response?.status || error?.status || 0);

export default function TechnicianTeamManagement({ lang = 'en', navigate }) {
  const ui = copy[lang] || copy.en;
  const [members, setMembers] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [generation, setGeneration] = useState(0);
  const requestGeneration = useRef(0);

  const retry = useCallback(() => setGeneration((value) => value + 1), []);

  useEffect(() => {
    const controller = new AbortController();
    const current = ++requestGeneration.current;
    setLoading(true);
    setError(null);
    coreRepository.technicians.getTeamSummary({ signal: controller.signal }).then(
      (result) => {
        if (current !== requestGeneration.current) return;
        setMembers(Array.isArray(result?.members) ? result.members : []);
        setLoading(false);
      },
      (nextError) => {
        if (controller.signal.aborted || current !== requestGeneration.current) return;
        setError(nextError);
        setLoading(false);
      }
    );
    return () => controller.abort();
  }, [generation]);

  return (
    <section className="technician-team-management" dir={lang === 'ar' ? 'rtl' : 'ltr'}>
      <header className="technician-team-header"><div><h2><FiUsers /> {ui.title}</h2><p>{ui.hint}</p></div><button aria-label={ui.retry} className="btn-light" disabled={loading} onClick={retry} type="button"><FiRefreshCw /></button></header>
      {error ? <div className="technician-team-alert" role="alert"><p>{statusOf(error) === 403 ? ui.denied : error?.response?.data?.message || error?.message || ui.failed}</p><button className="btn-light" onClick={retry} type="button"><FiRefreshCw /> {ui.retry}</button></div> : null}
      {loading && !members.length ? <div className="technician-team-state">{ui.loading}</div> : null}
      {!loading && !members.length && !error ? <div className="technician-team-state">{ui.empty}</div> : null}
      {members.length ? <div className="technician-team-table-wrap"><table className="technician-team-table"><thead><tr><th>{ui.technician}</th><th>{ui.coverage}</th><th>{ui.followUp}</th><th>{ui.ordinaryOrders}</th><th>{ui.projectOrders}</th></tr></thead><tbody>{members.map((member) => <tr key={member.technicianId}><td className="technician-team-identity"><strong>{member.name || member.technicianName || `#${member.technicianId}`}</strong><small>{member.email || member.phone || '—'}</small></td><td className="technician-team-coverage">{(member.coverageKeys || member.coverage || []).join?.('، ') || member.region || '—'}</td><td className="technician-team-counts">{Number(member.followUpOrderCount || 0)}</td><td className="technician-team-actions"><button onClick={() => navigate(`/technician?technicianId=${member.technicianId}`)} type="button">{ui.ordinaryOrders}: {Number(member.activeOrderCount || 0)}</button></td><td className="technician-team-actions"><button onClick={() => navigate(`/technician/projects?technicianId=${member.technicianId}`)} type="button">{ui.projectOrders}: {Number(member.projectSiteCount || 0)}</button></td></tr>)}</tbody></table></div> : null}
    </section>
  );
}
