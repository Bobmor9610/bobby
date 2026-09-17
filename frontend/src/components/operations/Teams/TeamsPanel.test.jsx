import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import TeamsPanel from './TeamsPanel';

global.IS_REACT_ACT_ENVIRONMENT = true;

const copy = {
  teamsTitle: 'Installation teams', teamsHint: 'Manage teams', busyTeams: 'busy',
  teamLoadTitle: 'Technician organization', teamLoadHint: 'Review workload',
  filterCoverage: 'Coverage', allCoverage: 'All coverage', filterTeamStatus: 'Status',
  filterTeamRole: 'Account type', allTeamRoles: 'All accounts', managersOnly: 'Regional managers', membersOnly: 'Team technicians',
  allTeamStatuses: 'All statuses', teamAvailable: 'Available', teamBusy: 'Busy',
  searchTeams: 'Search teams', searchTeamsPlaceholder: 'Name, phone, email, or code',
  addTeam: 'Add technician', hideTeamForm: 'Hide form', totalTeams: 'Technicians',
  regionalTeamsSummary: 'Regional teams', fieldTechniciansSummary: 'Field technicians',
  availableTeamsSummary: 'Available', busyTeamsSummary: 'Busy', todayOrdersSummary: 'Today orders',
  todayDevicesSummary: 'Today devices', noTeams: 'No teams', createTeam: 'Create technician',
  firstName: 'First name', lastName: 'Last name', email: 'Email', phone: 'Phone', password: 'Password',
  technicianStatus: 'Status', excelTechnicianCode: 'Excel code', notes: 'Notes', coverageHelp: 'Coverage',
  excelTechnicianCodeHint: 'Code', teamCapacityHint: 'Capacity', areaAvailable: 'Available',
  dailyAcCapacity: 'Daily capacity', creatingTeam: 'Saving', saveTeam: 'Save',
  regionalManagerRole: 'Regional technician manager', teamMemberRole: 'Team technician',
  managedByRegionalManager: 'Managed by', teamTodayLoad: 'Today', teamTodayDevices: 'Today devices',
  teamTomorrowLoad: 'Tomorrow', teamTomorrowDevices: 'Tomorrow devices', teamTotalLoad: 'Active',
  coveredCities: 'Coverage', areaAvailability: 'Area availability', editTeam: 'Edit', deleteTeam: 'Delete',
  teamMembersCount: 'team technicians', readyForAssignment: 'Ready for assignment', teamNeedsAttention: 'Needs attention',
  groupTodayOrders: 'Today orders', groupTodayDevices: 'Today devices', groupActiveOrders: 'Active orders',
};

const teams = {
  filteredTechnicianWorkloads: [],
  teamCoverageFilter: 'all', teamSearch: '', teamStatusFilter: 'all',
  teamSummary: { total: 2, available: 1, busy: 1, todayOrders: 3, todayDevices: 8 },
  setTeamCoverageFilter: jest.fn(), setTeamSearch: jest.fn(), setTeamStatusFilter: jest.fn(),
  setTeamRoleFilter: jest.fn(), teamRoleFilter: 'all',
  teamForm: { firstName: '', lastName: '', email: '', phone: '', password: '', excelTechnicianCode: '', status: 'available', coverageKeys: [], availabilityByCoverage: {}, notes: '' },
  setTeamForm: jest.fn(), handleCreateTeam: jest.fn(), toggleCoverage: jest.fn(), updateTeamCapacity: jest.fn(),
  cancelEditing: jest.fn(), editingTechnicianId: '', creatingTeam: false,
};

