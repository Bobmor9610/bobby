import React, { useMemo } from 'react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Legend,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { FiAlertTriangle, FiBarChart2, FiCheckCircle, FiClock, FiUsers } from 'react-icons/fi';
import CopySoIdButton from './CopySoIdButton';
import OrderBoardFilterBar from './OrderBoardFilterBar';
import {
  getOrderDisplayStatus,
  getOrderDeviceCount,
  getOrderExceedSLA,
  getOrderExternalStatus,
  getOrderSoId,
  getOrderTechCode,
  getOrderTechId,
  getOrderTechShortName,
  getOrderWithinSLA,
} from '../utils/internalOrders';

const chartColors = ['#1f6b4f', '#2f6fae', '#c77824', '#c2413b', '#718078', '#ad7b3d'];

const copy = {
  ar: {
    eyebrow: 'KPI Analytics',
    title: 'لوحة التحليلات التشغيلية',
    hint: 'قراءة تنفيذية بأسلوب Power BI مشتقة من نفس بيانات التشغيل الحالية.',
    date: 'التاريخ',
    allDates: 'كل التواريخ المحملة',
    today: 'اليوم',
    tomorrow: 'الغد',
    city: 'المدينة',
    technician: 'الفني',
    status: 'الحالة',
    allCities: 'كل المدن',
    allTechnicians: 'كل الفنيين',
    allStatuses: 'كل الحالات',
    reset: 'مسح الفلاتر',
    orders: 'إجمالي الطلبات',
    completed: 'مكتمل',
    completionRate: 'نسبة الإنجاز',
    assignmentRate: 'جاهزية التعيين',
    slaCompliance: 'ضمن SLA',
    critical: 'طلبات حرجة',
    statusChart: 'توزيع الحالات',
    cityChart: 'الطلبات حسب المدينة',
    technicianChart: 'حمل الفنيين',
    criticalTitle: 'Critical Orders',
    criticalHint: 'طلبات تحتاج تدخلًا مباشرًا. يعتمد الجدول على SO ID فقط.',
    soId: 'SO ID',
    reason: 'سبب التدخل',
    devices: 'الأجهزة',
    noCritical: 'لا توجد طلبات حرجة ضمن الفلاتر الحالية.',
    unassigned: 'غير معيّن',
    delayed: 'متأخر',
    urgent: 'أولوية عاجلة',
    exceededSla: 'متجاوز SLA',
    unscheduled: 'بلا موعد منسق',
    missingSoId: 'بدون SO ID',
    noData: 'لا توجد بيانات ضمن الفلاتر الحالية.',
  },
  en: {
    eyebrow: 'KPI Analytics',
    title: 'Operations analytics dashboard',
    hint: 'A Power BI-style executive view derived from the current operations data.',
    date: 'Date',
    allDates: 'All loaded dates',
    today: 'Today',
    tomorrow: 'Tomorrow',
    city: 'City',
    technician: 'Technician',
    status: 'Status',
    allCities: 'All cities',
    allTechnicians: 'All technicians',
    allStatuses: 'All statuses',
    reset: 'Clear filters',
    orders: 'Total orders',
    completed: 'Completed',
    completionRate: 'Completion rate',
    assignmentRate: 'Assignment readiness',
    slaCompliance: 'Within SLA',
    critical: 'Critical orders',
    statusChart: 'Status distribution',
    cityChart: 'Orders by city',
    technicianChart: 'Technician load',
    criticalTitle: 'Critical Orders',
    criticalHint: 'Orders requiring direct attention. This table uses SO ID only.',
    soId: 'SO ID',
    reason: 'Attention reason',
    devices: 'Devices',
    noCritical: 'No critical orders match the current filters.',
    unassigned: 'Unassigned',
    delayed: 'Delayed',
    urgent: 'Urgent priority',
    exceededSla: 'Exceeded SLA',
    unscheduled: 'Missing schedule',
    missingSoId: 'Missing SO ID',
    noData: 'No data matches the current filters.',
  },
};

const getTechnicianLabel = (order) =>
  getOrderTechId(order) || getOrderTechCode(order) || getOrderTechShortName(order) || order.technicianName || '';

