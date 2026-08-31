import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import TeamsPanel from './TeamsPanel';

global.IS_REACT_ACT_ENVIRONMENT = true;

const copy = {
  teamsTitle: 'Installation teams', teamsHint: 'Manage teams', busyTeams: 'busy',
  teamLoadTitle: 'Technician organization', teamLoadHint: 'Review workload',
  filterCoverage: 'Coverage', allCoverage: 'All coverage', filterTeamStatus: 'Status',
  allTeamStatuses: 'All statuses', teamAvailable: 'Available', teamBusy: 'Busy',
  searchTeams: 'Search teams', searchTeamsPlaceholder: 'Name, phone, email, or code',
  addTeam: 'Add technician', hideTeamForm: 'Hide form', totalTeams: 'Technicians',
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
};

const teams = {
  filteredTechnicianWorkloads: [],
  teamCoverageFilter: 'all', teamSearch: '', teamStatusFilter: 'all',
  teamSummary: { total: 2, available: 1, busy: 1, todayOrders: 3, todayDevices: 8 },
  setTeamCoverageFilter: jest.fn(), setTeamSearch: jest.fn(), setTeamStatusFilter: jest.fn(),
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
  expect(host.querySelectorAll('.ops-team-form-grid .field')).toHaveLength(7);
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
