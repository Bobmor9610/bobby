// Test data shaped as read_work_plan returns it (20270103121000_work_plan_commands.sql).
export const DAYS = ['2027-01-04', '2027-01-05', '2027-01-06', '2027-01-07', '2027-01-08'];

export const item = (extra) => ({
  id: 101, siteId: 51, siteCode: '53328', siteName: 'ثانوية القطيف', teamId: 1, managerName: 'محسن 1', code: 'split',
  labelAr: 'سبليت', workDate: '2027-01-04', qty: 2, status: 'draft', source: 'manual', version: 1, part: null,
  warnings: [], replacesItemId: null, withdrawReason: null, ...extra,
});

const team = (id, managerName, cells = {}) => ({
  id, managerName, active: true,
  capacities: [{ code: 'split', labelAr: 'سبليت', dailyCapacity: 4 }, { code: 'window', labelAr: 'شباك', dailyCapacity: 7 }],
  days: Object.fromEntries(DAYS.map((date) => [date, { load: 0, otherProjectsLoad: 0, items: [], ...cells[date] }])),
});

export const DRAFT = item({});
export const APPROVED = item({
  id: 102, siteId: 52, siteName: 'متوسطة العوامية', status: 'approved', version: 3, qty: 5,
  part: { no: 1, count: 3 }, warnings: ['over_capacity'],
});

export const PLAN = {
  today: '2027-01-04',
  days: DAYS,
  teams: [
    team(1, 'محسن 1', { '2027-01-04': { load: 1.25, items: [DRAFT, APPROVED] } }),
    team(2, 'علي 1'),
  ],
  unplanned: [
    { siteId: 60, siteCode: '90001', siteName: 'مدرسة صفوى', readiness: { ready: true, blocked: false, missing: [], override: false },
      lines: [{ code: 'split', labelAr: 'سبليت', unplanned: 6 }] },
    { siteId: 61, siteCode: '90002', siteName: 'مدرسة الجش', readiness: { ready: false, blocked: false, missing: [], override: false },
      lines: [{ code: 'window', labelAr: 'شباك', unplanned: 3 }] },
    { siteId: 62, siteCode: '90003', siteName: 'مدرسة سيهات', readiness: { ready: false, blocked: true, missing: ['ac_delivered'], override: false },
      lines: [{ code: 'split', labelAr: 'سبليت', unplanned: 35 }] },
    { siteId: 63, siteCode: '90004', siteName: 'مدرسة تاروت', readiness: { ready: true, blocked: false, missing: [], override: true },
      lines: [{ code: 'split', labelAr: 'سبليت', unplanned: 1 }] },
  ],
  counts: { draft: 1, approved: 1 },
};