const isClosedOrder = (order) =>
  [order.status, getOrderExternalStatus(order)].some((status) =>
    ['completed', 'canceled', 'cancelled', 'returned'].includes(String(status || '').trim().toLowerCase())
  );

const getCriticalReasons = (order, t) => {
  const reasons = [];
  const isClosed = isClosedOrder(order);
  if (!isClosed && !order.technicianId) reasons.push(t.unassigned);
  if (['delayed', 'suspended'].includes(String(order.status || '').trim())) reasons.push(t.delayed);
  if (String(order.priority || '').trim() === 'urgent') reasons.push(t.urgent);
  if (getOrderExceedSLA(order) === 'Yes') reasons.push(t.exceededSla);
  if (!String(order.scheduledDate || '').trim() && !isClosed) reasons.push(t.unscheduled);
  if (!getOrderSoId(order)) reasons.push(t.missingSoId);
  return reasons;
};

const aggregate = (items, getLabel) =>
  Array.from(
    items.reduce((result, item) => {
      const label = String(getLabel(item) || '').trim();
      if (label) result.set(label, (result.get(label) || 0) + 1);
      return result;
    }, new Map())
  )
    .map(([name, value]) => ({ name, value }))
    .sort((left, right) => right.value - left.value);

function MetricCard({ icon: Icon, label, value, hint, tone = 'primary' }) {
  return (
    <article className={`ops-bi-kpi-card tone-${tone}`}>
      <div className="ops-bi-kpi-icon"><Icon aria-hidden="true" /></div>
      <span>{label}</span>
      <strong>{value}</strong>
      {hint ? <small>{hint}</small> : null}
    </article>
  );
}

