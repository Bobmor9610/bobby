import { getWorkspaceNavSections, isTechnicianOrderPath } from './workspaceNavigation';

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
  tomorrow: 'Tomorrow',
  weekly: 'Weekly',
};

const flattenItems = (sections) => sections.flatMap((section) => section.items || []);

describe('workspace technician navigation', () => {
  it('recognizes only the dedicated technician order detail path', () => {
    expect(isTechnicianOrderPath('/technician/orders/ORD-12')).toBe(true);
    expect(isTechnicianOrderPath('/technician/orders/60845197496')).toBe(true);
    expect(isTechnicianOrderPath('/technician/orders')).toBe(false);
    expect(isTechnicianOrderPath('/technician/today')).toBe(false);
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
    expect(flattenItems(memberSections).some((item) => item.to === '/technician/team')).toBe(false);
  });

  it('uses one task list entry while date ranges stay inside the technician page', () => {
    const sections = getWorkspaceNavSections('technician', labels, '/technician', {});
    const paths = flattenItems(sections).map((item) => item.to);

    expect(paths).toContain('/technician');
    expect(paths).toContain('/technician/completed');
    expect(paths).not.toContain('/technician/today');
    expect(paths).not.toContain('/technician/tomorrow');
    expect(paths).not.toContain('/technician/week');
  });
});

describe('workspace Android application controls', () => {
  it('keeps the Tarkib Pro and Kumeeltech owner controls as separate routes', () => {
    const ownerLabels = { ...labels, appControl: 'Kumeeltech', tarkibProControl: 'Tarkib Pro' };
    const ownerItems = flattenItems(getWorkspaceNavSections('admin', ownerLabels, '/admin', {
      email: 'komeil9610@gmail.com',
    }));
    const regularAdminItems = flattenItems(getWorkspaceNavSections('admin', ownerLabels, '/admin', {
      email: 'admin@example.com',
    }));

    expect(ownerItems.some((item) => item.to === '/admin/app-control' && item.label === 'Kumeeltech')).toBe(true);
    expect(ownerItems.some((item) => item.to === '/admin/tarkib-pro-control' && item.label === 'Tarkib Pro')).toBe(true);
    expect(regularAdminItems.some((item) => item.to.includes('app-control'))).toBe(false);
  });
});
