import React from 'react';
import MultiSelectFilter from '../MultiSelectFilter';
import { getAcTypeLabel } from '../../utils/internalOrders';

const managerStatuses = ['pending', 'scheduled', 'in_transit', 'completed', 'canceled', 'return_request', 'return', 'suspended'];

export default function TechnicianOrderFilters({ draft, filterOptions = {}, isManager, labels, lang = 'ar', onChange, onSearch, onSubmit, technicians = [] }) {
  const field = (key) => ({ value: draft[key] || '', onChange: (event) => onChange(key, event.target.value) });
  const submitSearch = (event) => {
    event.preventDefault();
    (onSearch || onSubmit)?.();
  };
  return <div className="technician-order-query-tools">
    <form className="technician-order-search-form" onSubmit={submitSearch}>
      <label><span>{labels.search}</span><input className="input" inputMode="search" type="search" {...field('search')} /></label>
      <p className="muted">{labels.searchHint}</p>
      <button className="btn-primary" type="submit">{labels.searchSubmit || labels.submit}</button>
    </form>
    <form className="technician-order-filters" onSubmit={(event) => { event.preventDefault(); onSubmit(); }}>
    {isManager ? <>
      <label><span>{labels.source}</span><input className="input" {...field('source')} /></label>
      <label><span>{labels.status}</span><MultiSelectFilter allLabel={labels.allStatuses || labels.all} label={labels.status} onChange={(value) => onChange('status', value)} options={managerStatuses.map((status) => ({ value: status, label: labels.statuses?.[status] || status }))} value={draft.status} /></label>
      <label><span>{labels.city}</span><MultiSelectFilter allLabel={labels.allCities || labels.all} label={labels.city} onChange={(value) => onChange('cities', value)} options={filterOptions.cities || []} value={draft.cities} /></label>
      <label><span>{labels.technician}</span><MultiSelectFilter allLabel={labels.allTechnicians || labels.all} label={labels.technician} onChange={(value) => onChange('technicianIds', value)} options={technicians.map((item) => ({ value: String(item.id), label: item.name }))} value={draft.technicianIds} /></label>
      <label><span>{labels.acType}</span><MultiSelectFilter allLabel={labels.allAcTypes || labels.all} label={labels.acType} onChange={(value) => onChange('acTypes', value)} options={['split', 'window', 'duct', 'cassette', 'concealed'].map((value) => ({ value, label: getAcTypeLabel(value, lang) }))} value={draft.acTypes} /></label>
      <label><span>{labels.warehouseReceipt}</span><select className="input" {...field('warehouseReceipt')}><option value="">{labels.allWarehouseStates || labels.all}</option><option value="received">{labels.warehouseReceived}</option><option value="not_received">{labels.warehouseNotReceived}</option></select></label>
    </> : <>
      <label><span>{labels.source}</span><input className="input" {...field('source')} /></label>
      <label><span>{labels.status}</span><input className="input" {...field('status')} /></label>
      <label><span>{labels.city}</span><input className="input" {...field('city')} /></label>
    </>}
    <label><span>{labels.district}</span><input className="input" {...field('district')} /></label>
    <label><span>{labels.dateFrom}</span><input className="input" type="date" {...field('dateFrom')} /></label>
    <label><span>{labels.dateTo}</span><input className="input" type="date" {...field('dateTo')} /></label>
    {isManager ? <>
      <label><span>{labels.assignment}</span><select className="input" {...field('assignmentState')}><option value="">{labels.all}</option><option value="pending_distribution">{labels.pendingDistribution}</option><option value="assigned_to_team">{labels.assignedTeam}</option></select></label>
      <label><span>{labels.queue}</span><select className="input" {...field('workQueue')}><option value="">{labels.all}</option><option value="active">{labels.active}</option><option value="follow-up">{labels.followUp}</option><option value="completed">{labels.completed}</option></select></label>
      <label><span>{labels.slaRisk}</span><select className="input" {...field('slaRisk')}><option value="">{labels.all}</option><option value="true">{labels.atRisk}</option></select></label>
    </> : null}
      <button className="btn-secondary" type="submit">{labels.applyFilters || labels.submit}</button>
    </form>
  </div>;
}
