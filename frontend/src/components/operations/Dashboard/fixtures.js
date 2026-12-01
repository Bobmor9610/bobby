// Fixture payloads of GET /api/operations/dashboard (shapes from the PART 1 Worker read model).
const DATE = '2026-12-01';
const AS_OF = '2026-12-01T15:00:00.000Z';
const ordersTarget = (category, extra = {}) => ({ kind: 'orders', category, date: DATE, asOf: AS_OF, ...extra });

const queueItem = (rank, orderId, category, textEn, textAr) => ({
  rank,
  orderId,
  soId: `SO-${orderId}`,
  requestNumber: null,
  category,
  reasons: [category],
  severity: 3,
  points: 10 - rank,
  ageUnits: 1,
  ageUnit: 'hour',
  eventAt: '2026-12-01T14:00:00.000Z',
  zamil: false,
  teamKey: '10',
  messageKey: category,
  textAr: `SO-${orderId}: ${textAr}`,
  textEn: `SO-${orderId}: ${textEn}`,
  target: { kind: 'order', orderId, date: DATE, asOf: AS_OF },
  listTarget: ordersTarget(category),
});

const hour = (value, planned, started, completed) => ({
  hour: value,
  planned,
  started,
  completed,
  targets: {
    planned: ordersTarget('planned_hour', { hour: value }),
    started: ordersTarget('started_hour', { hour: value }),
    completed: ordersTarget('completed_hour', { hour: value }),
  },
});

const teamTargets = (team) => ({
  orders: ordersTarget('day_orders', { team }),
  completed: ordersTarget('day_completed', { team }),
  atRisk: ordersTarget('at_risk', { team }),
  noPickupSignal: ordersTarget('no_pickup_signal', { team }),
  late: ordersTarget('late_execution', { team }),
});

const windowShape = (from, days) => ({
  fromDate: from,
  toDate: DATE,
  daysAvailable: days,
  completion: { numerator: 40, denominator: 50, value: 80 },
  carryForward: { numerator: 10, denominator: 50, value: 20 },
  carryForwardReasons: [{ key: 'awaiting_reason', value: 4 }, { key: 'customer_deferred', value: 6 }],
  delayedCities: [{ city: 'Riyadh', lateOrders: 7 }, { city: 'Dammam', lateOrders: 3 }],
  returns: [{ date: '2026-11-30', open: 3, overdue: 1 }, { date: DATE, open: 2, overdue: 0 }],
  targets: {
    weekly: { kind: 'performance', period: 'week', date: DATE },
    monthly: { kind: 'performance', period: 'month', date: DATE },
    report: { kind: 'daily_report', date: DATE },
  },
});

