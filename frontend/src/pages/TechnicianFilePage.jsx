import React from 'react';
import { useLocation, useParams } from 'react-router-dom';
import TechnicianFile from '../components/operations/Teams/TechnicianFile';
import { useLang } from '../context/LangContext';

export default function TechnicianFilePage() {
  const { technicianId = '' } = useParams();
  const { lang } = useLang();
  const location = useLocation();
  const technician = location.state?.technician?.id && String(location.state.technician.id) === String(technicianId)
    ? location.state.technician
    : null;
  const technicianOrders = technician ? (location.state?.technicianOrders || []) : [];

  return (
    <section className="workspace-page">
      <TechnicianFile lang={lang} technician={technician} technicianOrders={technicianOrders} />
    </section>
  );
}
