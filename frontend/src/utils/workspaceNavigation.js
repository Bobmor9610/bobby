import {
  FiActivity,
  FiAlertTriangle,
  FiBarChart2,
  FiBell,
  FiBookOpen,
  FiCalendar,
  FiClipboard,
  FiClock,
  FiFileText,
  FiGrid,
  FiHome,
  FiKey,
  FiList,
  FiMessageSquare,
  FiPlusCircle,
  FiRefreshCw,
  FiRotateCcw,
  FiSearch,
  FiSettings,
  FiShield,
  FiSmartphone,
  FiTool,
  FiUpload,
  FiUser,
  FiUsers,
} from 'react-icons/fi';

const ICONS = {
  activity: FiActivity,
  alertTriangle: FiAlertTriangle,
  barChart: FiBarChart2,
  bell: FiBell,
  book: FiBookOpen,
  calendar: FiCalendar,
  clipboard: FiClipboard,
  clock: FiClock,
  fileText: FiFileText,
  grid: FiGrid,
  home: FiHome,
  key: FiKey,
  list: FiList,
  message: FiMessageSquare,
  phone: FiMessageSquare,
  plus: FiPlusCircle,
  refresh: FiRefreshCw,
  rotate: FiRotateCcw,
  search: FiSearch,
  settings: FiSettings,
  shield: FiShield,
  smartphone: FiSmartphone,
  tool: FiTool,
  upload: FiUpload,
  user: FiUser,
  users: FiUsers,
};

function item(to, label, iconKey, options = {}) {
  return {
    to,
    label,
    icon: ICONS[iconKey] || FiGrid,
    ...options,
  };
}

const PROJECT_SECTIONS = Object.freeze({
  admin: Object.freeze(['overview', 'configuration', 'registry', 'execution', 'inspection', 'changes', 'reports', 'customers-audit']),
  operations_manager: Object.freeze(['overview', 'configuration', 'registry', 'execution', 'inspection', 'changes', 'reports']),
  customer: Object.freeze(['overview', 'reports']),
  excel_uploader: Object.freeze(['registry']),
});

export const projectSections = (role) => [...(PROJECT_SECTIONS[role] || [])];
export const isTechnicianOrderPath = (pathname) => /^\/technician\/orders\/[^/]+\/?$/.test(String(pathname || ''));

const canManageTechnicianTeam = (user = {}) => {
  const technician = user?.technician || {};
  return (
    String(technician.teamRole || technician.team_role || '').trim() === 'manager' &&
    !String(technician.managerTechnicianId || technician.manager_technician_id || '').trim()
  );
};

function getSchoolProjectSection(role, labels, workspaceBasePath, navigation = {}, options = {}) {
  const pathname = String(navigation.pathname || '');
  const projectMatch = pathname.match(new RegExp(`^${workspaceBasePath}/projects/([^/]+?)/?$`));
  const projectId = projectMatch?.[1] && projectMatch[1] !== 'new' ? projectMatch[1] : '';
  const projectPath = projectId ? `${workspaceBasePath}/projects/${projectId}` : '';
  const items = [
    item(
      `${workspaceBasePath}/projects`,
      options.isSystemOwner ? labels.schoolProjectDashboard : labels.projects,
      'clipboard',
      { end: true }
    ),
  ];
  if (role !== 'excel_uploader') items.push(item(`${workspaceBasePath}/projects/new`, labels.projectSetup, 'plus'));

  if (projectPath) {
    const definitions = {
      overview: [labels.projectOverview, 'grid'],
      configuration: [labels.projectConfiguration, 'settings'],
      registry: [labels.schoolRegistry, 'search'],
      execution: [labels.projectExecution, 'activity'],
      inspection: [labels.projectInspection, 'shield'],
      changes: [labels.projectChanges, 'refresh'],
      reports: [labels.projectReports, 'barChart'],
      'customers-audit': [labels.projectCustomersAudit, 'users'],
    };
    items.push(...projectSections(role).map((section) => {
      const [label, iconKey] = definitions[section];
      return item(`${projectPath}?section=${section}`, label, iconKey, {
        activeSearch: `?section=${section}`,
        activeWhenSearchEmpty: section === 'overview',
      });
    }));
  }

  return {
    id: 'school-project',
    title: labels.schoolProject,
    grouped: true,
    items,
  };
}

