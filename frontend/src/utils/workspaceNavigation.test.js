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
  completedOrders: 'Completed orders',
  projectOrders: 'Project orders',
  complaints: 'Complaints',
};

const flattenItems = (sections) => sections.flatMap((section) => section.items || []);

describe('workspace technician navigation', () => {
  it('recognizes only the dedicated technician order detail path', () => {
    expect(isTechnicianOrderPath('/technician/orders/ORD-12')).toBe(true);
    expect(isTechnicianOrderPath('/technician/orders/60845197496')).toBe(true);
    expect(isTechnicianOrderPath('/technician/orders')).toBe(false);
    expect(isTechnicianOrderPath('/technician/today')).toBe(false);
  });

  it('uses exact compact maps and supports both manager profile field shapes', () => {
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

    const snakeManager = getWorkspaceNavSections('technician', labels, '/technician', {
      technician: { team_role: 'manager', manager_technician_id: null },
    });
    const ordinary = ['/technician', '/technician/completed', '/technician/follow-up', '/technician/returns', '/technician/announcements', '/technician/account'];
    const manager = ['/technician', '/technician/completed', '/technician/follow-up', '/technician/returns', '/technician/announcements', '/technician/complaints', '/technician/projects', '/technician/team', '/technician/account'];
    expect(flattenItems(managerSections).map((entry) => entry.to)).toEqual(manager);
    expect(flattenItems(snakeManager).map((entry) => entry.to)).toEqual(manager);
    expect(flattenItems(memberSections).map((entry) => entry.to)).toEqual(ordinary);
  });
});

describe('compact operations navigation', () => {
  it('removes obsolete daily and weekly sidebar destinations', () => {
    const adminSections = getWorkspaceNavSections('admin', labels, '/admin', {});
    const operationsSections = getWorkspaceNavSections('operations_manager', labels, '/operations-manager', {});
    const admin = flattenItems(adminSections).map((entry) => entry.to);
    const operations = flattenItems(operationsSections).map((entry) => entry.to);
    expect(admin).not.toContain('/admin/daily');
    expect(admin).not.toContain('/admin/weekly');
    expect(operations).not.toContain('/operations-manager/daily');
    expect(operations).not.toContain('/operations-manager/weekly');
    expect(adminSections.find((section) => section.id === 'administration').items.map((entry) => entry.to)).toEqual([
      '/admin', '/admin/accounts', '/admin/programs',
    ]);
    expect(adminSections.find((section) => section.id === 'operations').items.map((entry) => entry.to)).toEqual([
      '/admin/operations', '/admin/operations/orders', '/admin/complaints', '/admin/operations/assignments', '/admin/operations/returns', '/admin/operations/teams', '/admin/excel-import',
    ]);
    expect(operationsSections.find((section) => section.id === 'operations').items.map((entry) => entry.to)).toEqual([
      '/operations-manager', '/operations-manager/orders', '/operations-manager/complaints', '/operations-manager/follow-up', '/operations-manager/assignments', '/operations-manager/returns', '/operations-manager/teams',
    ]);
  });

  it('separates the customer-service complaint queue from new complaint intake', () => {
    const customerServiceItems = flattenItems(
      getWorkspaceNavSections('customer_service', {
        ...labels,
        workspace: 'Workspace',
        customerFile: 'Customer file',
        complaints: 'Complaints',
        newComplaint: 'New complaint',
        newOrder: 'New order',
        customerReturns: 'Customer returns',
        followUpLog: 'Follow-up log',
        myAccount: 'My account',
      }, '/customer-service', {})
    );

    expect(customerServiceItems.map((entry) => entry.to)).toEqual([
      '/customer-service',
      '/customer-service/complaints',
      '/customer-service/complaints/new',
      '/customer-service/new-order',
      '/customer-service/returns',
      '/customer-service/follow-up',
    ]);
    expect(customerServiceItems.find((entry) => entry.to === '/customer-service/complaints').label).toBe('Complaints');
    expect(customerServiceItems.find((entry) => entry.to === '/customer-service/complaints/new').label).toBe('New complaint');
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
