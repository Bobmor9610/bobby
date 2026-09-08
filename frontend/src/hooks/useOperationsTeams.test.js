import {
  enrichTechnicianTeamOwnership,
  filterTeamWorkloads,
  groupTechnicianWorkloads,
  summarizeTeamWorkloads,
} from './useOperationsTeams';

const technicians = [
  {
    id: 1,
    name: 'Rashid Rashid',
    email: 'rashid@example.com',
    phone: '0500000001',
    excelTechnicianCode: 'R-R',
    status: 'available',
    coverageKeys: ['central'],
    todayOrdersCount: 2,
    todayDevicesCount: 5,
    tomorrowOrdersCount: 1,
    tomorrowDevicesCount: 2,
    activeOrdersCount: 3,
  },
  {
    id: 2,
    name: 'Waseem Waseem',
    email: 'waseem@example.com',
    phone: '0500000002',
    excelTechnicianCode: 'W-W',
    status: 'busy',
    coverageKeys: ['western'],
    todayOrdersCount: 1,
    todayDevicesCount: 3,
    tomorrowOrdersCount: 0,
    tomorrowDevicesCount: 0,
    activeOrdersCount: 4,
  },
];

test('filters installation teams by independent search, status, and coverage controls', () => {
  expect(filterTeamWorkloads(technicians, { search: 'rashid' }).map((item) => item.id)).toEqual([1]);
  expect(filterTeamWorkloads(technicians, { status: 'busy' }).map((item) => item.id)).toEqual([2]);
  expect(filterTeamWorkloads(technicians, { coverage: 'central' }).map((item) => item.id)).toEqual([1]);
  expect(filterTeamWorkloads(technicians, { search: 'W-W', status: 'busy', coverage: 'western' }).map((item) => item.id)).toEqual([2]);
});

test('summarizes operational team capacity without double-counting orders or devices', () => {
  expect(summarizeTeamWorkloads(technicians)).toEqual({
    total: 2,
    regionalManagers: 2,
    teamMembers: 0,
    available: 1,
    busy: 1,
    todayOrders: 3,
    todayDevices: 8,
    tomorrowOrders: 1,
    tomorrowDevices: 2,
    activeOrders: 7,
  });
});

test('groups regional managers with their technicians and aggregates the operational load', () => {
  const grouped = groupTechnicianWorkloads([
    { ...technicians[0], id: 10, name: 'Regional Manager', teamRole: 'manager', managerTechnicianId: null },
    { ...technicians[1], id: 11, name: 'Field Technician', teamRole: 'member', managerTechnicianId: '10', todayOrdersCount: 3, todayDevicesCount: 7, activeOrdersCount: 5 },
  ]);

  expect(grouped).toHaveLength(1);
  expect(grouped[0]).toMatchObject({
    id: '10',
    manager: { id: 10, name: 'Regional Manager' },
    todayOrdersCount: 5,
    todayDevicesCount: 12,
    activeOrdersCount: 8,
  });
  expect(grouped[0].members.map((member) => member.id)).toEqual([11]);
});

test('resolves each member to the regional manager that owns the team relationship', () => {
  const enriched = enrichTechnicianTeamOwnership([
    { id: 10, name: 'Regional Manager', teamRole: 'manager', managerTechnicianId: null },
    { id: 11, name: 'Team Member', teamRole: 'member', managerTechnicianId: '10' },
    { id: 12, name: 'Other Manager', teamRole: 'manager', managerTechnicianId: null },
  ]);

  expect(enriched.find((item) => item.id === 11)?.managerName).toBe('Regional Manager');
  expect(enriched.find((item) => item.id === 10)?.managerName).toBe('');
  expect(filterTeamWorkloads(enriched, { search: 'regional manager' }).map((item) => item.id)).toContain(11);
});
