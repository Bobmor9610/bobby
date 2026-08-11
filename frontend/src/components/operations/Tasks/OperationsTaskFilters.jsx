import React, { useEffect, useState } from 'react';

const statusOptions = ['pending', 'scheduled', 'in_transit', 'completed', 'canceled', 'return_request', 'return', 'suspended'];

const readAreaValue = (area) => typeof area === 'string' ? area : area?.city || area?.name || area?.key || '';

export default function OperationsTaskFilters({ areas = [], labels, onChange, technicians = [], value }) {
  const externalSearch = value.search;
  const [searchDraft, setSearchDraft] = useState(externalSearch);
  useEffect(() => setSearchDraft(externalSearch), [externalSearch]);
  const update = (event) => onChange(event.target.name, event.target.type === 'checkbox' ? event.target.checked : event.target.value);
  const updateSearch = (event) => {
    const nextSearch = event.target.value;
    setSearchDraft(nextSearch);
    if (nextSearch.length === 0 || nextSearch.trim().length >= 2) onChange('search', nextSearch);
  };

  return (
    <form className="operations-task-toolbar" aria-label={labels.filters} onSubmit={(event) => event.preventDefault()}>
      {value.mode === 'weekly' ? (
        <>
          <label>
            <span>{labels.dateFrom}</span>
            <input className="input" name="dateFrom" type="date" value={value.dateFrom} onChange={update} />
          </label>
          <label>
            <span>{labels.dateTo}</span>
            <input className="input" min={value.dateFrom} name="dateTo" type="date" value={value.dateTo} onChange={update} />
          </label>
        </>
      ) : null}
      {value.mode !== 'weekly' ? (
        <label>
          <span>{labels.date}</span>
          <input className="input" name="activeDate" type="date" value={value.activeDate} onChange={update} />
        </label>
      ) : null}
      <label>
        <span>{labels.status}</span>
        <select className="input" name="status" value={value.status} onChange={update}>
          <option value="all">{labels.all}</option>
          {statusOptions.map((status) => <option key={status} value={status}>{labels.statuses?.[status] || status}</option>)}
        </select>
      </label>
      <label>
        <span>{labels.technician}</span>
        <select className="input" name="technician" value={value.technician} onChange={update}>
          <option value="all">{labels.all}</option>
          <option value="unassigned">{labels.unassigned}</option>
          {technicians.map((technician) => (
            <option key={technician.id} value={technician.id}>{technician.name || technician.email || technician.id}</option>
          ))}
        </select>
      </label>
      <label>
        <span>{labels.city}</span>
        <select className="input" name="city" value={value.city} onChange={update}>
          <option value="all">{labels.all}</option>
          {areas.map(readAreaValue).filter(Boolean).map((area) => <option key={area} value={area}>{area}</option>)}
        </select>
      </label>
      <label className="operations-task-search">
        <span>{labels.search}</span>
        <input className="input" name="search" type="search" value={searchDraft} onChange={updateSearch} placeholder={labels.searchPlaceholder} />
      </label>
      <label>
        <span>{labels.sort}</span>
        <select className="input" name="sortBy" value={value.sortBy} onChange={update}>
          <option value="scheduledDate">{labels.scheduledDate}</option>
          <option value="updatedAt">{labels.updatedAt}</option>
          <option value="status">{labels.status}</option>
          <option value="city">{labels.city}</option>
          <option value="customerName">{labels.customer}</option>
        </select>
      </label>
      <label className="operations-task-checkbox">
        <input checked={Boolean(value.slaRisk)} name="slaRisk" type="checkbox" onChange={update} />
        <span>{labels.slaRisk}</span>
      </label>
    </form>
  );
}
