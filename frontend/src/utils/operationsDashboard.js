// Operations dashboard (2026-12-01 design, docs/superpowers/specs/2026-12-01-operations-dashboard-design.md).
// Pure helpers: every number on the dashboard carries a server `target`; this module turns a target
// into a local link the current role may open, and holds the shared copy.
import { riyadhToday, snapToPeriodStart } from './performancePeriods';

export const DASHBOARD_REFRESH_MS = 60 * 1000;
export const DASHBOARD_EVENT_DEBOUNCE_MS = 600;
export const QUEUE_VISIBLE = 3;
export const QUEUE_LONG = 20;

export const COUNTER_ORDER = ['at_risk', 'late_execution', 'forgotten', 'zamil_return', 'unassigned_today', 'open_emergency'];

export const LIST_CATEGORIES = new Set([
  'action_needed', 'at_risk', 'awaiting_pickup', 'no_pickup_signal', 'late_execution', 'forgotten', 'zamil_return', 'return_overdue',
  'return_due_soon', 'open_emergency', 'unassigned_today', 'day_orders', 'day_completed', 'completed_today',
  'planned_hour', 'started_hour', 'completed_hour', 'unscheduled_time',
]);

const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
const REPORT_SECTION_HASH = {
  awaiting_reason: '#awaiting-reason-section',
  action_items: '#action-items-section',
  performance: '#executive-summary-title',
};

// The operations workspace root of a role: the dashboard and its tabs live here.
export function operationsBasePath(role) {
  return role === 'admin' ? '/admin/operations' : '/operations-manager';
}

// The role's workspace root, where the report pages live (/admin/operations-date, /operations-manager/operations-date).
export function reportsBasePath(role) {
  return role === 'admin' ? '/admin' : '/operations-manager';
}

export function canSeeOperationsDashboard(role) {
  return role === 'admin' || role === 'operations_manager';
}

const isDate = (value) => DATE_PATTERN.test(String(value || ''));

// Builds the query string of the orders list behind a dashboard number. Zero opens the same list.
export function ordersListSearch(target = {}) {
  const params = new URLSearchParams();
  if (target.category && LIST_CATEGORIES.has(target.category)) params.set('category', target.category);
  if (isDate(target.date)) params.set('date', target.date);
  if (target.team !== undefined && target.team !== null && target.team !== '') params.set('team', String(target.team));
  if (target.hour !== undefined && target.hour !== null && target.hour !== '') params.set('hour', String(target.hour));
  if (target.asOf) params.set('asOf', String(target.asOf));
  return params.toString();
}

// Reads the dashboard list filter from the orders list URL; null when the URL holds none.
export function readCategoryFilter(search = '') {
  const params = new URLSearchParams(String(search || '').replace(/^\?/, ''));
  const category = params.get('category');
  if (!category || !LIST_CATEGORIES.has(category)) return null;
  const date = isDate(params.get('date')) ? params.get('date') : '';
  const team = params.get('team') || '';
  const rawHour = params.get('hour');
  const hour = rawHour !== null && /^\d{1,2}$/.test(rawHour) && Number(rawHour) <= 23 ? Number(rawHour) : null;
  const asOf = params.get('asOf') || '';
  const page = Math.max(1, Number.parseInt(params.get('page') || '1', 10) || 1);
  return { category, date, team: /^([1-9]\d{0,15}|unowned)$/.test(team) ? team : '', hour, asOf, page };
}

// target -> local href. Returns '' when there is no list for the target (the number is then plain text).
export function targetHref(target, { role } = {}) {
  if (!target || typeof target !== 'object') return '';
  const opsBase = operationsBasePath(role);
  const reportsBase = reportsBasePath(role);
  switch (target.kind) {
    case 'orders': {
      const search = ordersListSearch(target);
      return search ? `${opsBase}/orders?${search}` : '';
    }
    case 'order':
      return target.orderId !== undefined && target.orderId !== null ? `${opsBase}/orders/${encodeURIComponent(target.orderId)}` : '';
    case 'daily_report': {
      const date = isDate(target.date) ? `?date=${target.date}` : '';
      return `${reportsBase}/operations-date${date}${REPORT_SECTION_HASH[target.section] || ''}`;
    }
    case 'performance': {
      const period = target.period === 'month' ? 'month' : 'week';
      const start = snapToPeriodStart(period, isDate(target.date) ? target.date : riyadhToday());
      return `${reportsBase}/performance?period=${period}&start=${start}`;
    }
    case 'sync_log':
      return `${reportsBase}/system-control`;
    case 'dashboard':
      return isDate(target.date) ? `${opsBase}?date=${target.date}` : opsBase;
    default:
      return '';
  }
}

