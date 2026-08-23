import React, { useEffect, useState } from 'react';
import MultiSelectFilter from '../../MultiSelectFilter';
import { getAcTypeLabel } from '../../../utils/internalOrders';
import {
  getTechnicianCoverageLabel,
  getTechnicianCoverageOption,
  normalizeTechnicianCoverageKey,
  technicianCoverageOptions,
} from '../../../utils/technicianCoverage';

const statusOptions = ['pending', 'scheduled', 'in_transit', 'completed', 'canceled', 'return_request', 'return', 'suspended'];

const readAreaValue = (area) => typeof area === 'string' ? area : area?.city || area?.name || area?.key || '';

export const buildTaskCityOptions = (areas = [], lang = 'ar') => {
  const byValue = new Map();

  technicianCoverageOptions
    .filter((option) => option.type === 'city')
    .forEach((option) => {
      byValue.set(option.key, {
        value: option.key,
        label: getTechnicianCoverageLabel(option.key, lang),
      });
    });

  areas.map(readAreaValue).filter(Boolean).forEach((area) => {
    const rawValue = String(area || '').trim();
    const coverageKey = normalizeTechnicianCoverageKey(rawValue);
    const knownCity = getTechnicianCoverageOption(coverageKey)?.type === 'city';
    const value = knownCity ? coverageKey : rawValue;
    const dedupeKey = knownCity ? coverageKey : rawValue.toLocaleLowerCase('en');
    if (!dedupeKey || byValue.has(dedupeKey)) return;
    byValue.set(dedupeKey, {
      value,
      label: knownCity ? getTechnicianCoverageLabel(coverageKey, lang) : rawValue,
    });
  });

  return Array.from(byValue.values()).sort((left, right) =>
    left.label.localeCompare(right.label, lang === 'ar' ? 'ar' : 'en')
  );
};

export default function OperationsTaskFilters({ areas = [], labels, lang = 'ar', onChange, onSubmit, technicians = [], value }) {
  const externalSearch = value.search;
  const [searchDraft, setSearchDraft] = useState(externalSearch);
  const cityOptions = buildTaskCityOptions(areas, lang);
  const acTypeOptions = ['split', 'window', 'duct', 'cassette', 'concealed']
    .map((value) => ({ value, label: getAcTypeLabel(value, lang) }));
  const technicianOptions = technicians.map((technician) => ({
    value: String(technician.id),
    label: technician.name || technician.email || technician.id,
  }));
  useEffect(() => setSearchDraft(externalSearch), [externalSearch]);
  const update = (event) => onChange(event.target.name, event.target.type === 'checkbox' ? event.target.checked : event.target.value);
  const updateSearch = (event) => setSearchDraft(event.target.value);
  const submitSearch = (event) => {
    event.preventDefault();
    onSubmit?.({ ...value, search: searchDraft.trim(), cursor: '' });
  };

  return (
    <form className="operations-task-toolbar" aria-label={labels.filters} onSubmit={submitSearch}>
      {value.mode === 'weekly' || value.mode === 'all' ? (
        <>
          <label>
            <span>{labels.dateFrom}</span>
            <input className="input" max={value.dateTo || undefined} name="dateFrom" type="date" value={value.dateFrom} onChange={update} />
          </label>
          <label>
            <span>{labels.dateTo}</span>
            <input className="input" min={value.dateFrom} name="dateTo" type="date" value={value.dateTo} onChange={update} />
          </label>
        </>
      ) : null}
      {value.mode === 'daily' || !value.mode ? (
        <label>
          <span>{labels.date}</span>
          <input className="input" name="activeDate" type="date" value={value.activeDate} onChange={update} />
        </label>
      ) : null}
      <label>
        <span>{labels.status}</span>
        <MultiSelectFilter
          allLabel={labels.allStatuses || labels.all}
          label={labels.status}
          onChange={(next) => onChange('status', next || 'all')}
          options={statusOptions.map((status) => ({ value: status, label: labels.statuses?.[status] || status }))}
          value={value.status === 'all' ? '' : value.status}
        />
      </label>
      <label>
        <span>{labels.technician}</span>
        <MultiSelectFilter
          allLabel={labels.allTechnicians || labels.all}
          label={labels.technician}
          onChange={(next) => {
            onChange('technicianIds', next);
            if (next) onChange('technician', 'all');
          }}
          options={technicianOptions}
          value={value.technicianIds}
        />
      </label>
      <label>
        <span>{labels.city}</span>
        <MultiSelectFilter
          allLabel={labels.allCities || labels.all}
          label={labels.city}
          onChange={(next) => onChange('cities', next)}
          options={cityOptions}
          value={value.cities}
        />
      </label>
      <label>
        <span>{labels.acType}</span>
        <MultiSelectFilter
          allLabel={labels.allAcTypes || labels.all}
          label={labels.acType}
          onChange={(next) => onChange('acTypes', next)}
          options={acTypeOptions}
          value={value.acTypes}
        />
      </label>
      <label>
        <span>{labels.assignment || labels.technician}</span>
        <select className="input" name="technician" value={value.technician || 'all'} onChange={(event) => {
          update(event);
          if (event.target.value === 'unassigned') onChange('technicianIds', '');
        }}>
          <option value="all">{labels.allAssignments || labels.all}</option>
          <option value="unassigned">{labels.unassigned}</option>
        </select>
      </label>
      <label>
        <span>{labels.warehouseReceipt}</span>
        <select className="input" name="warehouseReceipt" value={value.warehouseReceipt || ''} onChange={update}>
          <option value="">{labels.allWarehouseStates || labels.all}</option>
          <option value="received">{labels.warehouseReceived}</option>
          <option value="not_received">{labels.warehouseNotReceived}</option>
        </select>
      </label>
      <label className="operations-task-search">
        <span>{labels.search}</span>
        <input className="input" name="search" type="search" value={searchDraft} onChange={updateSearch} placeholder={labels.searchPlaceholder} />
      </label>
      <button className="btn-primary operations-task-search-button" type="submit">{labels.searchButton}</button>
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
