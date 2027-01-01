import { getWorkspaceNavSections, isTechnicianOrderPath, projectSections } from './workspaceNavigation';

const labels = {
  account: 'Account',
  announcements: 'Announcements',
  daily: 'Daily',
  dailyMonitoring: 'Daily monitoring report',
  followUp: 'Follow up',
  installationTeams: 'Installation teams',
  myAccount: 'My account',
  projects: 'Projects',
  schoolProjectDashboard: 'School project control',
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
  projectTasks: 'Project tasks',
  complaints: 'Complaints',
  technicianOverview: 'Technician dashboard',
  customerFile: 'Customer file',
  customerServiceOverview: 'Customer service',
  customerServiceOrders: 'Customer service orders',
  customerReturns: 'Customer returns',
  newComplaint: 'New complaint',
  newOrder: 'New order',
  followUpLog: 'Follow-up log',
  appControl: 'Kumeeltech',
  tarkibProControl: 'Tarkib Pro',
  systemOwner: 'Executive control',
  systemControl: 'System owner control',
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
    const ordinary = ['/technician', '/technician?scope=today', '/technician?scope=tomorrow', '/technician?scope=week', '/technician/closure', '/technician/follow-up', '/technician/returns', '/technician/completed', '/technician/additional-works', '/technician/announcements', '/technician/project-tasks', '/technician/account'];
    const manager = ['/technician', '/technician?scope=today', '/technician?scope=tomorrow', '/technician?scope=week', '/technician/closure', '/technician/follow-up', '/technician/returns', '/technician/completed', '/technician/additional-works', '/technician/announcements', '/technician/complaints', '/technician/projects', '/technician/team', '/technician/account'];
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
      '/admin/operations', '/admin/operations/orders', '/admin/complaints', '/admin/operations/whatsapp', '/admin/operations/assignments', '/admin/operations/returns', '/admin/closure-monitor', '/admin/field-guide', '/admin/operations/teams', '/admin/excel-import',
    ]);
    expect(operationsSections.find((section) => section.id === 'operations').items.map((entry) => entry.to)).toEqual([
      '/operations-manager', '/operations-manager/orders', '/operations-manager/customer-service-orders', '/operations-manager/complaints', '/operations-manager/follow-up', '/operations-manager/assignments', '/operations-manager/whatsapp', '/operations-manager/returns', '/operations-manager/closure-monitor', '/operations-manager/field-guide', '/operations-manager/teams',
    ]);
    expect(flattenItems(operationsSections).map((entry) => entry.to)).toContain('/operations-manager/system-control');
  });

  it('shows the read-only system monitor to the operations manager', () => {
    const operationsItems = flattenItems(
      getWorkspaceNavSections('operations_manager', labels, '/operations-manager', {})
    );

    expect(operationsItems).toContainEqual(expect.objectContaining({
      to: '/operations-manager/system-control',
      label: 'System owner control',
    }));
  });

  it('shows the read-only system monitor to the operations manager', () => {
    const operationsItems = flattenItems(
      getWorkspaceNavSections('operations_manager', labels, '/operations-manager', {})
    );

    expect(operationsItems).toContainEqual(expect.objectContaining({
      to: '/operations-manager/system-control',
      label: 'System owner control',
    }));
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
      '/customer-service/zamil',
      '/customer-service/schools',
      '/customer-service/customer-file',
      '/customer-service/complaints',
      '/customer-service/complaints/new',
      '/customer-service/new-order',
      '/customer-service/orders',
      '/customer-service/returns',
      '/customer-service/follow-ups',
      '/customer-service/interactions',
    ]);
    expect(customerServiceItems.find((entry) => entry.to === '/customer-service/complaints').label).toBe('Complaints');
    expect(customerServiceItems.find((entry) => entry.to === '/customer-service/complaints/new').label).toBe('New complaint');
  });
});

describe('workspace Android application controls', () => {
  it('shows the separate Tarkib Pro and Kumeeltech controls to every admin account', () => {
    const adminLabels = { ...labels, appControl: 'Kumeeltech', tarkibProControl: 'Tarkib Pro' };
    const adminItems = flattenItems(getWorkspaceNavSections('admin', adminLabels, '/admin', {
      email: 'admin@example.com',
    }));

    expect(adminItems.some((item) => item.to === '/admin/app-control' && item.label === 'Kumeeltech')).toBe(true);
    expect(adminItems.some((item) => item.to === '/admin/tarkib-pro-control' && item.label === 'Tarkib Pro')).toBe(true);
  });
});