// HH:MM in Riyadh time (Latin digits, matching the reports).
export function riyadhTime(iso) {
  if (!iso) return '';
  const date = new Date(iso);
  if (!Number.isFinite(date.getTime())) return '';
  return new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Riyadh', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(date);
}

export function minutesUntil(iso, nowMs = Date.now()) {
  const target = Date.parse(iso || '');
  if (!Number.isFinite(target)) return null;
  return Math.ceil((target - nowMs) / 60000);
}

const pad = (value) => String(value).padStart(2, '0');
export const hourLabel = (hour) => `${pad(hour)}:00`;

export function durationText(minutes, lang = 'ar') {
  const total = Math.max(0, Math.round(Number(minutes) || 0));
  const hours = Math.floor(total / 60);
  const rest = total % 60;
  if (lang === 'en') {
    if (!hours) return `${rest} min`;
    return rest ? `${hours} h ${rest} min` : `${hours} h`;
  }
  if (!hours) return `${rest} د`;
  return rest ? `${hours} س ${rest} د` : `${hours} س`;
}

// The countdown to the 22:00 close, recomputed on the client clock between reads.
export function closeCountdown(command = {}, nowMs = Date.now()) {
  if (!command) return { state: 'unknown', minutes: null };
  if (command.closeState === 'closed' || command.closedAt) return { state: 'closed', minutes: null, closedAt: command.closedAt || null };
  const minutes = minutesUntil(command.closeTargetAt, nowMs);
  if (minutes === null) return { state: 'unknown', minutes: null };
  if (minutes <= 0 || command.closeState === 'close_due') return { state: 'close_due', minutes: 0 };
  return { state: 'open', minutes };
}

// The order reference of a queue row. The server sends `reference` (the exact prefix of its
// sentence); the fallback mirrors its rule: SO, request number, WO, then #id.
export function orderReference(item = {}) {
  if (item.reference) return String(item.reference);
  if (item.soId) return String(item.soId);
  if (item.requestNumber) return String(item.requestNumber);
  if (item.woId) return String(item.woId);
  return item.orderId !== undefined && item.orderId !== null ? `#${item.orderId}` : '';
}

// Splits a server sentence "SO-2: ..." into its reference and the rest, so the reference can be
// direction-isolated in Arabic text and is never shown twice.
export function splitQueueText(item = {}, lang = 'ar') {
  const text = String((lang === 'en' ? item.textEn : item.textAr) || item.textAr || item.textEn || '');
  const reference = orderReference(item);
  if (reference && text.startsWith(`${reference}:`)) return { reference, rest: text.slice(reference.length + 1).trim() };
  return { reference, rest: text };
}

export function teamDisplayName(team = {}, lang = 'ar') {
  if (!team || team.teamKey === 'unowned') return lang === 'en' ? 'No known manager' : 'دون مدير معروف';
  return team.name || (lang === 'en' ? `Team ${team.teamKey}` : `فريق ${team.teamKey}`);
}

export function isNumber(value) {
  return typeof value === 'number' && Number.isFinite(value);
}

