// Weekly and monthly performance view helpers (docs/superpowers/specs/2026-12-01-weekly-monthly-performance-design.md).
// Period math mirrors edge-api/src/services/performancePeriods.js: weeks run Sunday to Saturday,
// months are calendar months. The Worker rejects any start that is not a period start.

export const PERIOD_TYPES = ['week', 'month'];
export const HEAT_THRESHOLDS = Object.freeze({ good: 80, watch: 60 });

const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

export function isValidIsoDate(value) {
  if (!DATE_PATTERN.test(String(value || ''))) return false;
  const parsed = new Date(`${value}T00:00:00Z`);
  return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}

export function riyadhToday(now = new Date()) {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Riyadh', year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);
}

export function addDays(isoDate, days) {
  const date = new Date(`${isoDate}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

export function snapToPeriodStart(period, isoDate) {
  if (!isValidIsoDate(isoDate)) return '';
  if (period === 'month') return `${isoDate.slice(0, 7)}-01`;
  return addDays(isoDate, -new Date(`${isoDate}T00:00:00Z`).getUTCDay());
}

export function shiftPeriod(period, start, steps) {
  if (period === 'month') {
    const date = new Date(`${start}T00:00:00Z`);
    return new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + steps, 1)).toISOString().slice(0, 10);
  }
  return addDays(start, 7 * steps);
}

// The page state from the URL (?period=week|month&start=YYYY-MM-DD); a start inside a period snaps to it.
export function readPeriodQuery(search = '', today = riyadhToday()) {
  const params = new URLSearchParams(search);
  const period = PERIOD_TYPES.includes(params.get('period')) ? params.get('period') : 'week';
  const requested = params.get('start');
  const start = snapToPeriodStart(period, isValidIsoDate(requested) ? requested : today);
  return { period, start };
}

// Heat calendar colour band. Colour is never the only signal: the cell also shows the number.
export function heatTone(score) {
  if (score === null || score === undefined || !Number.isFinite(Number(score))) return 'none';
  if (score >= HEAT_THRESHOLDS.good) return 'good';
  if (score >= HEAT_THRESHOLDS.watch) return 'watch';
  return 'risk';
}

// Sparkline points: unclosed days and other-policy days are gaps, never zeros.
export function sparklinePoints(manager = {}) {
  return (manager.daily || []).map((point) => ({
    operationalDate: point.date,
    source: point.score === null || point.score === undefined ? 'unavailable' : 'snapshot',
    policyVersion: point.policyVersion ?? null,
    score: point.score ?? null,
  }));
}

const COPY = {
  ar: {
    up: 'تحسّن', down: 'تراجع', same: 'دون تغيير', none: 'لا مقارنة',
    insufficient: 'بيانات غير كافية', notClosed: 'لم يُغلق', pending: 'لم يُغلق بعد', otherPolicy: 'سياسة سابقة', noOrders: 'لا طلبات',
  },
  en: {
    up: 'Improved', down: 'Declined', same: 'No change', none: 'No comparison',
    insufficient: 'Insufficient data', notClosed: 'Not closed', pending: 'Not closed yet', otherPolicy: 'Previous policy', noOrders: 'No orders',
  },
};

export const periodCopy = (lang) => COPY[lang === 'en' ? 'en' : 'ar'];

export function deltaText(delta, direction, lang = 'ar') {
  const t = periodCopy(lang);
  if (delta === null || delta === undefined || !direction) return { arrow: '', text: t.none, value: '' };
  const arrow = direction === 'up' ? '↑' : direction === 'down' ? '↓' : '→';
  const value = delta > 0 ? `+${delta.toFixed(1)}` : delta.toFixed(1);
  return { arrow, text: t[direction], value };
}

// One heat-calendar cell: the visible number (or a short status) and a full text label.
export function heatCell(point = {}, { lang = 'ar', policyVersion = null, managerName = '' } = {}) {
  const t = periodCopy(lang);
  let status;
  if (point.status === 'pending') status = t.pending;
  else if (point.status === 'not_closed') status = t.notClosed;
  else if (point.policyVersion !== null && policyVersion !== null && point.policyVersion !== policyVersion) status = t.otherPolicy;
  else if (point.score === null || point.score === undefined) status = t.noOrders;
  // Gaps are labelled in the cell itself (spec section 1), not only in aria-label/title.
  const shown = status || String(point.score);
  const label = `${managerName ? `${managerName} - ` : ''}${point.date}: ${status || point.score}`;
  return { tone: status ? 'none' : heatTone(point.score), shown, label, status: status || '' };
}

// Count-aware day phrases. Arabic: يوم واحد / يومان / 3–10 أيام / 11+ يوماً.
export function daysPhrase(count, lang = 'ar') {
  const n = Number(count) || 0;
  if (lang === 'en') return n === 1 ? '1 day' : `${n} days`;
  if (n === 1) return 'يوم واحد';
  if (n === 2) return 'يومان';
  const lastTwo = n % 100;
  if (lastTwo >= 3 && lastTwo <= 10) return `${n} أيام`;
  return `${n} يوماً`;
}

export function closedDaysCaption(count, lang = 'ar') {
  const n = Number(count) || 0;
  if (lang === 'en') return `based on ${n} closed ${n === 1 ? 'day' : 'days'}`;
  return `مبني على ${n} يوم مغلق`;
}

// The team score is shown from the first closed scored day; the 3/10 minimum gates only
// manager ranking and deltas (owner ruling 2026-12-01).
export const hasTeamScore = (team = {}) => Number(team.scoredDays || 0) >= 1 && team.score !== null && team.score !== undefined;