describe('admin customer-service control', () => {
  it('exposes the full customer-service lifecycle inside the admin workspace', () => {
    const sections = getWorkspaceNavSections('admin', labels, '/admin', {});
    const customerService = sections.find((section) => section.id === 'customer-service');

    expect(customerService.items.map((entry) => entry.to)).toEqual([
      '/admin/customer-service',
      '/admin/customer-service/zamil',
      '/admin/customer-service/schools',
      '/admin/customer-service/customer-file',
      '/admin/complaints',
      '/admin/complaints/new',
      '/admin/new-order',
      '/admin/operations/customer-service-orders',
      '/admin/operations/returns',
      '/admin/customer-service/follow-ups',
      '/admin/customer-service/interactions',
    ]);
  });
});

describe('project workspace navigation', () => {
  it('uses one exact role-based project section registry', () => {
    expect(projectSections('admin')).toEqual(['overview', 'configuration', 'registry', 'execution', 'inspection', 'changes', 'reports', 'customers-audit']);
    expect(projectSections('operations_manager')).toEqual(['overview', 'configuration', 'registry', 'execution', 'inspection', 'changes', 'reports']);
    expect(projectSections('customer')).toEqual(['overview', 'reports']);
    expect(projectSections('excel_uploader')).toEqual(['registry']);
    expect(projectSections('technician')).toEqual([]);
  });

  it('links the excel uploader only to its scoped project list and registry section', () => {
    const sections = getWorkspaceNavSections('excel_uploader', {
      ...labels,
      workspace: 'Workspace',
      excelUploaderOverview: 'Order spreadsheet upload',
    }, '/excel-uploader', {}, { pathname: '/excel-uploader/projects/7' });
    const items = flattenItems(sections);

    expect(items.map((entry) => entry.to)).toContain('/excel-uploader/projects');
    expect(items.map((entry) => entry.to)).toContain('/excel-uploader/projects/7?section=registry');
    expect(items.some((entry) => entry.to.includes('configuration'))).toBe(false);
  });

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

  it('gives the system owner a permanent explicit school-project control entry', () => {
    const ownerSections = getWorkspaceNavSections('admin', labels, '/admin', {
      systemAuthorities: ['system_owner'],
    });
    const ordinarySections = getWorkspaceNavSections('admin', labels, '/admin', {
      systemAuthorities: [],
    });
    const ownerEntry = ownerSections.find((section) => section.id === 'school-project').items[0];
    const ordinaryEntry = ordinarySections.find((section) => section.id === 'school-project').items[0];

    expect(ownerEntry).toEqual(expect.objectContaining({
      to: '/admin/projects',
      label: 'School project control',
      end: true,
    }));
    expect(ordinaryEntry.label).toBe('Projects');
  });

  it('places system-owner control first and never exposes it to an ordinary admin', () => {
    const ownerSections = getWorkspaceNavSections('admin', labels, '/admin', {
      systemAuthorities: ['system_owner'],
    });
    const ordinarySections = getWorkspaceNavSections('admin', labels, '/admin', {
      systemAuthorities: [],
    });

    expect(ownerSections[0]).toEqual(expect.objectContaining({
      id: 'system-owner',
      title: 'Executive control',
    }));
    expect(ownerSections[0].items.map((item) => item.to)).toEqual(['/admin/system-control']);
    expect(flattenItems(ownerSections).filter((item) => item.to === '/admin/system-control')).toHaveLength(1);
    expect(flattenItems(ordinarySections).some((item) => item.to === '/admin/system-control')).toBe(false);
  });

  it('shows every school project destination while a project is open', () => {
    const sections = getWorkspaceNavSections('admin', labels, '/admin', {}, {
      pathname: '/admin/projects/7',
    });
    const projectSection = sections.find((section) => section.id === 'school-project');

    expect(projectSection.items.map((item) => item.to)).toEqual([
      '/admin/projects',
      '/admin/projects/new',
      '/admin/projects/7?section=overview',
      '/admin/projects/7?section=configuration',
      '/admin/projects/7?section=registry',
      '/admin/projects/7?section=execution',
      '/admin/projects/7?section=inspection',
      '/admin/projects/7?section=changes',
      '/admin/projects/7?section=reports',
      '/admin/projects/7?section=customers-audit',
    ]);
  });

  it('omits admin-only customer audit from operations project deep links', () => {
    const sections = getWorkspaceNavSections('operations_manager', labels, '/operations-manager', {}, {
      pathname: '/operations-manager/projects/7',
    });
    const links = sections.find((section) => section.id === 'school-project').items.map((entry) => entry.to);
    expect(links).toContain('/operations-manager/projects/7?section=inspection');
    expect(links).toContain('/operations-manager/projects/7?section=reports');
    expect(links).not.toContain('/operations-manager/projects/7?section=customers-audit');
  });
});