export default function OperationsAnalytics({
  filters,
  filterOptions,
  lang,
  onFilterChange,
  onResetFilters,
  operationalDate,
  orders,
  tomorrowDate,
}) {
  const t = copy[lang] || copy.en;
  const metrics = useMemo(() => {
    const executableOrders = orders.filter((order) => !isClosedOrder(order));
    const completedOrders = orders.filter((order) => String(order.status || '').trim() === 'completed');
    const assignedOrders = executableOrders.filter((order) => order.technicianId);
    const measuredSlaOrders = orders.filter((order) => getOrderWithinSLA(order) || getOrderExceedSLA(order));
    const withinSlaOrders = measuredSlaOrders.filter((order) => getOrderWithinSLA(order) === 'Yes');
    const criticalOrders = orders
      .filter((order) => !isClosedOrder(order))
      .map((order) => ({ order, reasons: getCriticalReasons(order, t) }))
      .filter((item) => item.reasons.length)
      .sort((left, right) => right.reasons.length - left.reasons.length);

    return {
      assignedRate: executableOrders.length ? Math.round((assignedOrders.length / executableOrders.length) * 100) : 100,
      completedCount: completedOrders.length,
      completionRate: orders.length ? Math.round((completedOrders.length / orders.length) * 100) : 0,
      criticalOrders,
      slaRate: measuredSlaOrders.length ? Math.round((withinSlaOrders.length / measuredSlaOrders.length) * 100) : 100,
    };
  }, [orders, t]);
  const statusData = useMemo(
    () => aggregate(orders, (order) => getOrderDisplayStatus(order, lang) || getOrderExternalStatus(order) || order.status),
    [lang, orders]
  );
  const cityData = useMemo(() => aggregate(orders, (order) => order.city).slice(0, 8), [orders]);
  const technicianData = useMemo(() => aggregate(orders, getTechnicianLabel).slice(0, 8), [orders]);

  return (
    <section className="panel ops-bi-dashboard ops-section-panel" id="operations-analytics">
      <div className="ops-bi-header">
        <div>
          <p className="eyebrow">{t.eyebrow}</p>
          <h2>{t.title}</h2>
          <p>{t.hint}</p>
        </div>
        <span className="ops-bi-live"><span /> Live</span>
      </div>

      <OrderBoardFilterBar
        className="ops-bi-filter-bar"
        filters={filters}
        filterOptions={filterOptions}
        lang={lang}
        onFilterChange={onFilterChange}
        onReset={onResetFilters}
        operationalDate={operationalDate}
        tomorrowDate={tomorrowDate}
        title={t.eyebrow}
      />

      <div className="ops-bi-kpi-grid">
        <MetricCard icon={FiBarChart2} label={t.orders} value={orders.length} />
        <MetricCard icon={FiCheckCircle} label={t.completed} value={metrics.completedCount} tone="success" />
        <MetricCard icon={FiClock} label={t.completionRate} value={`${metrics.completionRate}%`} tone="primary" />
        <MetricCard icon={FiUsers} label={t.assignmentRate} value={`${metrics.assignedRate}%`} tone="primary" />
        <MetricCard icon={FiCheckCircle} label={t.slaCompliance} value={`${metrics.slaRate}%`} tone="success" />
        <MetricCard icon={FiAlertTriangle} label={t.critical} value={metrics.criticalOrders.length} tone="danger" />
      </div>

      <div className="ops-bi-chart-grid">
        <article className="ops-bi-visual ops-bi-donut">
          <h3>{t.statusChart}</h3>
          {statusData.length ? (
            <ResponsiveContainer height={260} width="100%">
              <PieChart>
                <Pie data={statusData} dataKey="value" innerRadius={58} outerRadius={90} nameKey="name" paddingAngle={3}>
                  {statusData.map((item, index) => <Cell fill={chartColors[index % chartColors.length]} key={item.name} />)}
                </Pie>
                <Tooltip />
                <Legend />
              </PieChart>
            </ResponsiveContainer>
          ) : <p className="muted">{t.noData}</p>}
        </article>

        <article className="ops-bi-visual">
          <h3>{t.cityChart}</h3>
          {cityData.length ? (
            <ResponsiveContainer height={260} width="100%">
              <BarChart data={cityData}>
                <CartesianGrid stroke="#edf1ef" strokeDasharray="3 3" />
                <XAxis dataKey="name" tick={{ fontSize: 11 }} />
                <YAxis allowDecimals={false} tick={{ fontSize: 11 }} />
                <Tooltip />
                <Bar dataKey="value" fill="#1f6b4f" radius={[6, 6, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          ) : <p className="muted">{t.noData}</p>}
        </article>

        <article className="ops-bi-visual">
          <h3>{t.technicianChart}</h3>
          {technicianData.length ? (
            <ResponsiveContainer height={260} width="100%">
              <BarChart data={technicianData} layout="vertical">
                <CartesianGrid stroke="#edf1ef" strokeDasharray="3 3" />
                <XAxis allowDecimals={false} type="number" tick={{ fontSize: 11 }} />
                <YAxis dataKey="name" type="category" width={72} tick={{ fontSize: 11 }} />
                <Tooltip />
                <Bar dataKey="value" fill="#ad7b3d" radius={[0, 6, 6, 0]} />
              </BarChart>
            </ResponsiveContainer>
          ) : <p className="muted">{t.noData}</p>}
        </article>
      </div>

      <article className="ops-bi-critical">
        <div className="ops-bi-critical-head">
          <div>
            <h3>{t.criticalTitle}</h3>
            <p>{t.criticalHint}</p>
          </div>
          <span className="status-pill status-delayed">{metrics.criticalOrders.length}</span>
        </div>
        {metrics.criticalOrders.length ? (
          <div className="ops-bi-table-wrap">
            <table className="ops-bi-table">
              <thead>
                <tr>
                  <th>{t.soId}</th>
                  <th>{t.city}</th>
                  <th>{t.technician}</th>
                  <th>{t.status}</th>
                  <th>{t.devices}</th>
                  <th>{t.reason}</th>
                </tr>
              </thead>
              <tbody>
                {metrics.criticalOrders.map(({ order, reasons }, index) => {
                  const soId = getOrderSoId(order);
                  return (
                    <tr key={soId || `missing-so-${index}`}>
                      <td>
                        <strong>{soId || '—'}</strong>
                        {soId ? <CopySoIdButton lang={lang} order={order} /> : null}
                      </td>
                      <td>{order.city || '—'}</td>
                      <td>{order.technicianName || t.unassigned}</td>
                      <td><span className={`status-pill status-${order.status}`}>{getOrderDisplayStatus(order, lang)}</span></td>
                      <td>{getOrderDeviceCount(order)}</td>
                      <td><span className="ops-bi-reason">{reasons.join(' · ')}</span></td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        ) : <p className="muted">{t.noCritical}</p>}
      </article>
    </section>
  );
}
