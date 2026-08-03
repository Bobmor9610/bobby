import { getWorkspaceNavSections } from './workspaceNavigation';

const labels = {
  account: 'Account',
  announcements: 'Announcements',
  daily: 'Daily',
  followUp: 'Follow up',
  installationTeams: 'Installation teams',
  myAccount: 'My account',
  returns: 'Returns',
  taskOverview: 'Overview',
  tasks: 'Tasks',
  tomorrow: 'Tomorrow',
  weekly: 'Weekly',
};

const flattenItems = (sections) => sections.flatMap((section) => section.items || []);

describe('workspace technician navigation', () => {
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
    expect(flattenItems(memberSections).some((item) => item.to === '/technician/team')).toBe(false);
  });
});
