import React, { useEffect, useRef, useState } from 'react';
import toast from 'react-hot-toast';
import { Link, useLocation } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import { useLang } from '../context/LangContext';
import coreRepository from '../repositories/coreRepository';
import { DataTable, EmptyState, ErrorState, KpiTile, ScoreBar, SectionHeader, Skeleton, Sparkline } from '../components/reportsUi';
import { dayCloseText } from '../utils/dayCloseCopy';
import { canUserPrintEndOfDayReports } from '../utils/workspaceAccess';
import { getWorkspaceBasePath } from '../utils/workspaceRoles';
import {
  closedDaysCaption,
  daysPhrase,
  deltaText,
  hasTeamScore,
  heatCell,
  isValidIsoDate,
  periodCopy,
  readPeriodQuery,
  riyadhToday,
  shiftPeriod,
  snapToPeriodStart,
  sparklinePoints,
} from '../utils/performancePeriods';
import { exportPerformancePeriodsWorkbook, periodTitle, printPerformancePeriodsReport } from '../utils/performancePeriodsExport';
import './PerformancePeriodsPage.css';

const COPY = {
  ar: {
    eyebrow: 'تقارير الأداء',
    title: 'الأداء الأسبوعي والشهري',
    subtitle: 'أداء مديري الفرق من لقطات نهاية اليوم المحفوظة فقط، دون إعادة حساب الأيام غير المغلقة.',
    week: 'أسبوع', month: 'شهر', periodType: 'نوع الفترة',
    previousWeek: 'الأسبوع السابق', nextWeek: 'الأسبوع التالي', previousMonth: 'الشهر السابق', nextMonth: 'الشهر التالي',
    current: 'الفترة الحالية', pickDate: 'اختر تاريخًا (يُضبط على بداية فترته)',
    teamScore: 'درجة الفريق', orders: 'الطلبات', completion: 'نسبة الإنجاز', punctuality: 'انضباط إغلاق اليوم', closedDays: 'الأيام المغلقة',
    ranking: 'ترتيب مديري الفرق', rankingHint: (days) => `يُرتَّب المدير بعد ${days} أيام مقيّمة على الأقل.`,
    rank: 'الترتيب', manager: 'مدير الفريق', score: 'الدرجة', delta: 'التغير', trend: 'الأيام', carried: 'المرحّل', lateClosures: 'إغلاق متأخر', awaiting: 'بانتظار سبب', scoredDays: 'أيام مقيّمة', emergency: 'الطارئ المنجز', bestWorst: 'أفضل / أضعف يوم',
    calendar: 'تقويم الأداء', calendarHint: 'اضغط على يوم لفتح تقرير نهاية اليوم لذلك التاريخ.',
    legendGood: '80 فأكثر', legendWatch: '60 – 79.99', legendRisk: 'أقل من 60', legendNone: 'لم يُغلق أو بلا طلبات',
    reasons: 'أسباب الترحيل', customer: 'العميل', operational: 'تشغيلي', noReason: 'بلا سبب', total: 'الإجمالي',
    dayClose: 'انضباط إغلاق اليوم', dayCloseHint: 'يُقيَّم مديرو العمليات فقط؛ الأيام التي أغلقتها الإدارة تُعرض منفصلة.', name: 'الاسم', onTime: 'في الوقت', late: 'متأخر',
    notClosedDays: 'أيام لم تُغلق (تُحسب متأخرة على الفريق)', otherClosedDays: 'أيام أغلقها غير مديري العمليات (لا تُحتسب لأحد)', date: 'التاريخ', status: 'الحالة', closedBy: 'أغلقه',
    otherPolicy: (count) => `${daysPhrase(count, 'ar')} على سياسة التقييم السابقة، معروضة منفصلة ولا تدخل في الحساب`,
    otherPolicyTable: 'أيام سياسة التقييم السابقة', policyVersion: 'السياسة',
    currentPolicyOnly: (version) => `أيام سياسة التقييم الحالية فقط (v${version})`,
    empty: 'لا توجد أيام مغلقة في هذه الفترة. تُحتسب الأيام المغلقة فقط (لقطات نهاية اليوم المحفوظة).',
    loadError: 'تعذر تحميل الأداء.', staleNote: 'فشل التحديث؛ البيانات المعروضة من آخر تحميل ناجح.', loading: 'جارٍ تحميل الأداء...',
    exportPdfAr: 'PDF عربي', exportPdfEn: 'PDF إنجليزي', exportExcel: 'تصدير إكسل', exported: 'تم التصدير.', exportError: 'تعذر التصدير.',
    dailyReport: 'تقرير نهاية اليوم', previousPeriod: 'الفترة السابقة', policy: 'سياسة التقييم',
  },
  en: {
    eyebrow: 'Performance reports',
    title: 'Weekly and monthly performance',
    subtitle: 'Team manager performance from saved end-of-day snapshots only; unclosed days are never recalculated.',
    week: 'Week', month: 'Month', periodType: 'Period type',
    previousWeek: 'Previous week', nextWeek: 'Next week', previousMonth: 'Previous month', nextMonth: 'Next month',
    current: 'Current period', pickDate: 'Pick a date (snaps to its period)',
    teamScore: 'Team score', orders: 'Orders', completion: 'Completion', punctuality: 'Day-close punctuality', closedDays: 'Closed days',
    ranking: 'Team manager ranking', rankingHint: (days) => `A manager is ranked after at least ${days} scored days.`,
    rank: 'Rank', manager: 'Team manager', score: 'Score', delta: 'Change', trend: 'Days', carried: 'Carried', lateClosures: 'Late closures', awaiting: 'Awaiting reason', scoredDays: 'Scored days', emergency: 'Emergencies handled', bestWorst: 'Best / worst day',
    calendar: 'Performance calendar', calendarHint: 'Select a day to open its end-of-day report.',
    legendGood: '80 and above', legendWatch: '60 – 79.99', legendRisk: 'Below 60', legendNone: 'Not closed or no orders',
    reasons: 'Carry-forward reasons', customer: 'Customer', operational: 'Operational', noReason: 'No reason', total: 'Total',
    dayClose: 'Day-close punctuality', dayCloseHint: 'Only operations managers are scored; days closed by an admin are shown apart.', name: 'Name', onTime: 'On time', late: 'Late',
    notClosedDays: 'Days not closed (counted late for the team)', otherClosedDays: 'Days closed by others than operations managers (not scored)', date: 'Date', status: 'Status', closedBy: 'Closed by',
    otherPolicy: (count) => `${daysPhrase(count, 'en')} on the previous scoring policy, shown separately and not included`,
    otherPolicyTable: 'Previous scoring policy days', policyVersion: 'Policy',
    currentPolicyOnly: (version) => `Current-policy days only (v${version})`,
    empty: 'No closed days in this period. Only closed days count (saved end-of-day snapshots).',
    loadError: 'Unable to load performance.', staleNote: 'Refresh failed; showing the last successful load.', loading: 'Loading performance...',
    exportPdfAr: 'Arabic PDF', exportPdfEn: 'English PDF', exportExcel: 'Export Excel', exported: 'Exported.', exportError: 'Unable to export.',
    dailyReport: 'End-of-day report', previousPeriod: 'Previous period', policy: 'Scoring policy',
  },
};