export const DASHBOARD_COPY = {
  ar: {
    title: 'عمليات اليوم',
    eyebrow: 'لوحة العمليات',
    workspaces: 'مساحات العمل',
    dateLabel: 'تاريخ التشغيل',
    pastDateNote: 'تاريخ سابق: الأرقام محسوبة بنهاية ذلك اليوم بحالات الطلبات الحالية.',
    searchToggle: 'بحث',
    searchClose: 'إغلاق البحث',
    updated: (time) => `محدّث ${time}`,
    refresh: 'تحديث',
    refreshing: 'جارٍ التحديث…',
    refreshFailed: (time) => `تعذّر التحديث. المعروض آخر قراءة ناجحة ${time}.`,
    retry: 'إعادة المحاولة',
    loadFailed: 'تعذّر تحميل لوحة العمليات.',
    loading: 'جارٍ تحميل لوحة العمليات…',
    sectionProblem: 'أقسام غير مكتملة',
    sectionState: { partial: 'بيانات جزئية', unavailable: 'غير متاح' },
    sections: { orders: 'الطلبات', facts: 'حقائق تقرير اليوم', command: 'المزامنة والإغلاق', trends: 'الاتجاهات', dayClose: 'جاهزية الإغلاق' },
    sync: {
      label: 'آخر مزامنة ناجحة لزامل',
      fresh: 'حديثة', late: 'متأخرة', needs_review: 'تحتاج مراجعة', unknown: 'غير معروفة',
      since: (duration) => `منذ ${duration}`,
    },
    close: {
      label: 'إغلاق اليوم 22:00',
      open: (duration) => `بقي على الإغلاق ${duration}`,
      close_due: 'حان موعد الإغلاق',
      short: 'الإغلاق',
      closed: (time) => (time ? `أُغلق اليوم ${time}` : 'أُغلق اليوم'),
      unknown: 'حالة الإغلاق غير معروفة',
    },
    nowTitle: 'الآن',
    counters: {
      at_risk: { label: 'معرضة للخطر', short: 'معرض للخطر', hint: 'بلا إشارة استلام بعد 13:00' },
      awaiting_pickup: { label: 'بانتظار الاستلام', short: 'بانتظار الاستلام', hint: 'قبل 13:00' },
      late_execution: { label: 'متأخرة في التنفيذ', short: 'متأخر', hint: 'لم يكتمل بعد 17:00' },
      forgotten: { label: 'طلبات منسية', short: 'منسي', hint: '3 أيام دون تغيير أو موعد سابق' },
      zamil_return: { label: 'مرتجعات زامل مستحقة', short: 'مرتجعات', hint: 'متأخرة أو مستحقة اليوم وغدًا' },
      unassigned_today: { label: 'بلا فني اليوم', short: 'بلا فني', hint: 'طلبات اليوم دون إسناد' },
      open_emergency: { label: 'طوارئ مفتوحة', short: 'طارئ', hint: 'طوارئ اليوم غير المكتملة' },
    },
    overdue: 'متأخرة', dueSoon: 'قريبة', breakdown: 'التفصيل',
    severity: { critical: 'حرج', warning: 'تنبيه', info: 'معلومة', none: 'لا شيء', unknown: 'غير معروف' },
    unavailableValue: 'تعذّر',
    openList: 'فتح القائمة',
    tileAria: (value, label, extra) => `${value} ${label}${extra ? ` — ${extra}` : ''}، فتح القائمة`,
    queueTitle: 'افعل الآن',
    queueSubtitle: 'كل ما يحتاج إجراء بترتيب ثابت؛ الرابط يفتح الطلب.',
    queueEmpty: 'لا يوجد ما يحتاج تدخلًا الآن.',
    queueMore: (count) => `عرض بقية الأولويات (${count})`,
    queueShowAll: (count) => `عرض الكل (${count})`,
    queueAllOrders: 'كل الطلبات التي تحتاج إجراء',
    queueLess: 'عرض أول ثلاث فقط',
    queueShowing: (shown, total) => `يعرض ${shown} من ${total}`,
    categories: {
      late_execution: 'متأخر', forgotten: 'منسي', zamil_return: 'مرتجع', at_risk: 'معرض للخطر',
      open_emergency: 'طارئ', unassigned_today: 'بلا فني', awaiting_pickup: 'بانتظار الاستلام',
    },
    flowTitle: 'سير اليوم',
    flowSubtitle: 'المخطط بالساعة مقابل الفعلي بتوقيت الرياض.',
    planned: 'مخطط', started: 'بدأ فعليًا', completed: 'اكتمل', hour: 'الساعة', currentHour: 'الساعة الحالية',
    unscheduled: 'مواعيد دون ساعة',
    flowTable: 'جدول الساعات',
    flowAria: (planned, started, completed) => `سير اليوم: ${planned} مخطط، ${started} بدأ، ${completed} اكتمل`,
    flowEmpty: 'لا توجد مواعيد لهذا اليوم.',
    teamsTitle: 'الفرق',
    teamsSubtitle: 'بطاقة لكل مدير فريق؛ العنوان وكل رقم يفتحان طلباته.',
    teamsEmpty: 'لا توجد طلبات مسندة لفرق اليوم.',
    teamMetrics: { orders: 'الطلبات', completed: 'المكتمل', atRisk: 'معرض للخطر', noPickupSignal: 'بلا إشارة استلام', late: 'متأخر' },
    teamAria: (value, metric, team) => `${value} ${metric} — ${team}، فتح القائمة`,
    teamOpen: 'عرض طلبات الفريق',
    teamOpenAria: (team, count) => `عرض طلبات الفريق ${team} (${count})`,
    trendsTitle: 'الاتجاهات',
    trendsSubtitle: 'من لقطات نهاية اليوم المحفوظة؛ اليوم من القراءة الحية.',
    window: (days) => `${days} يومًا`,
    windowGroup: 'نافذة الاتجاهات',
    completion: 'نسبة الإنجاز', carryForward: 'نسبة الترحيل', reasons: 'أسباب الترحيل', delayedCities: 'المدن الأكثر تأخرًا',
    returnsTrend: 'مرتجعات زامل', returnsOpen: 'مفتوحة', returnsOverdue: 'متأخرة',
    citiesNoList: 'أرقام نصية: لا توجد قائمة طلبات للمدن بعد.',
    viewDetails: 'عرض التفاصيل',
    detailsCaptionWeek: 'أرقام الفترة من لقطات نهاية اليوم، وليست قائمة طلبات. التفاصيل في الأداء الأسبوعي.',
    detailsCaptionMonth: 'أرقام الفترة من لقطات نهاية اليوم، وليست قائمة طلبات. التفاصيل في الأداء الشهري.',
    detailsCaptionDay: 'أرقام ذلك اليوم، وليست قائمة طلبات. التفاصيل في تقرير اليوم.',
    notAvailable: 'غير متاح',
    ratio: (numerator, denominator) => `${numerator} من ${denominator}`,
    reasonNames: {
      customer_canceled: 'إلغاء العميل', customer_deferred: 'تأجيل العميل', customer_unreachable: 'تعذر الوصول للعميل',
      operational_reason: 'سبب تشغيلي', awaiting_reason: 'بانتظار سبب',
    },
    weekly: 'الأداء الأسبوعي', monthly: 'الأداء الشهري', endOfDayReport: 'تقرير نهاية اليوم',
    daysAvailable: (count) => `${count} يوم متاح`,
    dayCloseTitle: 'جاهزية الإغلاق',
    awaitingReason: 'بانتظار سبب', openFollowUps: 'متابعات مفتوحة', closeState: 'حالة الإغلاق',
    dayCloseStates: { open: 'مفتوح', closed_on_time: 'أُغلق في الوقت', closed_late: 'أُغلق متأخرًا', not_closed: 'لم يُغلق', unknown: 'غير معروفة' },
    closedBy: (name, time) => `أغلقه ${name || '—'}${time ? ` ${time}` : ''}`,
    openReport: 'فتح تقرير نهاية اليوم',
  },
  en: {
    title: "Today's operations",
    eyebrow: 'Operations dashboard',
    workspaces: 'Workspaces',
    dateLabel: 'Operational date',
    pastDateNote: 'Past date: numbers are measured at the end of that day with current order states.',
    searchToggle: 'Search',
    searchClose: 'Close search',
    updated: (time) => `Updated ${time}`,
    refresh: 'Refresh',
    refreshing: 'Refreshing…',
    refreshFailed: (time) => `Refresh failed. Showing the last successful read from ${time}.`,
    retry: 'Retry',
    loadFailed: 'Unable to load the operations dashboard.',
    loading: 'Loading the operations dashboard…',
    sectionProblem: 'Incomplete sections',
    sectionState: { partial: 'partial data', unavailable: 'unavailable' },
    sections: { orders: 'Orders', facts: 'Daily report facts', command: 'Sync and close', trends: 'Trends', dayClose: 'Day-close readiness' },
    sync: {
      label: 'Last successful Zamil sync',
      fresh: 'Fresh', late: 'Late', needs_review: 'Needs review', unknown: 'Unknown',
      since: (duration) => `${duration} ago`,
    },
    close: {
      label: 'Day close 22:00',
      open: (duration) => `${duration} to close`,
      close_due: 'Time to close the day',
      short: 'Close in',
      closed: (time) => (time ? `Day closed ${time}` : 'Day closed'),
      unknown: 'Close state unknown',
    },
    nowTitle: 'Now',
    counters: {
      at_risk: { label: 'At risk', short: 'At risk', hint: 'No pickup signal after 13:00' },
      awaiting_pickup: { label: 'Awaiting pickup', short: 'Awaiting pickup', hint: 'Before 13:00' },
      late_execution: { label: 'Late in execution', short: 'Late', hint: 'Not completed after 17:00' },
      forgotten: { label: 'Forgotten orders', short: 'Forgotten', hint: '3 days unchanged or past schedule' },
      zamil_return: { label: 'Zamil returns due', short: 'Returns', hint: 'Overdue or due today/tomorrow' },
      unassigned_today: { label: 'Unassigned today', short: 'Unassigned', hint: "Today's orders without a technician" },
      open_emergency: { label: 'Open emergencies', short: 'Emergency', hint: "Today's emergencies not completed" },
    },
    overdue: 'Overdue', dueSoon: 'Due soon', breakdown: 'Breakdown',
    severity: { critical: 'Critical', warning: 'Warning', info: 'Info', none: 'None', unknown: 'Unknown' },
    unavailableValue: 'N/A',
    openList: 'Open list',
    tileAria: (value, label, extra) => `${value} ${label}${extra ? ` — ${extra}` : ''}, open list`,
    queueTitle: 'Do now',
    queueSubtitle: 'The most important orders in a fixed order; each link opens the order.',
    queueEmpty: 'Nothing needs intervention right now.',
    queueMore: (count) => `Show the remaining priorities (${count})`,
    queueShowAll: (count) => `Show all (${count})`,
    queueAllOrders: 'All orders that need action',
    queueLess: 'Show the first three only',
    queueShowing: (shown, total) => `Showing ${shown} of ${total}`,
    categories: {
      late_execution: 'Late', forgotten: 'Forgotten', zamil_return: 'Return', at_risk: 'At risk',
      open_emergency: 'Emergency', unassigned_today: 'Unassigned', awaiting_pickup: 'Awaiting pickup',
    },
    flowTitle: "Today's flow",
    flowSubtitle: 'Planned by hour against actual, Riyadh time.',
    planned: 'Planned', started: 'Started', completed: 'Completed', hour: 'Hour', currentHour: 'Current hour',
    unscheduled: 'Appointments without an hour',
    flowTable: 'Hourly table',
    flowAria: (planned, started, completed) => `Today's flow: ${planned} planned, ${started} started, ${completed} completed`,
    flowEmpty: 'No appointments for this day.',
    teamsTitle: 'Teams',
    teamsSubtitle: 'One card per team manager; the title and every number open its orders.',
    teamsEmpty: 'No team orders for this day.',
    teamMetrics: { orders: 'Orders', completed: 'Completed', atRisk: 'At risk', noPickupSignal: 'No pickup signal', late: 'Late' },
    teamAria: (value, metric, team) => `${value} ${metric} — ${team}, open list`,
    teamOpen: 'View team orders',
    teamOpenAria: (team, count) => `View orders of team ${team} (${count})`,
    trendsTitle: 'Trends',
    trendsSubtitle: 'From saved end-of-day snapshots; today from the live read.',
    window: (days) => `${days} days`,
    windowGroup: 'Trend window',
    completion: 'Completion rate', carryForward: 'Carry-forward rate', reasons: 'Carry-forward reasons', delayedCities: 'Cities with most delays',
    returnsTrend: 'Zamil returns', returnsOpen: 'Open', returnsOverdue: 'Overdue',
    citiesNoList: 'Plain numbers: there is no order list for cities yet.',
    viewDetails: 'View details',
    detailsCaptionWeek: 'Period figures from end-of-day snapshots, not an order list. Details on the weekly performance page.',
    detailsCaptionMonth: 'Period figures from end-of-day snapshots, not an order list. Details on the monthly performance page.',
    detailsCaptionDay: "That day's figures, not an order list. Details in the day's report.",
    notAvailable: 'Not available',
    ratio: (numerator, denominator) => `${numerator} of ${denominator}`,
    reasonNames: {
      customer_canceled: 'Customer canceled', customer_deferred: 'Customer deferred', customer_unreachable: 'Customer unreachable',
      operational_reason: 'Operational reason', awaiting_reason: 'Awaiting reason',
    },
    weekly: 'Weekly performance', monthly: 'Monthly performance', endOfDayReport: 'End-of-day report',
    daysAvailable: (count) => `${count} days available`,
    dayCloseTitle: 'Day-close readiness',
    awaitingReason: 'Awaiting reason', openFollowUps: 'Open follow-ups', closeState: 'Close state',
    dayCloseStates: { open: 'Open', closed_on_time: 'Closed on time', closed_late: 'Closed late', not_closed: 'Not closed', unknown: 'Unknown' },
    closedBy: (name, time) => `Closed by ${name || '—'}${time ? ` ${time}` : ''}`,
    openReport: 'Open the end-of-day report',
  },
};

