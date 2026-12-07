// Local mock API for the operations page-overflow check (scripts/ops-dashboard-layout-check.mjs).
// Realistic Arabic payloads with deliberately long names, addresses and many columns, so a page that
// cannot contain wide content overflows here first. No network, no Staging, no credentials.
const riyadhDate = (now = new Date()) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Riyadh' }).format(now);
const shift = (iso, days) => { const d = new Date(`${iso}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + days); return d.toISOString().slice(0, 10); };

const CITIES = ['الرياض', 'الدمام', 'الخبر', 'جدة', 'الأحساء', 'حفر الباطن'];
const NAMES = [
  'محمد بن عبدالرحمن بن سليمان العتيبي',
  'سارة بنت عبدالله بن محمد القحطاني',
  'عبدالله بن فهد بن ناصر الدوسري',
  'نورة بنت سعد بن عبدالعزيز الشمري',
  'شركة المستقبل المتقدمة للمقاولات والصيانة العامة المحدودة',
  'ريم بنت خالد الزهراني',
];
const MANAGERS = ['م. عبدالله بن محمد بن سعد القحطاني', 'م. فهد بن ناصر بن عبدالرحمن الدوسري', 'م. سعد بن عبدالعزيز المطيري'];
const TECH_NAMES = [...MANAGERS, 'خالد بن عبدالله العنزي', 'ماجد بن سلطان الشهري', 'عبدالرحمن بن إبراهيم الغامدي', 'يوسف بن أحمد الحربي'];
const STATUSES = ['pending', 'scheduled', 'in_progress', 'completed', 'pending', 'scheduled'];
const LONG_ADDRESS = 'حي النرجس، شارع الأمير سلطان بن عبدالعزيز، مبنى 12، الدور الثالث، بجوار مسجد الملك فهد، مقابل مجمع الراشد التجاري';

export function operationsOrder(i, date = riyadhDate()) {
  const id = 2611204587 + i;
  return {
    id, soId: `SO-${id}`, requestNumber: `REQ-${88000 + i}`, woId: i % 3 === 0 ? `WO-${770000 + i}` : null,
    customerName: NAMES[i % NAMES.length], phone: `05${String(51234567 + i).slice(0, 8)}`, secondaryPhone: `05${String(59876543 - i).slice(0, 8)}`,
    city: CITIES[i % CITIES.length], district: 'حي النرجس الشمالي', addressText: LONG_ADDRESS, address: LONG_ADDRESS,
    status: STATUSES[i % STATUSES.length], scheduledDate: date, taskDate: date, scheduledTime: '09:00',
    technicianName: i % 4 === 0 ? '' : TECH_NAMES[i % TECH_NAMES.length], technicianId: i % 4 === 0 ? null : 10 + (i % TECH_NAMES.length),
    acDetails: [{ type: 'سبليت جداري 24000 وحدة', quantity: 1 + (i % 3) }, { type: 'شباك 18000 وحدة', quantity: 1 }],
    devicesCount: 2 + (i % 3), zamil: true, source: 'zamil', sourceLabel: 'زامل', notes: 'العميل يطلب الاتصال قبل الوصول بساعة، والمدخل من الشارع الخلفي بسبب أعمال الحفر.',
    reasons: i % 2 ? ['open', 'sla_exceeded'] : ['unassigned'], assignmentReasons: ['no_area_match', 'technician_capacity'],
    createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(),
  };
}

export function operationsFixtures(now = new Date()) {
  const today = riyadhDate(now);
  const orders = Array.from({ length: 24 }, (_, i) => operationsOrder(i, today));
  const technicians = TECH_NAMES.map((name, i) => ({
    id: 10 + i, userId: 100 + i, name, fullName: name, phone: `05${51200000 + i}`, status: ['available', 'busy', 'available', 'available', 'busy', 'available', 'busy'][i],
    region: 'المنطقة الشرقية', zone: CITIES[i % CITIES.length], city: CITIES[i % CITIES.length], coverage: CITIES.slice(0, 3 + (i % 3)), areas: CITIES.slice(0, 4),
    activeOrders: [3, 7, 1, 0, 5, 2, 4][i], todayOrders: [6, 9, 2, 1, 7, 3, 5][i],
    role: i < 3 ? 'technician_manager' : 'technician', managerTechnicianId: i < 3 ? null : 10, isManager: i < 3,
  }));
  const weekDates = Array.from({ length: 7 }, (_, i) => { const d = new Date(`${today}T12:00:00Z`); return shift(today, i - d.getUTCDay()); });
  const monthDates = (() => { const start = `${today.slice(0, 8)}01`; const n = new Date(Date.UTC(+today.slice(0, 4), +today.slice(5, 7), 0)).getUTCDate(); return Array.from({ length: n }, (_, i) => shift(start, i)); })();
  const performance = (period) => {
    const dates = period === 'month' ? monthDates : weekDates;
    const daily = (seed) => dates.map((date, i) => {
      const v = i >= dates.length - 1 ? 'p' : (i % 9 === 4 ? 'n' : 40 + ((seed * 13 + i * 7) % 55));
      return { date, status: v === 'p' ? 'pending' : v === 'n' ? 'not_closed' : 'closed', policyVersion: typeof v === 'number' ? 3 : null, score: typeof v === 'number' ? v : null };
    });
    const manager = (key, name, score, rank, delta, seed, sufficient = true) => ({
      managerKey: key, managerName: name, score, sufficient, rank, delta, deltaDirection: delta == null ? null : delta >= 0 ? 'up' : 'down', components: [],
      orders: 60 - seed * 10, completionRate: 95 - seed * 9, carried: { customer: seed, operational: 2, noReason: seed % 2, total: seed + 2 + (seed % 2) },
      lateClosures: seed, awaitingReason: seed, emergency: { rate: sufficient ? 100 - seed * 10 : null }, scoredDays: sufficient ? 4 : 2,
      bestDay: sufficient ? { date: dates[1], score: 90 } : null, worstDay: sufficient ? { date: dates[0], score: 55 } : null, daily: daily(seed),
    });
    return {
      period, start: dates[0], end: dates[dates.length - 1], policyVersion: 3, minScoredDays: 3,
      days: dates.map((date, i) => ({ date, status: i < dates.length - 1 ? 'closed' : 'pending', snapshotId: i + 1, policyVersion: 3 })),
      team: { score: 78.4, sufficient: true, scoredDays: 4, orders: 1200, completionRate: 91.7, closedDays: dates.length - 1, totalDays: dates.length, delta: 2.5, deltaDirection: 'up' },
      managers: [
        manager('10', MANAGERS[0], 84.6, 1, 15.4, 0),
        manager('20', MANAGERS[1], 71.2, 2, -3.1, 1),
        manager('30', MANAGERS[2], 40, null, null, 2, false),
        manager('40', 'م. عبدالرحمن بن إبراهيم بن عبدالله الغامدي', 66.3, 3, 1.2, 3),
      ],
      dayClose: { closers: [{ userId: 5, name: 'سارة بنت عبدالله القحطاني', onTime: 3, late: 1, score: 75 }, { userId: 6, name: 'ريم الزهراني', onTime: 1, late: 0, score: 100 }], onTimeDays: 3, lateDays: 1, notClosedDays: 1, otherClosedDays: 0, teamScore: 60, days: [] },
      previous: { start: dates[0], end: dates[dates.length - 1], teamScore: 75.9 }, otherPolicyDays: [],
    };
  };
  const component = (key, score, numerator, denominator, appliedWeight, extra = {}) => ({ key, score, numerator, denominator, appliedWeight, ...extra });
  const managerReport = (key, name, score, label) => ({
    managerKey: key, managerTechnicianId: Number(key), managerName: name, score, label, confidence: 'high', direction: { direction: 'stable' },
    components: [
      component('daily_commitment_execution', score, 31, 36, 35), component('backlog_recovery', score - 10, 4, 7, 20), component('emergency_response', 100, 2, 2, 15),
      component('carry_forward_discipline', score - 5, 7, 10, 20, { evidence: [{ id: 501, requestNumber: 'SO-2611204587', reasonClass: 'customer_reason', cohort: 'planned_today', priorBacklog: false, points: 1 }] }),
      component('closure_quality', 90, 9, 10, 10, { lateClosures: [{ id: 601, requestNumber: 'SO-2611210045', completedAtRiyadh: '22:41' }] }),
    ],
    technicians: TECH_NAMES.slice(3).map((technicianName, i) => ({ technicianId: 13 + i, technicianName, completed: 9 - i, total: 11 })),
    carryForward: [{ id: `ORD-${2611204587 + Number(key)}`, requestNumber: `SO-${2611204587 + Number(key)}`, managerKey: key, cohort: 'planned_today', outcome: 'deferred', reasonCategory: 'customer_deferred', risks: ['sla_exceeded', 'unassigned'] }],
  });
  const managers = [managerReport('10', MANAGERS[0], 86, 'on_track'), managerReport('20', MANAGERS[1], 68, 'watch'), managerReport('30', MANAGERS[2], 52, 'intervention_required')];
  const issueItems = orders.slice(0, 12).map((o) => ({ ...o, id: `ORD-${o.id}` }));
  const rows = (labels) => labels.map((label, i) => ({ key: `k${i}`, label, technicianName: label, city: label, status: label, total: 40 - i * 3, completed: 31 - i * 3, open: 9, returns: 1, devices: 52 - i }));
  const report = {
    date: today, operationalDate: today, generatedAt: now.toISOString(), reportFingerprint: 'fp-layout',
    summary: { total: 1260, completed: 880, open: 340, canceled: 40, devices: 1710, unassigned: 30, returnOpen: 60, completionRate: 69.8 },
    technicianRows: rows(TECH_NAMES), cityRows: rows(CITIES), statusRows: rows(['مكتمل', 'معلّق بانتظار قطع الغيار', 'مجدول', 'قيد التنفيذ']),
    issues: { total: issueItems.length, items: issueItems, hasMore: false, nextCursor: '' },
    workload: { total: 1260, carryForward: 50, outcomes: { completed: 880, open: 120, canceled: 40, deferred: 30, awaitingReason: 20 }, cohorts: { sameDayEmergencies: 40, priorBacklog: 90 } },
    executive: { interventionManagers: ['30'] }, dataQuality: { unownedOrders: 2 },
    policy: { version: 3, weights: { daily_commitment_execution: 35, backlog_recovery: 20, emergency_response: 15, carry_forward_discipline: 20, closure_quality: 10 } },
    managerPerformance: managers,
    carryForward: { total: 3, items: managers.flatMap((m) => m.carryForward), hasMore: false },
    history: { points: Array.from({ length: 7 }, (_, i) => ({ operationalDate: shift(today, i - 6), source: 'snapshot', policyVersion: 3, managers: { 10: 70 + i * 2, 20: 80 - i * 2, 30: 50 + i } })) },
    dayClose: { status: 'open', closedAtRiyadh: null, closedBy: null },
    closePunctuality: { fromDate: shift(today, -6), toDate: today, deadline: '22:00', closers: [{ userId: 5, name: 'سارة بنت عبدالله القحطاني', onTime: 4, late: 1, score: 80 }], notClosedDays: 1, otherClosedDays: 0 },
    actionItems: [{ id: 9, status: 'open', managerKey: '20', managerTechnicianId: 20, correctiveAction: 'مراجعة الطلبات المرحّلة يوميًا قبل الساعة 17:00 والتأكد من تسجيل سبب الترحيل لكل طلب مع إرفاق الدليل', responsiblePerson: MANAGERS[1], followUpDate: shift(today, 2), createdAt: now.toISOString() }],
    managementActions: [],
  };
  return { today, orders, technicians, performance, report };
}

export function operationsApiAnswer(url, { user, dashboard, notifications } = {}) {
  const u = new URL(url);
  const p = u.pathname.replace(/^.*?\/api\//, '/api/');
  const f = operationsFixtures();
  if (p === '/api/auth/session' || p === '/api/auth/refresh') return { user };
  if (p === '/api/operations/dashboard') return dashboard();
  if (p === '/api/notifications/config') return { enabled: false };
  if (p.startsWith('/api/notifications')) return notifications;
  if (p === '/api/operations/daily-report') return f.report;
  if (p === '/api/operations/end-of-day-snapshots') return { snapshots: [] };
  if (p === '/api/operations/performance-periods') return f.performance(u.searchParams.get('period') || 'week');
  if (p === '/api/operations/orders') return { orders: f.orders, total: f.orders.length, page: 1, pageSize: 50, hasMore: false };
  if (p === '/api/operations/orders/assignment-review') return { orders: f.orders.slice(0, 6).map((o) => ({ ...o, technicianId: null, technicianName: '' })), total: 6 };
  if (p === '/api/operations/orders/attention') return { orders: f.orders.slice(6, 12), items: f.orders.slice(6, 12), total: 6 };
  const orderMatch = p.match(/^\/api\/operations\/orders\/(\d+)$/);
  if (orderMatch) return { order: { ...f.orders[1], id: Number(orderMatch[1]), soId: `SO-${orderMatch[1]}` }, orderControl: { capabilities: [] } };
  if (p === '/api/operations/technicians') return { technicians: f.technicians };
  if (p === '/api/operations/reference-data') return { cities: CITIES.map((name) => ({ name })), technicians: f.technicians, areas: [], orderSources: [], intakeChannels: [], importMethods: [], deviceTypes: [] };
  if (p === '/api/operations/analytics') {
    return {
      totals: { orders: 1260, devices: 1710, completed: 880, unassigned: 30, canceled: 40, slaRisk: 70 },
      byStatus: [{ status: 'completed', label: 'مكتمل', count: 880 }, { status: 'scheduled', label: 'مجدول', count: 180 }, { status: 'pending', label: 'بانتظار التأكيد من العميل', count: 120 }, { status: 'in_progress', label: 'قيد التنفيذ', count: 40 }, { status: 'canceled', label: 'ملغي', count: 40 }],
      byArea: CITIES.map((area, i) => ({ area, count: 400 - i * 60 })),
      byTechnician: f.technicians.map((t, i) => ({ technicianName: t.name, count: 220 - i * 30 })),
      byDate: Array.from({ length: 14 }, (_, i) => ({ date: shift(f.today, i - 13), count: 80 + i * 3 })),
    };
  }
  if (p === '/api/operations/summary') return { summary: { total: 1260, completed: 880, open: 340 } };
  if (p === '/api/operations/site-issues') return { issues: [], items: [], total: 0 };
  if (p === '/api/operations/orders/zamil-export/reconcile') return { items: [], total: 0 };
  if (p === '/api/operations/announcements') return { announcements: [] };
  if (p === '/api/operations/assignment-settings') return { settings: {} };
  return {};
}