export function operationsFixture(overrides = {}) {
  return {
    schemaVersion: 1,
    view: 'operations',
    date: DATE,
    timezone: 'Asia/Riyadh',
    asOf: AS_OF,
    requestId: 'req-1',
    policyVersion: { dashboard: 1, report: 3 },
    sectionStatus: { orders: 'ok', facts: 'ok', command: 'ok', trends: 'ok', dayClose: 'ok' },
    command: {
      lastSuccessfulSyncAt: '2026-12-01T14:50:00.000Z',
      minutesSinceSync: 10,
      syncState: 'fresh',
      closeTargetAt: '2099-12-01T19:00:00.000Z',
      minutesToClose: 240,
      closeState: 'open',
      closedAt: null,
      targets: { sync: { kind: 'sync_log', source: 'zamil' }, close: { kind: 'daily_report', date: DATE } },
    },
    counters: [
      { key: 'at_risk', phase: 'at_risk', value: 4, severity: 'critical', breakdown: { zamilNotShipped: 1, noPickupSignal: 3 }, target: ordersTarget('at_risk') },
      { key: 'late_execution', value: 2, severity: 'critical', target: ordersTarget('late_execution') },
      { key: 'forgotten', value: 3, severity: 'critical', target: ordersTarget('forgotten') },
      {
        key: 'zamil_return',
        value: 1,
        severity: 'warning',
        breakdown: {
          overdue: { value: 1, target: ordersTarget('return_overdue') },
          dueSoon: { value: 0, target: ordersTarget('return_due_soon') },
          unknownDeadline: 0,
        },
        target: ordersTarget('zamil_return'),
      },
      { key: 'unassigned_today', value: 0, severity: 'none', target: ordersTarget('unassigned_today') },
      { key: 'open_emergency', value: 1, severity: 'warning', target: ordersTarget('open_emergency') },
    ],
    actionQueue: [
      queueItem(1, 214, 'late_execution', 'not completed by the 17:00 milestone — 2 hours ago.', 'لم يكتمل بعد موعد الإنجاز 17:00 — منذ ساعتين.'),
      queueItem(2, 390, 'forgotten', 'no change for 4 days.', 'دون تغيير منذ 4 أيام.'),
      queueItem(3, 715, 'zamil_return', 'return deadline passed yesterday.', 'انقضت مهلة المرتجع أمس.'),
      queueItem(4, 801, 'at_risk', 'no pickup signal since 13:00.', 'بلا إشارة استلام منذ 13:00.'),
      queueItem(5, 802, 'open_emergency', 'emergency open for 3 hours.', 'طارئ مفتوح منذ 3 ساعات.'),
    ],
    actionQueueTotal: 12,
    flow: {
      currentHour: 18,
      hours: Array.from({ length: 24 }, (_, index) => hour(index, index === 9 ? 5 : 0, index === 10 ? 3 : 0, index === 14 ? 2 : 0)),
      unscheduledTime: { planned: 0, target: ordersTarget('unscheduled_time') },
    },
    teams: [
      { teamKey: '10', managerTechnicianId: 10, name: 'Ali', orders: 6, completed: 2, atRisk: 1, noPickupSignal: 1, late: 1, targets: teamTargets('10') },
      { teamKey: 'unowned', managerTechnicianId: null, name: null, orders: 2, completed: 0, atRisk: 0, noPickupSignal: 0, late: 0, targets: teamTargets('unowned') },
    ],
    trends: {
      windows: { 7: windowShape('2026-11-25', 7), 30: { ...windowShape('2026-11-02', 30), completion: { numerator: 300, denominator: 400, value: 75 } } },
      points: [
        { date: '2026-11-30', source: 'snapshot', total: 20, completed: 16, carryForward: 4, reasons: {}, returnsOpen: 3, returnsOverdue: 1, target: { kind: 'daily_report', date: '2026-11-30' } },
        { date: DATE, source: 'live', total: 10, completed: 6, carryForward: 4, reasons: {}, returnsOpen: null, returnsOverdue: null, target: { kind: 'daily_report', date: DATE } },
      ],
    },
    dayClose: {
      state: 'open',
      awaitingReason: 2,
      openFollowUps: 1,
      closedAt: null,
      closedAtRiyadh: null,
      closedBy: null,
      targets: {
        awaitingReason: { kind: 'daily_report', date: DATE, section: 'awaiting_reason' },
        openFollowUps: { kind: 'daily_report', date: DATE, section: 'action_items' },
        report: { kind: 'daily_report', date: DATE },
      },
    },
    ...overrides,
  };
}

export function executiveFixture(overrides = {}) {
  return {
    schemaVersion: 1,
    view: 'executive',
    date: DATE,
    timezone: 'Asia/Riyadh',
    asOf: AS_OF,
    requestId: 'req-2',
    sectionStatus: { orders: 'ok', facts: 'ok', dayClose: 'ok' },
    executive: {
      status: 'needs_intervention',
      teamScore: { score: 78, sample: 12, managersScored: 2, state: 'provisional', rule: 'workload_weighted_team_managers' },
      topCategories: [
        { key: 'late_execution', value: 4, severity: 'critical', target: ordersTarget('late_execution') },
        { key: 'forgotten', value: 3, severity: 'critical', target: ordersTarget('forgotten') },
        { key: 'zamil_return', value: 2, severity: 'warning', target: ordersTarget('zamil_return') },
      ],
      dayClose: {
        state: 'open',
        awaitingReason: 2,
        openFollowUps: 1,
        closedAt: null,
        targets: { awaitingReason: { kind: 'daily_report', date: DATE, section: 'awaiting_reason' } },
      },
      targets: {
        dashboard: { kind: 'dashboard', view: 'operations', date: DATE },
        score: { kind: 'daily_report', date: DATE, section: 'performance' },
      },
    },
    ...overrides,
  };
}

export const FIXTURE_DATE = DATE;
export const FIXTURE_AS_OF = AS_OF;
