import React, { useCallback, useEffect, useMemo, useState } from 'react';
import toast from 'react-hot-toast';
import { Link } from 'react-router-dom';
import { FiActivity, FiCalendar, FiCheckCircle, FiClipboard, FiCopy, FiGrid, FiHome, FiKey, FiPlus, FiPower, FiRefreshCw, FiSettings, FiShield, FiSlash, FiTrash2, FiUpload, FiUsers, FiWifiOff } from 'react-icons/fi';
import { useAuth } from '../context/AuthContext';
import { useLang } from '../context/LangContext';
import { adminUsersService } from '../services/api';
import { getTechnicianCoverageLabels, technicianCoverageOptions } from '../utils/technicianCoverage';
import { toggleManagedRole } from '../utils/workspaceRoles';
import ExecutiveOperationsCard from '../components/operations/Dashboard/ExecutiveOperationsCard';

const LICENSE_API_ORIGIN = process.env.REACT_APP_LICENSE_API_ORIGIN || '';
const PROGRAMS_STORAGE_KEY = 'kumeel-linked-programs-v2';
const ADMIN_TOKEN_STORAGE_KEY = 'kumeel-license-admin-token-v1';
const DEFAULT_PROGRAMS = ['accounting-desktop', 'maps-dispatch', 'work-orders-manager', 'work-orders-android'];

