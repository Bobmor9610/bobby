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

export const buildTaskCityOptions = (areas = [], lang = 'ar', catalogCities = []) => {
  const byValue = new Map();

  const activeCatalogCities = Array.isArray(catalogCities) ? catalogCities : [];
  (activeCatalogCities.length ? activeCatalogCities : technicianCoverageOptions
    .filter((option) => option.type === 'city')
  ).forEach((option) => {
      const code = option.code || option.key;
      byValue.set(code, {
        value: code,
        label: option.code ? (lang === 'ar' ? option.nameAr : option.nameEn) : getTechnicianCoverageLabel(code, lang),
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

export const buildTaskAcTypeOptions = (deviceTypes = [], lang = 'ar') => {
  const catalogTypes = Array.from(new Set(
    (Array.isArray(deviceTypes) ? deviceTypes : [])
      .map((item) => String(item?.acType || '').trim().toLowerCase())
      .filter(Boolean)
  ));
  const values = catalogTypes.length
    ? catalogTypes
    : ['split', 'window', 'duct', 'cassette', 'concealed', 'package', 'other'];
  return values.map((value) => ({ value, label: getAcTypeLabel(value, lang) }));
};

export default function OperationsTaskFilters({ areas = [], cities = [], deferred = false, deviceTypes = [], labels, lang = 'ar', onChange, onSubmit, orderSources = [], technicians = [], value }) {
  const externalSearch = value.search;
  const [searchDraft, setSearchDraft] = useState(externalSearch);
  const [filterDraft, setFilterDraft] = useState(value);
  const displayedValue = deferred ? filterDraft : value;
  const cityOptions = buildTaskCityOptions(areas, lang, cities);
  const acTypeOptions = buildTaskAcTypeOptions(deviceTypes, lang);
  const technicianOptions = technicians.map((technician) => ({
    value: String(technician.id),
    label: technician.name || technician.email || technician.id,
  }));
  useEffect(() => setSearchDraft(externalSearch), [externalSearch]);
  useEffect(() => setFilterDraft(value), [value]);
  const setField = (name, nextValue) => {
    if (deferred) {
      setFilterDraft((current) => ({ ...current, [name]: nextValue, cursor: '' }));
      return;
    }
    onChange(name, nextValue);
  };
  const update = (event) => setField(event.target.name, event.target.type === 'checkbox' ? event.target.checked : event.target.value);
  const updateSearch = (event) => setSearchDraft(event.target.value);
  const submitSearch = (event) => {
    event.preventDefault();
    onSubmit?.({ ...value, search: searchDraft.trim(), cursor: '' });
  };
  const applyFilters = () => {
    onSubmit?.({ ...filterDraft, search: value.search, cursor: '' });
  };

  return (
    <form className="operations-task-toolbar" aria-label={labels.filters} onSubmit={submitSearch}>
      {displayedValue.mode === 'weekly' || displayedValue.mode === 'all' ? (
        <>
          <label>
            <span>{labels.dateFrom}</span>
            <input className="input" max={displayedValue.dateTo || undefined} name="dateFrom" type="date" value={displayedValue.dateFrom} onChange={update} />
          </label>
          <label>
            <span>{labels.dateTo}</span>
            <input className="input" min={displayedValue.dateFrom} name="dateTo" type="date" value={displayedValue.dateTo} onChange={update} />
          </label>
        </>
      ) : null}
      {displayedValue.mode === 'daily' || !displayedValue.mode ? (
        <label>
          <span>{labels.date}</span>
          <input className="input" name="activeDate" type="date" value={displayedValue.activeDate} onChange={update} />
        </label>
      ) : null}
      <label>
        <span>{labels.status}</span>
        <MultiSelectFilter
          allLabel={labels.allStatuses || labels.all}
          label={labels.status}
          onChange={(next) => setField('status', next || 'all')}
          options={statusOptions.map((status) => ({ value: status, label: labels.statuses?.[status] || status }))}
          value={displayedValue.status === 'all' ? '' : displayedValue.status}
        />
      </label>
      <label>
        <span>{labels.technician}</span>
        <MultiSelectFilter
          allLabel={labels.allTechnicians || labels.all}
          label={labels.technician}
          onChange={(next) => {
            setField('technicianIds', next);
            if (next) setField('technician', 'all');
          }}
          options={technicianOptions}
          value={displayedValue.technicianIds}
        />
      </label>
      <label>
        <span>{labels.city}</span>
        <MultiSelectFilter
          allLabel={labels.allCities || labels.all}
          label={labels.city}
          onChange={(next) => setField('cities', next)}
          options={cityOptions}
          value={displayedValue.cities}
        />
      </label>
      <label>
        <span>{labels.source}</span>
        <MultiSelectFilter
          allLabel={labels.allSources || labels.all}
          label={labels.source}
          onChange={(next) => setField('sources', next)}
          options={(Array.isArray(orderSources) ? orderSources : []).map((source) => ({
            value: source.code,
            label: lang === 'ar' ? source.nameAr : source.nameEn,
          }))}
          value={displayedValue.sources || ''}
        />
      </label>
      <label>
        <span>{labels.acType}</span>
        <MultiSelectFilter
          allLabel={labels.allAcTypes || labels.all}
          label={labels.acType}
          onChange={(next) => setField('acTypes', next)}
          options={acTypeOptions}
          value={displayedValue.acTypes}
        />
      </label>
      <label>
        <span>{labels.assignment || labels.technician}</span>
        <select className="input" name="technician" value={displayedValue.technician || 'all'} onChange={(event) => {
          update(event);
          if (event.target.value === 'unassigned') setField('technicianIds', '');
        }}>
          <option value="all">{labels.allAssignments || labels.all}</option>
          <option value="unassigned">{labels.unassigned}</option>
        </select>
      </label>
      <label>
        <span>{labels.warehouseReceipt}</span>
        <select className="input" name="warehouseReceipt" value={displayedValue.warehouseReceipt || ''} onChange={update}>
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
        <select className="input" name="sortBy" value={displayedValue.sortBy} onChange={update}>
          <option value="scheduledDate">{labels.scheduledDate}</option>
          <option value="updatedAt">{labels.updatedAt}</option>
          <option value="status">{labels.status}</option>
          <option value="city">{labels.city}</option>
          <option value="customerName">{labels.customer}</option>
        </select>
      </label>
      <label className="operations-task-checkbox">
        <input checked={Boolean(displayedValue.slaRisk)} name="slaRisk" type="checkbox" onChange={update} />
        <span>{labels.slaRisk}</span>
      </label>
      {deferred ? <button className="btn-primary operations-task-apply-button" type="button" onClick={applyFilters}>{labels.applyFilters}</button> : null}
    </form>
  );
}
