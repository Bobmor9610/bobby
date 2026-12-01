import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import OperationsTaskList from '../Tasks/OperationsTaskList';
import coreRepository from '../../../repositories/coreRepository';
import { dashboardCopy, hourLabel, riyadhTime } from '../../../utils/operationsDashboard';

const PAGE_SIZE = 50;

const COPY = {
  ar: {
    title: 'قائمة من لوحة العمليات',
    clear: 'إزالة مرشح اللوحة',
    back: 'العودة إلى لوحة العمليات',
    date: 'التاريخ', team: 'الفريق', hour: 'الساعة', asOf: 'محسوبة عند',
    total: (count) => `${count} طلب`,
    truncated: 'القائمة قد تكون ناقصة: تجاوزت القراءة حدها.',
    unowned: 'دون مدير معروف',
    teamId: (id) => `فريق ${id}`,
    categories: {
      day_orders: 'طلبات اليوم', day_completed: 'المكتمل من طلبات اليوم', completed_today: 'المكتمل اليوم', no_pickup_signal: 'بلا إشارة استلام',
      planned_hour: 'المخطط في الساعة', started_hour: 'بدأ في الساعة', completed_hour: 'اكتمل في الساعة', unscheduled_time: 'مواعيد دون ساعة',
      return_overdue: 'مرتجعات متأخرة', return_due_soon: 'مرتجعات قريبة الاستحقاق',
    },
  },
  en: {
    title: 'List from the operations dashboard',
    clear: 'Remove the dashboard filter',
    back: 'Back to the operations dashboard',
    date: 'Date', team: 'Team', hour: 'Hour', asOf: 'Computed at',
    total: (count) => `${count} order${count === 1 ? '' : 's'}`,
    truncated: 'The list may be incomplete: the read reached its limit.',
    unowned: 'No known manager',
    teamId: (id) => `Team ${id}`,
    categories: {
      day_orders: "Today's orders", day_completed: "Today's orders completed", completed_today: 'Completed today', no_pickup_signal: 'No pickup signal',
      planned_hour: 'Planned in the hour', started_hour: 'Started in the hour', completed_hour: 'Completed in the hour', unscheduled_time: 'Appointments without an hour',
      return_overdue: 'Overdue returns', return_due_soon: 'Returns due soon',
    },
  },
};

export function categoryLabel(category, lang = 'ar') {
  const language = lang === 'en' ? 'en' : 'ar';
  return COPY[language].categories[category] || dashboardCopy(language).counters[category]?.label || category;
}

// The list behind one dashboard number: GET /api/operations/orders?category=&date=&team=&hour=&asOf=
// (membership computed by the same model as the counter, so a zero opens an empty list).
export default function DashboardCategoryOrders({ filter, lang = 'ar', isRTL = false, labels, basePath, teamName = '', onOpenOrder }) {
  const language = lang === 'en' ? 'en' : 'ar';
  const t = COPY[language];
  const [page, setPage] = useState(filter.page || 1);
  const [state, setState] = useState({ data: null, error: null, loading: true });
  const requestRef = useRef(0);
  const filterKey = [filter.category, filter.date, filter.team, filter.hour, filter.asOf].join('|');

  useEffect(() => { setPage(filter.page || 1); }, [filterKey, filter.page]);

  const load = useCallback(async () => {
    const requestId = requestRef.current + 1;
    requestRef.current = requestId;
    setState((current) => ({ ...current, loading: true, error: null }));
    try {
      const params = { category: filter.category, page, pageSize: PAGE_SIZE };
      if (filter.date) params.date = filter.date;
      if (filter.team) params.team = filter.team;
      if (filter.hour !== null && filter.hour !== undefined) params.hour = filter.hour;
      if (filter.asOf) params.asOf = filter.asOf;
      const data = await coreRepository.operations.listTaskPage(params);
      if (requestRef.current === requestId) setState({ data, error: null, loading: false });
    } catch (error) {
      if (requestRef.current === requestId) setState((current) => ({ ...current, error, loading: false }));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [filterKey, page]);

  useEffect(() => { load(); }, [load]);

  const data = state.data || {};
  const orders = Array.isArray(data.orders) ? data.orders : [];
  const total = Number.isFinite(Number(data.total)) ? Number(data.total) : null;
  const asOf = data.category?.asOf || filter.asOf;
  const team = filter.team === 'unowned' ? t.unowned : teamName || (filter.team ? t.teamId(filter.team) : '');
  const facts = [
    [t.date, filter.date || data.category?.date],
    [t.team, team],
    [t.hour, filter.hour !== null && filter.hour !== undefined ? hourLabel(filter.hour) : ''],
    [t.asOf, asOf ? riyadhTime(asOf) : ''],
  ].filter(([, value]) => value);

  return (
    <>
      <section className="panel ops-category-banner" aria-labelledby="ops-category-title" data-testid="category-filter">
        <div>
          <p className="eyebrow">{t.title}</p>
          <h2 id="ops-category-title">{categoryLabel(filter.category, language)}</h2>
          <p className="muted">
            {facts.map(([label, value]) => `${label}: ${value}`).join(' · ')}
            {total !== null ? <strong data-testid="category-total">{` · ${t.total(total)}`}</strong> : null}
          </p>
          {data.category?.truncated ? <p className="muted" role="note">{t.truncated}</p> : null}
        </div>
        <div className="helper-actions">
          <Link className="btn-light" to={basePath}>{t.back}</Link>
          <Link className="btn-light" to={`${basePath}/orders`}>{t.clear}</Link>
        </div>
      </section>
      <OperationsTaskList
        error={state.error}
        hasMore={Boolean(data.hasMore)}
        isRTL={isRTL}
        labels={labels}
        lang={language}
        loading={state.loading}
        onNext={() => setPage((value) => value + 1)}
        onOpenOrder={onOpenOrder}
        onPrevious={() => setPage((value) => Math.max(1, value - 1))}
        onRetry={load}
        orders={orders}
        previousAvailable={page > 1}
      />
    </>
  );
}
