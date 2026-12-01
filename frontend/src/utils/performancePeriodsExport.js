// PDF (print) and Excel exports of the weekly and monthly performance view, following the
// end-of-day export utilities (endOfDayPrintReport.js, endOfDayWorkbook.js). Every value that
// reaches HTML is escaped.
import { componentName, dayCloseText } from './dayCloseCopy';
import { addEndOfDayWorkbookFilters } from './endOfDayWorkbook';
import { deltaText, hasTeamScore, heatCell, periodCopy } from './performancePeriods';

const escapeHtml = (value) => String(value ?? '').replace(/[&<>"']/g, (character) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#039;' }[character]));

const LABELS = {
  ar: {
    title: 'الأداء الأسبوعي والشهري', week: 'أسبوع', month: 'شهر', period: 'الفترة', policy: 'سياسة التقييم', summary: 'ملخص الفريق', metric: 'المؤشر', value: 'القيمة',
    teamScore: 'درجة الفريق', delta: 'التغير عن الفترة السابقة', orders: 'الطلبات', completion: 'نسبة الإنجاز', punctuality: 'انضباط إغلاق اليوم', closedDays: 'الأيام المغلقة',
    ranking: 'ترتيب مديري الفرق', rank: 'الترتيب', manager: 'مدير الفريق', score: 'الدرجة', scoredDays: 'أيام مقيّمة', carried: 'المرحّل', lateClosures: 'إغلاق متأخر', awaiting: 'بانتظار سبب',
    emergency: 'الطارئ المنجز', best: 'أفضل يوم', worst: 'أضعف يوم', components: 'مكونات القياس', component: 'المكوّن', weight: 'الوزن',
    calendar: 'تقويم الأداء', date: 'التاريخ', reasons: 'أسباب الترحيل', customer: 'العميل', operational: 'تشغيلي', noReason: 'بلا سبب', total: 'الإجمالي',
    dayClose: 'إغلاق اليوم', name: 'الاسم', onTime: 'في الوقت', late: 'متأخر', notClosedDays: 'أيام لم تُغلق (تُحسب متأخرة على الفريق)', otherClosedDays: 'أيام أغلقها غير مديري العمليات (لا تُحتسب لأحد)',
    otherPolicy: 'أيام على سياسة التقييم السابقة (معروضة منفصلة)', status: 'الحالة', onlyClosed: 'تُحتسب الأيام المغلقة فقط (لقطات نهاية اليوم المحفوظة).',
  },
  en: {
    title: 'Weekly and monthly performance', week: 'Week', month: 'Month', period: 'Period', policy: 'Scoring policy', summary: 'Team summary', metric: 'Metric', value: 'Value',
    teamScore: 'Team score', delta: 'Change vs previous period', orders: 'Orders', completion: 'Completion', punctuality: 'Day-close punctuality', closedDays: 'Closed days',
    ranking: 'Team manager ranking', rank: 'Rank', manager: 'Team manager', score: 'Score', scoredDays: 'Scored days', carried: 'Carried forward', lateClosures: 'Late closures', awaiting: 'Awaiting reason',
    emergency: 'Emergencies handled', best: 'Best day', worst: 'Worst day', components: 'Measurement components', component: 'Component', weight: 'Weight',
    calendar: 'Performance calendar', date: 'Date', reasons: 'Carry-forward reasons', customer: 'Customer', operational: 'Operational', noReason: 'No reason', total: 'Total',
    dayClose: 'Day close', name: 'Name', onTime: 'On time', late: 'Late', notClosedDays: 'Days not closed (counted late for the team)', otherClosedDays: 'Days closed by others than operations managers (not scored)',
    otherPolicy: 'Days on the previous scoring policy (shown separately)', status: 'Status', onlyClosed: 'Only closed days count (saved end-of-day snapshots).',
  },
};

const language = (lang) => (lang === 'en' ? 'en' : 'ar');
const pct = (value) => (value === null || value === undefined ? '-' : `${value}%`);
const scoreOrInsufficient = (manager, lang) => (manager.sufficient ? manager.score ?? '-' : periodCopy(lang).insufficient);
const dayText = (day) => (day ? `${day.date} (${day.score})` : '-');

export function periodTitle(report = {}, lang = 'ar') {
  const t = LABELS[language(lang)];
  return `${t.title} - ${t[report.period] || ''} ${report.start || ''} → ${report.end || ''}`;
}

function rows(items, render, columns) {
  if (!items.length) return `<tr><td colspan="${columns}">-</td></tr>`;
  return items.map(render).join('');
}

export function buildPerformancePeriodsPrintHtml(report = {}, { lang = 'ar', title = '' } = {}) {
  const lng = language(lang);
  const t = LABELS[lng];
  const team = report.team || {};
  const managers = report.managers || [];
  const dayClose = report.dayClose || { closers: [], days: [] };
  const teamDelta = deltaText(team.delta, team.deltaDirection, lng);
  const heading = title || periodTitle(report, lng);
  const calendarHead = (report.days || []).map((day) => `<th>${escapeHtml(day.date.slice(5))}</th>`).join('');
  const calendarRows = managers.map((manager) => `<tr><td>${escapeHtml(manager.managerName)}</td>${(manager.daily || []).map((point) => {
    const cell = heatCell(point, { lang: lng, policyVersion: report.policyVersion });
    return `<td class="heat heat--${cell.tone}" title="${escapeHtml(cell.label)}">${escapeHtml(cell.status ? cell.status : cell.shown)}</td>`;
  }).join('')}</tr>`).join('');
  return `<!doctype html><html lang="${lng}" dir="${lng === 'ar' ? 'rtl' : 'ltr'}"><head><meta charset="utf-8"><title>${escapeHtml(heading)}</title><style>
  @page{size:A4 landscape;margin:12mm}*{box-sizing:border-box}body{font-family:"Tajawal","Noto Sans Arabic","DejaVu Sans",Arial,sans-serif;color:#17251f;background:#ffffff;margin:0;font-size:10pt;line-height:1.45}h1,h2{font-family:"IBM Plex Sans Arabic","Tajawal","Noto Sans Arabic","DejaVu Sans",Arial,sans-serif;color:#17251f}header{border-bottom:3px solid #1f5f8b;padding-bottom:8px;margin-bottom:12px}h1{font-size:19pt;margin:0}h2{font-size:14pt;margin:16px 0 6px}.meta{color:#4f5f58}table{width:100%;border-collapse:collapse;margin:6px 0 12px;font-variant-numeric:tabular-nums}th,td{border:1px solid #d6dfdb;padding:4px;vertical-align:top;overflow-wrap:anywhere}th{background:#e9efec;color:#36463f}tr{break-inside:avoid}.heat{text-align:center}.heat--good{background:#e4f4ea;color:#146c43;font-weight:600}.heat--watch{background:#fff1d6;color:#8a5300;font-weight:600}.heat--risk{background:#fde8e6;color:#b42318;font-weight:600}.heat--none{background:#e9efec;color:#4f5f58}.note{color:#4f5f58}</style></head><body>
  <header><h1>${escapeHtml(heading)}</h1><div class="meta">${escapeHtml(t.period)}: ${escapeHtml(report.start)} → ${escapeHtml(report.end)} | ${escapeHtml(t.policy)} v${Number(report.policyVersion || 0)}</div><p class="note">${escapeHtml(t.onlyClosed)}</p></header>
  <main><h2>${escapeHtml(t.summary)}</h2><table><tbody>
  <tr><th>${escapeHtml(t.teamScore)}</th><td>${escapeHtml(hasTeamScore(team) ? team.score : periodCopy(lng).insufficient)}</td></tr>
  <tr><th>${escapeHtml(t.delta)}</th><td>${escapeHtml(`${teamDelta.arrow} ${teamDelta.value} ${teamDelta.text}`.trim())}</td></tr>
  <tr><th>${escapeHtml(t.orders)}</th><td>${Number(team.orders || 0)}</td></tr>
  <tr><th>${escapeHtml(t.completion)}</th><td>${escapeHtml(pct(team.completionRate))}</td></tr>
  <tr><th>${escapeHtml(t.punctuality)}</th><td>${escapeHtml(pct(dayClose.teamScore))}</td></tr>
  <tr><th>${escapeHtml(t.closedDays)}</th><td>${Number(team.closedDays || 0)} / ${Number(team.totalDays || 0)}</td></tr>
  </tbody></table>
  ${(report.otherPolicyDays || []).length ? `<p class="note">${escapeHtml(t.otherPolicy)}: ${report.otherPolicyDays.map((day) => `${escapeHtml(day.date)} (v${Number(day.policyVersion || 0)})`).join('، ')}</p>` : ''}
  <h2>${escapeHtml(t.ranking)}</h2><table><thead><tr><th>${escapeHtml(t.rank)}</th><th>${escapeHtml(t.manager)}</th><th>${escapeHtml(t.score)}</th><th>${escapeHtml(t.delta)}</th><th>${escapeHtml(t.orders)}</th><th>${escapeHtml(t.completion)}</th><th>${escapeHtml(t.carried)}</th><th>${escapeHtml(t.lateClosures)}</th><th>${escapeHtml(t.awaiting)}</th><th>${escapeHtml(t.emergency)}</th><th>${escapeHtml(t.best)}</th><th>${escapeHtml(t.worst)}</th><th>${escapeHtml(t.scoredDays)}</th></tr></thead><tbody>
  ${rows(managers, (manager) => {
    const delta = deltaText(manager.delta, manager.deltaDirection, lng);
    return `<tr><td>${manager.rank ?? '-'}</td><td>${escapeHtml(manager.managerName)}</td><td>${escapeHtml(scoreOrInsufficient(manager, lng))}</td><td>${escapeHtml(`${delta.arrow} ${delta.value} ${delta.text}`.trim())}</td><td>${Number(manager.orders || 0)}</td><td>${escapeHtml(pct(manager.completionRate))}</td><td>${Number(manager.carried?.total || 0)}</td><td>${Number(manager.lateClosures || 0)}</td><td>${Number(manager.awaitingReason || 0)}</td><td>${escapeHtml(pct(manager.emergency?.rate))}</td><td>${escapeHtml(dayText(manager.bestDay))}</td><td>${escapeHtml(dayText(manager.worstDay))}</td><td>${Number(manager.scoredDays || 0)}</td></tr>`;
  }, 13)}</tbody></table>
  <h2>${escapeHtml(t.components)}</h2><table><thead><tr><th>${escapeHtml(t.manager)}</th><th>${escapeHtml(t.component)}</th><th>${escapeHtml(t.score)}</th><th>N / D</th><th>${escapeHtml(t.weight)}</th></tr></thead><tbody>
  ${rows(managers.flatMap((manager) => (manager.components || []).map((component) => ({ manager, component }))), ({ manager, component }) => `<tr><td>${escapeHtml(manager.managerName)}</td><td>${escapeHtml(componentName(component.key, lng))}</td><td>${component.score ?? '-'}</td><td>${Number(component.numerator || 0)}/${Number(component.denominator || 0)}</td><td>${Number(component.appliedWeight || 0)}%</td></tr>`, 5)}</tbody></table>
  <h2>${escapeHtml(t.calendar)}</h2><table><thead><tr><th>${escapeHtml(t.manager)}</th>${calendarHead}</tr></thead><tbody>${calendarRows || `<tr><td colspan="${(report.days || []).length + 1}">-</td></tr>`}</tbody></table>
  <h2>${escapeHtml(t.reasons)}</h2><table><thead><tr><th>${escapeHtml(t.manager)}</th><th>${escapeHtml(t.customer)}</th><th>${escapeHtml(t.operational)}</th><th>${escapeHtml(t.noReason)}</th><th>${escapeHtml(t.total)}</th></tr></thead><tbody>
  ${rows(managers, (manager) => `<tr><td>${escapeHtml(manager.managerName)}</td><td>${Number(manager.carried?.customer || 0)}</td><td>${Number(manager.carried?.operational || 0)}</td><td>${Number(manager.carried?.noReason || 0)}</td><td>${Number(manager.carried?.total || 0)}</td></tr>`, 5)}</tbody></table>
  <h2>${escapeHtml(t.punctuality)}</h2><table><thead><tr><th>${escapeHtml(t.name)}</th><th>${escapeHtml(t.onTime)}</th><th>${escapeHtml(t.late)}</th><th>${escapeHtml(t.score)}</th></tr></thead><tbody>
  ${rows(dayClose.closers || [], (closer) => `<tr><td>${escapeHtml(closer.name)}</td><td>${Number(closer.onTime || 0)}</td><td>${Number(closer.late || 0)}</td><td>${Number(closer.score || 0)}</td></tr>`, 4)}</tbody></table>
  <p>${escapeHtml(t.notClosedDays)}: ${Number(dayClose.notClosedDays || 0)}</p><p>${escapeHtml(t.otherClosedDays)}: ${Number(dayClose.otherClosedDays || 0)}</p>
  <table><thead><tr><th>${escapeHtml(t.date)}</th><th>${escapeHtml(t.dayClose)}</th><th>${escapeHtml(t.name)}</th></tr></thead><tbody>
  ${rows(dayClose.days || [], (day) => `<tr><td>${escapeHtml(day.date)}</td><td>${escapeHtml(dayCloseText(day, lng, day.date))}</td><td>${escapeHtml(day.closedBy?.name || '')}</td></tr>`, 3)}</tbody></table>
  </main></body></html>`;
}

export function printPerformancePeriodsReport(report, options = {}) {
  const popup = window.open('', '_blank');
  if (!popup) throw new Error('Unable to open the printable report window.');
  popup.opener = null;
  popup.document.open();
  popup.document.write(buildPerformancePeriodsPrintHtml(report, options));
  popup.document.close();
  popup.addEventListener('load', () => { popup.focus(); popup.print(); }, { once: true });
}

const cell = (value, extra = {}) => ({ value: value ?? '', ...extra });
const header = (values) => values.map((value) => cell(value, { fontWeight: 'bold', backgroundColor: '#E9EFEC' }));
const row = (values) => values.map((value) => cell(value));
const numberOrBlank = (value) => (value === null || value === undefined ? '' : Number(value));

export function buildPerformancePeriodsWorkbook(report = {}, { lang = 'ar' } = {}) {
  const lng = language(lang);
  const t = LABELS[lng];
  const team = report.team || {};
  const managers = report.managers || [];
  const dayClose = report.dayClose || { closers: [], days: [] };
  const teamDelta = deltaText(team.delta, team.deltaDirection, lng);
  return [
    { sheet: t.summary, columns: [{ width: 32 }, { width: 24 }], stickyRowsCount: 1, data: [
      header([t.metric, t.value]),
      row([t.period, `${report.start} → ${report.end}`]),
      row([t.policy, numberOrBlank(report.policyVersion)]),
      row([t.teamScore, hasTeamScore(team) ? numberOrBlank(team.score) : periodCopy(lng).insufficient]),
      row([t.delta, `${teamDelta.arrow} ${teamDelta.value} ${teamDelta.text}`.trim()]),
      row([t.orders, Number(team.orders || 0)]),
      row([t.completion, numberOrBlank(team.completionRate)]),
      row([t.punctuality, numberOrBlank(dayClose.teamScore)]),
      row([t.closedDays, `${Number(team.closedDays || 0)} / ${Number(team.totalDays || 0)}`]),
      ...(report.otherPolicyDays || []).map((day) => row([t.otherPolicy, `${day.date} (v${day.policyVersion})`])),
    ] },
    { sheet: t.ranking, columns: [{ width: 8 }, { width: 26 }, { width: 18 }, { width: 22 }, { width: 10 }, { width: 12 }, { width: 12 }, { width: 12 }, { width: 12 }, { width: 14 }, { width: 18 }, { width: 18 }, { width: 12 }], stickyRowsCount: 1, data: [
      header([t.rank, t.manager, t.score, t.delta, t.orders, t.completion, t.carried, t.lateClosures, t.awaiting, t.emergency, t.best, t.worst, t.scoredDays]),
      ...managers.map((manager) => {
        const delta = deltaText(manager.delta, manager.deltaDirection, lng);
        return row([numberOrBlank(manager.rank), manager.managerName, manager.sufficient ? numberOrBlank(manager.score) : periodCopy(lng).insufficient, `${delta.arrow} ${delta.value} ${delta.text}`.trim(), Number(manager.orders || 0), numberOrBlank(manager.completionRate), Number(manager.carried?.total || 0), Number(manager.lateClosures || 0), Number(manager.awaitingReason || 0), numberOrBlank(manager.emergency?.rate), dayText(manager.bestDay), dayText(manager.worstDay), Number(manager.scoredDays || 0)]);
      }),
    ] },
    { sheet: t.components, columns: [{ width: 26 }, { width: 24 }, { width: 10 }, { width: 12 }, { width: 12 }, { width: 10 }], stickyRowsCount: 1, data: [
      header([t.manager, t.component, t.score, 'N', 'D', t.weight]),
      ...managers.flatMap((manager) => (manager.components || []).map((component) => row([manager.managerName, componentName(component.key, lng), numberOrBlank(component.score), Number(component.numerator || 0), Number(component.denominator || 0), Number(component.appliedWeight || 0)]))),
    ] },
    { sheet: t.calendar, columns: [{ width: 26 }, ...(report.days || []).map(() => ({ width: 11 }))], stickyRowsCount: 1, data: [
      header([t.manager, ...(report.days || []).map((day) => day.date)]),
      ...managers.map((manager) => row([manager.managerName, ...(manager.daily || []).map((point) => {
        const heat = heatCell(point, { lang: lng, policyVersion: report.policyVersion });
        return heat.status ? heat.status : Number(point.score);
      })])),
    ] },
    { sheet: t.reasons, columns: [{ width: 26 }, { width: 12 }, { width: 12 }, { width: 12 }, { width: 12 }], stickyRowsCount: 1, data: [
      header([t.manager, t.customer, t.operational, t.noReason, t.total]),
      ...managers.map((manager) => row([manager.managerName, Number(manager.carried?.customer || 0), Number(manager.carried?.operational || 0), Number(manager.carried?.noReason || 0), Number(manager.carried?.total || 0)])),
    ] },
    { sheet: t.punctuality, columns: [{ width: 28 }, { width: 12 }, { width: 12 }, { width: 12 }], stickyRowsCount: 1, data: [
      header([t.name, t.onTime, t.late, t.score]),
      ...(dayClose.closers || []).map((closer) => row([closer.name, Number(closer.onTime || 0), Number(closer.late || 0), Number(closer.score || 0)])),
      row([t.notClosedDays, Number(dayClose.notClosedDays || 0), '', '']),
      row([t.otherClosedDays, Number(dayClose.otherClosedDays || 0), '', '']),
    ] },
  ];
}

export async function exportPerformancePeriodsWorkbook(report, { lang = 'ar', filename = '' } = {}) {
  const module = await import('write-excel-file/browser');
  const writeExcelFile = module.default || module;
  const workbook = buildPerformancePeriodsWorkbook(report, { lang });
  const blob = await writeExcelFile(workbook).toBlob();
  const filtered = await addEndOfDayWorkbookFilters(await blob.arrayBuffer(), workbook);
  const url = URL.createObjectURL(new Blob([filtered], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = filename || `performance-${report.period}-${report.start}-${lang}.xlsx`;
  document.body.appendChild(link);
  link.click();
  window.setTimeout(() => { URL.revokeObjectURL(url); link.remove(); }, 0);
}