const copy = {
  ar: {
    title: 'مركز قيادة الإدارة',
    subtitle: 'العقل المدبر للنظام: إدارة الحسابات والتشغيل الميداني والمحتوى والبرامج والأجهزة من نقطة تحكم واحدة.',
    commandEyebrow: 'لوحة التحكم الشاملة',
    commandTitle: 'أدوات الإدارة الأساسية',
    commandHint: 'اختر مجال العمل المطلوب مباشرة. الأدوات مرتبة حسب التشغيل، الحسابات، المحتوى، والنظام.',
    openTool: 'فتح الأداة',
    tools: {
      operations: ['التشغيل الميداني', 'متابعة الطلبات والفنيين والتعيينات ومؤشرات KPI.'],
      daily: ['مهام اليوم', 'مركز تنفيذ وترتيب أولويات اليوم وإجراءات الطلبات.'],
      weekly: ['خطة الأسبوع', 'موازنة أحمال الفرق ومراجعة مخاطر الأسبوع القادم.'],
      excel: ['مزامنة الإكسل', 'رفع الملفات والتحقق منها وتسليم الطلبات للتشغيل.'],
      accounts: ['الحسابات والصلاحيات', 'إنشاء الحسابات وربط الأدوار ومراجعة ملفات الفنيين.'],
      programs: ['البرامج والأجهزة', 'إدارة البرامج المربوطة والأجهزة وكلمات المرور.'],
      homepage: ['واجهة الموقع العامة', 'تعديل الصفحة الرئيسية والمحتوى المرئي للزوار.'],
      settings: ['إعدادات النظام', 'مراجعة الصحة العامة والفوتر والبنية الحالية.'],
      audit: ['Audit Logs', 'مراجعة الدخول وتغيير الحالات وتعيين الفنيين.'],
      reports: ['تاريخ التشغيل والتقارير', 'ضبط يوم التشغيل وتصدير تقارير نهاية اليوم.'],
    },
    tokenLabel: 'رمز الإدارة',
    tokenPlaceholder: 'ADMIN_TOKEN',
    saveToken: 'حفظ الرمز',
    appLabel: 'معرف البرنامج',
    addProgram: 'إضافة برنامج',
    refresh: 'تحديث',
    start: 'تشغيل البرنامج',
    stop: 'إيقاف البرنامج',
    allow: 'سماح',
    block: 'حظر',
    appPassword: 'كلمة مرور التطبيق',
    appPasswordPlaceholder: 'اتركها فارغة لإلغاء كلمة المرور',
    saveAppPassword: 'حفظ كلمة المرور',
    clearAppPassword: 'إلغاء كلمة المرور',
    passwordOn: 'كلمة المرور مفعلة',
    passwordOff: 'كلمة المرور غير مفعلة',
    noDevices: 'لا توجد أجهزة لهذا البرنامج بعد.',
    programDeleted: 'تم حذف البرنامج من لوحة التحكم',
    devices: 'الأجهزة',
    status: 'الحالة',
    lastSeen: 'آخر ظهور',
    version: 'الإصدار',
    note: 'ملاحظة',
    programOn: 'يعمل',
    programOff: 'موقوف',
    allowed: 'مسموح',
    blocked: 'محظور',
    connected: 'متصل بالتحكم',
    disconnected: 'تعذر الاتصال',
    tokenHint: 'يتم حفظ الرمز داخل هذا المتصفح فقط، وتستخدمه الصفحة للاتصال بلوحة Cloudflare Worker.',
    apiHint: 'API الحالي',
    emptyToken: 'أدخل رمز الإدارة أولاً.',
    saved: 'تم الحفظ',
    updated: 'تم تحديث التحكم',
    failed: 'تعذر تنفيذ الطلب. تحقق من الرمز أو إعدادات Cloudflare.',
    customerAccessTitle: 'توليد حساب عميل',
    customerAccessSubtitle: 'يمكن للإدارة إنشاء إيميل وكلمة مرور للعميل ثم تسليمها له للدخول إلى بوابة العميل.',
    customerName: 'اسم العميل',
    customerEmail: 'إيميل العميل',
    customerPassword: 'كلمة المرور',
    generatePassword: 'توليد كلمة مرور',
    createCustomer: 'إنشاء حساب العميل',
    customerCreated: 'تم إنشاء حساب العميل',
    copyCredentials: 'نسخ بيانات الدخول',
    copied: 'تم النسخ',
    customerCreateFailed: 'تعذر إنشاء حساب العميل.',
    accountsTitle: 'إدارة الحسابات',
    accountsSubtitle: 'إنشاء الحسابات الداخلية وتعديل الدور أو الحالة أو كلمة المرور من مكان واحد.',
    controlSections: 'أقسام التحكم',
    accessSection: 'اتصال التحكم',
    accessSectionHint: 'إعداد رمز الإدارة وربط البرامج التي يتم التحكم بها عبر Cloudflare Worker.',
    programsSection: 'البرامج والأجهزة',
    programsSectionHint: 'تشغيل البرامج، إيقافها، وإدارة الأجهزة المصرح لها.',
    overviewSection: 'ملخص الإدارة',
    programsCount: 'البرامج',
    devicesCount: 'الأجهزة',
    enabledPrograms: 'برامج تعمل',
    blockedDevices: 'أجهزة محظورة',
    accountName: 'الاسم',
    accountEmail: 'البريد',
    accountRole: 'الدور',
    accountStatus: 'الحالة',
    accountPassword: 'كلمة مرور جديدة',
    accountWorkspaceRoles: 'صلاحيات مساحات العمل',
    technicianPhone: 'جوال الفني',
    technicianCoverage: 'نطاق التغطية',
    technicianCoverageHelp: 'اختر مدينة أو أكثر، أو منطقة كاملة، بحسب نطاق عمل الفني.',
    technicianMissingCoverage: 'حساب فني بدون نطاق تغطية',
    technicianExcelCode: 'كود الفني من الإكسل',
    technicianLinked: 'مرتبط بسجل فني',
    technicianNotLinked: 'حساب بدون سجل فني',
    accountHealthTitle: 'فحص الحسابات',
    accountHealthSubtitle: 'ملخص سريع يكشف الحسابات النشطة والمتعددة ومشاكل ربط الفنيين قبل أن تؤثر على التشغيل.',
    accountTotal: 'إجمالي الحسابات',
    activeAccounts: 'حسابات نشطة',
    inactiveAccounts: 'حسابات معطلة',
    multiRoleAccounts: 'حسابات متعددة الصلاحيات',
    technicianIssues: 'مشاكل حسابات الفنيين',
    technicianMissingProfile: 'حساب فني بدون سجل فني',
    technicianMissingCode: 'حساب فني بدون كود إكسل',
    noAccountIssues: 'لا توجد مشاكل ظاهرة في حسابات الفنيين.',
    accountIssue: 'يحتاج مراجعة',
    multiRole: 'متعدد الصلاحيات',
    createAccount: 'إنشاء حساب',
    updateAccount: 'تحديث الحساب',
    refreshAccounts: 'تحديث الحسابات',
    active: 'نشط',
    inactive: 'معطل',
    accountCreated: 'تم إنشاء الحساب',
    accountUpdated: 'تم تحديث الحساب',
    accountDeleted: 'تم حذف الحساب والهوية المرتبطة',
    deleteAccount: 'حذف الحساب',
    deleteAccountConfirm: 'سيتم حذف الحساب وهوية تسجيل الدخول نهائيًا. هل تريد المتابعة؟',
    supabaseManaged: 'Supabase Auth',
    legacyAuth: 'حساب قديم',
    accountsFailed: 'تعذر تحميل أو تحديث الحسابات.',
    accountCreateSection: 'إنشاء حساب جديد',
    accountCreateHint: 'أنشئ الحساب وحدد مساحات العمل المطلوبة فقط. تظهر حقول الفني عند اختيار صلاحية الفني.',
    accountDirectory: 'دليل الحسابات',
    accountDirectoryHint: 'راجع الحسابات الحالية وعدّل صلاحيات كل حساب بشكل مستقل.',
    accountSearch: 'ابحث بالاسم أو البريد أو الدور',
    roles: {
      admin: 'الإدارة',
      customer_service: 'خدمة العملاء',
      operations_manager: 'مدير العمليات',
      excel_uploader: 'رافع الإكسل',
      accountant: 'المحاسب',
      technician: 'الفني',
      customer: 'العميل',
    },
  },
  en: {
    title: 'Admin Command Center',
    subtitle: 'The system control room: manage accounts, field operations, content, programs, and devices from one place.',
    commandEyebrow: 'Full control workspace',
    commandTitle: 'Core admin tools',
    commandHint: 'Open the required domain directly. Tools are grouped around operations, accounts, content, and system control.',
    openTool: 'Open tool',
    tools: {
      operations: ['Field operations', 'Review orders, technicians, assignments, and KPI signals.'],
      daily: ['Today command center', 'Prioritize today execution and act on service orders.'],
      weekly: ['Weekly plan', 'Balance team capacity and review upcoming risks.'],
      excel: ['Excel sync', 'Upload, validate, and hand clean orders to operations.'],
      accounts: ['Accounts and permissions', 'Create accounts, assign roles, and review technician profiles.'],
      programs: ['Programs and devices', 'Manage linked programs, devices, and passwords.'],
      homepage: ['Public homepage', 'Edit the public landing page and visitor content.'],
      settings: ['System settings', 'Review health, footer content, and infrastructure.'],
      audit: ['Audit Logs', 'Review logins, status changes, and technician assignments.'],
      reports: ['Operational date and reports', 'Set the operating day and export end-of-day reports.'],
    },
    tokenLabel: 'Admin token',
    tokenPlaceholder: 'ADMIN_TOKEN',
    saveToken: 'Save token',
    appLabel: 'Program ID',
    addProgram: 'Add program',
    refresh: 'Refresh',
    start: 'Start program',
    stop: 'Stop program',
    allow: 'Allow',
    block: 'Block',
    appPassword: 'App password',
    appPasswordPlaceholder: 'Leave empty to disable the password',
    saveAppPassword: 'Save password',
    clearAppPassword: 'Clear password',
    passwordOn: 'Password enabled',
    passwordOff: 'Password disabled',
    noDevices: 'No devices have checked in for this program yet.',
    programDeleted: 'Program removed from control',
    devices: 'Devices',
    status: 'Status',
    lastSeen: 'Last seen',
    version: 'Version',
    note: 'Note',
    programOn: 'Running',
    programOff: 'Stopped',
    allowed: 'Allowed',
    blocked: 'Blocked',
    connected: 'Control connected',
    disconnected: 'Connection failed',
    tokenHint: 'The token is stored only in this browser and is used to call the Cloudflare Worker admin API.',
    apiHint: 'Current API',
    emptyToken: 'Enter the admin token first.',
    saved: 'Saved',
    updated: 'Control updated',
    failed: 'Request failed. Check the token or Cloudflare settings.',
    customerAccessTitle: 'Generate customer account',
    customerAccessSubtitle: 'Admins can create a customer email and password, then share them for Customer Portal access.',
    customerName: 'Customer name',
    customerEmail: 'Customer email',
    customerPassword: 'Password',
    generatePassword: 'Generate password',
    createCustomer: 'Create customer account',
    customerCreated: 'Customer account created',
    copyCredentials: 'Copy credentials',
    copied: 'Copied',
    customerCreateFailed: 'Could not create customer account.',
    accountsTitle: 'Account management',
    accountsSubtitle: 'Create internal accounts and update role, status, or password from one place.',
    controlSections: 'Control sections',
    accessSection: 'Control connection',
    accessSectionHint: 'Set the admin token and linked programs controlled through the Cloudflare Worker.',
    programsSection: 'Programs and devices',
    programsSectionHint: 'Start or stop programs and manage approved devices.',
    overviewSection: 'Admin summary',
    programsCount: 'Programs',
    devicesCount: 'Devices',
    enabledPrograms: 'Running programs',
    blockedDevices: 'Blocked devices',
    accountName: 'Name',
    accountEmail: 'Email',
    accountRole: 'Role',
    accountStatus: 'Status',
    accountPassword: 'New password',
    accountWorkspaceRoles: 'Workspace permissions',
    technicianPhone: 'Technician phone',
    technicianCoverage: 'Coverage',
    technicianCoverageHelp: 'Choose one or more cities, or an entire region, based on the technician coverage.',
    technicianMissingCoverage: 'Technician account without coverage',
    technicianExcelCode: 'Excel technician code',
    technicianLinked: 'Linked technician profile',
    technicianNotLinked: 'Account without technician profile',
    accountHealthTitle: 'Account health',
    accountHealthSubtitle: 'A quick summary that exposes active accounts, multi-role users, and technician linking issues before they affect operations.',
    accountTotal: 'Total accounts',
    activeAccounts: 'Active accounts',
    inactiveAccounts: 'Inactive accounts',
    multiRoleAccounts: 'Multi-role accounts',
    technicianIssues: 'Technician account issues',
    technicianMissingProfile: 'Technician account without profile',
    technicianMissingCode: 'Technician account without Excel code',
    noAccountIssues: 'No visible technician account issues.',
    accountIssue: 'Needs review',
    multiRole: 'Multi-role',
    createAccount: 'Create account',
    updateAccount: 'Update account',
    refreshAccounts: 'Refresh accounts',
    active: 'Active',
    inactive: 'Inactive',
    accountCreated: 'Account created',
    accountUpdated: 'Account updated',
    accountDeleted: 'Account and linked identity deleted',
    deleteAccount: 'Delete account',
    deleteAccountConfirm: 'This permanently deletes the account and its sign-in identity. Continue?',
    supabaseManaged: 'Supabase Auth',
    legacyAuth: 'Legacy account',
    accountsFailed: 'Could not load or update accounts.',
    accountCreateSection: 'Create a new account',
    accountCreateHint: 'Create an account and select only the required workspaces. Technician fields appear when that role is selected.',
    accountDirectory: 'Account directory',
    accountDirectoryHint: 'Review current accounts and update each account independently.',
    accountSearch: 'Search by name, email, or role',
    roles: {
      admin: 'Admin',
      customer_service: 'Customer service',
      operations_manager: 'Operations manager',
      excel_uploader: 'Excel uploader',
      accountant: 'Accountant',
      technician: 'Technician',
      customer: 'Customer',
    },
  },
};

