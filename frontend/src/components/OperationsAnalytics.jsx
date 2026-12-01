import React from 'react';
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
import { FiAlertTriangle, FiBarChart2, FiCheckCircle, FiTruck, FiUsers } from 'react-icons/fi';

// Visual tokens (styles/tokens.css); SVG fill/stroke attributes resolve var() like CSS.
const chartColors = ['var(--brand-700)', 'var(--info-fg)', 'var(--warn-fg)', 'var(--bad-fg)', 'var(--n-600)', 'var(--n-400)'];

const copy = {
  ar: {
    areas: 'الطلبات حسب المنطقة', canceled: 'ملغي', completed: 'مكتمل', critical: 'طلبات حرجة',
    hint: 'قراءة مجمعة من قاعدة البيانات دون تحميل الطلبات الخام.', noData: 'لا توجد بيانات ضمن النطاق الحالي.',
    orders: 'إجمالي الطلبات', status: 'توزيع الحالات', technicians: 'حمل الفنيين', title: 'التحليلات التشغيلية',
    unassigned: 'غير معيّن', devices: 'إجمالي الأجهزة',
  },
  en: {
    areas: 'Orders by area', canceled: 'Canceled', completed: 'Completed', critical: 'Critical orders',
    hint: 'Database aggregates without loading raw orders.', noData: 'No data in the current range.',
    orders: 'Total orders', status: 'Status distribution', technicians: 'Technician load', title: 'Operations analytics',
    unassigned: 'Unassigned', devices: 'Total devices',
  },
};

const countOf = (row) => Number(row?.count ?? row?.value ?? row?.total ?? 0);
const labelOf = (row, keys) => keys.map((key) => row?.[key]).find((value) => String(value || '').trim()) || '—';

function MetricCard({ icon: Icon, label, onClick, tone = 'primary', value }) {
  const content = (
    <>
      <div className="ops-bi-kpi-icon"><Icon aria-hidden="true" /></div>
      <span>{label}</span>
      <strong>{Number(value || 0)}</strong>
    </>
  );
  return onClick ? (
    <button className={`ops-bi-kpi-card tone-${tone}`} type="button" onClick={onClick}>{content}</button>
  ) : <article className={`ops-bi-kpi-card tone-${tone}`}>{content}</article>;
}

function AggregateCharts({ analytics, t }) {
  const statusData = (analytics?.byStatus || []).map((row) => ({
    name: labelOf(row, ['label', 'status', 'name']),
    value: countOf(row),
  }));
  const areaData = (analytics?.byArea || []).map((row) => ({
    name: labelOf(row, ['area', 'city', 'name']),
    value: countOf(row),
  }));
  const technicianData = (analytics?.byTechnician || []).map((row) => ({
    name: labelOf(row, ['technicianName', 'name', 'technicianId']),
    value: countOf(row),
  }));

  return (
    <div className="ops-bi-chart-grid">
      <article className="ops-bi-visual ops-bi-donut">
        <h3>{t.status}</h3>
        {statusData.length ? (
          <ResponsiveContainer height={260} width="100%">
            <PieChart>
              <Pie data={statusData} dataKey="value" innerRadius={58} nameKey="name" outerRadius={90} paddingAngle={3}>
                {statusData.map((item, index) => <Cell fill={chartColors[index % chartColors.length]} key={item.name} />)}
              </Pie>
              <Tooltip /><Legend />
            </PieChart>
          </ResponsiveContainer>
        ) : <p className="muted">{t.noData}</p>}
      </article>
      {[
        { data: areaData, title: t.areas },
        { data: technicianData, title: t.technicians },
      ].map(({ data, title }) => (
        <article className="ops-bi-visual" key={title}>
          <h3>{title}</h3>
          {data.length ? (
            <ResponsiveContainer height={260} width="100%">
              <BarChart data={data} layout={title === t.technicians ? 'vertical' : 'horizontal'}>
                <CartesianGrid stroke="var(--line-subtle)" strokeDasharray="3 3" />
                {title === t.technicians
                  ? <><XAxis allowDecimals={false} type="number" /><YAxis dataKey="name" type="category" width={96} /></>
                  : <><XAxis dataKey="name" /><YAxis allowDecimals={false} /></>}
                <Tooltip /><Bar dataKey="value" fill="var(--brand-700)" radius={[6, 6, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          ) : <p className="muted">{t.noData}</p>}
        </article>
      ))}
    </div>
  );
}

export default function OperationsAnalytics({ analytics, chartsOnly = false, lang = 'en', loading = false, onCriticalSelect }) {
  const t = copy[lang] || copy.en;
  if (chartsOnly) return <AggregateCharts analytics={analytics} t={t} />;
  const totals = analytics?.totals || {};
  return (
    <section className="panel ops-bi-dashboard ops-section-panel" id="operations-analytics">
      <div className="ops-bi-header">
        <div><h2>{t.title}</h2><p>{t.hint}</p></div>
        {loading ? <span className="ops-bi-live">…</span> : null}
      </div>
      <div className="ops-bi-kpi-grid">
        <MetricCard icon={FiBarChart2} label={t.orders} value={totals.orders} />
        <MetricCard icon={FiTruck} label={t.devices} value={totals.devices} />
        <MetricCard icon={FiCheckCircle} label={t.completed} tone="success" value={totals.completed} />
        <MetricCard icon={FiUsers} label={t.unassigned} value={totals.unassigned} />
        <MetricCard icon={FiCheckCircle} label={t.canceled} value={totals.canceled} />
        <MetricCard icon={FiAlertTriangle} label={t.critical} onClick={onCriticalSelect} tone="danger" value={totals.slaRisk} />
      </div>
    </section>
  );
}