test('shows team operating totals and keeps the creation form collapsed until requested', () => {
  const host = document.createElement('div'); const root = createRoot(host);
  act(() => root.render(<TeamsPanel busyTeams={1} canManage lang="en" sectionRef={() => {}} t={copy} teams={teams} />));

  expect(host.querySelector('.ops-team-summary-grid').textContent).toContain('Today devices8');
  expect(host.querySelector('.ops-team-form')).toBeNull();
  act(() => host.querySelector('.ops-team-form-toggle').dispatchEvent(new MouseEvent('click', { bubbles: true })));
  expect(host.querySelector('.ops-team-form')).toBeTruthy();
  expect(host.querySelectorAll('.ops-team-form-grid .field')).toHaveLength(8);
  act(() => root.unmount());
});

test('shows the regional manager responsible for a team technician', () => {
  const host = document.createElement('div'); const root = createRoot(host);
  const memberTeams = {
    ...teams,
    filteredTechnicianWorkloads: [{
      id: '11', name: 'Team Member', teamRole: 'member', managerTechnicianId: '10', managerName: 'Regional Manager',
      status: 'available', coverageKeys: ['central'], coverageAvailability: {},
      todayOrdersCount: 0, todayDevicesCount: 0, tomorrowOrdersCount: 0, tomorrowDevicesCount: 0, activeOrdersCount: 0,
    }],
  };
  act(() => root.render(<TeamsPanel busyTeams={0} canManage lang="en" sectionRef={() => {}} t={copy} teams={memberTeams} />));

  expect(host.querySelector('.ops-team-card').textContent).toContain('Team technician · Managed by: Regional Manager');
  act(() => root.unmount());
});

test('groups region and city coverage and disables saving an empty scope', () => {
  const host = document.createElement('div'); const root = createRoot(host);
  act(() => root.render(<TeamsPanel busyTeams={0} canManage lang="en" sectionRef={() => {}} t={copy} teams={teams} />));
  act(() => host.querySelector('.ops-team-form-toggle').dispatchEvent(new MouseEvent('click', { bubbles: true })));

  expect(host.querySelectorAll('.ops-coverage-region')).toHaveLength(4);
  expect(host.querySelector('.ops-coverage-scope').textContent).toContain('Operational coverage scope');
  expect(host.querySelector('.ops-coverage-warning').textContent).toContain('Choose at least one');
  expect(host.querySelector('.ops-team-form .btn-primary').disabled).toBe(true);
  act(() => root.unmount());
});

test('renders a regional manager and direct members as one operational team group', () => {
  const host = document.createElement('div'); const root = createRoot(host);
  const groupedTeams = {
    ...teams,
    filteredTechnicianWorkloads: [],
    groupedTechnicianWorkloads: [{
      id: '10',
      manager: { id: '10', name: 'Regional Manager', status: 'available', coverageKeys: ['central'], coverageAvailability: {}, todayOrdersCount: 1, todayDevicesCount: 2, tomorrowOrdersCount: 0, tomorrowDevicesCount: 0, activeOrdersCount: 2 },
      members: [{ id: '11', name: 'Field Technician', teamRole: 'member', managerTechnicianId: '10', managerName: 'Regional Manager', status: 'available', coverageKeys: ['riyadh'], coverageAvailability: {}, todayOrdersCount: 2, todayDevicesCount: 4, tomorrowOrdersCount: 0, tomorrowDevicesCount: 0, activeOrdersCount: 3 }],
      todayOrdersCount: 3, todayDevicesCount: 6, activeOrdersCount: 5, assignmentReady: true,
    }],
  };
  act(() => root.render(<TeamsPanel busyTeams={0} canManage lang="en" sectionRef={() => {}} t={copy} teams={groupedTeams} />));

  expect(host.querySelectorAll('.ops-installation-team-group')).toHaveLength(1);
  expect(host.querySelector('.ops-installation-team-group').textContent).toContain('Regional Manager');
  expect(host.querySelector('.ops-installation-team-group').textContent).toContain('Field Technician');
  expect(host.querySelector('.ops-installation-team-group').textContent).toContain('Ready for assignment');
  expect(host.querySelector('.ops-installation-team-group').textContent).toContain('Today devices6');
  act(() => root.unmount());
});