const MANAGED_ROLES = ['admin', 'customer_service', 'operations_manager', 'excel_uploader', 'accountant', 'technician', 'customer'];

const getPrimaryRole = (roles = [], fallback = 'customer') => {
  const normalizedRoles = (Array.isArray(roles) ? roles : [roles]).filter((role) => MANAGED_ROLES.includes(role));
  return MANAGED_ROLES.find((role) => normalizedRoles.includes(role)) || fallback;
};

const normalizeAccountRoles = (account = {}) => {
  const roles = Array.isArray(account.workspaceRoles) && account.workspaceRoles.length
    ? account.workspaceRoles
    : [account.role || 'customer'];
  const normalizedRoles = roles.filter((role) => MANAGED_ROLES.includes(role));
  return normalizedRoles.length ? normalizedRoles : ['customer'];
};

const readJsonStorage = (key, fallback) => {
  if (typeof window === 'undefined') {
    return fallback;
  }

  try {
    const raw = window.localStorage.getItem(key);
    return raw ? JSON.parse(raw) : fallback;
  } catch {
    return fallback;
  }
};

const readTextStorage = (key) => {
  if (typeof window === 'undefined') {
    return '';
  }

  try {
    return window.localStorage.getItem(key) || '';
  } catch {
    return '';
  }
};

const writeStorage = (key, value) => {
  if (typeof window === 'undefined') {
    return;
  }

  window.localStorage.setItem(key, value);
};

const normalizePrograms = (value) => {
  const items = (Array.isArray(value) ? value : DEFAULT_PROGRAMS)
    .map((item) => String(item || '').trim().toLowerCase())
    .filter(Boolean);
  return Array.from(new Set(items)).length ? Array.from(new Set(items)) : DEFAULT_PROGRAMS;
};

const generatePassword = () => {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789';
  const bytes =
    typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function'
      ? crypto.getRandomValues(new Uint8Array(10))
      : Array.from({ length: 10 }, () => Math.floor(Math.random() * 255));
  const body = Array.from(bytes, (byte) => alphabet[byte % alphabet.length]).join('');
  return `Kc-${body}!`;
};

