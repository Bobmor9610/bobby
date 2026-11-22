import { normalizeAssignmentDistrict } from './assignmentCapacityService.js';

const CLOSED = new Set(['completed', 'canceled']);
const SCAN_FROM = '2020-01-01';
const SCAN_LIMIT = 500;
// The automation engine only looks at today and tomorrow.
const ENGINE_WINDOW_DAYS = 1;
const DAY_MS = 86_400_000;

const dateOnly = (value) => {
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? '' : value.toISOString().slice(0, 10);
  const text = String(value ?? '').trim().slice(0, 10);
  return /^\d{4}-\d{2}-\d{2}$/.test(text) ? text : '';
};
const daysBetween = (from, to) => Math.round((Date.parse(to) - Date.parse(from)) / DAY_MS);

function currentPolicy(policies, cityCode, district, taskDate) {
  const current = policies.filter((policy) => policy.city_code === cityCode
    && dateOnly(policy.valid_from) <= taskDate && dateOnly(policy.valid_to) >= taskDate);
  const key = normalizeAssignmentDistrict(district);
  return current.find((policy) => policy.district_key && normalizeAssignmentDistrict(policy.district_key) === key)
    || current.find((policy) => !policy.district_key)
    || null;
}

function automationRunning({ identity, settings, nowMs }) {
  if (identity?.outcome !== 'ready' || !settings?.enabled) return false;
  const expiresAt = Date.parse(identity.expiresAt || '');
  return !Number.isFinite(expiresAt) || expiresAt > nowMs;
}

// Explains why one open, unassigned order has no owner yet. Pure: no storage, clock or side effects.
export function classifyOrderAttention(row = {}, context = {}) {
  const { today, policies = [] } = context;
  const taskDate = dateOnly(row.scheduled_date) || dateOnly(row.preferred_date);
  const result = (reason, needsAction, extras = {}) => ({ reason, needsAction, taskDate, daysOverdue: 0, ...extras });

  if (!taskDate) return result('MISSING_DATE', true);
  const daysAway = daysBetween(today, taskDate);
  if (daysAway < 0) return result('OVERDUE_DATE', true, { daysOverdue: -daysAway });
  if (!(Number(row.ac_count) > 0)) return result('MISSING_DEVICE_COUNT', true);
  if (!row.city_code) return result('CITY_UNKNOWN', true);

  const close = daysAway <= ENGINE_WINDOW_DAYS;
  // Unknown policy data must not read as "this city has no policy".
  if (context.policyDataAvailable === false) return result('AUTOMATION_PAUSED', close);
  const policy = currentPolicy(policies, row.city_code, row.district, taskDate);
  if (!policy) return result('NO_AREA_POLICY', close);
  if (!policy.enabled) return result('AREA_POLICY_DISABLED', close);
  if (!close) return result('SCHEDULED_LATER', false);
  if (!automationRunning(context)) return result('AUTOMATION_PAUSED', true);
  const decision = context.decisions?.get(Number(row.id));
  if (decision?.action === 'review') {
    return result('ENGINE_REVIEW', true, { engineReasons: decision.reasonCodes || [] });
  }
  return result('AUTOMATION_PENDING', false);
}

export function buildOrderAttentionQueue(rows = [], context = {}) {
  const items = rows
    .filter((row) => !row.technician_id && !CLOSED.has(String(row.status || '').trim()))
    .map((row) => {
      const verdict = classifyOrderAttention(row, context);
      return {
        id: Number(row.id),
        requestNumber: row.request_number || '',
        externalOrderId: row.external_order_id || '',
        customerName: row.customer_name || '',
        city: row.city || '',
        cityCode: row.city_code || '',
        district: row.district || '',
        status: row.status || '',
        deviceCount: Number(row.ac_count) || 0,
        ...verdict,
      };
    })
    .sort((a, b) => Number(b.needsAction) - Number(a.needsAction)
      || (a.taskDate || '0000').localeCompare(b.taskDate || '0000')
      || a.id - b.id);
  const counts = {};
  for (const item of items) counts[item.reason] = (counts[item.reason] || 0) + 1;
  return { items, counts, needsActionCount: items.filter((item) => item.needsAction).length };
}

const RIYADH_OFFSET_MS = 3 * 3_600_000;
const DIGEST_HOURS = new Set([9, 15]);

// The cron fires every five minutes, so one five-minute slot means one digest.
export function isOrderAttentionDigestDue(nowMs) {
  const riyadh = new Date(nowMs + RIYADH_OFFSET_MS);
  return DIGEST_HOURS.has(riyadh.getUTCHours()) && riyadh.getUTCMinutes() < 5;
}

// Newest page first: the first decision seen for an order is its latest.
function latestDecisions(pages = []) {
  const byOrder = new Map();
  for (const page of pages) {
    for (const decision of Array.isArray(page?.decisions) ? page.decisions : []) {
      const id = Number(decision?.orderId);
      if (id && !byOrder.has(id)) byOrder.set(id, decision);
    }
  }
  return byOrder;
}

export function createOrderAttentionService({ getDatabase, json, requireRoles, readAssignmentSettings, notifyUsersByRoles, getToday, shiftDate, now = Date.now }) {
  async function readQueue(env) {
    const database = getDatabase(env);
    const today = getToday();
    const { results = [] } = await database.operations.listAssignmentCandidateRows({
      assignmentState: 'unassigned',
      dateFrom: SCAN_FROM,
      dateTo: shiftDate(today, 30),
      limit: SCAN_LIMIT + 1,
    });

    // The list must still appear when policy data is down; that is when people need it most.
    let policies = [];
    let identity = null;
    let settings = null;
    let decisions = new Map();
    let policyDataAvailable = true;
    try {
      let pages;
      [{ policies = [] }, identity, settings, pages] = await Promise.all([
        database.assignmentPolicies.readSnapshot(),
        database.assignmentPolicies.readAutomationIdentity(),
        readAssignmentSettings(env),
        database.assignmentPolicies.listRecentAutomationDecisions(),
      ]);
      decisions = latestDecisions(pages);
    } catch {
      policyDataAvailable = false;
    }

    const context = { today, nowMs: now(), policies, identity, settings, policyDataAvailable, decisions };
    const queue = buildOrderAttentionQueue(results.slice(0, SCAN_LIMIT), context);
    return {
      ...queue,
      today,
      policyDataAvailable,
      automationRunning: policyDataAvailable && automationRunning(context),
      truncated: results.length > SCAN_LIMIT,
    };
  }

  async function list(request, env) {
    const actor = await requireRoles(request, env, ['admin', 'operations_manager']);
    if (!actor) return json({ message: 'Operations access required' }, 403, request, env);
    return json(await readQueue(env), 200, request, env);
  }

  // Counts only: notifications must not carry customer data.
  async function digest(env) {
    const queue = await readQueue(env);
    const paused = queue.policyDataAvailable && !queue.automationRunning;
    if (!queue.needsActionCount && !paused) return queue;
    const lines = [];
    if (queue.needsActionCount) lines.push(`${queue.needsActionCount} طلب مفتوح بلا إسناد يحتاج قرارًا. راجع صفحة التعيينات.`);
    if (paused) lines.push('الإسناد التلقائي متوقف الآن، والطلبات الجديدة تنتظر قرارًا يدويًا.');
    await notifyUsersByRoles(env, ['operations_manager'], 'طلبات تحتاج إجراء', lines.join(' '));
    return queue;
  }

  return { list, digest };
}