export const EXECUTIVE_COPY = {
  ar: {
    title: 'حالة عمليات اليوم',
    status: { needs_intervention: 'يحتاج تدخلًا', under_watch: 'تحت المتابعة', stable: 'مستقر', incomplete: 'صورة غير مكتملة' },
    teamScore: 'نتيجة الفريق',
    scoreState: { provisional: 'مؤقتة', saved: 'محفوظة', insufficient_data: 'بيانات غير كافية', unavailable: 'غير متاحة' },
    topRisks: 'أبرز المخاطر',
    noRisks: 'لا مخاطر قائمة الآن.',
    close: 'الإغلاق',
    awaiting: (count) => `${count} بانتظار سبب`,
    openDashboard: 'فتح لوحة العمليات',
    loadFailed: 'تعذّر تحميل حالة العمليات.',
    stale: (time) => `تعذّر التحديث. المعروض آخر قراءة ناجحة ${time}.`,
    retry: 'إعادة المحاولة',
  },
  en: {
    title: "Today's operations status",
    status: { needs_intervention: 'Needs intervention', under_watch: 'Under watch', stable: 'Stable', incomplete: 'Incomplete picture' },
    teamScore: 'Team score',
    scoreState: { provisional: 'Provisional', saved: 'Saved', insufficient_data: 'Insufficient data', unavailable: 'Unavailable' },
    topRisks: 'Top risks',
    noRisks: 'No open risks right now.',
    close: 'Close',
    awaiting: (count) => `${count} awaiting reason`,
    openDashboard: 'Open the operations dashboard',
    loadFailed: 'Unable to load the operations status.',
    stale: (time) => `Refresh failed. Showing the last successful read from ${time}.`,
    retry: 'Retry',
  },
};