const pct = (value) => (value === null || value === undefined ? '—' : `${value}%`);

function Delta({ delta, direction, lang }) {
  const value = deltaText(delta, direction, lang);
  if (!value.arrow) return <span className="pp-delta">{value.text}</span>;
  return (
    <span className={`pp-delta is-${direction}`}>
      <span aria-hidden="true">{value.arrow} </span>{value.value} <span>{value.text}</span>
    </span>
  );
}

function HeatCalendar({ report, lang, t, dayPath }) {
  const days = report.days || [];
  const managers = report.managers || [];
  const weekday = new Intl.DateTimeFormat(lang === 'ar' ? 'ar-SA-u-nu-latn-ca-gregory' : 'en-GB', { weekday: 'short', timeZone: 'UTC' });
  return (
    <div className="pp-heat-wrap">
      <table className="pp-heat" data-testid="heat-calendar">
        <caption>{t.calendar}</caption>
        <thead>
          <tr>
            <th scope="col">{t.manager}</th>
            {days.map((day) => (
              <th scope="col" key={day.date}>
                <Link to={dayPath(day.date)} aria-label={`${t.dailyReport} ${day.date}`}>
                  {report.period === 'week' ? `${weekday.format(new Date(`${day.date}T00:00:00Z`))} ` : ''}{day.date.slice(8)}
                </Link>
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {managers.map((manager) => (
            <tr key={manager.managerKey}>
              <th scope="row">{manager.managerName}</th>
              {(manager.daily || []).map((point) => {
                const cell = heatCell(point, { lang, policyVersion: report.policyVersion, managerName: manager.managerName });
                return (
                  <td key={point.date} className={`is-${cell.tone}`} data-testid={`heat-${manager.managerKey}-${point.date}`}>
                    <Link to={dayPath(point.date)} aria-label={cell.label} title={cell.label}>{cell.shown}</Link>
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
      <ul className="pp-legend">
        <li><span className="is-good" aria-hidden="true" />{t.legendGood}</li>
        <li><span className="is-watch" aria-hidden="true" />{t.legendWatch}</li>
        <li><span className="is-risk" aria-hidden="true" />{t.legendRisk}</li>
        <li><span className="is-none" aria-hidden="true" />{t.legendNone}</li>
      </ul>
    </div>
  );
}

function CarryReasons({ managers, lang, t }) {
  const max = Math.max(1, ...managers.map((manager) => manager.carried?.total || 0));
  return (
    <>
      <ul className="pp-bars" aria-hidden="true">
        {managers.map((manager) => {
          const carried = manager.carried || {};
          const width = (value) => `${((value || 0) / max) * 100}%`;
          return (
            <li key={manager.managerKey}>
              <span>{manager.managerName}</span>
              <span className="pp-bar">
                <span className="is-customer" style={{ inlineSize: width(carried.customer) }} />
                <span className="is-operational" style={{ inlineSize: width(carried.operational) }} />
                <span className="is-none" style={{ inlineSize: width(carried.noReason) }} />
              </span>
            </li>
          );
        })}
      </ul>
      <DataTable
        caption={t.reasons}
        lang={lang}
        rowKey={(row) => row.managerKey}
        rows={managers}
        columns={[
          { key: 'managerName', label: t.manager, sortable: true },
          { key: 'customer', label: t.customer, numeric: true, sortable: true, sortValue: (row) => row.carried?.customer ?? 0, render: (row) => row.carried?.customer ?? 0 },
          { key: 'operational', label: t.operational, numeric: true, sortable: true, sortValue: (row) => row.carried?.operational ?? 0, render: (row) => row.carried?.operational ?? 0 },
          { key: 'noReason', label: t.noReason, numeric: true, sortable: true, sortValue: (row) => row.carried?.noReason ?? 0, render: (row) => row.carried?.noReason ?? 0 },
          { key: 'total', label: t.total, numeric: true, sortable: true, sortValue: (row) => row.carried?.total ?? 0, render: (row) => row.carried?.total ?? 0 },
        ]}
      />
    </>
  );
}

export default function PerformancePeriodsPage() {
  const { user } = useAuth();
  const { lang, isRTL } = useLang();
  const language = lang === 'en' ? 'en' : 'ar';
  const t = COPY[language];
  const insufficient = periodCopy(language).insufficient;
  const basePath = getWorkspaceBasePath(user?.role);
  const canExport = canUserPrintEndOfDayReports(user);
  const location = useLocation();
  const [query, setQuery] = useState(() => readPeriodQuery(typeof window === 'undefined' ? '' : window.location.search));
  const [report, setReport] = useState(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [reloadVersion, setReloadVersion] = useState(0);
  const [exporting, setExporting] = useState('');
  const tokenRef = useRef(0);
  const loadErrorRef = useRef(t.loadError);
  loadErrorRef.current = t.loadError;

  // Another ?period=&start= navigation to this page while it is open switches the period.
  useEffect(() => {
    if (!location?.search) return;
    const next = readPeriodQuery(location.search);
    setQuery((current) => (current.period === next.period && current.start === next.start ? current : next));
  }, [location?.search]);

  useEffect(() => {
    const token = tokenRef.current + 1;
    tokenRef.current = token;
    const controller = new AbortController();
    setLoading(true);
    coreRepository.operations.getPerformancePeriods({ period: query.period, start: query.start }, { signal: controller.signal, timeout: 30000 })
      .then((next) => {
        if (tokenRef.current !== token) return;
        setReport(next);
        setLoadError('');
      })
      .catch((error) => {
        if (tokenRef.current !== token || controller.signal.aborted) return;
        // The last data stays on screen; the error offers a retry.
        setLoadError(error?.response?.data?.message || error?.message || loadErrorRef.current);
      })
      .finally(() => {
        if (tokenRef.current === token) setLoading(false);
      });
    return () => controller.abort();
  }, [query.period, query.start, reloadVersion]);

  const selectPeriod = (period, start) => {
    const snapped = snapToPeriodStart(period, start);
    if (!snapped) return;
    if (snapped === query.start && period === query.period) {
      setReloadVersion((value) => value + 1);
      return;
    }
    setQuery({ period, start: snapped });
    if (typeof window !== 'undefined') {
      const url = new URL(window.location.href);
      url.searchParams.set('period', period);
      url.searchParams.set('start', snapped);
      window.history.replaceState({}, '', url.toString());
    }
  };

  const dayPath = (date) => `${basePath}/operations-date?date=${encodeURIComponent(date)}`;
  const isWeek = query.period === 'week';

  const runExport = async (format) => {
    if (!report) return;
    try {
      setExporting(format);
      if (format === 'excel') {
        await exportPerformancePeriodsWorkbook(report, { lang: language, filename: `performance-${report.period}-${report.start}-${language}.xlsx` });
      } else {
        const printLang = format === 'pdf-en' ? 'en' : 'ar';
        printPerformancePeriodsReport(report, { lang: printLang, title: periodTitle(report, printLang) });
      }
      toast.success(t.exported);
    } catch (error) {
      toast.error(error?.message || t.exportError);
    } finally {
      setExporting('');
    }
  };

  const controls = (
    <section className="panel" aria-label={t.periodType}>
      <div className="pp-controls">
        <div className="pp-switch" role="group" aria-label={t.periodType}>
          {['week', 'month'].map((period) => (
            <button key={period} type="button" aria-pressed={query.period === period ? 'true' : 'false'} onClick={() => selectPeriod(period, query.start)}>
              {t[period]}
            </button>
          ))}
        </div>
        <button type="button" className="pp-nav" onClick={() => selectPeriod(query.period, shiftPeriod(query.period, query.start, -1))}>
          {isWeek ? t.previousWeek : t.previousMonth}
        </button>
        <button type="button" className="pp-nav" onClick={() => selectPeriod(query.period, riyadhToday())}>{t.current}</button>
        <button type="button" className="pp-nav" onClick={() => selectPeriod(query.period, shiftPeriod(query.period, query.start, 1))}>
          {isWeek ? t.nextWeek : t.nextMonth}
        </button>
        <label className="pp-date">
          {t.pickDate}
          <input type="date" value={query.start} onChange={(event) => { if (isValidIsoDate(event.target.value)) selectPeriod(query.period, event.target.value); }} />
        </label>
        <p className="pp-range" data-testid="period-range">{report && report.start === query.start && report.period === query.period ? `${report.start} → ${report.end}` : query.start}</p>
      </div>
    </section>
  );

  const errorPanel = loadError ? (
    <div className="panel">
      <ErrorState message={loadError} lang={language} onRetry={() => setReloadVersion((value) => value + 1)} />
      {report ? <p className="muted">{t.staleNote}</p> : null}
    </div>
  ) : null;

  const header = (
    <div className="section-heading">
      <p className="eyebrow">{t.eyebrow}</p>
      <h1>{t.title}</h1>
      <p className="section-subtitle">{t.subtitle}</p>
      <p><Link className="btn-light" to={`${basePath}/operations-date`}>{t.dailyReport}</Link></p>
    </div>
  );

  if (!report) {
    return (
      <section className="page-shell reports-ui" dir={isRTL ? 'rtl' : 'ltr'}>
        {header}
        {controls}
        <div className="panel">
          {loading ? <div role="status"><span className="sr-only">{t.loading}</span><Skeleton lines={6} /></div> : errorPanel}
        </div>
      </section>
    );
  }

  const team = report.team || {};
  const dayClose = report.dayClose || { closers: [], days: [] };
  const managers = report.managers || [];
  const otherPolicyDays = report.otherPolicyDays || [];
  // In a period spanning policy versions, orders and completion cover the current-policy days only.
  const policyScopeHint = otherPolicyDays.length && report.policyVersion ? t.currentPolicyOnly(report.policyVersion) : '';
  const otherPolicyRows = otherPolicyDays.flatMap((day) => (day.managers.length ? day.managers : [{ managerKey: '', managerName: '—', score: null }])
    .map((manager) => ({ key: `${day.date}-${manager.managerKey}`, date: day.date, policyVersion: day.policyVersion, managerName: manager.managerName || manager.managerKey, score: manager.score })));

  const rankingColumns = [
    { key: 'rank', label: t.rank, numeric: true, sortable: true, render: (row) => row.rank ?? '—' },
    { key: 'managerName', label: t.manager, sortable: true },
    {
      key: 'score',
      label: t.score,
      sortable: true,
      sortValue: (row) => (row.sufficient ? row.score : null),
      render: (row) => (row.sufficient
        ? <ScoreBar score={row.score} components={row.components || []} lang={language} />
        : <span className="pp-insufficient" data-testid={`insufficient-${row.managerKey}`}>{insufficient}</span>),
    },
    { key: 'delta', label: t.delta, numeric: true, sortable: true, render: (row) => <Delta delta={row.delta} direction={row.deltaDirection} lang={language} /> },
    { key: 'trend', label: t.trend, render: (row) => <Sparkline points={sparklinePoints(row)} lang={language} /> },
    { key: 'orders', label: t.orders, numeric: true, sortable: true },
    { key: 'completionRate', label: t.completion, numeric: true, sortable: true, render: (row) => pct(row.completionRate) },
    { key: 'carried', label: t.carried, numeric: true, sortable: true, sortValue: (row) => row.carried?.total ?? 0, render: (row) => row.carried?.total ?? 0 },
    { key: 'lateClosures', label: t.lateClosures, numeric: true, sortable: true },
    { key: 'awaitingReason', label: t.awaiting, numeric: true, sortable: true },
    { key: 'emergency', label: t.emergency, numeric: true, sortable: true, sortValue: (row) => row.emergency?.rate ?? null, render: (row) => pct(row.emergency?.rate) },
    { key: 'bestWorst', label: t.bestWorst, render: (row) => (row.bestDay ? `${row.bestDay.score} (${row.bestDay.date.slice(5)}) / ${row.worstDay.score} (${row.worstDay.date.slice(5)})` : '—') },
    { key: 'scoredDays', label: t.scoredDays, numeric: true, sortable: true },
  ];

  return (
    <section className="page-shell reports-ui" dir={isRTL ? 'rtl' : 'ltr'} aria-busy={loading ? 'true' : 'false'}>
      {header}
      {controls}
      {errorPanel}

      {canExport ? (
        <div className="helper-actions">
          <button className="btn-secondary" type="button" disabled={Boolean(exporting)} onClick={() => runExport('pdf-ar')}>{exporting === 'pdf-ar' ? '...' : t.exportPdfAr}</button>
          <button className="btn-secondary" type="button" disabled={Boolean(exporting)} onClick={() => runExport('pdf-en')}>{exporting === 'pdf-en' ? '...' : t.exportPdfEn}</button>
          <button className="btn-secondary" type="button" disabled={Boolean(exporting)} onClick={() => runExport('excel')}>{exporting === 'excel' ? '...' : t.exportExcel}</button>
        </div>
      ) : null}

      <div className="pp-kpis">
        <KpiTile
          label={t.teamScore}
          value={hasTeamScore(team) ? team.score : insufficient}
          hint={(
            <>
              <Delta delta={team.delta} direction={team.deltaDirection} lang={language} />
              <span className="pp-caption" data-testid="team-score-caption">
                {' · '}{closedDaysCaption(team.scoredDays || 0, language)}{report.policyVersion ? ` · ${t.policy} v${report.policyVersion}` : ''}
              </span>
            </>
          )}
          testId="kpi-team-score"
        />
        <KpiTile label={t.orders} value={team.orders ?? 0} hint={policyScopeHint} testId="kpi-orders" />
        <KpiTile label={t.completion} value={pct(team.completionRate)} hint={policyScopeHint} testId="kpi-completion" />
        <KpiTile label={t.punctuality} value={pct(dayClose.teamScore)} hint={`${t.onTime} ${dayClose.onTimeDays || 0} · ${t.late} ${dayClose.lateDays || 0}`} testId="kpi-punctuality" />
        <KpiTile label={t.closedDays} value={`${team.closedDays ?? 0}/${team.totalDays ?? (report.days || []).length}`} testId="kpi-closed-days" />
      </div>

      {otherPolicyDays.length ? (
        <p className="pp-note" role="note" data-testid="other-policy-note">
          {t.otherPolicy(otherPolicyDays.length)}: {otherPolicyDays.map((day) => `${day.date} (v${day.policyVersion})`).join(language === 'ar' ? '، ' : ', ')}
        </p>
      ) : null}
      {otherPolicyRows.length ? (
        <section className="pp-section" data-testid="other-policy-table">
          <DataTable
            caption={t.otherPolicyTable}
            lang={language}
            rowKey={(row) => row.key}
            rows={otherPolicyRows}
            columns={[
              { key: 'date', label: t.date, sortable: true },
              { key: 'policyVersion', label: t.policyVersion, render: (row) => `v${row.policyVersion}` },
              { key: 'managerName', label: t.manager, sortable: true },
              { key: 'score', label: t.score, numeric: true, sortable: true, render: (row) => row.score ?? '—' },
            ]}
          />
        </section>
      ) : null}

      {managers.length ? (
        <>
          <section className="pp-section" aria-labelledby="pp-ranking">
            <SectionHeader id="pp-ranking" title={t.ranking} subtitle={t.rankingHint(report.minScoredDays || (isWeek ? 3 : 10))} />
            <DataTable caption={t.ranking} columns={rankingColumns} rows={managers} rowKey={(row) => row.managerKey} lang={language} />
          </section>

          <section className="pp-section" aria-labelledby="pp-calendar">
            <SectionHeader id="pp-calendar" title={t.calendar} subtitle={t.calendarHint} />
            <HeatCalendar report={report} lang={language} t={t} dayPath={dayPath} />
          </section>

          <section className="pp-section" aria-labelledby="pp-reasons">
            <SectionHeader id="pp-reasons" title={t.reasons} />
            <CarryReasons managers={managers} lang={language} t={t} />
          </section>
        </>
      ) : (
        <EmptyState message={t.empty} />
      )}

      <section className="pp-section" aria-labelledby="pp-day-close">
        <SectionHeader id="pp-day-close" title={t.dayClose} subtitle={t.dayCloseHint} />
        <DataTable
          caption={t.dayClose}
          lang={language}
          rowKey={(row) => String(row.userId ?? row.name)}
          rows={dayClose.closers || []}
          columns={[
            { key: 'name', label: t.name, sortable: true },
            { key: 'onTime', label: t.onTime, numeric: true, sortable: true },
            { key: 'late', label: t.late, numeric: true, sortable: true },
            { key: 'score', label: t.score, numeric: true, sortable: true, render: (row) => pct(row.score) },
          ]}
        />
        <p className="muted">{t.notClosedDays}: {dayClose.notClosedDays || 0}</p>
        <p className="muted">{t.otherClosedDays}: {dayClose.otherClosedDays || 0}</p>
        <DataTable
          caption={t.date}
          lang={language}
          rowKey={(row) => row.date}
          rows={dayClose.days || []}
          columns={[
            { key: 'date', label: t.date, render: (row) => <Link to={dayPath(row.date)}>{row.date}</Link> },
            { key: 'status', label: t.status, render: (row) => dayCloseText(row, language, row.date) },
            { key: 'closedBy', label: t.closedBy, render: (row) => row.closedBy?.name || '—' },
          ]}
        />
      </section>
    </section>
  );
}
