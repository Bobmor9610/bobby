import React from 'react';
import { FiFilter } from 'react-icons/fi';

const copy = {
  ar: {
    title: 'فلاتر الطلبات',
    date: 'التاريخ',
    allDates: 'كل التواريخ',
    today: 'اليوم',
    tomorrow: 'الغد',
    search: 'بحث',
    status: 'الحالة',
    allStatuses: 'كل الحالات',
    city: 'مدينة الطلب',
    allCities: 'كل المدن',
    district: 'الحي',
    allDistricts: 'كل الأحياء',
    technician: 'الفني',
    allTechnicians: 'كل الفنيين',
    area: 'كود المنطقة',
    allAreas: 'كل المناطق',
    courier: 'شركة الشحن',
    allCouriers: 'كل شركات الشحن',
    sla: 'SLA',
    allSla: 'كل حالات SLA',
    slaWithin: 'ضمن SLA',
    slaExceed: 'متجاوز SLA',
    returnSla: 'المسترجعات',
    allReturns: 'كل المسترجعات',
    openReturns: 'مسترجعات مفتوحة',
    reset: 'مسح الفلاتر',
  },
  en: {
    title: 'Order filters',
    date: 'Date',
    allDates: 'All dates',
    today: 'Today',
    tomorrow: 'Tomorrow',
    search: 'Search',
    status: 'Status',
    allStatuses: 'All statuses',
    city: 'Order city',
    allCities: 'All cities',
    district: 'District',
    allDistricts: 'All districts',
    technician: 'Technician',
    allTechnicians: 'All technicians',
    area: 'Area code',
    allAreas: 'All areas',
    courier: 'Courier',
    allCouriers: 'All couriers',
    sla: 'SLA',
    allSla: 'All SLA states',
    slaWithin: 'Within SLA',
    slaExceed: 'Exceeded SLA',
    returnSla: 'Returns',
    allReturns: 'All returns',
    openReturns: 'Open returns',
    reset: 'Clear filters',
  },
};