export const dashboardCopy = (lang) => DASHBOARD_COPY[lang === 'en' ? 'en' : 'ar'];
export const executiveCopy = (lang) => EXECUTIVE_COPY[lang === 'en' ? 'en' : 'ar'];

// The "مساحات العمل" switcher: every existing operations tool keeps its own route (deep links keep
// working); the switcher is shown on the dashboard and on each tool.
export const OPERATIONS_WORKSPACES = Object.freeze([
  { key: 'dashboard', suffix: '', ar: 'لوحة العمليات', en: 'Dashboard' },
  { key: 'orders', suffix: '/orders', ar: 'جميع الطلبات', en: 'All orders' },
  { key: 'assignments', suffix: '/assignments', ar: 'الإسناد', en: 'Assignments' },
  { key: 'teams', suffix: '/teams', ar: 'الفرق', en: 'Teams' },
  { key: 'site-issues', suffix: '/site-issues', ar: 'مشكلات المواقع', en: 'Site issues' },
  { key: 'zamil-reconcile', suffix: '/zamil-reconcile', ar: 'مطابقة زامل', en: 'Zamil reconcile' },
  { key: 'analytics', suffix: '/analytics', ar: 'التحليلات', en: 'Analytics' },
  { key: 'returns', suffix: '/returns', ar: 'المرتجعات', en: 'Returns' },
  { key: 'follow-up', suffix: '/follow-up', ar: 'المتابعة', en: 'Follow-up' },
]);

