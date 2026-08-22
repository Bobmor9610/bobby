import React from 'react';

export default function TechnicianOrderFilters({ draft, isManager, labels, onChange, onSubmit, technicians = [] }) {
  const field = (key) => ({ value: draft[key] || '', onChange: (event) => onChange(key, event.target.value) });
  return <form className="technician-order-filters" onSubmit={(event) => { event.preventDefault(); onSubmit(); }}>
    <label><span>{labels.search}</span><input className="input" inputMode="search" type="search" {...field('search')} /></label>
    <label><span>{labels.source}</span><input className="input" {...field('source')} /></label>
    <label><span>{labels.status}</span><input className="input" {...field('status')} /></label>
    <label><span>{labels.city}</span><input className="input" {...field('city')} /></label>
    <label><span>{labels.district}</span><input className="input" {...field('district')} /></label>
    {isManager ? <>
      <label><span>{labels.technician}</span><select className="input" {...field('technicianId')}><option value="">{labels.all}</option>{technicians.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label>
      <label><span>{labels.assignment}</span><select className="input" {...field('assignmentState')}><option value="">{labels.all}</option><option value="pending_distribution">{labels.pendingDistribution}</option><option value="assigned_to_team">{labels.assignedTeam}</option></select></label>
      <label><span>{labels.queue}</span><select className="input" {...field('workQueue')}><option value="">{labels.all}</option><option value="active">{labels.active}</option><option value="follow-up">{labels.followUp}</option><option value="completed">{labels.completed}</option></select></label>
      <label><span>{labels.dateFrom}</span><input className="input" type="date" {...field('dateFrom')} /></label>
      <label><span>{labels.dateTo}</span><input className="input" type="date" {...field('dateTo')} /></label>
      <label><span>{labels.slaRisk}</span><select className="input" {...field('slaRisk')}><option value="">{labels.all}</option><option value="true">{labels.atRisk}</option></select></label>
    </> : null}
    <button className="btn-primary" type="submit">{labels.submit}</button>
  </form>;
}
