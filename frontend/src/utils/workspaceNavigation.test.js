import { getWorkspaceNavSections, isTechnicianOrderPath } from './workspaceNavigation';

const labels = {
  account: 'Account',
  announcements: 'Announcements',
  daily: 'Daily',
  followUp: 'Follow up',
  installationTeams: 'Installation teams',
  myAccount: 'My account',
  projects: 'Projects',
  schoolProject: 'School project',
  projectOverview: 'Project overview',
  projectCommandCenter: 'Project command center',
  projectSetup: 'Set up school project',
  projectPlanning: 'Planning',
  schoolRegistry: 'School registry',
  projectExecution: 'Execution and closure',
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
    expect(flattenItems(managerSections).some((item) => item.to === '/technician/projects')).toBe(true);
    expect(flattenItems(memberSections).some((item) => item.to === '/technician/team')).toBe(false);
    expect(flattenItems(memberSections).some((item) => item.to === '/technician/projects')).toBe(false);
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

describe('project workspace navigation', () => {
  it('shows a dedicated school project section to admin and operations manager only', () => {
    const adminItems = flattenItems(getWorkspaceNavSections('admin', labels, '/admin', {}));
    const operationsItems = flattenItems(
      getWorkspaceNavSections('operations_manager', labels, '/operations-manager', {})
    );
    const technicianSections = getWorkspaceNavSections('technician', labels, '/technician', {
      technician: { teamRole: 'manager' },
    });

    expect(adminItems.some((item) => item.to === '/admin/projects')).toBe(true);
    expect(adminItems.some((item) => item.to === '/admin/projects/new')).toBe(true);
    expect(operationsItems.some((item) => item.to === '/operations-manager/projects')).toBe(true);
    expect(operationsItems.some((item) => item.to === '/operations-manager/projects/new')).toBe(true);
    expect(technicianSections.some((section) => section.id === 'school-project')).toBe(false);
  });

  it('shows every school project destination while a project is open', () => {
    const sections = getWorkspaceNavSections('admin', labels, '/admin', {}, {
      pathname: '/admin/projects/7',
    });
    const projectSection = sections.find((section) => section.id === 'school-project');

    expect(projectSection.items.map((item) => item.to)).toEqual([
      '/admin/projects',
      '/admin/projects/new',
      '/admin/projects/7?section=command',
      '/admin/projects/7?section=planning',
      '/admin/projects/7?section=schools',
      '/admin/projects/7?section=execution',
    ]);
  });
});