export default function ProgramControlWorkspace({ view = 'overview' }) {
  const { user } = useAuth();
  const { lang } = useLang();
  const ui = copy[lang] || copy.ar;
  const [token, setToken] = useState(() => readTextStorage(ADMIN_TOKEN_STORAGE_KEY));
  const [draftToken, setDraftToken] = useState(() => readTextStorage(ADMIN_TOKEN_STORAGE_KEY));
  const [programs, setPrograms] = useState(() => normalizePrograms(readJsonStorage(PROGRAMS_STORAGE_KEY, DEFAULT_PROGRAMS)));
  const [draftProgram, setDraftProgram] = useState('');
  const [states, setStates] = useState({});
  const [passwordDrafts, setPasswordDrafts] = useState({});
  const [devicePasswordDrafts, setDevicePasswordDrafts] = useState({});
  const [loading, setLoading] = useState(false);
  const [createdCustomer, setCreatedCustomer] = useState(null);
  const [adminUsers, setAdminUsers] = useState([]);
  const [accountsLoading, setAccountsLoading] = useState(false);
  const [accountForm, setAccountForm] = useState(() => ({
    name: '',
    email: '',
    role: 'customer',
    workspaceRoles: ['customer'],
    status: 'active',
    password: generatePassword(),
    phone: '',
    coverageKeys: ['riyadh'],
    excelTechnicianCode: '',
  }));
  const [accountDrafts, setAccountDrafts] = useState({});
  const [accountSearch, setAccountSearch] = useState('');
  const showOverview = view === 'overview';
  const showAccounts = view === 'accounts';
  const showPrograms = view === 'programs';

  const accountHealth = useMemo(() => {
    const users = Array.isArray(adminUsers) ? adminUsers : [];
    const technicianIssueAccounts = users.filter((account) => {
      const roles = normalizeAccountRoles(account);
      if (!roles.includes('technician')) {
        return false;
      }
      return (
        !account.technician ||
        !String(account.technician.excelTechnicianCode || '').trim() ||
        !Array.isArray(account.technician.coverageKeys) ||
        !account.technician.coverageKeys.length
      );
    });

    return {
      total: users.length,
      active: users.filter((account) => (account.status || 'active') === 'active').length,
      inactive: users.filter((account) => (account.status || 'active') !== 'active').length,
      multiRole: users.filter((account) => normalizeAccountRoles(account).length > 1).length,
      technicianIssues: technicianIssueAccounts,
    };
  }, [adminUsers]);

  const programHealth = useMemo(() => {
    const programStates = programs.map((app) => states[app] || {});
    const devices = programStates.flatMap((item) => (Array.isArray(item.devices) ? item.devices : []));
    return {
      programs: programs.length,
      devices: devices.length,
      enabled: programStates.filter((item) => item.state?.enabled !== false).length,
      blockedDevices: devices.filter((device) => device.allowed === false).length,
    };
  }, [programs, states]);

  const visibleAdminUsers = useMemo(() => {
    const query = accountSearch.trim().toLowerCase();
    if (!query) {
      return adminUsers;
    }

    return adminUsers.filter((account) =>
      [account.name, account.email, account.role, ...normalizeAccountRoles(account)]
        .some((value) => String(value || '').toLowerCase().includes(query))
    );
  }, [accountSearch, adminUsers]);

  const headers = useMemo(
    () => ({
      'content-type': 'application/json',
      authorization: `Bearer ${token}`,
      'x-admin-token': token,
    }),
    [token]
  );

  const requestAdminApi = useCallback(async (path, options = {}) => {
    if (!token) {
      throw new Error(ui.emptyToken);
    }

    const response = await fetch(`${LICENSE_API_ORIGIN}${path}`, {
      ...options,
      headers: {
        ...headers,
        ...(options.headers || {}),
      },
    });

    if (!response.ok) {
      throw new Error(await response.text());
    }

    return response.json();
  }, [headers, token, ui.emptyToken]);

  const loadPrograms = useCallback(async () => {
    if (!token) {
      return;
    }

    setLoading(true);
    const nextStates = {};

    try {
      const appsData = await requestAdminApi('/admin/api/apps');
      const remotePrograms = normalizePrograms([...DEFAULT_PROGRAMS, ...(appsData.apps || programs)]);
      if (remotePrograms.join('|') !== programs.join('|')) {
        setPrograms(remotePrograms);
        writeStorage(PROGRAMS_STORAGE_KEY, JSON.stringify(remotePrograms));
      }
      await Promise.all(
        remotePrograms.map(async (app) => {
          const data = await requestAdminApi(`/admin/api/state?app=${encodeURIComponent(app)}`);
          nextStates[app] = { ...data, status: 'ok' };
        })
      );
      setStates(nextStates);
    } catch (error) {
      toast.error(ui.failed);
      setStates((current) => ({
        ...current,
        connectionError: String(error.message || error),
      }));
    } finally {
      setLoading(false);
    }
  }, [programs, requestAdminApi, token, ui.failed]);

  useEffect(() => {
    loadPrograms();
  }, [loadPrograms]);

  const loadAdminUsers = useCallback(async () => {
    if (user?.role !== 'admin') {
      return;
    }

    setAccountsLoading(true);
    try {
      const response = await adminUsersService.list();
      const users = Array.isArray(response.data?.users) ? response.data.users : [];
      setAdminUsers(users);
      setAccountDrafts(
        users.reduce((drafts, item) => ({
          ...drafts,
          [item.id]: {
            name: item.name || '',
            role: item.role || 'customer',
            workspaceRoles: Array.isArray(item.workspaceRoles) && item.workspaceRoles.length ? item.workspaceRoles : [item.role || 'customer'],
            status: item.status || 'active',
            password: '',
            phone: item.technician?.phone || '',
            coverageKeys: item.technician?.coverageKeys?.length ? item.technician.coverageKeys : ['riyadh'],
            excelTechnicianCode: item.technician?.excelTechnicianCode || '',
          },
        }), {})
      );
    } catch {
      toast.error(ui.accountsFailed);
    } finally {
      setAccountsLoading(false);
    }
  }, [ui.accountsFailed, user?.role]);

  useEffect(() => {
    loadAdminUsers();
  }, [loadAdminUsers]);

  const saveToken = () => {
    const nextToken = draftToken.trim();
    setToken(nextToken);
    writeStorage(ADMIN_TOKEN_STORAGE_KEY, nextToken);
    toast.success(ui.saved);
  };

  const addProgram = () => {
    const nextProgram = draftProgram.trim().toLowerCase();
    if (!nextProgram) {
      return;
    }

    const nextPrograms = normalizePrograms([...programs, nextProgram]);
    setPrograms(nextPrograms);
    setDraftProgram('');
    writeStorage(PROGRAMS_STORAGE_KEY, JSON.stringify(nextPrograms));
  };

  const saveApp = async (app, enabled) => {
    const current = states[app]?.state || {};
    try {
      await requestAdminApi('/admin/api/app', {
        method: 'POST',
        body: JSON.stringify({
          app,
          enabled,
          default_allowed: current.default_allowed === true,
          message: current.message || 'تم إيقاف البرنامج من الإدارة.',
        }),
      });
      toast.success(ui.updated);
      await loadPrograms();
    } catch {
      toast.error(ui.failed);
    }
  };

  const saveDevice = async (app, device, allowed) => {
    try {
      await requestAdminApi('/admin/api/device', {
        method: 'POST',
        body: JSON.stringify({
          app,
          device_id: device.device_id,
          allowed,
          note: device.note || '',
          message: device.message || 'هذا الجهاز غير مسموح له باستخدام البرنامج.',
        }),
      });
      toast.success(ui.updated);
      await loadPrograms();
    } catch {
      toast.error(ui.failed);
    }
  };

  const saveAppPassword = async (app, password) => {
    try {
      await requestAdminApi('/admin/api/password', {
        method: 'POST',
        body: JSON.stringify({ app, password: String(password || '') }),
      });
      setPasswordDrafts((current) => ({ ...current, [app]: '' }));
      toast.success(ui.updated);
      await loadPrograms();
    } catch {
      toast.error(ui.failed);
    }
  };

  const saveDevicePassword = async (app, deviceId, password) => {
    try {
      await requestAdminApi('/admin/api/device/password', {
        method: 'POST',
        body: JSON.stringify({ app, device_id: deviceId, password: String(password || '') }),
      });
      setDevicePasswordDrafts((current) => ({ ...current, [`${app}:${deviceId}`]: '' }));
      toast.success(ui.updated);
      await loadPrograms();
    } catch {
      toast.error(ui.failed);
    }
  };

  const deleteProgram = async (app) => {
    try {
      await requestAdminApi('/admin/api/app/delete', {
        method: 'POST',
        body: JSON.stringify({ app }),
      });
      const nextPrograms = programs.filter((item) => item !== app);
      setPrograms(nextPrograms);
      writeStorage(PROGRAMS_STORAGE_KEY, JSON.stringify(nextPrograms));
      toast.success(ui.programDeleted);
      await loadPrograms();
    } catch {
      toast.error(ui.failed);
    }
  };

  const copyCreatedCredentials = async () => {
    if (!createdCustomer) {
      return;
    }

    const text = `Email: ${createdCustomer.email}\nPassword: ${createdCustomer.password}`;
    try {
      await navigator.clipboard.writeText(text);
      toast.success(ui.copied);
    } catch {
      toast(text);
    }
  };

  const updateAccountForm = (key, value) => {
    setAccountForm((current) => ({ ...current, [key]: value }));
  };

  const toggleAccountFormRole = (role) => {
    setAccountForm((current) => {
      const currentRoles = Array.isArray(current.workspaceRoles) ? current.workspaceRoles : [current.role || 'customer'];
      const nextRoles = toggleManagedRole(currentRoles, role);
      const safeRoles = nextRoles.length ? nextRoles : ['customer'];
      return {
        ...current,
        workspaceRoles: safeRoles,
        role: getPrimaryRole(safeRoles, current.role || 'customer'),
      };
    });
  };

  const toggleAccountDraftRole = (userId, role) => {
    setAccountDrafts((current) => {
      const draft = current[userId] || {};
      const currentRoles = Array.isArray(draft.workspaceRoles) ? draft.workspaceRoles : [draft.role || 'customer'];
      const nextRoles = toggleManagedRole(currentRoles, role);
      const safeRoles = nextRoles.length ? nextRoles : ['customer'];
      return {
        ...current,
        [userId]: {
          ...draft,
          workspaceRoles: safeRoles,
          role: getPrimaryRole(safeRoles, draft.role || 'customer'),
        },
      };
    });
  };

  const toggleAccountFormCoverage = (coverageKey) => {
    setAccountForm((current) => {
      const currentKeys = Array.isArray(current.coverageKeys) ? current.coverageKeys : [];
      const exists = currentKeys.includes(coverageKey);
      const nextKeys = exists ? currentKeys.filter((item) => item !== coverageKey) : [...currentKeys, coverageKey];
      return {
        ...current,
        coverageKeys: nextKeys.length ? nextKeys : [coverageKey],
      };
    });
  };

  const toggleAccountDraftCoverage = (userId, coverageKey) => {
    setAccountDrafts((current) => {
      const draft = current[userId] || {};
      const currentKeys = Array.isArray(draft.coverageKeys) ? draft.coverageKeys : [];
      const exists = currentKeys.includes(coverageKey);
      const nextKeys = exists ? currentKeys.filter((item) => item !== coverageKey) : [...currentKeys, coverageKey];
      return {
        ...current,
        [userId]: {
          ...draft,
          coverageKeys: nextKeys.length ? nextKeys : [coverageKey],
        },
      };
    });
  };

  const createManagedAccount = async (event) => {
    event.preventDefault();
    setAccountsLoading(true);
    setCreatedCustomer(null);
    try {
      const payload = {
        ...accountForm,
        role: getPrimaryRole(accountForm.workspaceRoles, accountForm.role),
        workspaceRoles: accountForm.workspaceRoles,
        coverageKeys: accountForm.workspaceRoles.includes('technician') ? accountForm.coverageKeys : [],
      };
      const response = await adminUsersService.create(payload);
      const credentials = response.data?.credentials || { email: accountForm.email, password: accountForm.password };
      setCreatedCustomer(credentials);
      setAccountForm({
        name: '',
        email: '',
        role: 'customer',
        workspaceRoles: ['customer'],
        status: 'active',
        password: generatePassword(),
        phone: '',
        coverageKeys: ['riyadh'],
        excelTechnicianCode: '',
      });
      toast.success(ui.accountCreated);
      await loadAdminUsers();
    } catch (error) {
      toast.error(error?.response?.data?.error || error?.response?.data?.message || error.message || ui.accountsFailed);
    } finally {
      setAccountsLoading(false);
    }
  };

  const updateAccountDraft = (userId, key, value) => {
    setAccountDrafts((current) => ({
      ...current,
      [userId]: {
        ...(current[userId] || {}),
        [key]: value,
      },
    }));
  };

  const updateManagedAccount = async (account) => {
    const draft = accountDrafts[account.id] || {};
    setAccountsLoading(true);
    try {
      const workspaceRoles = Array.isArray(draft.workspaceRoles) && draft.workspaceRoles.length
        ? draft.workspaceRoles
        : Array.isArray(account.workspaceRoles) && account.workspaceRoles.length
          ? account.workspaceRoles
          : [draft.role || account.role || 'customer'];
      await adminUsersService.update(account.id, {
        name: draft.name || account.name,
        role: getPrimaryRole(workspaceRoles, draft.role || account.role),
        workspaceRoles,
        status: draft.status || account.status,
        password: draft.password || '',
        phone: draft.phone || account.technician?.phone || '',
        coverageKeys: workspaceRoles.includes('technician')
          ? draft.coverageKeys?.length
            ? draft.coverageKeys
            : account.technician?.coverageKeys?.length
              ? account.technician.coverageKeys
              : ['riyadh']
          : [],
        excelTechnicianCode: draft.excelTechnicianCode || account.technician?.excelTechnicianCode || '',
      });
      toast.success(ui.accountUpdated);
      await loadAdminUsers();
    } catch (error) {
      toast.error(error?.response?.data?.error || error?.response?.data?.message || error.message || ui.accountsFailed);
    } finally {
      setAccountsLoading(false);
    }
  };

  const deleteManagedAccount = async (account) => {
    if (!window.confirm(ui.deleteAccountConfirm)) return;
    setAccountsLoading(true);
    try {
      await adminUsersService.remove(account.id);
      setAccountDrafts((current) => {
        const next = { ...current };
        delete next[account.id];
        return next;
      });
      toast.success(ui.accountDeleted);
      await loadAdminUsers();
    } catch (error) {
      toast.error(error?.response?.data?.message || error.message || ui.accountsFailed);
    } finally {
      setAccountsLoading(false);
    }
  };

  const commandTools = [
    { icon: FiActivity, copy: ui.tools.operations, to: '/admin/operations', tone: 'primary' },
    { icon: FiCalendar, copy: ui.tools.daily, to: '/admin/daily', tone: 'primary' },
    { icon: FiClipboard, copy: ui.tools.weekly, to: '/admin/weekly', tone: 'primary' },
    { icon: FiUpload, copy: ui.tools.excel, to: '/admin/excel-import', tone: 'accent' },
    { icon: FiUsers, copy: ui.tools.accounts, to: '/admin/accounts', tone: 'neutral' },
    { icon: FiGrid, copy: ui.tools.programs, to: '/admin/programs', tone: 'neutral' },
    { icon: FiHome, copy: ui.tools.homepage, to: '/admin/homepage', tone: 'accent' },
    { icon: FiSettings, copy: ui.tools.settings, to: '/admin/settings', tone: 'neutral' },
    { icon: FiShield, copy: ui.tools.audit, to: '/admin/audit-logs', tone: 'neutral' },
    { icon: FiClipboard, copy: ui.tools.reports, to: '/admin/operations-date', tone: 'neutral' },
  ];

  return (
    <section className="program-control-page admin-command-center" dir={lang === 'ar' ? 'rtl' : 'ltr'}>
      <div className="program-control-hero">
        <div>
          <p className="program-control-kicker">{user?.email || ui.connected}</p>
          <h1>{ui.title}</h1>
          <p>{ui.subtitle}</p>
        </div>
        <div className="program-control-api">
          <span>{ui.apiHint}</span>
          <strong>{LICENSE_API_ORIGIN}</strong>
        </div>
      </div>

      {showOverview ? <ExecutiveOperationsCard lang={lang} role={user?.role} /> : null}

      {showOverview ? <section className="admin-command-toolkit" aria-labelledby="admin-command-tools-title">
        <div className="admin-command-toolkit-head">
          <div>
            <p className="program-control-kicker">{ui.commandEyebrow}</p>
            <h2 id="admin-command-tools-title">{ui.commandTitle}</h2>
            <p>{ui.commandHint}</p>
          </div>
          <span className="admin-command-toolkit-count">{commandTools.length}</span>
        </div>
        <div className="admin-command-tool-grid">
          {commandTools.map((tool) => {
            const Icon = tool.icon;
            const content = (
              <>
                <span className="admin-command-tool-icon"><Icon aria-hidden="true" /></span>
                <span className="admin-command-tool-copy">
                  <strong>{tool.copy[0]}</strong>
                  <small>{tool.copy[1]}</small>
                </span>
                <span className="admin-command-tool-open">{ui.openTool}</span>
              </>
            );

            return tool.to ? (
              <Link className={`admin-command-tool-card ${tool.tone}`} key={tool.to} to={tool.to}>{content}</Link>
            ) : (
              <a className={`admin-command-tool-card ${tool.tone}`} href={tool.href} key={tool.href}>{content}</a>
            );
          })}
        </div>
      </section> : null}

      <nav className="program-control-nav" aria-label={ui.controlSections}>
        <Link className={showOverview ? 'active' : ''} to="/admin">{ui.commandTitle}</Link>
        <Link className={showAccounts ? 'active' : ''} to="/admin/accounts">{ui.accountsTitle}</Link>
        <Link className={showPrograms ? 'active' : ''} to="/admin/programs">{ui.programsSection}</Link>
      </nav>

      {showOverview ? <section className="program-control-summary-panel">
        <div className="program-control-summary-head">
          <p className="program-control-kicker">{ui.overviewSection}</p>
          <h2>{ui.overviewSection}</h2>
        </div>
        <div className="program-control-summary-grid">
          <article>
            <strong>{accountHealth.total}</strong>
            <span>{ui.accountTotal}</span>
          </article>
          <article>
            <strong>{accountHealth.technicianIssues.length}</strong>
            <span>{ui.technicianIssues}</span>
          </article>
          <article>
            <strong>{programHealth.programs}</strong>
            <span>{ui.programsCount}</span>
          </article>
          <article>
            <strong>{programHealth.devices}</strong>
            <span>{ui.devicesCount}</span>
          </article>
          <article>
            <strong>{programHealth.enabled}</strong>
            <span>{ui.enabledPrograms}</span>
          </article>
          <article>
            <strong>{programHealth.blockedDevices}</strong>
            <span>{ui.blockedDevices}</span>
          </article>
        </div>
      </section> : null}

      {showPrograms ? <section className="program-control-section" id="admin-access-control">
        <div className="program-control-section-head">
          <div>
            <p className="program-control-kicker">{ui.accessSection}</p>
            <h2>{ui.accessSection}</h2>
            <p>{ui.accessSectionHint}</p>
          </div>
        </div>

        <form className="program-control-toolbar" onSubmit={(event) => {
          event.preventDefault();
          saveToken();
        }}>
          <label>
            <span>{ui.tokenLabel}</span>
            <input
              onChange={(event) => setDraftToken(event.target.value)}
              placeholder={ui.tokenPlaceholder}
              autoComplete="current-password"
              type="password"
              value={draftToken}
            />
          </label>
          <button className="btn-primary" type="submit">
            <FiShield aria-hidden="true" />
            {ui.saveToken}
          </button>
          <button className="btn-light" disabled={loading || !token} onClick={loadPrograms} type="button">
            <FiRefreshCw aria-hidden="true" />
            {ui.refresh}
          </button>
          <p>{ui.tokenHint}</p>
        </form>

        <div className="program-control-add">
          <label>
            <span>{ui.appLabel}</span>
            <input
              onChange={(event) => setDraftProgram(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === 'Enter') {
                  addProgram();
                }
              }}
              placeholder="work-orders-android"
              value={draftProgram}
            />
          </label>
          <button className="btn-primary" onClick={addProgram} type="button">
            <FiPlus aria-hidden="true" />
            {ui.addProgram}
          </button>
        </div>
      </section> : null}

      {states.connectionError ? (
        <div className="program-control-alert">
          <FiWifiOff aria-hidden="true" />
          <span>{ui.disconnected}</span>
        </div>
      ) : null}

      {user?.role === 'admin' && showAccounts ? (
        <section className="customer-account-panel" id="admin-accounts-control">
          <div className="customer-account-head">
            <span>
              <FiKey aria-hidden="true" />
            </span>
            <div>
              <h2>{ui.accountsTitle}</h2>
              <p>{ui.accountsSubtitle}</p>
            </div>
          </div>
          <div className="admin-account-subsection-head">
            <div>
              <p className="program-control-kicker">{ui.accountsTitle}</p>
              <h3>{ui.accountCreateSection}</h3>
              <p>{ui.accountCreateHint}</p>
            </div>
          </div>
          <form className="customer-account-grid" onSubmit={createManagedAccount}>
            <label>
              <span>{ui.accountName}</span>
              <input value={accountForm.name} onChange={(event) => updateAccountForm('name', event.target.value)} required />
            </label>
            <label>
              <span>{ui.accountEmail}</span>
              <input
                autoCapitalize="none"
                autoCorrect="off"
                inputMode="email"
                type="email"
                value={accountForm.email}
                onChange={(event) => updateAccountForm('email', event.target.value)}
                required
              />
            </label>
            <label>
              <span>{ui.accountRole}</span>
              <select
                value={accountForm.role}
                onChange={(event) => {
                  updateAccountForm('role', event.target.value);
                  updateAccountForm('workspaceRoles', [event.target.value]);
                }}
              >
                {MANAGED_ROLES.map((role) => (
                  <option key={role} value={role}>{ui.roles[role]}</option>
                ))}
              </select>
            </label>
            <fieldset className="coverage-list">
              <legend>{ui.accountWorkspaceRoles}</legend>
              {MANAGED_ROLES.map((role) => (
                <label key={`create-role-${role}`}>
                  <input
                    checked={(accountForm.workspaceRoles || []).includes(role)}
                    onChange={() => toggleAccountFormRole(role)}
                    type="checkbox"
                  />
                  <span>{ui.roles[role]}</span>
                </label>
              ))}
            </fieldset>
            <label>
              <span>{ui.accountStatus}</span>
              <select value={accountForm.status} onChange={(event) => updateAccountForm('status', event.target.value)}>
                <option value="active">{ui.active}</option>
                <option value="inactive">{ui.inactive}</option>
              </select>
            </label>
            <label>
              <span>{ui.accountPassword}</span>
              <input
                autoComplete="new-password"
                name="new-account-password"
                type="password"
                value={accountForm.password}
                onChange={(event) => updateAccountForm('password', event.target.value)}
                required
                minLength={8}
              />
            </label>
            {(accountForm.workspaceRoles || []).includes('technician') ? (
              <>
                <label>
                  <span>{ui.technicianPhone}</span>
                  <input value={accountForm.phone} onChange={(event) => updateAccountForm('phone', event.target.value)} required />
                </label>
                <fieldset className="admin-account-coverage-picker">
                  <legend>{ui.technicianCoverage}</legend>
                  <p>{ui.technicianCoverageHelp}</p>
                  <div className="ops-coverage-grid">
                    {technicianCoverageOptions.map((item) => {
                      const checked = (accountForm.coverageKeys || []).includes(item.key);
                      return (
                        <label className={`ops-coverage-option${checked ? ' active' : ''}`} key={`create-coverage-${item.key}`}>
                          <input checked={checked} onChange={() => toggleAccountFormCoverage(item.key)} type="checkbox" />
                          <span>{lang === 'ar' ? item.ar : item.en}</span>
                        </label>
                      );
                    })}
                  </div>
                </fieldset>
                <label>
                  <span>{ui.technicianExcelCode}</span>
                  <input value={accountForm.excelTechnicianCode} onChange={(event) => updateAccountForm('excelTechnicianCode', event.target.value.toUpperCase())} required />
                </label>
              </>
            ) : null}
            <div className="customer-account-actions">
              <button className="btn-light" type="button" onClick={() => updateAccountForm('password', generatePassword())}>
                <FiRefreshCw aria-hidden="true" />
                {ui.generatePassword}
              </button>
              <button className="btn-primary" disabled={accountsLoading} type="submit">
                <FiPlus aria-hidden="true" />
                {ui.createAccount}
              </button>
            </div>
          </form>
          <div className="customer-account-actions admin-account-refresh-actions">
            <button className="btn-light" disabled={accountsLoading} type="button" onClick={loadAdminUsers}>
              <FiRefreshCw aria-hidden="true" />
              {ui.refreshAccounts}
            </button>
          </div>
          <div className="account-health-panel">
            <div>
              <h3>{ui.accountHealthTitle}</h3>
              <p>{ui.accountHealthSubtitle}</p>
            </div>
            <div className="account-health-grid">
              <article>
                <strong>{accountHealth.total}</strong>
                <span>{ui.accountTotal}</span>
              </article>
              <article>
                <strong>{accountHealth.active}</strong>
                <span>{ui.activeAccounts}</span>
              </article>
              <article>
                <strong>{accountHealth.inactive}</strong>
                <span>{ui.inactiveAccounts}</span>
              </article>
              <article>
                <strong>{accountHealth.multiRole}</strong>
                <span>{ui.multiRoleAccounts}</span>
              </article>
            </div>
            {accountHealth.technicianIssues.length ? (
              <div className="program-control-alert account-health-alert">
                <FiShield aria-hidden="true" />
                <span>
                  {ui.technicianIssues}: {accountHealth.technicianIssues.map((account) => account.email).join('، ')}
                </span>
              </div>
            ) : (
              <div className="account-health-ok">
                <FiCheckCircle aria-hidden="true" />
                <span>{ui.noAccountIssues}</span>
              </div>
            )}
          </div>
          {createdCustomer ? (
            <div className="customer-credentials-box">
              <div>
                <span>{ui.customerCreated}</span>
                <strong>{createdCustomer.email}</strong>
                <code>{createdCustomer.password}</code>
              </div>
              <button className="btn-light" type="button" onClick={copyCreatedCredentials}>
                <FiCopy aria-hidden="true" />
                {ui.copyCredentials}
              </button>
            </div>
          ) : null}
          <div className="admin-account-directory-head">
            <div>
              <p className="program-control-kicker">{ui.accountsTitle}</p>
              <h3>{ui.accountDirectory}</h3>
              <p>{ui.accountDirectoryHint}</p>
            </div>
            <input
              className="input"
              onChange={(event) => setAccountSearch(event.target.value)}
              placeholder={ui.accountSearch}
              type="search"
              value={accountSearch}
            />
          </div>
          <div className="admin-account-list">
            {visibleAdminUsers.map((account) => {
              const draft = accountDrafts[account.id] || {};
              const accountRoles = normalizeAccountRoles(account);
              const selectedRoles = Array.isArray(draft.workspaceRoles) && draft.workspaceRoles.length
                ? draft.workspaceRoles
                : accountRoles;
              const hasTechnicianRole = selectedRoles.includes('technician');
              const technicianMissingProfile = hasTechnicianRole && !account.technician;
              const technicianMissingCode = hasTechnicianRole && !String(draft.excelTechnicianCode || account.technician?.excelTechnicianCode || '').trim();
              const technicianCoverageKeys = draft.coverageKeys?.length
                ? draft.coverageKeys
                : account.technician?.coverageKeys?.length
                  ? account.technician.coverageKeys
                  : [];
              const technicianMissingCoverage = hasTechnicianRole && !technicianCoverageKeys.length;
              const technicianHasIssue = technicianMissingProfile || technicianMissingCode || technicianMissingCoverage;
              return (
                <form className="admin-account-row" key={account.id} onSubmit={(event) => {
                  event.preventDefault();
                  updateManagedAccount(account);
                }}>
                  <div>
                    <strong>{account.email}</strong>
                    <span>
                      {account.name || '-'} · {accountRoles.map((role) => ui.roles[role] || role).join(' / ')}
                      {accountRoles.includes('technician') ? ` · ${account.technician ? ui.technicianLinked : ui.technicianNotLinked}` : ''}
                    </span>
                    <div className="admin-account-flags">
                      <span className={`status-pill ${account.authManaged ? 'status-success' : 'status-warning'}`}>
                        {account.authManaged ? ui.supabaseManaged : ui.legacyAuth}
                      </span>
                      {accountRoles.length > 1 ? <span className="status-pill status-info">{ui.multiRole}</span> : null}
                      {technicianHasIssue ? <span className="status-pill status-warning">{ui.accountIssue}</span> : null}
                    </div>
                  </div>
                  <input aria-label={ui.accountName} placeholder={ui.accountName} value={draft.name || ''} onChange={(event) => updateAccountDraft(account.id, 'name', event.target.value)} />
                  <select
                    aria-label={ui.accountRole}
                    value={draft.role || account.role || 'customer'}
                    onChange={(event) => {
                      updateAccountDraft(account.id, 'role', event.target.value);
                      updateAccountDraft(account.id, 'workspaceRoles', [event.target.value]);
                    }}
                  >
                    {MANAGED_ROLES.map((role) => (
                      <option key={role} value={role}>{ui.roles[role]}</option>
                    ))}
                  </select>
                  <div className="coverage-list admin-account-roles">
                    {MANAGED_ROLES.map((role) => {
                      return (
                        <label key={`account-${account.id}-role-${role}`}>
                          <input
                            checked={selectedRoles.includes(role)}
                            onChange={() => toggleAccountDraftRole(account.id, role)}
                            type="checkbox"
                          />
                          <span>{ui.roles[role]}</span>
                        </label>
                      );
                    })}
                  </div>
                  <select aria-label={ui.accountStatus} value={draft.status || account.status || 'active'} onChange={(event) => updateAccountDraft(account.id, 'status', event.target.value)}>
                    <option value="active">{ui.active}</option>
                    <option value="inactive">{ui.inactive}</option>
                  </select>
                  <input
                    autoComplete="new-password"
                    minLength={8}
                    name={`account-${account.id}-password`}
                    onChange={(event) => updateAccountDraft(account.id, 'password', event.target.value)}
                    placeholder={ui.accountPassword}
                    type="password"
                    value={draft.password || ''}
                  />
                  <button className="btn-primary" disabled={accountsLoading} type="submit">
                    {ui.updateAccount}
                  </button>
                  <button
                    className="btn-danger"
                    disabled={accountsLoading || String(account.id) === String(user?.id)}
                    onClick={() => deleteManagedAccount(account)}
                    type="button"
                  >
                    <FiTrash2 aria-hidden="true" />
                    {ui.deleteAccount}
                  </button>
                  {hasTechnicianRole ? (
                    <div className="admin-account-tech-fields">
                      {technicianHasIssue ? (
                        <p className="admin-account-tech-warning">
                          {[
                            technicianMissingProfile ? ui.technicianMissingProfile : '',
                            technicianMissingCode ? ui.technicianMissingCode : '',
                            technicianMissingCoverage ? ui.technicianMissingCoverage : '',
                          ].filter(Boolean).join(' · ')}
                        </p>
                      ) : null}
                      <label>
                        <span>{ui.technicianPhone}</span>
                        <input value={draft.phone || ''} onChange={(event) => updateAccountDraft(account.id, 'phone', event.target.value)} />
                      </label>
                      <fieldset className="admin-account-coverage-picker">
                        <legend>{ui.technicianCoverage}</legend>
                        <p>
                          {getTechnicianCoverageLabels(technicianCoverageKeys, lang).join('، ')}
                        </p>
                        <div className="ops-coverage-grid">
                          {technicianCoverageOptions.map((item) => {
                            const checked = technicianCoverageKeys.includes(item.key);
                            return (
                              <label className={`ops-coverage-option${checked ? ' active' : ''}`} key={`${account.id}-coverage-${item.key}`}>
                                <input checked={checked} onChange={() => toggleAccountDraftCoverage(account.id, item.key)} type="checkbox" />
                                <span>{lang === 'ar' ? item.ar : item.en}</span>
                              </label>
                            );
                          })}
                        </div>
                      </fieldset>
                      <label>
                        <span>{ui.technicianExcelCode}</span>
                        <input value={draft.excelTechnicianCode || ''} onChange={(event) => updateAccountDraft(account.id, 'excelTechnicianCode', event.target.value.toUpperCase())} />
                      </label>
                    </div>
                  ) : null}
                </form>
              );
            })}
          </div>
        </section>
      ) : null}

      {showPrograms ? <section className="program-control-section" id="admin-programs-control">
        <div className="program-control-section-head">
          <div>
            <p className="program-control-kicker">{ui.programsSection}</p>
            <h2>{ui.programsSection}</h2>
            <p>{ui.programsSectionHint}</p>
          </div>
          <span className="program-control-count-pill">{programHealth.programs}</span>
        </div>

        <div className="program-grid">
          {programs.map((app) => {
            const item = states[app];
            const appState = item?.state || {};
            const devices = item?.devices || [];
            const isEnabled = appState.enabled !== false;

            return (
              <article className="program-panel" key={app}>
              <div className="program-panel-head">
                <div>
                  <p className="program-control-kicker">{ui.connected}</p>
                  <h2>{app}</h2>
                </div>
                <span className={`program-status ${isEnabled ? 'is-on' : 'is-off'}`}>
                  {isEnabled ? <FiCheckCircle aria-hidden="true" /> : <FiSlash aria-hidden="true" />}
                  {isEnabled ? ui.programOn : ui.programOff}
                </span>
              </div>

              <div className="program-actions">
                <button className="btn-primary" disabled={loading} onClick={() => saveApp(app, true)} type="button">
                  <FiPower aria-hidden="true" />
                  {ui.start}
                </button>
                <button className="btn-danger" disabled={loading} onClick={() => saveApp(app, false)} type="button">
                  <FiSlash aria-hidden="true" />
                  {ui.stop}
                </button>
                <button className="btn-light" disabled={loading} onClick={() => deleteProgram(app)} type="button">
                  {lang === 'ar' ? 'حذف البرنامج' : 'Remove program'}
                </button>
              </div>

              <form className="program-password-panel" onSubmit={(event) => {
                event.preventDefault();
                saveAppPassword(app, passwordDrafts[app] || '');
              }}>
                <div>
                  <strong>{ui.appPassword}</strong>
                  <span>{appState.password_hash ? ui.passwordOn : ui.passwordOff}</span>
                </div>
                <label>
                  <span>{ui.appPassword}</span>
                  <input
                    onChange={(event) => setPasswordDrafts((current) => ({ ...current, [app]: event.target.value }))}
                    autoComplete="new-password"
                    name={`${app}-password`}
                    placeholder={ui.appPasswordPlaceholder}
                    type="password"
                    value={passwordDrafts[app] || ''}
                  />
                </label>
                <div className="program-actions">
                  <button className="btn-primary" disabled={loading} type="submit">
                    <FiKey aria-hidden="true" />
                    {ui.saveAppPassword}
                  </button>
                  <button className="btn-light" disabled={loading} onClick={() => saveAppPassword(app, '')} type="button">
                    {ui.clearAppPassword}
                  </button>
                </div>
              </form>

              <div className="program-device-table">
                <div className="program-device-table-title">
                  <strong>{ui.devices}</strong>
                  <span>{devices.length}</span>
                </div>
                {devices.length ? (
                  <div className="program-device-list">
                    {devices.map((device) => {
                      const isAllowed = device.allowed === true;
                      const devicePasswordKey = `${app}:${device.device_id}`;
                      return (
                        <form className="program-device-row" key={device.device_id} onSubmit={(event) => {
                          event.preventDefault();
                          saveDevicePassword(app, device.device_id, devicePasswordDrafts[devicePasswordKey] || '');
                        }}>
                          <div>
                            <span className={`program-device-state ${isAllowed ? 'is-on' : 'is-off'}`}>
                              {isAllowed ? ui.allowed : ui.blocked}
                            </span>
                            <strong>{device.device_id}</strong>
                            <small>
                              {ui.version}: {device.version || '-'} · {ui.lastSeen}: {device.last_seen_at || '-'}
                            </small>
                            {device.note ? <p>{device.note}</p> : null}
                            <label className="program-device-password">
                              <span>{device.password_hash ? ui.passwordOn : ui.passwordOff}</span>
                              <input
                                onChange={(event) =>
                                  setDevicePasswordDrafts((current) => ({
                                    ...current,
                                    [devicePasswordKey]: event.target.value,
                                  }))
                                }
                                autoComplete="new-password"
                                name={`${devicePasswordKey}-password`}
                                placeholder={ui.appPasswordPlaceholder}
                                type="password"
                                value={devicePasswordDrafts[devicePasswordKey] || ''}
                              />
                            </label>
                          </div>
                          <div className="program-device-actions">
                            <button
                              className={isAllowed ? 'btn-danger' : 'btn-primary'}
                              disabled={loading}
                              onClick={() => saveDevice(app, device, !isAllowed)}
                              type="button"
                            >
                              {isAllowed ? <FiSlash aria-hidden="true" /> : <FiCheckCircle aria-hidden="true" />}
                              {isAllowed ? ui.block : ui.allow}
                            </button>
                            <button
                              className="btn-light"
                              disabled={loading}
                              type="submit"
                            >
                              <FiKey aria-hidden="true" />
                              {ui.saveAppPassword}
                            </button>
                          </div>
                        </form>
                      );
                    })}
                  </div>
                ) : (
                  <p className="program-empty">{ui.noDevices}</p>
                )}
              </div>
              </article>
            );
          })}
        </div>
      </section> : null}
    </section>
  );
}