export function readWorkspaceKey(pathname = '') {
  const path = String(pathname || '').replace(/\/+$/, '');
  const match = OPERATIONS_WORKSPACES.find((workspace) => workspace.suffix && path.endsWith(workspace.suffix));
  return match ? match.key : 'dashboard';
}

// Router state for a link to the list behind a number: the dashboard to return to (with the
// focused link as hash) and the number that was clicked, so the list can explain a difference.
export function listLinkState(state, { id, target, count } = {}) {
  if (!state) return state;
  const next = { ...state };
  if (id && state.returnTo) next.returnTo = `${String(state.returnTo).split('#')[0]}#${id}`;
  if (target?.kind === 'orders' && isNumber(count)) {
    next.expected = { category: target.category, date: target.date || '', team: target.team ?? null, hour: target.hour ?? null, count };
  }
  return next;
}

// The clicked number when it belongs to the list now shown (same category, date, team and hour).
export function expectedCountFor(state, filter) {
  const expected = state?.expected;
  if (!expected || !filter || !isNumber(expected.count)) return null;
  const same = expected.category === filter.category
    && (!expected.date || !filter.date || expected.date === filter.date)
    && String(expected.team ?? '') === String(filter.team ?? '')
    && String(expected.hour ?? '') === String(filter.hour ?? '');
  return same ? expected.count : null;
}

// The dashboard home routes, where the app header and the install banner are compacted on phones.
export function isOperationsDashboardHomePath(pathname = '') {
  return ['/operations-manager', '/admin/operations'].includes(String(pathname || '').replace(/\/+$/, ''));
}