export default function OrderBoardFilterBar({
  filters,
  filterOptions,
  lang = 'ar',
  onFilterChange,
  onReset,
  operationalDate,
  tomorrowDate,
  dateOptions,
  variant = 'full',
  showDate = true,
  showSearch = true,
  showStatus = true,
  showCity = true,
  showDistrict = true,
  showTechnician = true,
  showArea = true,
  showCourier = true,
  showSla = true,
  showReturnSla = true,
  className = '',
  title,
}) {
  const t = copy[lang] || copy.en;
  const isCompact = variant === 'compact';
  const resolvedDateOptions = Array.isArray(dateOptions) && dateOptions.length
    ? dateOptions
    : [
        operationalDate
          ? {
              value: operationalDate,
              label: `${t.today} · ${operationalDate}`,
            }
          : null,
        tomorrowDate
          ? {
              value: tomorrowDate,
              label: `${t.tomorrow} · ${tomorrowDate}`,
            }
          : null,
      ].filter(Boolean);
  const cityOptions = (filterOptions?.cities || []).map((city) =>
    city && typeof city === 'object'
      ? { value: city.value, label: city.label || city.value }
      : { value: city, label: city }
  );

  return (
    <section className={`ops-board-filter-panel ${isCompact ? 'ops-board-filter-panel-compact' : ''} ${className}`.trim()}>
      <div className="ops-board-filter-head">
        <div className="ops-bi-filter-title">
          <FiFilter aria-hidden="true" />
          <strong>{title || t.title}</strong>
        </div>
        {onReset ? (
          <button className="btn-light" type="button" onClick={onReset}>
            {t.reset}
          </button>
        ) : null}
      </div>

      <div className={`ops-board-filter-grid ${isCompact ? 'ops-board-filter-grid-compact' : ''}`.trim()}>
        {showDate && resolvedDateOptions.length ? (
          <label className="field">
            <span className="field-label">{t.date}</span>
            <select className="input" value={filters.date} onChange={(event) => onFilterChange('date', event.target.value)}>
              <option value="all">{t.allDates}</option>
              {resolvedDateOptions.map((option) => (
                <option key={option.value} value={option.value}>
                  {option.label || option.value}
                </option>
              ))}
            </select>
          </label>
        ) : null}

        {showSearch ? (
          <label className="field">
            <span className="field-label">{t.search}</span>
            <input
              className="input"
              type="search"
              value={filters.search}
              onChange={(event) => onFilterChange('search', event.target.value)}
            />
          </label>
        ) : null}

        {showStatus ? (
          <label className="field">
            <span className="field-label">{t.status}</span>
            <select className="input" value={filters.status} onChange={(event) => onFilterChange('status', event.target.value)}>
              <option value="all">{t.allStatuses}</option>
              {(filterOptions?.statuses || []).map((status) => (
                <option key={status} value={status}>
                  {status}
                </option>
              ))}
            </select>
          </label>
        ) : null}

        {showCity ? (
          <label className="field">
            <span className="field-label">{t.city}</span>
            <select className="input" value={filters.city} onChange={(event) => onFilterChange('city', event.target.value)}>
              <option value="all">{t.allCities}</option>
              {cityOptions.map((city) => (
                <option key={city.value} value={city.value}>
                  {city.label}
                </option>
              ))}
            </select>
          </label>
        ) : null}

        {showDistrict ? (
          <label className="field">
            <span className="field-label">{t.district}</span>
            <select
              className="input"
              value={filters.district}
              onChange={(event) => onFilterChange('district', event.target.value)}
            >
              <option value="all">{t.allDistricts}</option>
              {(filterOptions?.districts || []).map((district) => (
                <option key={district} value={district}>
                  {district}
                </option>
              ))}
            </select>
          </label>
        ) : null}

        {showTechnician ? (
          <label className="field">
            <span className="field-label">{t.technician}</span>
            <select className="input" value={filters.technician} onChange={(event) => onFilterChange('technician', event.target.value)}>
              <option value="all">{t.allTechnicians}</option>
              {(filterOptions?.technicians || []).map((technician) => (
                <option key={technician} value={technician}>
                  {technician}
                </option>
              ))}
            </select>
          </label>
        ) : null}

        {showArea && !isCompact ? (
          <label className="field">
            <span className="field-label">{t.area}</span>
            <select className="input" value={filters.area} onChange={(event) => onFilterChange('area', event.target.value)}>
              <option value="all">{t.allAreas}</option>
              {(filterOptions?.areas || []).map((area) => (
                <option key={area} value={area}>
                  {area}
                </option>
              ))}
            </select>
          </label>
        ) : null}

        {showCourier && !isCompact ? (
          <label className="field">
            <span className="field-label">{t.courier}</span>
            <select className="input" value={filters.courier} onChange={(event) => onFilterChange('courier', event.target.value)}>
              <option value="all">{t.allCouriers}</option>
              {(filterOptions?.couriers || []).map((courier) => (
                <option key={courier} value={courier}>
                  {courier}
                </option>
              ))}
            </select>
          </label>
        ) : null}

        {showSla && !isCompact ? (
          <label className="field">
            <span className="field-label">{t.sla}</span>
            <select className="input" value={filters.sla} onChange={(event) => onFilterChange('sla', event.target.value)}>
              <option value="all">{t.allSla}</option>
              <option value="within">{t.slaWithin}</option>
              <option value="exceed">{t.slaExceed}</option>
            </select>
          </label>
        ) : null}

        {showReturnSla && !isCompact ? (
          <label className="field">
            <span className="field-label">{t.returnSla}</span>
            <select className="input" value={filters.returnSla} onChange={(event) => onFilterChange('returnSla', event.target.value)}>
              <option value="all">{t.allReturns}</option>
              <option value="open">{t.openReturns}</option>
            </select>
          </label>
        ) : null}
      </div>
    </section>
  );
}
