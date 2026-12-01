import React from 'react';
import { DataTable } from '../reportsUi';
import { DAY_CLOSE_TONE, dayCloseText } from '../../utils/dayCloseCopy';

const ICON = {
  ok: 'M4 8.5l2.5 2.5L12 5.5',
  watch: 'M8 4v5M8 11.5v.5',
  risk: 'M5 5l6 6M11 5l-6 6',
  neutral: 'M4.5 8h7',
};

// "إغلاق اليوم" badge: icon + text + color, never color alone.
export function DayCloseBadge({ dayClose, error = false, operationalDate = '', lang = 'ar' }) {
  const ar = lang === 'ar';
  const status = error || !dayClose ? 'unavailable' : dayClose.status;
  const tone = DAY_CLOSE_TONE[status] || 'neutral';
  const by = dayClose?.closedBy?.name;
  return (
    <span className="r-day-close" data-status={status}>
      <span className="r-day-close__label">{ar ? 'إغلاق اليوم' : 'Day close'}</span>
      <span className={`r-badge r-badge--${tone}`}>
        <svg aria-hidden="true" viewBox="0 0 16 16" width="14" height="14"><path d={ICON[tone]} fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" /></svg>
        {dayCloseText(error ? null : dayClose, lang, operationalDate)}
      </span>
      {by && ['on_time', 'late'].includes(status) ? <span className="r-day-close__by">{ar ? `بواسطة ${by}` : `by ${by}`}</span> : null}
    </span>
  );
}

// "انضباط إغلاق اليوم": operations managers' seven-day on-time share. Separate from manager scores.
export function ClosePunctualityCard({ punctuality, error = false, lang = 'ar' }) {
  const ar = lang === 'ar';
  const title = ar ? 'انضباط إغلاق اليوم' : 'Day-close punctuality';
  if (error || !punctuality) {
    return (
      <section className="r-punctuality" aria-label={title}>
        <h3>{title}</h3>
        <p className="r-punctuality__note">{ar ? 'تعذر تحميل انضباط الإغلاق.' : 'Unable to load day-close punctuality.'}</p>
      </section>
    );
  }
  const closers = punctuality.closers || [];
  return (
    <section className="r-punctuality" aria-label={title}>
      <h3>{title}</h3>
      <p className="r-punctuality__note">
        {ar
          ? `آخر ٧ أيام (${punctuality.fromDate} – ${punctuality.toDate})، في الوقت = قبل ${punctuality.deadline || '22:00'} بتوقيت الرياض. يُقاس مديرو العمليات فقط، ولا يدخل في درجات مديري الفرق.`
          : `Last 7 days (${punctuality.fromDate} – ${punctuality.toDate}); on time = before ${punctuality.deadline || '22:00'} Riyadh. Operations managers only; not part of team manager scores.`}
      </p>
      {closers.length ? (
        <DataTable
          caption={ar ? 'مديرو العمليات' : 'Operations managers'}
          rows={closers}
          lang={lang}
          rowKey={(row) => String(row.userId ?? row.name)}
          columns={[
            { key: 'name', sortable: true, label: ar ? 'الاسم' : 'Name' },
            { key: 'onTime', sortable: true, label: ar ? 'في الوقت' : 'On time', numeric: true },
            { key: 'late', sortable: true, label: ar ? 'متأخر' : 'Late', numeric: true },
            { key: 'score', sortable: true, label: ar ? 'الدرجة' : 'Score', numeric: true },
          ]}
        />
      ) : <p className="r-punctuality__note">{ar ? 'لم يُغلق أي يوم في هذه الفترة.' : 'No day was closed in this period.'}</p>}
      <p className="r-punctuality__team">
        {ar ? 'أيام لم تُغلق (تُحسب متأخرة على الفريق)' : 'Days not closed (counted late for the team)'}: <strong>{Number(punctuality.notClosedDays || 0)}</strong>
      </p>
      {Number(punctuality.otherClosedDays || 0) ? (
        <p className="r-punctuality__team">
          {ar ? 'أيام أغلقها غير مديري العمليات (لا تُحتسب لأحد)' : 'Days closed by others than operations managers (not scored)'}: <strong>{Number(punctuality.otherClosedDays)}</strong>
        </p>
      ) : null}
    </section>
  );
}