describe('accountant navigation', () => {
  const accountantLabels = { ...labels, accounting: 'Accounting', accountingOverview: 'Accounting summary', additionalWorks: 'Additional works' };

  it('shows only the accounting section with the additional-works queue', () => {
    const sections = getWorkspaceNavSections('accountant', accountantLabels, '/accountant');
    expect(sections.map((section) => section.id)).toEqual(['accounting']);
    expect(sections[0].items.map((entry) => [entry.to, entry.label])).toEqual([
      ['/accountant', 'Accounting summary'],
      ['/accountant/additional-works', 'Additional works'],
    ]);
  });
});

describe('daily monitoring navigation', () => {
  it('links to its own route, not a removed anchor', () => {
    const cases = [['admin', '/admin'], ['operations_manager', '/operations-manager']];
    for (const [role, base] of cases) {
      const items = flattenItems(getWorkspaceNavSections(role, labels, base, {}));
      const monitoring = items.find((entry) => entry.label === 'Daily monitoring report');
      expect(monitoring.to).toBe(`${base}/daily-monitoring`);
    }
  });
});

describe('finance navigation', () => {
  const financeLabels = new Proxy({}, { get: (_t, key) => String(key) });
  const paths = (sections) => sections.flatMap((s) => s.items.map((i) => i.to));
  const owner = { role: 'admin', systemAuthorities: ['system_owner'] };

  it('leaves the admin and accountant sections unchanged when finance is disabled', () => {
    const admin = paths(getWorkspaceNavSections('admin', financeLabels, '/admin', owner, { financeEnabled: false }));
    expect(admin.filter((to) => to.startsWith('/admin/accounting') || to === '/admin/finance-settings')).toEqual([]);
    expect(paths(getWorkspaceNavSections('admin', financeLabels, '/admin', owner))).toEqual(admin);
    const accountant = paths(getWorkspaceNavSections('accountant', financeLabels, '/accountant', { role: 'accountant' }, { financeEnabled: false }));
    expect(accountant).toEqual(['/accountant', '/accountant/additional-works']);
  });

  it('adds the admin accounting group and the owner settings item only when finance is enabled', () => {
    const on = paths(getWorkspaceNavSections('admin', financeLabels, '/admin', owner, { financeEnabled: true }));
    expect(on).toEqual(expect.arrayContaining([
      '/admin/accounting', '/admin/accounting/requests', '/admin/accounting/customers', '/admin/accounting/bank',
      '/admin/accounting/contractors', '/admin/accounting/reports', '/admin/finance-settings',
    ]));
    const nonOwner = paths(getWorkspaceNavSections('admin', financeLabels, '/admin', { role: 'admin' }, { financeEnabled: true }));
    expect(nonOwner).toContain('/admin/accounting/bank');
    expect(nonOwner).not.toContain('/admin/finance-settings');
  });

  it('adds the Daftra clients item only when finance and the Daftra switch are both on', () => {
    const acc = (opts) => paths(getWorkspaceNavSections('accountant', financeLabels, '/accountant', { role: 'accountant' }, opts));
    expect(acc({ financeEnabled: true })).not.toContain('/accountant/daftra-clients');
    expect(acc({ financeEnabled: true, daftraEnabled: true })).toContain('/accountant/daftra-clients');
    expect(acc({ financeEnabled: false, daftraEnabled: true })).not.toContain('/accountant/daftra-clients');
    const admin = (opts) => paths(getWorkspaceNavSections('admin', financeLabels, '/admin', owner, opts));
    expect(admin({ financeEnabled: true })).not.toContain('/admin/accounting/daftra-clients');
    expect(admin({ financeEnabled: true, daftraEnabled: true })).toContain('/admin/accounting/daftra-clients');
  });

  it('puts the accountant setup guide first among the finance items, only when finance is on', () => {
    const acc = (opts) => paths(getWorkspaceNavSections('accountant', financeLabels, '/accountant', { role: 'accountant' }, opts));
    expect(acc({ financeEnabled: true }).slice(0, 3)).toEqual(['/accountant', '/accountant/additional-works', '/accountant/setup']);
    expect(acc({ financeEnabled: false })).not.toContain('/accountant/setup');
  });

  it('adds the installation accounting item only when finance and the installation switch are both on', () => {
    const acc = (opts) => paths(getWorkspaceNavSections('accountant', financeLabels, '/accountant', { role: 'accountant' }, opts));
    expect(acc({ financeEnabled: true })).not.toContain('/accountant/installations');
    expect(acc({ financeEnabled: true, installationEnabled: true })).toContain('/accountant/installations');
    expect(acc({ financeEnabled: false, installationEnabled: true })).not.toContain('/accountant/installations');
    const admin = (opts) => paths(getWorkspaceNavSections('admin', financeLabels, '/admin', owner, opts));
    expect(admin({ financeEnabled: true })).not.toContain('/admin/accounting/installations');
    expect(admin({ financeEnabled: true, installationEnabled: true })).toContain('/admin/accounting/installations');
  });

  it('gives the accountant the five finance items when enabled', () => {
    const on = paths(getWorkspaceNavSections('accountant', financeLabels, '/accountant', { role: 'accountant' }, { financeEnabled: true }));
    expect(on).toEqual(expect.arrayContaining(['/accountant/requests', '/accountant/customers', '/accountant/bank', '/accountant/contractors', '/accountant/reports']));
  });
});

