import { getWorkspaceNavSections } from './workspaceNavigation';

const labels = {
  account: 'Account',
  announcements: 'Announcements',
  completedOrders: 'Completed orders',
  daily: 'Daily',
  followUp: 'Follow up',
  installationTeams: 'Installation teams',
  myAccount: 'My account',
  returns: 'Returns',
  taskOverview: 'Overview',
  tasks: 'Tasks',
  teamTasks: 'Team tasks',
  tomorrow: 'Tomorrow',
  weekly: 'Weekly',
};

const flattenItems = (sections) => sections.flatMap((section) => section.items || []);

describe('workspace technician navigation', () => {
  it('uses the unified task sections instead of duplicating date scopes in the sidebar', () => {
    const sections = getWorkspaceNavSections('technician', labels, '/technician', {
      technician: { teamRole: 'member' },
    });
    const items = flattenItems(sections);

    expect(items.map((item) => item.to)).toEqual([
      '/technician/tasks',
      '/technician/completed',
      '/technician/follow-up',
      '/technician/returns',
      '/technician/announcements',
      '/technician/account',
    ]);
    expect(items.some((item) => ['/technician/today', '/technician/tomorrow', '/technician/week'].includes(item.to))).toBe(false);
  });

  it('shows team management only to technician team managers', () => {
    const managerSections = getWorkspaceNavSections('technician', labels, '/technician', {
      technician: {
        teamRole: 'manager',
        managerTechnicianId: null,
      },
    });

    const memberSections = getWorkspaceNavSections('technician', labels, '/technician', {
      technician: {
        teamRole: 'member',
        managerTechnicianId: '36',
      },
    });

    expect(flattenItems(managerSections).some((item) => item.to === '/technician/team')).toBe(true);
    expect(flattenItems(managerSections)[0].label).toBe('Team tasks');
    expect(flattenItems(memberSections).some((item) => item.to === '/technician/team')).toBe(false);
    expect(flattenItems(memberSections)[0].label).toBe('Tasks');
  });
});
