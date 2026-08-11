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
    assignment: 'الإسناد',
    allAssignments: 'كل الطلبات',
    assigned: 'مسندة',
    unassigned: 'غير مسندة',
    serviceType: 'نوع الخدمة',
    allServiceTypes: 'كل أنواع الخدمة',
    installation: 'تركيب',
    delivery: 'توصيل',
    pickup: 'استلام',
    unknownService: 'غير محدد',
    source: 'مصدر الطلب',
    allSources: 'كل المصادر',
    priority: 'الأولوية',
    allPriorities: 'كل الأولويات',
    normalPriority: 'عادي',
    highPriority: 'مرتفع',
    urgentPriority: 'عاجل',
    photos: 'صور الإثبات',
    allPhotos: 'بكل حالات الصور',
    withPhotos: 'يوجد صور',
    withoutPhotos: 'بدون صور',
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
    assignment: 'Assignment',
    allAssignments: 'All orders',
    assigned: 'Assigned',
    unassigned: 'Unassigned',
    serviceType: 'Service type',
    allServiceTypes: 'All service types',
    installation: 'Installation',
    delivery: 'Delivery',
    pickup: 'Pickup',
    unknownService: 'Unspecified',
    source: 'Order source',
    allSources: 'All sources',
    priority: 'Priority',
    allPriorities: 'All priorities',
    normalPriority: 'Normal',
    highPriority: 'High',
    urgentPriority: 'Urgent',
    photos: 'Proof photos',
    allPhotos: 'All photo states',
    withPhotos: 'With photos',
    withoutPhotos: 'Without photos',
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
  showAssignment = false,
  showServiceType = false,
  showSource = false,
  showPriority = false,
  showPhotos = false,
  showCity = true,
  showDistrict = true,
  showTechnician = true,
  showArea = true,
  showCourier = true,
  showSla = true,
  showReturnSla = true,
  className = '',
  title,
  statusLabel,
  allStatusesLabel,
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
            <span className="field-label">{statusLabel || t.status}</span>
            <select className="input" value={filters.status} onChange={(event) => onFilterChange('status', event.target.value)}>
              <option value="all">{allStatusesLabel || t.allStatuses}</option>
              {(filterOptions?.statuses || []).map((status) => (
                <option key={status} value={status}>
                  {status}
                </option>
              ))}
            </select>
          </label>
        ) : null}

        {showAssignment ? (
          <label className="field">
            <span className="field-label">{t.assignment}</span>
            <select className="input" value={filters.assignment} onChange={(event) => onFilterChange('assignment', event.target.value)}>
              <option value="all">{t.allAssignments}</option>
              <option value="assigned">{t.assigned}</option>
              <option value="unassigned">{t.unassigned}</option>
            </select>
          </label>
        ) : null}

        {showServiceType ? (
          <label className="field">
            <span className="field-label">{t.serviceType}</span>
            <select className="input" value={filters.serviceType} onChange={(event) => onFilterChange('serviceType', event.target.value)}>
              <option value="all">{t.allServiceTypes}</option>
              <option value="installation">{t.installation}</option>
              <option value="delivery">{t.delivery}</option>
              <option value="pickup">{t.pickup}</option>
              <option value="unknown">{t.unknownService}</option>
            </select>
          </label>
        ) : null}

        {showSource ? (
          <label className="field">
            <span className="field-label">{t.source}</span>
            <select className="input" value={filters.source} onChange={(event) => onFilterChange('source', event.target.value)}>
              <option value="all">{t.allSources}</option>
              {(filterOptions?.sources || []).map((source) => (
                <option key={source} value={source}>
                  {source}
                </option>
              ))}
            </select>
          </label>
        ) : null}

        {showPriority ? (
          <label className="field">
            <span className="field-label">{t.priority}</span>
            <select className="input" value={filters.priority} onChange={(event) => onFilterChange('priority', event.target.value)}>
              <option value="all">{t.allPriorities}</option>
              <option value="normal">{t.normalPriority}</option>
              <option value="high">{t.highPriority}</option>
              <option value="urgent">{t.urgentPriority}</option>
            </select>
          </label>
        ) : null}

        {showPhotos ? (
          <label className="field">
            <span className="field-label">{t.photos}</span>
            <select className="input" value={filters.photos} onChange={(event) => onFilterChange('photos', event.target.value)}>
              <option value="all">{t.allPhotos}</option>
              <option value="with">{t.withPhotos}</option>
              <option value="without">{t.withoutPhotos}</option>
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

        {showArea ? (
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

        {showCourier ? (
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

        {showSla ? (
          <label className="field">
            <span className="field-label">{t.sla}</span>
            <select className="input" value={filters.sla} onChange={(event) => onFilterChange('sla', event.target.value)}>
              <option value="all">{t.allSla}</option>
              <option value="within">{t.slaWithin}</option>
              <option value="exceed">{t.slaExceed}</option>
            </select>
          </label>
        ) : null}

        {showReturnSla ? (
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