describe('field projects navigation', () => {
  const found = (role, navigation) => flattenItems(
    getWorkspaceNavSections(role, { workProjects: 'المشاريع الميدانية' }, `/${role.replace('_', '-')}`, {}, navigation),
  ).filter((entry) => entry.label === 'المشاريع الميدانية').map((entry) => entry.to);

  it('shows the item to admins and operations managers only when the section is enabled', () => {
    expect(found('admin', { workProjectsEnabled: true })).toEqual(['/admin/work-projects']);
    expect(found('operations_manager', { workProjectsEnabled: true })).toEqual(['/operations-manager/work-projects']);
    expect(found('admin', { workProjectsEnabled: false })).toEqual([]);
    expect(found('operations_manager', {})).toEqual([]);
    ['customer_service', 'technician', 'accountant', 'excel_uploader', 'customer'].forEach((role) => {
      expect(found(role, { workProjectsEnabled: true })).toEqual([]);
    });
  });

  it('hides the old school project group once field projects are on, except inside an old project', () => {
    const hasOld = (role, navigation) => getWorkspaceNavSections(role, labels, `/${role.replace('_', '-')}`, {}, navigation)
      .some((section) => section.id === 'school-project');
    ['admin', 'operations_manager'].forEach((role) => {
      const base = `/${role.replace('_', '-')}`;
      expect(hasOld(role, { workProjectsEnabled: false, pathname: base })).toBe(true);
      expect(hasOld(role, { workProjectsEnabled: true, pathname: base })).toBe(false);
      expect(hasOld(role, { workProjectsEnabled: true, pathname: `${base}/work-projects` })).toBe(false);
      expect(hasOld(role, { workProjectsEnabled: true, pathname: `${base}/projects` })).toBe(true);
      expect(hasOld(role, { workProjectsEnabled: true, pathname: `${base}/projects/12` })).toBe(true);
    });
    expect(hasOld('excel_uploader', { workProjectsEnabled: true, pathname: '/excel-uploader' })).toBe(true);
  });
});