// Once field projects are on, the old school project group leaves the menu; its pages stay reachable
// by link, and the group comes back while one of them is open so its sub-pages can be reached.
function legacySchoolProjectSections(role, labels, workspaceBasePath, navigation = {}, options = {}) {
  const pathname = String(navigation.pathname || '');
  const insideOldProjects = pathname === `${workspaceBasePath}/projects` || pathname.startsWith(`${workspaceBasePath}/projects/`);
  if (navigation.workProjectsEnabled && !insideOldProjects) return [];
  return [getSchoolProjectSection(role, labels, workspaceBasePath, navigation, options)];
}

export function getWorkspaceNavSections(role, labels, workspaceBasePath, user = {}, navigation = {}) {
  if (role === 'admin') {
    const isSystemOwner = Array.isArray(user?.systemAuthorities) && user.systemAuthorities.includes('system_owner');
    const systemItems = [
      item(`${workspaceBasePath}/settings`, labels.settings, 'settings'),
      item(`${workspaceBasePath}/audit-logs`, labels.auditLogs, 'shield'),
      item(`${workspaceBasePath}/app-control`, labels.appControl, 'smartphone'),
      item(`${workspaceBasePath}/tarkib-pro-control`, labels.tarkibProControl, 'smartphone'),
      item(`${workspaceBasePath}/daily-monitoring`, labels.dailyMonitoring, 'clipboard'),
      item(`${workspaceBasePath}/operations-date`, labels.endOfDay, 'fileText'),
      item(`${workspaceBasePath}/performance`, labels.performancePeriods || 'الأداء الأسبوعي والشهري', 'barChart'),
      item(`${workspaceBasePath}/homepage`, labels.homepage, 'home'),
    ];

    return [
      ...(isSystemOwner ? [{
        id: 'system-owner',
        title: labels.systemOwner || labels.system,
        grouped: true,
        items: [
          item(`${workspaceBasePath}/system-control`, labels.systemControl, 'shield'),
          ...(navigation.financeEnabled ? [item(`${workspaceBasePath}/finance-settings`, labels.financeSettings, 'settings')] : []),
        ],
      }] : []),
      {
        id: 'administration',
        title: labels.administration,
        grouped: true,
        items: [
          item(workspaceBasePath, labels.commandCenter, 'grid', { end: true }),
          item(`${workspaceBasePath}/accounts`, labels.accountControl, 'users'),
          item(`${workspaceBasePath}/programs`, labels.programsControl, 'tool'),
        ],
      },
      ...legacySchoolProjectSections(role, labels, workspaceBasePath, navigation, { isSystemOwner }),
      ...(navigation.financeEnabled ? [{
        id: 'accounting',
        title: labels.accounting,
        grouped: true,
        items: [
          item(`${workspaceBasePath}/accounting`, labels.accountingOverview, 'barChart', { end: true }),
          item(`${workspaceBasePath}/accounting/requests`, labels.awRequests, 'clipboard'),
          item(`${workspaceBasePath}/accounting/customers`, labels.customerAccounts, 'users'),
          item(`${workspaceBasePath}/accounting/bank`, labels.bankReconciliation, 'activity'),
          item(`${workspaceBasePath}/accounting/contractors`, labels.contractorSettlement, 'tool'),
          item(`${workspaceBasePath}/accounting/reports`, labels.financeReports, 'barChart'),
          ...(navigation.daftraEnabled ? [item(`${workspaceBasePath}/accounting/daftra-clients`, labels.daftraClients, 'users')] : []),
          ...(navigation.installationEnabled ? [item(`${workspaceBasePath}/accounting/installations`, labels.installationAccounting, 'tool')] : []),
        ],
      }] : []),
      {
        id: 'customer-service',
        title: labels.customerServiceOverview || labels.customerService || labels.workspace,
        grouped: true,
        items: [
          item(`${workspaceBasePath}/customer-service`, labels.todayFollowUp || labels.customerServiceOverview || labels.overview, 'activity', { end: true }),
          item(`${workspaceBasePath}/customer-service/zamil`, labels.zamilFollowUp, 'phone'),
          item(`${workspaceBasePath}/customer-service/schools`, labels.schoolCoordination, 'calendar'),
          item(`${workspaceBasePath}/customer-service/customer-file`, labels.customerFile || labels.customerServiceOverview || labels.overview, 'search', { end: true }),
          item(`${workspaceBasePath}/complaints`, labels.complaints, 'alertTriangle', { end: true }),
          item(`${workspaceBasePath}/complaints/new`, labels.newComplaint, 'message'),
          item(`${workspaceBasePath}/new-order`, labels.newOrder, 'plus'),
          item(`${workspaceBasePath}/operations/customer-service-orders`, labels.customerServiceOrders, 'clipboard'),
          item(`${workspaceBasePath}/operations/returns`, labels.customerReturns || labels.returns, 'rotate'),
          item(`${workspaceBasePath}/customer-service/follow-ups`, labels.followUp || labels.followUpLog, 'clock'),
          item(`${workspaceBasePath}/customer-service/interactions`, labels.communicationLog || labels.followUpLog, 'message'),
        ],
      },
      {
        id: 'operations',
        title: labels.operations,
        grouped: true,
        items: [
          item(`${workspaceBasePath}/operations`, labels.operationsBoard, 'activity', { end: true }),
          item(`${workspaceBasePath}/operations/orders`, labels.allOrders, 'list', { end: true }),
          item(`${workspaceBasePath}/complaints`, labels.complaints, 'alertTriangle', { end: true }),
          item(`${workspaceBasePath}/operations/whatsapp`, 'فرز واتساب / WhatsApp triage', 'messageCircle'),
          item(`${workspaceBasePath}/operations/assignments`, labels.assignments, 'users'),
          item(`${workspaceBasePath}/operations/returns`, labels.returns, 'refresh'),
          item(`${workspaceBasePath}/closure-monitor`, labels.closureMonitor, 'key'),
          item(`${workspaceBasePath}/field-guide`, labels.fieldGuide, 'book'),
          item(`${workspaceBasePath}/operations/teams`, labels.installationTeams, 'users'),
          ...(navigation.workProjectsEnabled ? [item(`${workspaceBasePath}/work-projects`, labels.workProjects, 'clipboard')] : []),
          item(`${workspaceBasePath}/excel-import`, labels.excelSync, 'upload'),
        ],
      },
      {
        id: 'system',
        title: labels.system,
        grouped: true,
        items: systemItems,
      },
    ];
  }

  if (role === 'operations_manager') {
    return [
      {
        id: 'operations',
        title: labels.operations,
        grouped: true,
        items: [
          item(workspaceBasePath, labels.operationsDashboard, 'activity', { end: true }),
          item(`${workspaceBasePath}/orders`, labels.allOrders, 'list', { end: true }),
          item(`${workspaceBasePath}/customer-service-orders`, labels.customerServiceOrders, 'clipboard', { end: true }),
          item(`${workspaceBasePath}/complaints`, labels.complaints, 'alertTriangle', { end: true }),
          item(`${workspaceBasePath}/follow-up`, labels.followUp, 'activity'),
          item(`${workspaceBasePath}/assignments`, labels.assignments, 'users'),
          item(`${workspaceBasePath}/whatsapp`, 'فرز واتساب / WhatsApp triage', 'messageCircle'),
          item(`${workspaceBasePath}/returns`, labels.returns, 'refresh'),
          item(`${workspaceBasePath}/closure-monitor`, labels.closureMonitor, 'key'),
          item(`${workspaceBasePath}/field-guide`, labels.fieldGuide, 'book'),
          item(`${workspaceBasePath}/teams`, labels.installationTeams, 'users'),
          ...(navigation.workProjectsEnabled ? [item(`${workspaceBasePath}/work-projects`, labels.workProjects, 'clipboard')] : []),
        ],
      },
      ...legacySchoolProjectSections(role, labels, workspaceBasePath, navigation),
      {
        id: 'reports',
        title: labels.reports,
        grouped: true,
        items: [
          item(`${workspaceBasePath}/system-control`, labels.systemControl, 'shield'),
          item(`${workspaceBasePath}/daily-monitoring`, labels.dailyMonitoring, 'clipboard'),
          item(`${workspaceBasePath}/operations-date`, labels.endOfDay, 'fileText'),
          item(`${workspaceBasePath}/performance`, labels.performancePeriods || 'الأداء الأسبوعي والشهري', 'barChart'),
        ],
      },
    ];
  }

  if (role === 'customer_service') {
    return [
      {
        id: 'customer-service',
        title: labels.workspace,
        grouped: true,
        items: [
          item(workspaceBasePath, labels.todayFollowUp || labels.customerServiceOverview || labels.overview, 'activity', { end: true }),
          item(`${workspaceBasePath}/zamil`, labels.zamilFollowUp, 'phone'),
          item(`${workspaceBasePath}/schools`, labels.schoolCoordination, 'calendar'),
          item(`${workspaceBasePath}/customer-file`, labels.customerFile || labels.customerServiceOverview || labels.overview, 'search', { end: true }),
          item(`${workspaceBasePath}/complaints`, labels.complaints, 'alertTriangle', { end: true }),
          item(`${workspaceBasePath}/complaints/new`, labels.newComplaint, 'message'),
          item(`${workspaceBasePath}/new-order`, labels.newOrder || labels.customerServiceOverview || labels.overview, 'plus'),
          item(`${workspaceBasePath}/orders`, labels.customerServiceOrders, 'clipboard'),
          item(`${workspaceBasePath}/returns`, labels.customerReturns || labels.returns, 'rotate'),
          item(`${workspaceBasePath}/follow-ups`, labels.followUp || labels.followUpLog, 'clock'),
          item(`${workspaceBasePath}/interactions`, labels.communicationLog || labels.followUpLog, 'message'),
        ],
      },
    ];
  }

  if (role === 'technician') {
    const taskItems = [
      item(`${workspaceBasePath}/closure`, labels.closureCenter, 'key'),
      item(`${workspaceBasePath}/follow-up`, labels.followUp, 'activity'),
      item(`${workspaceBasePath}/returns`, labels.returns, 'refresh'),
      item(`${workspaceBasePath}/completed`, labels.completedOrders, 'fileText'),
      item(`${workspaceBasePath}/additional-works`, labels.additionalWorks, 'fileText'),
      item(`${workspaceBasePath}/announcements`, labels.announcements, 'bell'),
    ];
    if (canManageTechnicianTeam(user)) {
      taskItems.push(item(`${workspaceBasePath}/complaints`, labels.complaints, 'alertTriangle'));
      taskItems.push(item(`${workspaceBasePath}/projects`, labels.projectOrders, 'clipboard'));
      taskItems.push(item(`${workspaceBasePath}/team`, labels.installationTeams, 'users'));
    } else {
      taskItems.push(item(`${workspaceBasePath}/project-tasks`, labels.projectTasks, 'clipboard'));
    }

    return [
      {
        id: 'overview',
        title: labels.overview,
        grouped: true,
        items: [
          item(workspaceBasePath, labels.technicianOverview || labels.taskOverview, 'grid', { activeSearch: true }),
          item(`${workspaceBasePath}?scope=today`, labels.daily, 'calendar', { activeSearch: true, activeSearchPrefixes: ['?scope=custom'] }),
          item(`${workspaceBasePath}?scope=tomorrow`, labels.tomorrow, 'calendar', { activeSearch: true }),
          item(`${workspaceBasePath}?scope=week`, labels.weekly, 'calendar', { activeSearch: true }),
        ],
      },
      {
        id: 'tasks',
        title: labels.tasks,
        grouped: true,
        items: taskItems,
      },
      {
        id: 'account',
        title: labels.account,
        grouped: true,
        items: [item(`${workspaceBasePath}/account`, labels.myAccount, 'user')],
      },
    ];
  }

  if (role === 'customer') {
    return [
      {
        id: 'portal',
        title: labels.workspace,
        items: [item(workspaceBasePath, labels.customerOverview, 'home', { end: true })],
      },
    ];
  }

  if (role === 'accountant') {
    const financeItems = navigation.financeEnabled ? [
      item(`${workspaceBasePath}/setup`, labels.setupGuide, 'book'),
      item(`${workspaceBasePath}/requests`, labels.awRequests, 'clipboard'),
      item(`${workspaceBasePath}/customers`, labels.customerAccounts, 'users'),
      item(`${workspaceBasePath}/bank`, labels.bankReconciliation, 'activity'),
      item(`${workspaceBasePath}/contractors`, labels.contractorSettlement, 'tool'),
      item(`${workspaceBasePath}/reports`, labels.financeReports, 'barChart'),
      ...(navigation.daftraEnabled ? [item(`${workspaceBasePath}/daftra-clients`, labels.daftraClients, 'users')] : []),
      ...(navigation.installationEnabled ? [item(`${workspaceBasePath}/installations`, labels.installationAccounting, 'tool')] : []),
    ] : [];
    return [
      {
        id: 'accounting',
        title: labels.accounting,
        grouped: true,
        items: [
          item(workspaceBasePath, labels.accountingOverview, 'barChart', { end: true }),
          item(`${workspaceBasePath}/additional-works`, labels.additionalWorks, 'fileText'),
          ...financeItems,
        ],
      },
    ];
  }

  if (role === 'excel_uploader') {
    return [
      {
        id: 'upload',
        title: labels.workspace,
        items: [item(workspaceBasePath, labels.excelUploaderOverview, 'upload', { end: true })],
      },
      getSchoolProjectSection(role, labels, workspaceBasePath, navigation),
    ];
  }

  return [
    {
      id: 'default',
      title: labels.workspace,
      items: [item(workspaceBasePath, labels.overview, 'grid', { end: true })],
    },
  ];
}
