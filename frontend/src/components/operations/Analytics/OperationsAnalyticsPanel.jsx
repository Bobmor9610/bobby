import React, { lazy, Suspense } from 'react';

const OperationsAnalytics = lazy(() => import('../../OperationsAnalytics'));

export default function OperationsAnalyticsPanel({
  t,
  filters,
  filterOptions,
  lang,
  onFilterChange,
  onResetFilters,
  operationalDate,
  orders,
  tomorrowDate,
}) {
  return (
    <div className="ops-dashboard-only">
      <Suspense fallback={<section className="panel"><p className="muted">{t.loading}</p></section>}>
        <OperationsAnalytics
          filters={filters}
          filterOptions={filterOptions}
          lang={lang}
          onFilterChange={onFilterChange}
          onResetFilters={onResetFilters}
          operationalDate={operationalDate}
          orders={orders}
          tomorrowDate={tomorrowDate}
        />
      </Suspense>
    </div>
  );
}
